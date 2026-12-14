-- Customer account, phase 1: receipt vouchers, opening balances and a
-- customer ledger (statement of account), modelled on the "receive payment"
-- and "customer statement" features of common accounting systems:
--   * a receipt is never edited or deleted, only voided with a reason, so the
--     statement keeps a full trail; every change is in operation_events;
--   * the balance counts approved invoices only; drafts stay an estimate;
--   * positive amounts are owed by the customer (debit), negative ones are
--     credits to the customer.

create table public.finance_receipts (
  id uuid primary key,
  number bigint generated always as identity unique,
  party_id uuid not null references public.business_contacts(id) on delete restrict,
  receipt_date date not null,
  method text not null check (method in ('cash', 'transfer', 'cheque', 'other')),
  amount numeric(16,2) not null check (amount > 0 and amount < 1e12),
  reference text check (char_length(reference) between 1 and 80),
  bank text check (char_length(bank) between 1 and 80),
  due_date date,
  note text check (char_length(note) between 1 and 300),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text check (char_length(void_reason) between 1 and 200),
  check (method = 'cheque' or due_date is null),
  check ((voided_at is null) = (void_reason is null) and (voided_at is null) = (voided_by is null))
);
create index finance_receipts_by_party on public.finance_receipts(party_id, receipt_date desc, number desc);

