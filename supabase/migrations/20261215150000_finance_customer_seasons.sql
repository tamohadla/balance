-- Customer seasons. Each customer has their own seasons, which may overlap:
-- a customer keeps paying an old season while buying in the new one.
--   * An approved invoice belongs to the customer's latest season that had
--     started on its date, unless moved by hand. A return follows its original.
--   * A receipt is allocated to one or more open seasons; whatever is not
--     allocated stays on the general account.
--   * Closing a season freezes its invoices and carries its remaining balance
--     to another open season or to the general account.
-- Seasons only split the customer's balance: the total always comes from the
-- ledger, and the general account is whatever the open seasons do not hold.

create table public.finance_customer_seasons (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references public.business_contacts(id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  starts_on date not null,
  note text check (char_length(note) between 1 and 300),
  closed_at timestamptz,
  closed_by uuid,
  closing_balance numeric(16,2),
  carried_to uuid references public.finance_customer_seasons(id) on delete restrict,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check ((closed_at is null) = (closing_balance is null) and (closed_at is null) = (closed_by is null)),
  check (closed_at is not null or carried_to is null),
  check (carried_to is distinct from id)
);
create unique index finance_customer_seasons_name on public.finance_customer_seasons(party_id, lower(btrim(name)));
create unique index finance_customer_seasons_start on public.finance_customer_seasons(party_id, starts_on);

create table public.finance_invoice_seasons (
  invoice_id uuid primary key references public.finance_sales_invoices(id) on delete restrict,
  season_id uuid not null references public.finance_customer_seasons(id) on delete restrict,
  set_at timestamptz not null default now(),
  set_by uuid default auth.uid()
);
create index finance_invoice_seasons_by_season on public.finance_invoice_seasons(season_id);

create table public.finance_receipt_allocations (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.finance_receipts(id) on delete restrict,
  season_id uuid not null references public.finance_customer_seasons(id) on delete restrict,
  amount numeric(16,2) not null check (amount > 0 and amount < 1e12),
  unique (receipt_id, season_id)
);
create index finance_receipt_allocations_by_season on public.finance_receipt_allocations(season_id);

alter table public.finance_customer_seasons enable row level security;
alter table public.finance_invoice_seasons enable row level security;
alter table public.finance_receipt_allocations enable row level security;
create policy finance_customer_seasons_read on public.finance_customer_seasons for select to authenticated
  using ((select public.section_access('finance_invoices')) or (select public.section_access('finance_customers')));
create policy finance_invoice_seasons_read on public.finance_invoice_seasons for select to authenticated
  using ((select public.section_access('finance_invoices')) or (select public.section_access('finance_customers')));
create policy finance_receipt_allocations_read on public.finance_receipt_allocations for select to authenticated
  using ((select public.section_access('finance_invoices')) or (select public.section_access('finance_customers')));
revoke all on public.finance_customer_seasons, public.finance_invoice_seasons, public.finance_receipt_allocations
  from public, anon, authenticated;
grant select on public.finance_customer_seasons, public.finance_invoice_seasons, public.finance_receipt_allocations
  to authenticated;

create trigger log_finance_customer_season after insert or update or delete on public.finance_customer_seasons
  for each row execute function app_private.record_operation();
create trigger log_finance_receipt_allocation after insert or update or delete on public.finance_receipt_allocations
  for each row execute function app_private.record_operation();
-- invoice_id is the record id here, so the audit trail can name the invoice.
create function app_private.record_invoice_season() returns trigger
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); display_name text;
begin
  if actor is null then return coalesce(new, old); end if;
  select m.display_name into display_name from public.app_members m where m.user_id = actor;
  insert into public.operation_events(actor_id, actor_name, entity, record_id, action, before_data, after_data)
  values (actor, display_name, tg_table_name, coalesce(new.invoice_id, old.invoice_id)::text, lower(tg_op),
    case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return coalesce(new, old);
end;
$$;
revoke all on function app_private.record_invoice_season() from public, anon, authenticated;
create trigger log_finance_invoice_season after insert or update or delete on public.finance_invoice_seasons
  for each row execute function app_private.record_invoice_season();

-- Season of every approved customer invoice.
create view public.finance_invoice_season_map with (security_invoker = true) as
select f.id as invoice_id, f.party_id, f.issue_date, f.total, f.is_return,
  coalesce(manual.season_id, original.season_id, dated.id) as season_id,
  manual.season_id is not null as manual
from public.finance_sales_invoices f
left join public.finance_invoice_seasons manual on manual.invoice_id = f.id
left join public.finance_invoice_seasons original on f.is_return and original.invoice_id = f.original_group_id
left join public.finance_sales_invoices source on f.is_return and source.id = f.original_group_id
left join lateral (
  select s.id from public.finance_customer_seasons s
  where s.party_id = f.party_id and s.starts_on <= coalesce(source.issue_date, f.issue_date)
  order by s.starts_on desc limit 1
) dated on true
where f.approved_at is not null and f.party_id is not null;

create view public.finance_season_summary with (security_invoker = true) as
select s.id, s.party_id, s.name, s.starts_on, s.note, s.closed_at, s.closing_balance, s.carried_to, s.created_at,
  coalesce(invoiced.sales, 0) as sales,
  coalesce(invoiced.returns, 0) as returns,
  coalesce(paid.amount, 0) as paid,
  coalesce(carried.amount, 0) as carried_in,
  coalesce(carried.amount, 0) + coalesce(invoiced.sales, 0) + coalesce(invoiced.returns, 0) - coalesce(paid.amount, 0) as balance,
  coalesce(invoiced.invoice_count, 0) as invoice_count
from public.finance_customer_seasons s
left join lateral (
  select sum(m.total) filter (where not m.is_return) as sales, sum(m.total) filter (where m.is_return) as returns,
    count(*) as invoice_count
  from public.finance_invoice_season_map m where m.season_id = s.id
) invoiced on true
left join lateral (
  select sum(a.amount) as amount from public.finance_receipt_allocations a
  join public.finance_receipts r on r.id = a.receipt_id and r.voided_at is null
  where a.season_id = s.id
) paid on true
left join lateral (
  select sum(c.closing_balance) as amount from public.finance_customer_seasons c where c.carried_to = s.id
) carried on true;

revoke all on public.finance_invoice_season_map, public.finance_season_summary from public, anon;
grant select on public.finance_invoice_season_map, public.finance_season_summary to authenticated;

create function app_private.create_finance_season(p_party uuid, p_name text, p_starts_on date, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare season uuid; season_name text := nullif(btrim(p_name), '');
begin
  if not public.section_access('finance_invoices', true) then
    raise exception 'FINANCE_FORBIDDEN' using errcode = '42501';
  end if;
  if season_name is null or char_length(season_name) > 60 or p_starts_on is null
    or not exists (select 1 from public.business_contacts c where c.id = p_party and c.kind = 'customers') then
    raise exception 'SEASON_INVALID';
  end if;
  perform 1 from public.business_contacts where id = p_party for update;
  -- New seasons only start after the latest one, so existing invoices never
  -- slip out of a season that already started.
  if exists (select 1 from public.finance_customer_seasons where party_id = p_party and starts_on >= p_starts_on) then
    raise exception 'SEASON_START';
  end if;
  insert into public.finance_customer_seasons (party_id, name, starts_on, note)
  values (p_party, season_name, p_starts_on, nullif(btrim(p_note), '')) returning id into season;
  return season;
end;
$$;

-- p_season null returns the invoice to its automatic season.
create function app_private.set_finance_invoice_season(p_invoice uuid, p_season uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare current_season uuid; party uuid;
begin
  if not public.section_access('finance_invoices', true) then
    raise exception 'FINANCE_FORBIDDEN' using errcode = '42501';
  end if;
  select m.season_id, m.party_id into current_season, party from public.finance_invoice_season_map m where m.invoice_id = p_invoice;
  if party is null then raise exception 'SEASON_INVALID'; end if;
  if exists (select 1 from public.finance_customer_seasons s where s.id = current_season and s.closed_at is not null)
    or exists (select 1 from public.finance_customer_seasons s where s.id = p_season and s.closed_at is not null) then
    raise exception 'SEASON_CLOSED';
  end if;
  if p_season is null then
    delete from public.finance_invoice_seasons where invoice_id = p_invoice;
    return;
  end if;
  if not exists (select 1 from public.finance_customer_seasons s where s.id = p_season and s.party_id = party) then
    raise exception 'SEASON_INVALID';
  end if;
  insert into public.finance_invoice_seasons (invoice_id, season_id) values (p_invoice, p_season)
  on conflict (invoice_id) do update set season_id = excluded.season_id, set_at = now(), set_by = auth.uid();
end;
$$;

-- Replaces a receipt's allocation: [{"season": <uuid>, "amount": <number>}].
create function app_private.set_finance_receipt_allocations(p_receipt uuid, p_allocations jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare receipt public.finance_receipts%rowtype; total numeric;
begin
  if not public.section_access('finance_invoices', true) then
    raise exception 'FINANCE_FORBIDDEN' using errcode = '42501';
  end if;
  select * into receipt from public.finance_receipts where id = p_receipt for update;
  if not found or receipt.voided_at is not null or jsonb_typeof(p_allocations) is distinct from 'array'
    or jsonb_array_length(p_allocations) > 20 then
    raise exception 'ALLOCATION_INVALID';
  end if;
  if exists (select 1 from jsonb_array_elements(p_allocations) a
    where jsonb_typeof(a) <> 'object' or jsonb_typeof(a->'amount') is distinct from 'number'
      or (a->'amount')::text !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$' or (a->>'amount')::numeric <= 0
      or jsonb_typeof(a->'season') is distinct from 'string'
      or (a->>'season') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'ALLOCATION_INVALID';
  end if;
  if (select count(distinct a->>'season') from jsonb_array_elements(p_allocations) a) <> jsonb_array_length(p_allocations)
    or exists (select 1 from jsonb_array_elements(p_allocations) a
      where not exists (select 1 from public.finance_customer_seasons s
        where s.id = (a->>'season')::uuid and s.party_id = receipt.party_id)) then
    raise exception 'ALLOCATION_INVALID';
  end if;
  if exists (select 1 from jsonb_array_elements(p_allocations) a
      join public.finance_customer_seasons s on s.id = (a->>'season')::uuid where s.closed_at is not null)
    or exists (select 1 from public.finance_receipt_allocations a
      join public.finance_customer_seasons s on s.id = a.season_id
      where a.receipt_id = p_receipt and s.closed_at is not null) then
    raise exception 'SEASON_CLOSED';
  end if;
  select coalesce(sum((a->>'amount')::numeric), 0) into total from jsonb_array_elements(p_allocations) a;
  if total > receipt.amount then raise exception 'ALLOCATION_EXCEEDS'; end if;
  delete from public.finance_receipt_allocations where receipt_id = p_receipt;
  insert into public.finance_receipt_allocations (receipt_id, season_id, amount)
  select p_receipt, (a->>'season')::uuid, (a->>'amount')::numeric from jsonb_array_elements(p_allocations) a;
end;
$$;

create function app_private.close_finance_season(p_season uuid, p_carry_to uuid)
returns numeric language plpgsql security definer set search_path = '' as $$
declare season public.finance_customer_seasons%rowtype; remaining numeric;
begin
  if not public.section_access('finance_invoices', true) then
    raise exception 'FINANCE_FORBIDDEN' using errcode = '42501';
  end if;
  select * into season from public.finance_customer_seasons where id = p_season for update;
  if not found then raise exception 'SEASON_INVALID'; end if;
  if season.closed_at is not null then raise exception 'SEASON_CLOSED'; end if;
  if p_carry_to is not null and not exists (select 1 from public.finance_customer_seasons s
      where s.id = p_carry_to and s.party_id = season.party_id and s.closed_at is null and s.id <> p_season) then
    raise exception 'SEASON_INVALID';
  end if;
  -- Freeze the season's invoices before a later season can claim them by date.
  insert into public.finance_invoice_seasons (invoice_id, season_id)
  select m.invoice_id, p_season from public.finance_invoice_season_map m
  where m.season_id = p_season and not m.manual;
  select balance into remaining from public.finance_season_summary where id = p_season;
  update public.finance_customer_seasons
    set closed_at = now(), closed_by = auth.uid(), closing_balance = remaining, carried_to = p_carry_to
    where id = p_season;
  return remaining;
end;
$$;

create function public.create_finance_season(p_party uuid, p_name text, p_starts_on date, p_note text default null)
returns uuid language sql security invoker set search_path = '' as $$
  select app_private.create_finance_season(p_party, p_name, p_starts_on, p_note);
$$;
create function public.set_finance_invoice_season(p_invoice uuid, p_season uuid) returns void
language sql security invoker set search_path = '' as $$
  select app_private.set_finance_invoice_season(p_invoice, p_season);
$$;
create function public.set_finance_receipt_allocations(p_receipt uuid, p_allocations jsonb) returns void
language sql security invoker set search_path = '' as $$
  select app_private.set_finance_receipt_allocations(p_receipt, p_allocations);
$$;
create function public.close_finance_season(p_season uuid, p_carry_to uuid default null) returns numeric
language sql security invoker set search_path = '' as $$
  select app_private.close_finance_season(p_season, p_carry_to);
$$;

revoke all on function
  app_private.create_finance_season(uuid,text,date,text), public.create_finance_season(uuid,text,date,text),
  app_private.set_finance_invoice_season(uuid,uuid), public.set_finance_invoice_season(uuid,uuid),
  app_private.set_finance_receipt_allocations(uuid,jsonb), public.set_finance_receipt_allocations(uuid,jsonb),
  app_private.close_finance_season(uuid,uuid), public.close_finance_season(uuid,uuid)
  from public, anon, authenticated;
grant execute on function
  app_private.create_finance_season(uuid,text,date,text), public.create_finance_season(uuid,text,date,text),
  app_private.set_finance_invoice_season(uuid,uuid), public.set_finance_invoice_season(uuid,uuid),
  app_private.set_finance_receipt_allocations(uuid,jsonb), public.set_finance_receipt_allocations(uuid,jsonb),
  app_private.close_finance_season(uuid,uuid), public.close_finance_season(uuid,uuid)
  to authenticated;

notify pgrst, 'reload schema';
