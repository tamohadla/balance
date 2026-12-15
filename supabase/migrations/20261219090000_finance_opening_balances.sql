-- Opening balances at the start date:
--   * finance_account_openings: one signed amount per account (debit
--     positive), posted against "opening balances" (32). Customers keep their
--     own opening on the customer page; receivables, payables and cheques
--     are not entered here.
--   * Opening cheques: cheques already on hand at the start. They are
--     receipts flagged is_opening, posted Dr cheques / Cr opening balances, so
--     they follow the cheques page without touching the customer's balance or
--     the period's collections. A later bounce still charges the customer.

create table public.finance_account_openings (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null unique references public.finance_accounts(id),
  as_of date not null,
  amount numeric(16,2) not null check (abs(amount) < 1e12),
  note text check (char_length(note) between 1 and 300),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

alter table public.finance_account_openings enable row level security;
create policy finance_account_openings_read on public.finance_account_openings for select to authenticated
  using ((select public.section_access('finance_invoices')) or (select public.section_access('finance_customers')));
revoke all on public.finance_account_openings from public, anon, authenticated;
grant select on public.finance_account_openings to authenticated;
create trigger log_finance_account_opening after insert or update on public.finance_account_openings
  for each row execute function app_private.record_operation();

alter table public.finance_receipts add column is_opening boolean not null default false;

-- Opening cheques are not collections, so they pay no season.
create function app_private.finance_allocation_not_opening()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.finance_receipts where id = new.receipt_id and is_opening) then
    raise exception 'ALLOCATION_INVALID';
  end if;
  return new;
end;
$$;
create trigger finance_allocation_not_opening before insert or update on public.finance_receipt_allocations
  for each row execute function app_private.finance_allocation_not_opening();

