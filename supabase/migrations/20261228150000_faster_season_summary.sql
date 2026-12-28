-- The accounts summary timed out on finance_season_summary (8 s limit for
-- signed-in users). The view summed finance_invoice_season_map once per season
-- through a lateral join, so the whole sales register, with its per-row stock
-- access checks, was rebuilt for every season (31 times today, about 7.5 s).
-- Group the map once by season and join the totals instead. Same columns, same
-- order, same results; security_invoker and existing grants are kept.
create or replace view public.finance_season_summary with (security_invoker = true) as
with invoiced as (
  select m.season_id,
    sum(m.total) filter (where m.approved and not m.is_return) as sales,
    sum(m.total) filter (where m.approved and m.is_return) as returns,
    count(*) filter (where m.approved) as invoice_count,
    count(*) filter (where not m.approved) as draft_count,
    sum(m.estimate) as estimate
  from public.finance_invoice_season_map m
  where m.season_id is not null
  group by m.season_id
)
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
left join invoiced on invoiced.season_id = s.id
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
