begin;

create table public.finance_sales_invoices (
  id uuid primary key references public.stock_entry_groups(id) on delete restrict,
  source_revision bigint not null,
  version integer not null default 1,
  accountant_number text check (char_length(accountant_number) between 1 and 60),
  issue_date date not null,
  party_id uuid,
  party_name text,
  cash_customer boolean not null,
  is_return boolean not null,
  original_group_id uuid,
  reference text,
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  discount numeric(16,2) not null check (discount >= 0),
  total numeric(16,2),
  approved_at timestamptz,
  approved_by uuid,
  updated_at timestamptz not null default now(),
  check (approved_at is null or (accountant_number is not null and total is not null and approved_by is not null))
);

create unique index finance_accountant_number_unique
  on public.finance_sales_invoices(lower(accountant_number)) where accountant_number is not null;
create index finance_approved_customer_date
  on public.finance_sales_invoices(party_id, issue_date desc, approved_at desc) where approved_at is not null;

alter table public.finance_sales_invoices enable row level security;
revoke all on public.finance_sales_invoices from public, anon, authenticated;
grant select on public.finance_sales_invoices to authenticated;
create policy finance_admin_read on public.finance_sales_invoices
  for select to authenticated using ((select public.section_access(null, true)));

create trigger log_finance_sales_invoice after insert or update on public.finance_sales_invoices
for each row execute function app_private.record_operation();

create view public.finance_sales_register with (security_invoker = true) as
select g.id, g.created_at, g.revision,
  case when f.approved_at is not null then f.party_id else g.party_id end as party_id,
  case when f.approved_at is not null then f.party_name else g.party_name end as party_name,
  coalesce(f.cash_customer, g.cash_customer) as cash_customer,
  g.is_return, g.original_group_id,
  case when f.approved_at is not null then f.reference else g.note end as reference,
  f.accountant_number, f.total, f.approved_at, f.version,
  coalesce(case when f.approved_at is not null then f.issue_date end, movement.first_day) as issue_date,
  f.approved_at is not null and (g.revision <> f.source_revision or g.deleted_at is not null) as source_changed,
  case when f.approved_at is not null then 'approved'
       when f.id is not null and g.revision = f.source_revision and f.total is not null then 'priced'
       else 'pending' end as status
from public.stock_entry_groups g
left join public.finance_sales_invoices f on f.id = g.id
left join lateral (
  select min(m.move_date) as first_day from public.stock_moves m where m.entry_group_id = g.id
) movement on true
where (select public.section_access(null, true))
  and g.type = 'sale'
  and (f.approved_at is not null or (g.deleted_at is null and movement.first_day is not null));

create view public.finance_customer_sales with (security_invoker = true) as
select party_id, count(*) as invoice_count,
       sum(total) filter (where not is_return) as sales,
       -sum(total) filter (where is_return) as returns,
       sum(total) as net
from public.finance_sales_register
where approved_at is not null and party_id is not null
group by party_id;

revoke all on public.finance_sales_register, public.finance_customer_sales from public, anon, authenticated;
grant select on public.finance_sales_register, public.finance_customer_sales to authenticated;

create function public.finance_invoice_lines(p_group uuid)
returns table(id uuid, item_id uuid, move_date date, quantity numeric, rolls integer,
  material text, color_code text, color_name text, unit text, image_path text, suggested_price numeric)
language sql stable security invoker set search_path = '' as $$
  select m.id, m.item_id, m.move_date, abs(m.qty_main_out + m.qty_main_in),
    abs(m.qty_rolls_out + m.qty_rolls_in), i.item_name, i.color_code, i.color_name, i.unit_type, i.image_path,
    (select (line->>'price')::numeric
       from public.finance_sales_invoices prior
       cross join lateral jsonb_array_elements(prior.lines) line
       where prior.approved_at is not null and not prior.is_return and prior.id <> g.id
         and prior.party_id = g.party_id and line->>'item_id' = m.item_id::text
         and prior.issue_date <= m.move_date
       order by (prior.id = g.original_group_id) desc nulls last, prior.issue_date desc, prior.approved_at desc, prior.id, line->>'id'
       limit 1)
  from public.stock_entry_groups g
  join public.stock_moves m on m.entry_group_id = g.id
  join public.items i on i.id = m.item_id
  where (select public.section_access(null, true)) and g.id = p_group and g.type = 'sale' and g.deleted_at is null
  order by m.move_date, m.id;
$$;