create table public.finance_opening_balances (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null unique references public.business_contacts(id) on delete restrict,
  as_of date not null,
  amount numeric(16,2) not null check (amount <> 0 and abs(amount) < 1e12),
  note text check (char_length(note) between 1 and 300),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

alter table public.finance_receipts enable row level security;
alter table public.finance_opening_balances enable row level security;
create policy finance_receipts_read on public.finance_receipts for select to authenticated
  using ((select public.section_access('finance_invoices')) or (select public.section_access('finance_customers')));
create policy finance_opening_balances_read on public.finance_opening_balances for select to authenticated
  using ((select public.section_access('finance_invoices')) or (select public.section_access('finance_customers')));
revoke all on public.finance_receipts, public.finance_opening_balances from public, anon, authenticated;
grant select on public.finance_receipts, public.finance_opening_balances to authenticated;

create trigger log_finance_receipt after insert or update or delete on public.finance_receipts
  for each row execute function app_private.record_operation();
create trigger log_finance_opening_balance after insert or update or delete on public.finance_opening_balances
  for each row execute function app_private.record_operation();

-- Writes go through these functions only. Retrying the same receipt id returns
-- the first result, so a double click or a lost response never records twice.
create function app_private.create_finance_receipt(
  p_id uuid, p_party uuid, p_date date, p_method text, p_amount numeric,
  p_reference text, p_bank text, p_due_date date, p_note text
) returns bigint language plpgsql security definer set search_path = '' as $$
declare
  existing public.finance_receipts%rowtype;
  receipt_number bigint;
begin
  if not public.section_access('finance_invoices', true) then
    raise exception 'FINANCE_FORBIDDEN' using errcode = '42501';
  end if;
  select * into existing from public.finance_receipts where id = p_id;
  if found then
    if existing.party_id is distinct from p_party or existing.amount is distinct from p_amount then
      raise exception 'RECEIPT_INVALID';
    end if;
    return existing.number;
  end if;
  if p_id is null or p_date is null or p_method is null or p_amount is null
    or p_date > (now() at time zone 'Africa/Cairo')::date
    or p_amount <= 0 or p_amount >= 1e12 or p_amount <> round(p_amount, 2)
    or (p_method <> 'cheque' and p_due_date is not null)
    or not exists (select 1 from public.business_contacts c where c.id = p_party and c.kind = 'customers') then
    raise exception 'RECEIPT_INVALID';
  end if;
  insert into public.finance_receipts (id, party_id, receipt_date, method, amount, reference, bank, due_date, note)
  values (p_id, p_party, p_date, p_method, p_amount, nullif(btrim(p_reference), ''),
    nullif(btrim(p_bank), ''), p_due_date, nullif(btrim(p_note), ''))
  returning number into receipt_number;
  return receipt_number;
end;
$$;

create function app_private.void_finance_receipt(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare reason text := nullif(btrim(p_reason), '');
begin
  if not public.section_access('finance_invoices', true) then
    raise exception 'FINANCE_FORBIDDEN' using errcode = '42501';
  end if;
  if reason is null or char_length(reason) > 200 then raise exception 'RECEIPT_REASON'; end if;
  update public.finance_receipts set voided_at = now(), voided_by = auth.uid(), void_reason = reason
    where id = p_id and voided_at is null;
  if not found then raise exception 'RECEIPT_ALREADY_VOIDED'; end if;
end;
$$;

-- Amount 0 removes the opening balance.
create function app_private.set_finance_opening_balance(p_party uuid, p_as_of date, p_amount numeric, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.section_access('finance_invoices', true) then
    raise exception 'FINANCE_FORBIDDEN' using errcode = '42501';
  end if;
  if p_amount is null or abs(p_amount) >= 1e12 or p_amount <> round(p_amount, 2)
    or (p_amount <> 0 and p_as_of is null)
    or not exists (select 1 from public.business_contacts c where c.id = p_party and c.kind = 'customers') then
    raise exception 'OPENING_INVALID';
  end if;
  if p_amount = 0 then
    delete from public.finance_opening_balances where party_id = p_party;
    return;
  end if;
  insert into public.finance_opening_balances (party_id, as_of, amount, note)
  values (p_party, p_as_of, p_amount, nullif(btrim(p_note), ''))
  on conflict (party_id) do update set as_of = excluded.as_of, amount = excluded.amount,
    note = excluded.note, updated_at = now(), updated_by = auth.uid();
end;
$$;

create function public.create_finance_receipt(
  p_id uuid, p_party uuid, p_date date, p_method text, p_amount numeric,
  p_reference text default null, p_bank text default null, p_due_date date default null, p_note text default null
) returns bigint language sql security invoker set search_path = '' as $$
  select app_private.create_finance_receipt(p_id, p_party, p_date, p_method, p_amount, p_reference, p_bank, p_due_date, p_note);
$$;
create function public.void_finance_receipt(p_id uuid, p_reason text) returns void
language sql security invoker set search_path = '' as $$
  select app_private.void_finance_receipt(p_id, p_reason);
$$;
create function public.set_finance_opening_balance(p_party uuid, p_as_of date, p_amount numeric, p_note text default null)
returns void language sql security invoker set search_path = '' as $$
  select app_private.set_finance_opening_balance(p_party, p_as_of, p_amount, p_note);
$$;

revoke all on function
  app_private.create_finance_receipt(uuid,uuid,date,text,numeric,text,text,date,text),
  public.create_finance_receipt(uuid,uuid,date,text,numeric,text,text,date,text),
  app_private.void_finance_receipt(uuid,text), public.void_finance_receipt(uuid,text),
  app_private.set_finance_opening_balance(uuid,date,numeric,text), public.set_finance_opening_balance(uuid,date,numeric,text)
  from public, anon, authenticated;
grant execute on function
  app_private.create_finance_receipt(uuid,uuid,date,text,numeric,text,text,date,text),
  public.create_finance_receipt(uuid,uuid,date,text,numeric,text,text,date,text),
  app_private.void_finance_receipt(uuid,text), public.void_finance_receipt(uuid,text),
  app_private.set_finance_opening_balance(uuid,date,numeric,text), public.set_finance_opening_balance(uuid,date,numeric,text)
  to authenticated;

-- One row per posted entry. Voided receipts stay visible with amount 0 so the
-- statement explains them; approved returns carry their negative total.
create view public.finance_customer_ledger with (security_invoker = true) as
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
from public.finance_receipts r;

create view public.finance_customer_balances with (security_invoker = true) as
select party_id,
  coalesce(sum(amount) filter (where kind = 'opening'), 0) as opening,
  coalesce(sum(amount) filter (where kind in ('invoice', 'return')), 0) as invoiced,
  coalesce(-sum(amount) filter (where kind = 'receipt'), 0) as received,
  sum(amount) as balance,
  max(entry_date) filter (where kind = 'receipt' and voided_at is null) as last_receipt
from public.finance_customer_ledger
group by party_id;

revoke all on public.finance_customer_ledger, public.finance_customer_balances from public, anon;
grant select on public.finance_customer_ledger, public.finance_customer_balances to authenticated;

notify pgrst, 'reload schema';
