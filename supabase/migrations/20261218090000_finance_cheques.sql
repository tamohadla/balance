-- Cheque lifecycle. A cheque is a receipt with method 'cheque'; what happens
-- to it afterwards is a chain of events, the newest live one being its status:
--   * in the portfolio (no event yet): the cheque sits in its holding
--     account, "cheques under collection" unless the receipt chose another;
--   * deposit: handed to a bank for collection, no posting;
--   * collect: the money arrived, Dr the bank or cash box / Cr holding;
--   * endorse: passed to a supplier, Dr payables (supplier) / Cr holding;
--   * bounce: returned unpaid, Dr receivables (customer) / Cr holding, or
--     Cr payables of the supplier when an endorsed cheque comes back;
--   * returned: a bounced cheque handed back to the customer, no posting.
-- A bounced cheque goes back on the customer's statement and its season
-- allocations stop counting as paid, so the debt returns to the same open
-- season, or to the general balance when that season is already closed.
-- Only the newest event can be undone, and a cheque with events cannot be
-- voided until they are undone.

create table public.finance_cheque_events (
  id uuid primary key,
  seq bigint generated always as identity unique,
  receipt_id uuid not null references public.finance_receipts(id) on delete restrict,
  event_date date not null,
  kind text not null check (kind in ('deposit', 'collect', 'endorse', 'bounce', 'returned')),
  -- The bank of a deposit, or the cash account that received a collection.
  account_id uuid references public.finance_accounts(id),
  -- The supplier the cheque was endorsed to.
  party_id uuid references public.business_contacts(id) on delete restrict,
  -- The posting, worked out when the event is recorded.
  debit_account_id uuid references public.finance_accounts(id),
  debit_party_id uuid references public.business_contacts(id) on delete restrict,
  credit_account_id uuid references public.finance_accounts(id),
  credit_party_id uuid references public.business_contacts(id) on delete restrict,
  note text check (char_length(note) between 1 and 300),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  voided_at timestamptz,
  voided_by uuid,
  check ((debit_account_id is null) = (credit_account_id is null)),
  check ((voided_at is null) = (voided_by is null))
);
create index finance_cheque_events_by_receipt on public.finance_cheque_events(receipt_id, seq desc);

alter table public.finance_cheque_events enable row level security;
create policy finance_cheque_events_read on public.finance_cheque_events for select to authenticated
  using ((select public.section_access('finance_invoices')) or (select public.section_access('finance_customers')));
revoke all on public.finance_cheque_events from public, anon, authenticated;
grant select on public.finance_cheque_events to authenticated;

create trigger log_finance_cheque_event after insert or update on public.finance_cheque_events
  for each row execute function app_private.record_operation();

-- Every cheque with its current status.
create view public.finance_cheques with (security_invoker = true) as
select r.id, r.number, r.party_id, r.receipt_date, r.amount, r.reference, r.bank, r.due_date, r.note,
  r.voided_at,
  coalesce(r.account_id, (select id from public.finance_accounts where system_key = 'cheques')) as holding_account_id,
  coalesce(last.kind, 'portfolio') as status,
  last.event_date as status_date,
  last.account_id as status_account_id,
  last.party_id as status_party_id,
  coalesce(counts.events, 0) as event_count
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

revoke all on public.finance_cheques from public, anon;
grant select on public.finance_cheques to authenticated;

