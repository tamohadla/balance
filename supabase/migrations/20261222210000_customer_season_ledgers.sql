alter table public.finance_customer_seasons
  add column opening_amount numeric(16,2) not null default 0,
  add column opening_date date,
  add column sales_locked boolean not null default false,
  add column auto_since timestamptz,
  add column allowance numeric(16,2) not null default 0,
  add constraint season_opening_date check (opening_amount = 0 or opening_date is not null),
  add constraint season_allowance check (allowance >= 0 and (allowance = 0 or closed_at is not null));

insert into public.finance_accounts(code,name,parent_id,kind,system_key,created_by)
select '4404','سماحات العملاء',id,kind,'season_allowance',null
from public.finance_accounts where system_key='invoice_discounts';

-- Each document contributes once to the customer and twice, with opposite signs, to the journal.
create view public.finance_season_entries with (security_invoker=true) as
select s.party_id, s.id as source_id, s.opening_date as entry_date, s.created_at as recorded_at,
  'season_opening'::text as kind, s.name as description, s.opening_amount as amount
from public.finance_customer_seasons s where s.opening_amount <> 0
union all
select s.party_id, s.id, (s.closed_at at time zone 'Africa/Cairo')::date, s.closed_at,
  'season_allowance', s.name, -s.allowance
from public.finance_customer_seasons s where s.allowance > 0;
revoke all on public.finance_season_entries from public,anon;
grant select on public.finance_season_entries to authenticated;

-- Extend existing views in place so dependent reports keep their grants and definitions.
do $migration$
declare existing text;
begin
  existing := rtrim(pg_get_viewdef('public.finance_customer_ledger'::regclass), E'; \n');
  execute 'create or replace view public.finance_customer_ledger with (security_invoker=true) as '
    || existing || $view$
    union all select party_id,entry_date,kind,source_id,null::text,description,amount,
      null::text,null::timestamptz,recorded_at from public.finance_season_entries
    $view$;
  existing := rtrim(pg_get_viewdef('public.finance_journal'::regclass), E'; \n');
  execute 'create or replace view public.finance_journal with (security_invoker=true) as '
    || existing || $view$
    union all select e.entry_date,e.kind,e.source_id,null::text,e.party_id,e.description,a.id,
      case when a.system_key='receivables' then e.amount else -e.amount end
    from public.finance_season_entries e
    join public.finance_accounts a on a.system_key in ('receivables',
      case when e.kind='season_opening' then 'opening_equity' else 'season_allowance' end)
    $view$;
end;
$migration$;

create or replace view public.finance_invoice_season_map with (security_invoker = true) as
select r.id as invoice_id, r.party_id, r.issue_date, r.is_return,
  r.approved_at is not null as approved,
  case when r.approved_at is not null then r.total end as total,
  case when r.approved_at is null then r.priced_total end as estimate,
  coalesce(manual.season_id, linked.id, dated.id) as season_id,
  manual.season_id is not null as manual
from public.finance_sales_register r
left join public.finance_invoice_seasons manual on manual.invoice_id = r.id
left join public.finance_invoice_seasons original on r.is_return and original.invoice_id = r.original_group_id
left join public.finance_customer_seasons linked on linked.id=original.season_id
  and linked.party_id=r.party_id and not linked.sales_locked and linked.closed_at is null
  and (linked.auto_since is null or r.created_at >= linked.auto_since)
left join lateral (
  select s.id from public.finance_customer_seasons s
  where s.party_id = r.party_id and s.closed_at is null and not s.sales_locked
    and (s.auto_since is null or r.created_at >= s.auto_since)
    and s.starts_on <= coalesce(
      (select source.issue_date from public.finance_sales_register source
       where r.is_return and source.id = r.original_group_id), r.issue_date)
  order by s.starts_on desc limit 1
) dated on true
where r.party_id is not null;

create or replace view public.finance_customer_balances with (security_invoker = true) as
select party_id,
  coalesce(sum(amount) filter (where kind in ('opening','season_opening')), 0) as opening,
  coalesce(sum(amount) filter (where kind in ('invoice', 'return')), 0) as invoiced,
  coalesce(-sum(amount) filter (where kind in ('receipt', 'bounce')), 0) as received,
  sum(amount) as balance,
  max(entry_date) filter (where kind = 'receipt' and voided_at is null) as last_receipt,
  coalesce(-sum(amount) filter (where kind = 'season_allowance'),0) as allowances
