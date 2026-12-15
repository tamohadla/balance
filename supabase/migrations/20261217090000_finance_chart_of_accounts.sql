-- Chart of accounts and the cash journal.
--
-- Users never write journal entries by hand. Invoices, receipts, opening
-- balances and cash entries stay the source documents, and the view
-- finance_journal derives their double-entry lines from them, the way common
-- ERPs post documents to the general ledger. Because the lines are derived,
-- they can never drift from the documents.
--
-- Invoice posting (a return posts the mirror image to "sales returns"):
--   debit  customer receivables     invoice total
--   credit sales of goods           item lines before charges and discounts
--   credit each charge type         its own sub-account (e.g. stencil fees)
--   debit  each discount type       its own sub-account (e.g. pipe discount)
--   debit  general discount         the single invoice-wide discount
--
-- Cash entries (expenses, other income, transfers between cash accounts) are
-- the documents of the daily cash journal. Like receipts they are voided,
-- never edited, and every change lands in operation_events.

create table public.finance_accounts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[0-9]{1,12}$'),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  parent_id uuid references public.finance_accounts(id),
  kind text not null check (kind in ('asset', 'liability', 'equity', 'revenue', 'expense')),
  -- Cash and bank accounts: the boxes of the daily cash journal.
  cash boolean not null default false,
  -- Group accounts only collect their sub-accounts and take no postings.
  is_group boolean not null default false,
  -- Accounts the postings rely on; they cannot be renamed away or closed.
  system_key text unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index finance_accounts_by_parent on public.finance_accounts(parent_id);

insert into public.finance_accounts (code, name, kind, is_group, system_key, created_by) values
  ('1', 'الأصول', 'asset', true, 'assets', null),
  ('2', 'الخصوم', 'liability', true, 'liabilities', null),
  ('3', 'حقوق الملكية', 'equity', true, 'equity', null),
  ('4', 'الإيرادات', 'revenue', true, 'revenue', null),
  ('5', 'المصاريف', 'expense', true, 'expenses', null);

insert into public.finance_accounts (code, name, parent_id, kind, cash, is_group, system_key, created_by)
select v.code, v.name, p.id, p.kind, v.cash, v.is_group, v.system_key, null
from (values
  ('11', 'الصناديق والبنوك', '1', true, true, 'cash_accounts'),
  ('12', 'ذمم العملاء', '1', false, false, 'receivables'),
  ('13', 'شيكات تحت التحصيل', '1', false, false, 'cheques'),
  ('21', 'ذمم الموردين', '2', false, false, 'payables'),
  ('31', 'رأس المال', '3', false, false, 'capital'),
  ('32', 'أرصدة افتتاحية', '3', false, false, 'opening_equity'),
  ('41', 'مبيعات البضائع', '4', false, false, 'sales_goods'),
  ('42', 'مرتجعات المبيعات', '4', false, false, 'sales_returns'),
  ('43', 'إضافات على الفواتير', '4', false, true, 'invoice_charges'),
  ('44', 'خصومات مسموح بها', '4', false, true, 'invoice_discounts'),
  ('45', 'إيرادات أخرى', '4', false, false, 'other_income'),
  ('51', 'مصاريف عامة', '5', false, true, 'general_expenses')
) v(code, name, parent_code, cash, is_group, system_key)
join public.finance_accounts p on p.code = v.parent_code;

insert into public.finance_accounts (code, name, parent_id, kind, cash, system_key, created_by)
select v.code, v.name, p.id, p.kind, p.cash, v.system_key, null
from (values
  ('1101', 'الصندوق الرئيسي', '11', 'cash'),
  ('1102', 'البنك', '11', 'bank'),
  ('4401', 'خصم عام على الفاتورة', '44', 'general_discount'),
  ('5101', 'نقل وشحن', '51', null),
  ('5102', 'رواتب وأجور', '51', null),
  ('5103', 'كهرباء ومياه', '51', null),
  ('5104', 'إيجار', '51', null),
  ('5199', 'مصاريف متنوعة', '51', null)
) v(code, name, parent_code, system_key)
join public.finance_accounts p on p.code = v.parent_code;

-- The next free two-digit code under a group, e.g. 4402 after 4401.
create function app_private.next_finance_account_code(p_parent uuid)
returns text language sql stable security definer set search_path = '' as $$
  select p.code || lpad((coalesce(max(substr(c.code, char_length(p.code) + 1)::int), 0) + 1)::text, 2, '0')
  from public.finance_accounts p
  left join public.finance_accounts c on c.parent_id = p.id
    and char_length(c.code) = char_length(p.code) + 2
    and substr(c.code, char_length(p.code) + 1) ~ '^[0-9]{2}$'
    and substr(c.code, char_length(p.code) + 1) <> '99'
  where p.id = p_parent
  group by p.code;