create function app_private.record_finance_cheque_event(
  p_id uuid, p_receipt uuid, p_kind text, p_date date, p_account uuid, p_party uuid, p_note text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  cheque public.finance_receipts%rowtype;
  previous public.finance_cheque_events%rowtype;
  status text;
  holding uuid;
  debit uuid; debit_party uuid; credit uuid; credit_party uuid;
  event_note text := nullif(btrim(p_note), '');
begin
  perform app_private.require_finance_writer();
  if exists (select 1 from public.finance_cheque_events where id = p_id) then
    if exists (select 1 from public.finance_cheque_events where id = p_id and receipt_id = p_receipt and kind = p_kind) then
      return;
    end if;
    raise exception 'CHEQUE_EVENT_INVALID';
  end if;
  select * into cheque from public.finance_receipts where id = p_receipt for update;
  if not found or cheque.method <> 'cheque' or cheque.voided_at is not null then
    raise exception 'CHEQUE_INVALID';
  end if;
  select * into previous from public.finance_cheque_events
    where receipt_id = p_receipt and voided_at is null order by seq desc limit 1;
  status := coalesce(previous.kind, 'portfolio');
  if p_date is null or p_date < cheque.receipt_date or p_date < previous.event_date
    or char_length(event_note) > 300 then
    raise exception 'CHEQUE_EVENT_INVALID';
  end if;
  if not (
    (p_kind in ('deposit', 'endorse') and status = 'portfolio')
    or (p_kind = 'collect' and status in ('portfolio', 'deposit'))
    or (p_kind = 'bounce' and status in ('portfolio', 'deposit', 'endorse'))
    or (p_kind = 'returned' and status = 'bounce')
  ) then
    raise exception 'CHEQUE_STATUS';
  end if;
  holding := coalesce(cheque.account_id, (select id from public.finance_accounts where system_key = 'cheques'));

  if p_kind in ('deposit', 'collect') then
    if p_account is null and p_kind = 'collect' then p_account := previous.account_id; end if;
    if p_account is null or not exists (select 1 from public.finance_accounts
        where id = p_account and active and not is_group and cash) then
      raise exception 'CHEQUE_EVENT_INVALID';
    end if;
  else
    p_account := null;
  end if;
  if p_kind = 'endorse' then
    if p_party is null or not exists (select 1 from public.business_contacts where id = p_party and kind = 'suppliers') then
      raise exception 'CHEQUE_EVENT_INVALID';
    end if;
  else
    p_party := null;
  end if;

  if p_kind = 'collect' then
    debit := p_account; credit := holding;
  elsif p_kind = 'endorse' then
    debit := (select id from public.finance_accounts where system_key = 'payables');
    debit_party := p_party; credit := holding;
  elsif p_kind = 'bounce' then
    debit := (select id from public.finance_accounts where system_key = 'receivables');
    debit_party := cheque.party_id;
    if status = 'endorse' then
      credit := (select id from public.finance_accounts where system_key = 'payables');
      credit_party := previous.party_id;
    else
      credit := holding;
    end if;
  end if;

  insert into public.finance_cheque_events (id, receipt_id, event_date, kind, account_id, party_id,
    debit_account_id, debit_party_id, credit_account_id, credit_party_id, note)
  values (p_id, p_receipt, p_date, p_kind, p_account, p_party, debit, debit_party, credit, credit_party, event_note);
end;
$$;

-- Undo the newest live event of a cheque.
create function app_private.undo_finance_cheque_event(p_receipt uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare event uuid;
begin
  perform app_private.require_finance_writer();
  perform 1 from public.finance_receipts where id = p_receipt and method = 'cheque' for update;
  if not found then raise exception 'CHEQUE_INVALID'; end if;
  select id into event from public.finance_cheque_events
    where receipt_id = p_receipt and voided_at is null order by seq desc limit 1;
  if event is null then raise exception 'CHEQUE_NO_EVENTS'; end if;
  update public.finance_cheque_events set voided_at = now(), voided_by = auth.uid() where id = event;
end;
$$;

create function public.record_finance_cheque_event(
  p_id uuid, p_receipt uuid, p_kind text, p_date date, p_account uuid default null,
  p_party uuid default null, p_note text default null
) returns void language sql security invoker set search_path = '' as $$
  select app_private.record_finance_cheque_event(p_id, p_receipt, p_kind, p_date, p_account, p_party, p_note);
$$;
create function public.undo_finance_cheque_event(p_receipt uuid) returns void
language sql security invoker set search_path = '' as $$
  select app_private.undo_finance_cheque_event(p_receipt);
$$;

revoke all on function
  app_private.record_finance_cheque_event(uuid,uuid,text,date,uuid,uuid,text),
  public.record_finance_cheque_event(uuid,uuid,text,date,uuid,uuid,text),
  app_private.undo_finance_cheque_event(uuid), public.undo_finance_cheque_event(uuid)
  from public, anon, authenticated;
grant execute on function
  app_private.record_finance_cheque_event(uuid,uuid,text,date,uuid,uuid,text),
  public.record_finance_cheque_event(uuid,uuid,text,date,uuid,uuid,text),
  app_private.undo_finance_cheque_event(uuid), public.undo_finance_cheque_event(uuid)
  to authenticated;

-- A cheque that moved on cannot be voided until its events are undone.
create or replace function app_private.void_finance_receipt(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare reason text := nullif(btrim(p_reason), '');
begin
  if not public.section_access('finance_invoices', true) then
    raise exception 'FINANCE_FORBIDDEN' using errcode = '42501';
  end if;
  if reason is null or char_length(reason) > 200 then raise exception 'RECEIPT_REASON'; end if;
  if exists (select 1 from public.finance_cheque_events where receipt_id = p_id and voided_at is null) then
    raise exception 'CHEQUE_HAS_EVENTS';
  end if;
  update public.finance_receipts set voided_at = now(), voided_by = auth.uid(), void_reason = reason
    where id = p_id and voided_at is null;
  if not found then raise exception 'RECEIPT_ALREADY_VOIDED'; end if;
end;
$$;

-- The customer statement gains a row for each bounced cheque.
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
union all
select r.party_id, e.event_date, 'bounce', r.id, r.number::text,
  coalesce(e.note, r.reference), r.amount, r.method, null, e.created_at
from public.finance_cheque_events e
join public.finance_receipts r on r.id = e.receipt_id
where e.kind = 'bounce' and e.voided_at is null;

create or replace view public.finance_customer_balances with (security_invoker = true) as
select party_id,
  coalesce(sum(amount) filter (where kind = 'opening'), 0) as opening,
  coalesce(sum(amount) filter (where kind in ('invoice', 'return')), 0) as invoiced,
  coalesce(-sum(amount) filter (where kind in ('receipt', 'bounce')), 0) as received,
  sum(amount) as balance,
  max(entry_date) filter (where kind = 'receipt' and voided_at is null) as last_receipt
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
  coalesce(carried.amount, 0) + coalesce(invoiced.sales, 0) + coalesce(invoiced.returns, 0) - coalesce(paid.amount, 0) as balance,
  coalesce(invoiced.invoice_count, 0) as invoice_count,
  coalesce(invoiced.draft_count, 0) as draft_count,
  coalesce(invoiced.estimate, 0) as estimate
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

-- The general journal gains the postings of cheque events.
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
  (acct.receivables, -r.amount)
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
where e.voided_at is null and e.debit_account_id is not null;

notify pgrst, 'reload schema';