from public.finance_customer_ledger
group by party_id;

-- A bounced cheque no longer pays its open seasons. A season closed before the
-- bounce keeps its frozen figures; the debt then shows in the general balance.
create or replace view public.finance_season_summary with (security_invoker = true) as
select s.id, s.party_id, s.name, s.starts_on, s.note, s.closed_at, s.closing_balance, s.carried_to, s.created_at,
  coalesce(invoiced.sales, 0) as sales,
  coalesce(invoiced.returns, 0) as returns,
  coalesce(paid.amount, 0) as paid,
  coalesce(carried.amount, 0) as carried_in,
  s.opening_amount - s.allowance + coalesce(carried.amount, 0) + coalesce(invoiced.sales, 0) + coalesce(invoiced.returns, 0) - coalesce(paid.amount, 0) as balance,
  coalesce(invoiced.invoice_count, 0) as invoice_count,
  coalesce(invoiced.draft_count, 0) as draft_count,
  coalesce(invoiced.estimate, 0) as estimate,
  s.opening_amount, s.opening_date, s.sales_locked, s.allowance
from public.finance_customer_seasons s
left join lateral (
  select sum(m.total) filter (where m.approved and not m.is_return) as sales,
    sum(m.total) filter (where m.approved and m.is_return) as returns,
    count(*) filter (where m.approved) as invoice_count,
    count(*) filter (where not m.approved) as draft_count,
    sum(m.estimate) as estimate
  from public.finance_invoice_season_map m where m.season_id = s.id
) invoiced on true
left join lateral (
  select sum(a.amount) as amount from public.finance_receipt_allocations a
  join public.finance_receipts r on r.id = a.receipt_id and r.voided_at is null
  where a.season_id = s.id
    and not exists (select 1 from public.finance_cheque_events e
      where e.receipt_id = r.id and e.kind = 'bounce' and e.voided_at is null
        and (s.closed_at is null or e.created_at < s.closed_at))
) paid on true
left join lateral (
  select sum(c.closing_balance) as amount from public.finance_customer_seasons c where c.carried_to = s.id
) carried on true;