-- Every row replaces the account's opening; an amount of 0 clears it.
create function app_private.set_finance_account_openings(p_as_of date, p_rows jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_finance_writer();
  if p_as_of is null or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 500 then
    raise exception 'OPENING_INVALID';
  end if;
  if exists (select 1 from jsonb_array_elements(p_rows) a
    where jsonb_typeof(a) <> 'object' or jsonb_typeof(a->'amount') is distinct from 'number'
      or (a->'amount')::text !~ '^-?[0-9]{1,10}(\.[0-9]{1,2})?$'
      or jsonb_typeof(a->'account') is distinct from 'string'
      or (a->>'account') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    or (select count(distinct a->>'account') from jsonb_array_elements(p_rows) a) <> jsonb_array_length(p_rows)
    or exists (select 1 from jsonb_array_elements(p_rows) a
      left join public.finance_accounts f on f.id = (a->>'account')::uuid
      where f.id is null or f.is_group
        or f.system_key in ('receivables', 'payables', 'cheques', 'opening_equity')) then
    raise exception 'OPENING_INVALID';
  end if;
  insert into public.finance_account_openings (account_id, as_of, amount)
  select (a->>'account')::uuid, p_as_of, (a->>'amount')::numeric from jsonb_array_elements(p_rows) a
  on conflict (account_id) do update set as_of = excluded.as_of, amount = excluded.amount,
    updated_at = now(), updated_by = auth.uid()
    where finance_account_openings.amount is distinct from excluded.amount
      or finance_account_openings.as_of is distinct from excluded.as_of;
  -- One start date for every opening.
  update public.finance_account_openings set as_of = p_as_of, updated_at = now(), updated_by = auth.uid()
    where as_of <> p_as_of;
end;
$$;

create function app_private.create_finance_opening_cheque(
  p_id uuid, p_party uuid, p_date date, p_amount numeric,
  p_reference text, p_bank text, p_due_date date, p_note text
) returns bigint language plpgsql security definer set search_path = '' as $$
declare existing public.finance_receipts%rowtype; receipt_number bigint;
begin
  perform app_private.require_finance_writer();
  select * into existing from public.finance_receipts where id = p_id;
  if found then
    if existing.is_opening and existing.amount = p_amount and existing.party_id = p_party then
      return existing.number;
    end if;
    raise exception 'RECEIPT_INVALID';
  end if;
  if p_date is null or p_date > (now() at time zone 'Africa/Cairo')::date
    or p_amount is null or p_amount <= 0 or p_amount >= 1e12 or p_amount <> round(p_amount, 2)
    or not exists (select 1 from public.business_contacts where id = p_party and kind = 'customers') then
    raise exception 'RECEIPT_INVALID';
  end if;
  insert into public.finance_receipts (id, party_id, receipt_date, method, amount, reference, bank,
    due_date, note, is_opening)
  values (p_id, p_party, p_date, 'cheque', p_amount, nullif(btrim(p_reference), ''),
    nullif(btrim(p_bank), ''), p_due_date, nullif(btrim(p_note), ''), true)
  returning number into receipt_number;
  return receipt_number;
end;
$$;

create function public.set_finance_account_openings(p_as_of date, p_rows jsonb) returns void
language sql security invoker set search_path = '' as $$
  select app_private.set_finance_account_openings(p_as_of, p_rows);
$$;
create function public.create_finance_opening_cheque(
  p_id uuid, p_party uuid, p_date date, p_amount numeric, p_reference text default null,
  p_bank text default null, p_due_date date default null, p_note text default null
) returns bigint language sql security invoker set search_path = '' as $$
  select app_private.create_finance_opening_cheque(p_id, p_party, p_date, p_amount, p_reference, p_bank, p_due_date, p_note);
$$;

revoke all on function
  app_private.finance_allocation_not_opening(),
  app_private.set_finance_account_openings(date,jsonb), public.set_finance_account_openings(date,jsonb),
  app_private.create_finance_opening_cheque(uuid,uuid,date,numeric,text,text,date,text),
  public.create_finance_opening_cheque(uuid,uuid,date,numeric,text,text,date,text)
  from public, anon, authenticated;
grant execute on function
  app_private.set_finance_account_openings(date,jsonb), public.set_finance_account_openings(date,jsonb),
  app_private.create_finance_opening_cheque(uuid,uuid,date,numeric,text,text,date,text),
  public.create_finance_opening_cheque(uuid,uuid,date,numeric,text,text,date,text)
  to authenticated;

-- Opening cheques stay off the customer statement until one bounces.
create or replace view public.finance_customer_ledger with (security_invoker = true) as
select o.party_id, o.as_of as entry_date, 'opening'::text as kind, o.id as source_id,
  null::text as number, o.note as description, o.amount, null::text as method, null::timestamptz as voided_at,
  o.updated_at as recorded_at
from public.finance_opening_balances o
union all
select f.party_id, f.issue_date, case when f.is_return then 'return' else 'invoice' end, f.id,
  f.accountant_number, f.reference, f.total, null, null, f.approved_at
from public.finance_sales_invoices f
where f.approved_at is not null and f.party_id is not null
union all
select r.party_id, r.receipt_date, 'receipt', r.id, r.number::text,
  coalesce(r.void_reason, r.note), case when r.voided_at is null then -r.amount else 0 end,
  r.method, r.voided_at, r.created_at
from public.finance_receipts r
where not r.is_opening
union all
select r.party_id, e.event_date, 'bounce', r.id, r.number::text,
  coalesce(e.note, r.reference), r.amount, r.method, null, e.created_at
from public.finance_cheque_events e
join public.finance_receipts r on r.id = e.receipt_id
where e.kind = 'bounce' and e.voided_at is null;


create or replace view public.finance_cheques with (security_invoker = true) as
select r.id, r.number, r.party_id, r.receipt_date, r.amount, r.reference, r.bank, r.due_date, r.note,
  r.voided_at,
  coalesce(r.account_id, (select id from public.finance_accounts where system_key = 'cheques')) as holding_account_id,
  coalesce(last.kind, 'portfolio') as status,
  last.event_date as status_date,
  last.account_id as status_account_id,
  last.party_id as status_party_id,
  coalesce(counts.events, 0) as event_count,
  r.is_opening
from public.finance_receipts r
left join lateral (
  select e.kind, e.event_date, e.account_id, e.party_id from public.finance_cheque_events e
  where e.receipt_id = r.id and e.voided_at is null
  order by e.seq desc limit 1
) last on true
left join lateral (
  select count(*) as events from public.finance_cheque_events e
  where e.receipt_id = r.id and e.voided_at is null
) counts on true
where r.method = 'cheque';


create or replace view public.finance_journal with (security_invoker = true) as
with acct as (
  select
    (select id from public.finance_accounts where system_key = 'receivables') as receivables,
    (select id from public.finance_accounts where system_key = 'opening_equity') as opening_equity,
    (select id from public.finance_accounts where system_key = 'sales_goods') as sales_goods,
    (select id from public.finance_accounts where system_key = 'sales_returns') as sales_returns,
    (select id from public.finance_accounts where system_key = 'general_discount') as general_discount,
    (select id from public.finance_accounts where system_key = 'invoice_charges') as invoice_charges,
    (select id from public.finance_accounts where system_key = 'invoice_discounts') as invoice_discounts,
    (select id from public.finance_accounts where system_key = 'cash') as cash,
    (select id from public.finance_accounts where system_key = 'bank') as bank,
    (select id from public.finance_accounts where system_key = 'cheques') as cheques
),
invoices as (
  select f.*, case when f.is_return then -1 else 1 end as sign,
    (select coalesce(sum((line->>'amount')::numeric), 0) from jsonb_array_elements(f.lines) line) as gross
  from public.finance_sales_invoices f
  where f.approved_at is not null and f.total is not null
)
select o.as_of as entry_date, 'opening'::text as source, o.id as source_id, null::text as number,
  o.party_id, o.note as description, l.account_id, l.amount
from public.finance_opening_balances o cross join acct
cross join lateral (values (acct.receivables, o.amount), (acct.opening_equity, -o.amount)) l(account_id, amount)
union all
select i.issue_date, case when i.is_return then 'return' else 'invoice' end, i.id, i.accountant_number,
  i.party_id, i.reference, l.account_id, l.amount
from invoices i cross join acct
cross join lateral (
  select acct.receivables, i.total
  union all select case when i.is_return then acct.sales_returns else acct.sales_goods end, -i.sign * i.gross
  union all select acct.general_discount, i.sign * i.discount where i.discount <> 0
  union all
  select coalesce(t.account_id, case a->>'kind' when 'charge' then acct.invoice_charges else acct.invoice_discounts end),
    i.sign * case a->>'kind' when 'charge' then -1 else 1 end * (a->>'amount')::numeric
  from jsonb_array_elements(i.adjustments) a
  left join public.finance_adjustment_types t on t.id = (a->>'type')::uuid
) l(account_id, amount)
union all
select r.receipt_date, 'receipt', r.id, r.number::text, r.party_id, r.note, l.account_id, l.amount
from public.finance_receipts r cross join acct
cross join lateral (values
  (coalesce(r.account_id, case r.method when 'transfer' then acct.bank when 'cheque' then acct.cheques else acct.cash end), r.amount),
  (case when r.is_opening then acct.opening_equity else acct.receivables end, -r.amount)
) l(account_id, amount)
where r.voided_at is null
union all
select e.entry_date, e.kind, e.id, e.number::text, null::uuid, e.note, l.account_id, l.amount
from public.finance_cash_entries e
cross join lateral (values
  (e.cash_account_id, case when e.kind = 'income' then e.amount else -e.amount end),
  (e.account_id, case when e.kind = 'income' then -e.amount else e.amount end)
) l(account_id, amount)
where e.voided_at is null
union all
select e.event_date, 'cheque_' || e.kind, e.id, r.number::text, l.party_id, coalesce(e.note, r.reference),
  l.account_id, l.amount
from public.finance_cheque_events e
join public.finance_receipts r on r.id = e.receipt_id
cross join lateral (values
  (e.debit_account_id, coalesce(e.debit_party_id, r.party_id), r.amount),
  (e.credit_account_id, coalesce(e.credit_party_id, r.party_id), -r.amount)
) l(account_id, party_id, amount)
where e.voided_at is null and e.debit_account_id is not null
union all
select o.as_of, 'account_opening', o.id, null::text, null::uuid, o.note, l.account_id, l.amount
from public.finance_account_openings o cross join acct
cross join lateral (values (o.account_id, o.amount), (acct.opening_equity, -o.amount)) l(account_id, amount)
where o.amount <> 0;

notify pgrst, 'reload schema';
