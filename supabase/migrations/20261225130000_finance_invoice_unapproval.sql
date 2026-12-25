-- Administrators may take back the financial approval of a sales invoice
-- during the trial period, correct it as a pricing draft and approve it again.
--
-- What approval drives, and why taking it back is safe here:
--   * The general journal (finance_journal), the customer ledger and balances,
--     season figures and the finance reports are views derived from
--     finance_sales_invoices WHERE approved_at IS NOT NULL. Clearing the approval
--     therefore withdraws the invoice from all of them at once, in the same
--     transaction, the way a reversing entry would; nothing is posted twice
--     after re-approval because one invoice is one row.
--   * Inventory, quantity review, receipts and their allocations, cheques,
--     returns and the accountant number are separate records and are not
--     touched. Prices, charges, discounts and the number stay in the row, now a
--     draft of the same source revision, so the pricing form opens with them.
--   * The history keeps both sides: operation_events logs the row before and
--     after, and finance_invoice_approval_events records the reason, the
--     approved snapshot and, on re-approval, the new total.
--
-- Refused, with a reason, until a correct treatment is decided:
--   * the invoice's season is closed (its figures were settled and carried);
--   * the sales group changed or was deleted after approval, or a delivery waits
--     for repricing (that has its own repricing path);
--   * the invoice is archived (restore it first).
--
-- The permission can be switched off after the trial without code changes:
--   update public.finance_settings set enabled = false where key = 'invoice_unapproval';