create or replace function app_private.set_finance_invoice_season(p_invoice uuid, p_season uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare current_season uuid; party uuid;
begin
  if not public.section_access('finance_invoices', true) then
    raise exception 'FINANCE_FORBIDDEN' using errcode = '42501';
  end if;
  select m.party_id into party from public.finance_invoice_season_map m where m.invoice_id = p_invoice;
  perform 1 from public.finance_customer_seasons where party_id=party order by id for update;
  select m.season_id into current_season from public.finance_invoice_season_map m where m.invoice_id=p_invoice;
  if party is null then raise exception 'SEASON_INVALID'; end if;
  if exists (select 1 from public.finance_customer_seasons s where s.id = current_season and s.closed_at is not null)
    or exists (select 1 from public.finance_customer_seasons s where s.id = p_season and s.closed_at is not null) then
    raise exception 'SEASON_CLOSED';
  end if;
  if exists (select from public.finance_customer_seasons where id=p_season and sales_locked)
  then raise exception 'SEASON_LOCKED'; end if;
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

create or replace function app_private.delete_finance_season(p_party uuid, p_season uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  season public.finance_customer_seasons%rowtype;
begin
  if not coalesce(public.section_access(null, true), false) then
    raise exception 'SEASON_ADMIN_ONLY' using errcode = '42501';
  end if;

  perform 1 from public.business_contacts where id = p_party for update;
  select * into season from public.finance_customer_seasons
    where id = p_season and party_id = p_party for update;
  if not found then raise exception 'SEASON_NOT_FOUND'; end if;
  if season.closed_at is not null then raise exception 'SEASON_DELETE_CLOSED'; end if;

  if season.opening_amount <> 0 then raise exception 'SEASON_DELETE_OPENING'; end if;
  -- The map includes date-assigned invoices and drafts without a manual link.
  if exists (select 1 from public.finance_invoice_season_map where season_id = p_season)
     or exists (select 1 from public.finance_invoice_seasons where season_id = p_season)
  then raise exception 'SEASON_DELETE_INVOICES'; end if;
  if exists (select 1 from public.finance_receipt_allocations where season_id = p_season)
  then raise exception 'SEASON_DELETE_RECEIPTS'; end if;
  if season.carried_to is not null or season.closing_balance is not null
     or exists (select 1 from public.finance_customer_seasons where carried_to = p_season)
  then raise exception 'SEASON_DELETE_CARRY'; end if;

  delete from public.finance_customer_seasons where id = p_season and party_id = p_party;
end;
$$;

create function app_private.start_customer_season(p_party uuid, p_name text, p_starts_on date,
  p_note text, p_locked boolean, p_opening numeric, p_as_of date, p_transfer boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  prior public.finance_opening_balances%rowtype;
  result uuid;
begin
  if not public.section_access('finance_invoices',true) then
    raise exception 'FINANCE_FORBIDDEN' using errcode='42501';
  end if;
  if (p_locked or p_transfer or p_opening<>0) and not public.section_access(null,true)
    then raise exception 'SEASON_ADMIN_ONLY' using errcode='42501'; end if;
  perform 1 from public.business_contacts where id=p_party and kind='customers' for update;
  if not found or nullif(btrim(p_name),'') is null or p_starts_on is null
    or p_opening is null or abs(p_opening)>=1e12 or round(p_opening,2)<>p_opening
    or (p_opening<>0 and p_as_of is null) then raise exception 'SEASON_INVALID'; end if;
  if p_transfer then
    select * into prior from public.finance_opening_balances where party_id=p_party for update;
    if not found or p_opening=0 or sign(prior.amount)<>sign(p_opening)
      or abs(p_opening)>abs(prior.amount) or prior.as_of<>p_as_of
    then raise exception 'SEASON_TRANSFER_INVALID'; end if;
    perform app_private.set_finance_opening_balance(p_party,prior.as_of,prior.amount-p_opening,prior.note);
  end if;
  insert into public.finance_customer_seasons(party_id,name,starts_on,note,sales_locked,
    opening_amount,opening_date,auto_since)
  values(p_party,btrim(p_name),p_starts_on,nullif(btrim(p_note),''),p_locked,
    p_opening,case when p_opening<>0 then p_as_of end,clock_timestamp()) returning id into result;
  return result;
end;
$$;

create function app_private.set_season_sales_lock(p_season uuid,p_locked boolean)
returns void language plpgsql security definer set search_path='' as $$
declare s public.finance_customer_seasons%rowtype;
begin
  if not public.section_access(null,true) then raise exception 'SEASON_ADMIN_ONLY' using errcode='42501'; end if;
  select * into s from public.finance_customer_seasons where id=p_season for update;
  if not found then raise exception 'SEASON_NOT_FOUND'; end if;
  if s.closed_at is not null then raise exception 'SEASON_CLOSED'; end if;
  if s.sales_locked=p_locked then return; end if;
  if p_locked then
    -- Pin the existing set, including returns and drafts, before disabling automatic assignment.
    insert into public.finance_invoice_seasons(invoice_id,season_id)
      select invoice_id,p_season from public.finance_invoice_season_map
      where season_id=p_season and not manual;
  end if;
  update public.finance_customer_seasons set sales_locked=p_locked,
    auto_since=case when p_locked then auto_since else clock_timestamp() end where id=p_season;
end;
$$;

create function app_private.settle_customer_season(p_season uuid,p_carry_to uuid,
  p_allowance numeric,p_expected numeric)
returns numeric language plpgsql security definer set search_path='' as $$
declare
  s public.finance_customer_seasons%rowtype;
  remaining numeric;
begin
  if not public.section_access(null,true) then raise exception 'SEASON_ADMIN_ONLY' using errcode='42501'; end if;
  perform 1 from public.finance_customer_seasons where id in (p_season,p_carry_to) order by id for update;
  select * into s from public.finance_customer_seasons where id=p_season;
  if not found then raise exception 'SEASON_NOT_FOUND'; end if;
  if s.closed_at is not null then raise exception 'SEASON_CLOSED'; end if;
  if exists(select from public.finance_invoice_season_map where season_id=p_season and not approved)
    then raise exception 'SEASON_HAS_DRAFTS'; end if;
  select balance into remaining from public.finance_season_summary where id=p_season;
  if p_expected is distinct from remaining then raise exception 'SEASON_CHANGED'; end if;
  if p_allowance is null or p_allowance<0 or p_allowance>greatest(remaining,0)
    or p_allowance<>round(p_allowance,2) then raise exception 'SEASON_ALLOWANCE_INVALID'; end if;
  remaining:=remaining-p_allowance;
  if remaining<>0 and not exists(select from public.finance_customer_seasons
    where id=p_carry_to and id<>p_season and party_id=s.party_id and closed_at is null)
    then raise exception 'SEASON_TARGET'; end if;
  insert into public.finance_invoice_seasons(invoice_id,season_id)
    select invoice_id,p_season from public.finance_invoice_season_map where season_id=p_season and not manual;
  update public.finance_customer_seasons set closed_at=clock_timestamp(),closed_by=auth.uid(),
    sales_locked=true,allowance=p_allowance,closing_balance=remaining,
    carried_to=case when remaining<>0 then p_carry_to end where id=p_season;
  return remaining;
end;
$$;

-- The previous endpoint must also enforce settlement for older clients.
create or replace function app_private.close_finance_season(p_season uuid,p_carry_to uuid)
returns numeric language sql security definer set search_path='' as $$
  select app_private.settle_customer_season(p_season,p_carry_to,0,
    (select balance from public.finance_season_summary where id=p_season));
$$;

create function public.start_customer_season(p_party uuid, p_name text, p_starts_on date,
  p_note text, p_locked boolean, p_opening numeric, p_as_of date, p_transfer boolean)
returns uuid language sql security invoker set search_path='' as $$
  select app_private.start_customer_season(p_party,p_name,p_starts_on,p_note,p_locked,p_opening,p_as_of,p_transfer);
$$;
revoke all on function app_private.start_customer_season(uuid,text,date,text,boolean,numeric,date,boolean),
  public.start_customer_season(uuid,text,date,text,boolean,numeric,date,boolean) from public,anon,authenticated;
grant execute on function app_private.start_customer_season(uuid,text,date,text,boolean,numeric,date,boolean),
  public.start_customer_season(uuid,text,date,text,boolean,numeric,date,boolean) to authenticated;

create function public.set_season_sales_lock(p_season uuid,p_locked boolean)
returns void language sql security invoker set search_path='' as $$
  select app_private.set_season_sales_lock(p_season,p_locked);
$$;
revoke all on function app_private.set_season_sales_lock(uuid,boolean),
  public.set_season_sales_lock(uuid,boolean) from public,anon,authenticated;
grant execute on function app_private.set_season_sales_lock(uuid,boolean),
  public.set_season_sales_lock(uuid,boolean) to authenticated;

create function public.settle_customer_season(p_season uuid,p_carry_to uuid,
  p_allowance numeric,p_expected numeric)
returns numeric language sql security invoker set search_path='' as $$
  select app_private.settle_customer_season(p_season,p_carry_to,p_allowance,p_expected);
$$;
revoke all on function app_private.settle_customer_season(uuid,uuid,numeric,numeric),
  public.settle_customer_season(uuid,uuid,numeric,numeric) from public,anon,authenticated;
grant execute on function app_private.settle_customer_season(uuid,uuid,numeric,numeric),
  public.settle_customer_season(uuid,uuid,numeric,numeric) to authenticated;

-- Serialize receipt changes with closing, including voids made from the cash journal.
create function app_private.protect_settled_receipts()
returns trigger language plpgsql security definer set search_path='' as $$
declare locked boolean;
begin
  if tg_table_name='finance_receipt_allocations' then
    select closed_at is not null into locked from public.finance_customer_seasons
      where id=case when tg_op='DELETE' then old.season_id else new.season_id end for update;
  else
    perform 1 from public.finance_customer_seasons s
      join public.finance_receipt_allocations a on a.season_id=s.id
      where a.receipt_id=old.id order by s.id for update of s;
    select exists(select 1 from public.finance_customer_seasons s
      join public.finance_receipt_allocations a on a.season_id=s.id
      where a.receipt_id=old.id and s.closed_at is not null) into locked;
  end if;
  if locked then raise exception 'SEASON_CLOSED'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function app_private.protect_settled_receipts() from public,anon,authenticated;
create trigger guard_settled_allocations before insert or delete on public.finance_receipt_allocations
  for each row execute function app_private.protect_settled_receipts();
create trigger guard_settled_receipt_void before update of voided_at on public.finance_receipts
  for each row when (new.voided_at is distinct from old.voided_at)
  execute function app_private.protect_settled_receipts();

notify pgrst, 'reload schema';
