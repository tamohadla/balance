-- Seasons cover every sales invoice, not only approved ones, so a season
-- shows its full picture while invoices wait for pricing and approval.
--   * Drafts get a season by date and can be moved by hand like approved
--     invoices; the choice stays after approval.
--   * Season figures split into approved amounts (which drive balances) and
--     estimated amounts from saved draft prices.
--   * A season with unapproved invoices cannot be closed. Closed seasons keep
--     only the invoices frozen into them; a late invoice dated in a closed
--     season's period goes to the latest open season started by its date.

-- A manual season can now be set before the financial invoice row exists.
alter table public.finance_invoice_seasons drop constraint finance_invoice_seasons_invoice_id_fkey;
alter table public.finance_invoice_seasons add constraint finance_invoice_seasons_invoice_id_fkey
  foreign key (invoice_id) references public.stock_entry_groups(id) on delete restrict;

drop view public.finance_season_summary;
drop view public.finance_invoice_season_map;

create view public.finance_invoice_season_map with (security_invoker = true) as
select r.id as invoice_id, r.party_id, r.issue_date, r.is_return,
  r.approved_at is not null as approved,
  case when r.approved_at is not null then r.total end as total,
  case when r.approved_at is null then r.priced_total end as estimate,
  coalesce(manual.season_id, original.season_id, dated.id) as season_id,
  manual.season_id is not null as manual
from public.finance_sales_register r
left join public.finance_invoice_seasons manual on manual.invoice_id = r.id
left join public.finance_invoice_seasons original on r.is_return and original.invoice_id = r.original_group_id
left join lateral (
  select s.id from public.finance_customer_seasons s
  where s.party_id = r.party_id and s.closed_at is null
    and s.starts_on <= coalesce(
      (select source.issue_date from public.finance_sales_register source
       where r.is_return and source.id = r.original_group_id), r.issue_date)
  order by s.starts_on desc limit 1
) dated on true
where r.party_id is not null;

create view public.finance_season_summary with (security_invoker = true) as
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
) paid on true
left join lateral (
  select sum(c.closing_balance) as amount from public.finance_customer_seasons c where c.carried_to = s.id
) carried on true;

revoke all on public.finance_invoice_season_map, public.finance_season_summary from public, anon;
grant select on public.finance_invoice_season_map, public.finance_season_summary to authenticated;

create or replace function app_private.close_finance_season(p_season uuid, p_carry_to uuid)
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
  if exists (select 1 from public.finance_invoice_season_map m where m.season_id = p_season and not m.approved) then
    raise exception 'SEASON_HAS_DRAFTS';
  end if;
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

notify pgrst, 'reload schema';