$$;

-- Every charge or discount type gets its own sub-account, so a season or a
-- year can show, say, the total pipe discount with each invoice behind it.
alter table public.finance_adjustment_types add column account_id uuid references public.finance_accounts(id);

do $$
declare
  t record;
  parent uuid;
  account uuid;
begin
  for t in select * from public.finance_adjustment_types order by created_at, name loop
    select id into parent from public.finance_accounts
      where system_key = case t.kind when 'charge' then 'invoice_charges' else 'invoice_discounts' end;
    insert into public.finance_accounts (code, name, parent_id, kind, created_by)
    values (app_private.next_finance_account_code(parent), btrim(t.name), parent, 'revenue', null)
    returning id into account;
    update public.finance_adjustment_types set account_id = account where id = t.id;
  end loop;
end;
$$;

create function app_private.finance_adjustment_type_account()
returns trigger language plpgsql security definer set search_path = '' as $$
declare parent uuid;
begin
  if tg_op = 'INSERT' and new.account_id is null then
    select id into parent from public.finance_accounts
      where system_key = case new.kind when 'charge' then 'invoice_charges' else 'invoice_discounts' end;
    insert into public.finance_accounts (code, name, parent_id, kind)
    values (app_private.next_finance_account_code(parent), btrim(new.name), parent, 'revenue')
    returning id into new.account_id;
  elsif tg_op = 'UPDATE' and new.name is distinct from old.name and new.account_id is not null then
    update public.finance_accounts set name = btrim(new.name) where id = new.account_id;
  end if;
  return new;
end;
$$;
create trigger finance_adjustment_type_account before insert or update on public.finance_adjustment_types
  for each row execute function app_private.finance_adjustment_type_account();

-- Receipts land in a cash account. Without one they follow their method:
-- cash and other into the main cash box, transfers into the bank, cheques
-- into cheques under collection.
alter table public.finance_receipts
  add column account_id uuid references public.finance_accounts(id),
  add column reviewed_at timestamptz,
  add column reviewed_by uuid;

create table public.finance_cash_entries (
  id uuid primary key,
  number bigint generated always as identity unique,
  entry_date date not null,
  kind text not null check (kind in ('expense', 'income', 'transfer')),
  -- The cash account money leaves (expense, transfer) or enters (income).
  cash_account_id uuid not null references public.finance_accounts(id),
  -- The expense or income account, or the receiving cash account of a transfer.
  account_id uuid not null references public.finance_accounts(id),
  amount numeric(16,2) not null check (amount > 0 and amount < 1e12),
  reference text check (char_length(reference) between 1 and 80),
  note text check (char_length(note) between 1 and 300),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text check (char_length(void_reason) between 1 and 200),
  reviewed_at timestamptz,
  reviewed_by uuid,
  check (cash_account_id <> account_id),
  check ((voided_at is null) = (void_reason is null) and (voided_at is null) = (voided_by is null))
);
create index finance_cash_entries_by_date on public.finance_cash_entries(entry_date desc, number desc);

alter table public.finance_accounts enable row level security;
alter table public.finance_cash_entries enable row level security;
create policy finance_accounts_read on public.finance_accounts for select to authenticated
  using ((select public.section_access('finance_invoices')) or (select public.section_access('finance_customers')));
create policy finance_cash_entries_read on public.finance_cash_entries for select to authenticated
  using ((select public.section_access('finance_invoices')) or (select public.section_access('finance_customers')));
revoke all on public.finance_accounts, public.finance_cash_entries from public, anon, authenticated;
grant select on public.finance_accounts, public.finance_cash_entries to authenticated;

create trigger log_finance_account after insert or update on public.finance_accounts
  for each row execute function app_private.record_operation();
create trigger log_finance_cash_entry after insert or update on public.finance_cash_entries
  for each row execute function app_private.record_operation();

create function app_private.require_finance_writer() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.section_access('finance_invoices', true) then
    raise exception 'FINANCE_FORBIDDEN' using errcode = '42501';
  end if;
end;
$$;