create function app_private.save_finance_sales_invoice(
  p_group uuid, p_revision bigint, p_version integer, p_number text,
  p_prices jsonb, p_discount numeric, p_approve boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare
  g public.stock_entry_groups%rowtype;
  previous public.finance_sales_invoices%rowtype;
  snapshot jsonb;
  all_priced boolean;
  gross numeric;
  invoice_date date;
  number_text text := nullif(btrim(p_number), '');
begin
  if not public.section_access(null, true) then
    raise exception 'FINANCE_FORBIDDEN' using errcode = '42501';
  end if;

  select * into g from public.stock_entry_groups where id = p_group for update;
  if not found or g.type <> 'sale' or g.deleted_at is not null or g.revision is distinct from p_revision then
    raise exception 'FINANCE_SOURCE_CHANGED';
  end if;
  select * into previous from public.finance_sales_invoices where id = p_group;
  if previous.approved_at is not null then raise exception 'FINANCE_ALREADY_APPROVED'; end if;
  if coalesce(previous.version, 0) is distinct from p_version then raise exception 'FINANCE_DRAFT_CHANGED'; end if;
  if char_length(number_text) > 60 or p_approve is null
    or jsonb_typeof(p_prices) is distinct from 'object'
    or p_discount is null or p_discount < 0 or p_discount >= 1e12 or p_discount <> round(p_discount, 2) then
    raise exception 'FINANCE_INVALID_VALUES';
  end if;
  if exists (select 1 from jsonb_each(p_prices) v
    where jsonb_typeof(v.value) not in ('number','null')
      or (jsonb_typeof(v.value) = 'number' and (v.value::text !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$'))) then
    raise exception 'FINANCE_INVALID_VALUES';
  end if;

  select jsonb_agg((to_jsonb(line) - 'suggested_price') || jsonb_build_object('price', price, 'amount',
      round(line.quantity * price, 2)) order by line.move_date, line.id),
      min(line.move_date), bool_and(price is not null),
      coalesce(sum(round(line.quantity * price, 2)), 0)
    into snapshot, invoice_date, all_priced, gross
    from public.finance_invoice_lines(p_group) line
    cross join lateral (select (p_prices->>line.id::text)::numeric as price) input;

  if snapshot is null or (select count(*) from jsonb_object_keys(p_prices)) <> jsonb_array_length(snapshot)
    or exists (select 1 from jsonb_array_elements(snapshot) line where not (p_prices ? (line->>'id')))
    or p_discount > gross then
    raise exception 'FINANCE_INVALID_VALUES';
  end if;
  if p_approve and (number_text is null or not all_priced or gross <= p_discount
    or (g.party_id is null and not g.cash_customer)) then
    raise exception 'FINANCE_INCOMPLETE';
  end if;

  insert into public.finance_sales_invoices (
    id, source_revision, version, accountant_number, issue_date, party_id, party_name,
    cash_customer, is_return, original_group_id, reference, lines, discount, total, approved_at, approved_by
  ) values (
    g.id, g.revision, p_version + 1, number_text, invoice_date, g.party_id,
    coalesce((select c.name from public.business_contacts c where c.id = g.party_id), g.party_name),
    g.cash_customer, g.is_return, g.original_group_id, g.note, snapshot, p_discount,
    case when all_priced then (gross - p_discount) * (case when g.is_return then -1 else 1 end) end,
    case when p_approve then now() end, case when p_approve then auth.uid() end
  ) on conflict (id) do update set
    source_revision = excluded.source_revision, version = excluded.version,
    accountant_number = excluded.accountant_number, issue_date = excluded.issue_date,
    party_id = excluded.party_id, party_name = excluded.party_name, cash_customer = excluded.cash_customer,
    is_return = excluded.is_return, original_group_id = excluded.original_group_id, reference = excluded.reference,
    lines = excluded.lines, discount = excluded.discount, total = excluded.total,
    approved_at = excluded.approved_at, approved_by = excluded.approved_by, updated_at = now();
end;
$$;

create function public.save_finance_sales_invoice(
  p_group uuid, p_revision bigint, p_version integer, p_number text,
  p_prices jsonb, p_discount numeric, p_approve boolean
) returns void language sql security invoker set search_path = '' as $$
  select app_private.save_finance_sales_invoice(p_group, p_revision, p_version, p_number, p_prices, p_discount, p_approve);
$$;

grant usage on schema app_private to authenticated;
revoke all on function app_private.save_finance_sales_invoice(uuid,bigint,integer,text,jsonb,numeric,boolean),
  public.save_finance_sales_invoice(uuid,bigint,integer,text,jsonb,numeric,boolean),
  public.finance_invoice_lines(uuid) from public, anon, authenticated;
grant execute on function app_private.save_finance_sales_invoice(uuid,bigint,integer,text,jsonb,numeric,boolean),
  public.save_finance_sales_invoice(uuid,bigint,integer,text,jsonb,numeric,boolean),
  public.finance_invoice_lines(uuid) to authenticated;

commit;