create table public.finance_settings (
  key text primary key check (key in ('invoice_unapproval')),
  enabled boolean not null,
  note text,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
insert into public.finance_settings (key, enabled, note, updated_by)
values ('invoice_unapproval', true, 'فك الاعتماد المالي للمدير خلال فترة التشغيل التجريبي', null);
alter table public.finance_settings enable row level security;
create policy finance_settings_read on public.finance_settings for select to authenticated
  using ((select public.section_access('finance_invoices')));
revoke all on public.finance_settings from public, anon, authenticated;
grant select on public.finance_settings to authenticated;

-- Append-only: one row per unapproval and per approval that follows one.
create table public.finance_invoice_approval_events (
  id bigint generated always as identity primary key,
  invoice_id uuid not null references public.finance_sales_invoices(id) on delete restrict,
  accountant_number text,
  action text not null check (action in ('unapprove', 'reapprove')),
  unapproval_id bigint references public.finance_invoice_approval_events(id),
  actor_id uuid not null,
  actor_name text,
  created_at timestamptz not null default clock_timestamp(),
  reason text check (char_length(reason) between 3 and 300),
  previous_state text not null,
  new_state text not null,
  total_before numeric(16,2),
  total_after numeric(16,2),
  version_before integer not null,
  version_after integer not null,
  -- The whole financial invoice row before the change (unapprove) or after it (reapprove).
  snapshot jsonb not null,
  check ((action = 'unapprove') = (reason is not null)),
  check ((action = 'reapprove') = (unapproval_id is not null))
);
create index finance_invoice_approval_events_invoice
  on public.finance_invoice_approval_events(invoice_id, id desc);
create unique index finance_invoice_reapproval_once
  on public.finance_invoice_approval_events(unapproval_id) where unapproval_id is not null;
alter table public.finance_invoice_approval_events enable row level security;
create policy finance_approval_events_read on public.finance_invoice_approval_events
  for select to authenticated using ((select public.section_access('finance_invoices')));
revoke all on public.finance_invoice_approval_events from public, anon, authenticated;
grant select on public.finance_invoice_approval_events to authenticated;

create function app_private.finance_approval_events_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'FINANCE_AUDIT_IMMUTABLE' using errcode = '55000';
end;
$$;
revoke all on function app_private.finance_approval_events_immutable() from public, anon, authenticated;
create trigger finance_approval_events_immutable before update or delete
  on public.finance_invoice_approval_events
  for each row execute function app_private.finance_approval_events_immutable();

create function app_private.unapprove_finance_sales_invoice(p_invoice uuid, p_version integer, p_reason text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  g public.stock_entry_groups%rowtype;
  f public.finance_sales_invoices%rowtype;
  reason text := nullif(btrim(p_reason), '');
  season uuid;
  next_version integer;
begin
  -- Administrators only: assistants never pass section_access(null, true).
  if not coalesce(public.section_access(null, true), false) then
    raise exception 'FINANCE_UNAPPROVE_FORBIDDEN' using errcode = '42501';
  end if;
  if not coalesce((select enabled from public.finance_settings where key = 'invoice_unapproval'), false) then
    raise exception 'FINANCE_UNAPPROVE_DISABLED';
  end if;
  if reason is null or char_length(reason) not between 3 and 300 then
    raise exception 'FINANCE_UNAPPROVE_REASON';
  end if;

  -- Same lock order as saving and approving: the sales group, then the invoice.
  select * into g from public.stock_entry_groups where id = p_invoice for update;
  select * into f from public.finance_sales_invoices where id = p_invoice for update;
  if not found or f.approved_at is null then raise exception 'FINANCE_NOT_APPROVED'; end if;
  if f.version is distinct from p_version then raise exception 'FINANCE_DRAFT_CHANGED'; end if;
  perform app_private.archive_assert_editable(p_invoice);
  if g.id is null or g.deleted_at is not null or g.revision is distinct from f.source_revision then
    raise exception 'FINANCE_UNAPPROVE_SOURCE_CHANGED';
  end if;
  if exists (select from app_private.invoice_deliveries d where d.invoice = p_invoice and d.revision > f.source_revision) then
    raise exception 'FINANCE_UNAPPROVE_REPRICE';
  end if;

  -- Serialize with season closing and moves, then refuse a settled season.
  if f.party_id is not null then
    perform 1 from public.finance_customer_seasons where party_id = f.party_id order by id for update;
  end if;
  select m.season_id into season from public.finance_invoice_season_map m where m.invoice_id = p_invoice;
  if exists (select from public.finance_customer_seasons s
      where s.closed_at is not null and (s.id = season
        or s.id = (select manual.season_id from public.finance_invoice_seasons manual where manual.invoice_id = p_invoice)))
  then
    raise exception 'FINANCE_UNAPPROVE_SEASON_CLOSED';
  end if;

  next_version := f.version + 1;
  update public.finance_sales_invoices
    set approved_at = null, approved_by = null, version = next_version, updated_at = now()
    where id = p_invoice;

  insert into public.finance_invoice_approval_events (invoice_id, accountant_number, action, actor_id,
    actor_name, reason, previous_state, new_state, total_before, version_before, version_after, snapshot)
  values (p_invoice, f.accountant_number, 'unapprove', auth.uid(),
    (select display_name from public.app_members where user_id = auth.uid()), reason,
    'approved', case when f.total is not null then 'priced' else 'pending' end,
    f.total, f.version, next_version, to_jsonb(f));
  return next_version;
end;
$$;

-- Approval after an unapproval is recorded with its new total, whichever path approved it.
create function app_private.record_finance_reapproval()
returns trigger language plpgsql security definer set search_path = '' as $$
declare previous public.finance_invoice_approval_events%rowtype;
begin
  select e.* into previous from public.finance_invoice_approval_events e
    where e.invoice_id = new.id and e.action = 'unapprove'
      and not exists (select from public.finance_invoice_approval_events r where r.unapproval_id = e.id)
    order by e.id desc limit 1;
  if found then
    insert into public.finance_invoice_approval_events (invoice_id, accountant_number, action,
      unapproval_id, actor_id, actor_name, previous_state, new_state, total_before, total_after,
      version_before, version_after, snapshot)
    values (new.id, new.accountant_number, 'reapprove', previous.id, coalesce(auth.uid(), new.approved_by),
      (select display_name from public.app_members where user_id = coalesce(auth.uid(), new.approved_by)),
      case when old.total is not null then 'priced' else 'pending' end, 'approved',
      previous.total_before, new.total, old.version, new.version, to_jsonb(new));
  end if;
  return new;
end;
$$;
revoke all on function app_private.record_finance_reapproval() from public, anon, authenticated;
create trigger record_finance_reapproval after update of approved_at on public.finance_sales_invoices
  for each row when (old.approved_at is null and new.approved_at is not null)
  execute function app_private.record_finance_reapproval();

create function public.unapprove_finance_sales_invoice(p_invoice uuid, p_version integer, p_reason text)
returns integer language sql security invoker set search_path = '' as $$
  select app_private.unapprove_finance_sales_invoice(p_invoice, p_version, p_reason);
$$;

revoke all on function app_private.unapprove_finance_sales_invoice(uuid, integer, text),
  public.unapprove_finance_sales_invoice(uuid, integer, text) from public, anon, authenticated;
grant execute on function app_private.unapprove_finance_sales_invoice(uuid, integer, text),
  public.unapprove_finance_sales_invoice(uuid, integer, text) to authenticated;

notify pgrst, 'reload schema';
