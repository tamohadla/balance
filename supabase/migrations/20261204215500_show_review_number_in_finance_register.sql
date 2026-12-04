begin;

-- Surface a reserved quantity-review number without creating a pricing draft.
create or replace view public.finance_sales_register with (security_invoker = true) as
select g.id, g.created_at, g.revision,
  case when f.approved_at is not null then f.party_id else g.party_id end as party_id,
  case when f.approved_at is not null then f.party_name else g.party_name end as party_name,
  coalesce(f.cash_customer, g.cash_customer) as cash_customer,
  g.is_return, g.original_group_id,
  case when f.approved_at is not null then f.reference else g.note end as reference,
  coalesce(f.accountant_number, public.reviewed_accountant_number(g.id)) as accountant_number,
  f.total, f.approved_at, f.version,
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
where ((select public.section_access('finance_invoices')) or ((select public.section_access('finance_customers')) and f.approved_at is not null))
  and g.type = 'sale'
  and (f.approved_at is not null or (g.deleted_at is null and movement.first_day is not null));

notify pgrst,'reload schema';
commit;