-- A sub-account under a group. Kind and the cash flag follow the group.
create function app_private.create_finance_account(p_parent uuid, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  parent public.finance_accounts%rowtype;
  account uuid;
  account_name text := btrim(p_name);
begin
  perform app_private.require_finance_writer();
  select * into parent from public.finance_accounts where id = p_parent for update;
  if not found or not parent.is_group or not parent.active
    or account_name is null or char_length(account_name) not between 1 and 80 then
    raise exception 'ACCOUNT_INVALID';
  end if;
  if exists (select 1 from public.finance_accounts where parent_id = p_parent and lower(name) = lower(account_name)) then
    raise exception 'ACCOUNT_EXISTS';
  end if;
  insert into public.finance_accounts (code, name, parent_id, kind, cash)
  values (app_private.next_finance_account_code(p_parent), account_name, p_parent, parent.kind, parent.cash)
  returning id into account;
  return account;
end;
$$;

create function app_private.update_finance_account(p_id uuid, p_name text, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  account public.finance_accounts%rowtype;
  account_name text := btrim(p_name);
begin
  perform app_private.require_finance_writer();
  select * into account from public.finance_accounts where id = p_id for update;
  if not found or account_name is null or char_length(account_name) not between 1 and 80 or p_active is null
    or (account.system_key is not null and not p_active) then
    raise exception 'ACCOUNT_INVALID';
  end if;
  if exists (select 1 from public.finance_accounts where parent_id = account.parent_id and id <> p_id
      and lower(name) = lower(account_name)) then
    raise exception 'ACCOUNT_EXISTS';
  end if;
  update public.finance_accounts set name = account_name, active = p_active where id = p_id;
  update public.finance_adjustment_types set name = account_name where account_id = p_id and name <> account_name;
end;
$$;

-- Idempotent by id, like receipts: a retried save returns the first number.
create function app_private.create_finance_cash_entry(
  p_id uuid, p_date date, p_kind text, p_cash_account uuid, p_account uuid,
  p_amount numeric, p_reference text, p_note text
) returns bigint language plpgsql security definer set search_path = '' as $$
declare
  existing public.finance_cash_entries%rowtype;
  cash public.finance_accounts%rowtype;
  other public.finance_accounts%rowtype;
  entry_number bigint;
begin
  perform app_private.require_finance_writer();
  select * into existing from public.finance_cash_entries where id = p_id;
  if found then
    if existing.amount is distinct from p_amount or existing.kind is distinct from p_kind then
      raise exception 'CASH_ENTRY_INVALID';
    end if;
    return existing.number;
  end if;
  select * into cash from public.finance_accounts where id = p_cash_account;
  select * into other from public.finance_accounts where id = p_account;
  if p_id is null or p_date is null or p_amount is null
    or p_date > (now() at time zone 'Africa/Cairo')::date
    or p_amount <= 0 or p_amount >= 1e12 or p_amount <> round(p_amount, 2)
    or cash.id is null or not cash.cash or cash.is_group or not cash.active
    or other.id is null or other.is_group or not other.active or other.id = cash.id
    or not (case p_kind
      when 'expense' then other.kind = 'expense'
      when 'income' then other.kind = 'revenue' and other.system_key is null
        and other.parent_id is distinct from (select id from public.finance_accounts where system_key = 'invoice_charges')
        and other.parent_id is distinct from (select id from public.finance_accounts where system_key = 'invoice_discounts')
      when 'transfer' then other.cash
      else false end) then
    raise exception 'CASH_ENTRY_INVALID';
  end if;
  insert into public.finance_cash_entries (id, entry_date, kind, cash_account_id, account_id, amount, reference, note)
  values (p_id, p_date, p_kind, p_cash_account, p_account, p_amount,
    nullif(btrim(p_reference), ''), nullif(btrim(p_note), ''))
  returning number into entry_number;
  return entry_number;
end;
$$;

create function app_private.void_finance_cash_entry(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare reason text := nullif(btrim(p_reason), '');
begin
  perform app_private.require_finance_writer();
  if reason is null or char_length(reason) > 200 then raise exception 'CASH_ENTRY_REASON'; end if;
  update public.finance_cash_entries set voided_at = now(), voided_by = auth.uid(), void_reason = reason
    where id = p_id and voided_at is null;
  if not found then raise exception 'CASH_ENTRY_ALREADY_VOIDED'; end if;
end;
$$;

-- A receipt from the daily journal: the usual receipt, placed in a cash account.
create function app_private.record_finance_receipt(
  p_id uuid, p_party uuid, p_date date, p_method text, p_amount numeric,
  p_account uuid, p_reference text, p_bank text, p_due_date date, p_note text
) returns bigint language plpgsql security definer set search_path = '' as $$
declare receipt_number bigint;
begin
  perform app_private.require_finance_writer();
  if p_account is not null and not exists (select 1 from public.finance_accounts
      where id = p_account and active and not is_group and (cash or system_key = 'cheques')) then
    raise exception 'RECEIPT_INVALID';
  end if;
  receipt_number := app_private.create_finance_receipt(p_id, p_party, p_date, p_method, p_amount,
    p_reference, p_bank, p_due_date, p_note);
  update public.finance_receipts set account_id = p_account
    where id = p_id and account_id is null and p_account is not null;
  return receipt_number;
end;
$$;

-- Ticking a movement as reviewed, or taking the tick back.
create function app_private.set_finance_reviewed(p_source text, p_id uuid, p_reviewed boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_finance_writer();
  if p_reviewed is null then raise exception 'REVIEW_INVALID'; end if;
  if p_source = 'receipt' then
    update public.finance_receipts set reviewed_at = case when p_reviewed then now() end,
      reviewed_by = case when p_reviewed then auth.uid() end where id = p_id;
  elsif p_source = 'cash' then
    update public.finance_cash_entries set reviewed_at = case when p_reviewed then now() end,
      reviewed_by = case when p_reviewed then auth.uid() end where id = p_id;
  else
    raise exception 'REVIEW_INVALID';
  end if;
  if not found then raise exception 'REVIEW_INVALID'; end if;
end;
$$;

create function public.create_finance_account(p_parent uuid, p_name text) returns uuid
language sql security invoker set search_path = '' as $$
  select app_private.create_finance_account(p_parent, p_name);
$$;
create function public.update_finance_account(p_id uuid, p_name text, p_active boolean) returns void
language sql security invoker set search_path = '' as $$
  select app_private.update_finance_account(p_id, p_name, p_active);
$$;
create function public.create_finance_cash_entry(
  p_id uuid, p_date date, p_kind text, p_cash_account uuid, p_account uuid,
  p_amount numeric, p_reference text default null, p_note text default null
) returns bigint language sql security invoker set search_path = '' as $$
  select app_private.create_finance_cash_entry(p_id, p_date, p_kind, p_cash_account, p_account, p_amount, p_reference, p_note);
$$;
create function public.void_finance_cash_entry(p_id uuid, p_reason text) returns void
language sql security invoker set search_path = '' as $$
  select app_private.void_finance_cash_entry(p_id, p_reason);
$$;
create function public.record_finance_receipt(
  p_id uuid, p_party uuid, p_date date, p_method text, p_amount numeric, p_account uuid default null,
  p_reference text default null, p_bank text default null, p_due_date date default null, p_note text default null
) returns bigint language sql security invoker set search_path = '' as $$
  select app_private.record_finance_receipt(p_id, p_party, p_date, p_method, p_amount, p_account, p_reference, p_bank, p_due_date, p_note);
$$;
create function public.set_finance_reviewed(p_source text, p_id uuid, p_reviewed boolean) returns void
language sql security invoker set search_path = '' as $$
  select app_private.set_finance_reviewed(p_source, p_id, p_reviewed);
$$;

revoke all on function
  app_private.next_finance_account_code(uuid), app_private.require_finance_writer(),
  app_private.create_finance_account(uuid,text), public.create_finance_account(uuid,text),
  app_private.update_finance_account(uuid,text,boolean), public.update_finance_account(uuid,text,boolean),
  app_private.create_finance_cash_entry(uuid,date,text,uuid,uuid,numeric,text,text),
  public.create_finance_cash_entry(uuid,date,text,uuid,uuid,numeric,text,text),
  app_private.void_finance_cash_entry(uuid,text), public.void_finance_cash_entry(uuid,text),
  app_private.record_finance_receipt(uuid,uuid,date,text,numeric,uuid,text,text,date,text),
  public.record_finance_receipt(uuid,uuid,date,text,numeric,uuid,text,text,date,text),
  app_private.set_finance_reviewed(text,uuid,boolean), public.set_finance_reviewed(text,uuid,boolean)
  from public, anon, authenticated;
grant execute on function
  app_private.next_finance_account_code(uuid), app_private.require_finance_writer(),
  app_private.create_finance_account(uuid,text), public.create_finance_account(uuid,text),
  app_private.update_finance_account(uuid,text,boolean), public.update_finance_account(uuid,text,boolean),
  app_private.create_finance_cash_entry(uuid,date,text,uuid,uuid,numeric,text,text),
  public.create_finance_cash_entry(uuid,date,text,uuid,uuid,numeric,text,text),
  app_private.void_finance_cash_entry(uuid,text), public.void_finance_cash_entry(uuid,text),
  app_private.record_finance_receipt(uuid,uuid,date,text,numeric,uuid,text,text,date,text),
  public.record_finance_receipt(uuid,uuid,date,text,numeric,uuid,text,text,date,text),
  app_private.set_finance_reviewed(text,uuid,boolean), public.set_finance_reviewed(text,uuid,boolean)
  to authenticated;

-- The general journal: one row per account line, debit positive. Every
-- document balances to zero across its lines.
create view public.finance_journal with (security_invoker = true) as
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
where e.voided_at is null;

revoke all on public.finance_journal from public, anon;
grant select on public.finance_journal to authenticated;

notify pgrst, 'reload schema';
