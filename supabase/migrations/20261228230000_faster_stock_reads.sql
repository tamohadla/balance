-- The app felt slow everywhere and the home page's daily activity timed out
-- (8 s limit for signed-in users) 32 times on 2026-12-28. Two causes:
--
-- 1. The read policies of stock_moves and stock_entry_groups called
--    stock_read_access(type) once per row. Each call runs up to seven
--    section_access lookups, about 0.2 ms per row, so reading all 2,290 moves
--    cost about 430 ms before any real work. Every view built on them (stock
--    balances, sales register, accounts) paid that again.
--    The policies now compare the row's type with the list of kinds the user
--    may read, which Postgres computes once per query. The rule is the same:
--    a kind is in the list exactly when stock_read_access(kind) is true, and
--    the only kinds in use are purchase, sale and adjustment.
--
-- 2. archive_report_moves called sale_document(g) up to four times per sale
--    line, for every sale ever made, even when only two days were asked for.
--    Each call is a security definer function that is planned anew. The sale
--    documents are now built for all sale groups in one set-based query,
--    app_private.sale_documents(), which returns exactly what
--    app_private.sale_reference returns for each group.

create or replace function public.stock_readable_kinds()
returns text[]
language sql
stable
set search_path = ''
as $$
  select coalesce(array_agg(k), '{}')
  from unnest(array['purchase', 'sale', 'adjustment']) k
  where public.stock_read_access(k)
$$;

revoke all on function public.stock_readable_kinds() from public, anon;
grant execute on function public.stock_readable_kinds() to authenticated;

alter policy section_read on public.stock_moves
  using (array[type] <@ (select public.stock_readable_kinds()));
alter policy section_read on public.stock_entry_groups
  using (array[type] <@ (select public.stock_readable_kinds()));

-- Same result as app_private.sale_reference(g.id) for every sale group the
-- caller may read, computed in one pass.
create or replace function app_private.sale_documents()
returns table(group_id uuid, doc jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  with g as (
    select g.id, g.original_group_id, coalesce(d.invoice, g.id) as k
    from public.stock_entry_groups g
    left join app_private.invoice_deliveries d on d.delivery = g.id
    where g.type = 'sale' and g.deleted_at is null and public.stock_read_access('sale')
  ),
  first_move as (
    select m.entry_group_id, min(m.move_date) as first_day
    from public.stock_moves m
    where m.type = 'sale'
    group by m.entry_group_id
  )
  select g.id,
    jsonb_build_object('invoice_id', g.k, 'number', n.number, 'original', a.number,
      'locked', f.approved_at is not null,
      'day', coalesce(case when paper.paper_date is null and f.approved_at is not null then f.issue_date end,
        first_move.first_day))
  from g
  left join app_private.sale_invoice_numbers n on n.group_id = g.k
  left join app_private.sale_invoice_numbers a on a.group_id = g.original_group_id
  left join public.finance_sales_invoices f on f.id = g.k
  left join lateral (
    select d.paper_date from app_private.invoice_deliveries d
    where d.invoice = f.id order by d.revision desc limit 1
  ) paper on true
  left join first_move on first_move.entry_group_id = g.id
$$;

revoke all on function app_private.sale_documents() from public, anon;
grant execute on function app_private.sale_documents() to authenticated;

create or replace function public.archive_report_moves(p_filters jsonb)
returns table(id uuid, entry_group_id uuid, item_id uuid, move_date date, note text, qty_main_in numeric, qty_main_out numeric, qty_rolls_in integer, qty_rolls_out integer, items jsonb, group_data jsonb)
language sql
stable
set search_path = ''
as $function$
 with docs as materialized (
  select s.group_id, s.doc from app_private.sale_documents() s where p_filters->>'kind' = 'sale'
 ),
 gd as materialized (
  select g, docs.doc
  from public.stock_entry_groups g
  left join docs on docs.group_id = g.id
  where g.type = p_filters->>'kind' and g.deleted_at is null
 )
 select m.id,m.entry_group_id,m.item_id,m.move_date,m.note,m.qty_main_in,m.qty_main_out,m.qty_rolls_in,m.qty_rolls_out,to_jsonb(i),to_jsonb(gd.g)||jsonb_build_object('sale_document',case when (gd.g).type='sale' then gd.doc end)
 from public.stock_moves m join gd on (gd.g).id=m.entry_group_id join public.items i on i.id=m.item_id
 where public.section_access(public.stock_section(p_filters->>'kind')) and m.type=p_filters->>'kind'
 and (nullif(p_filters->>'from','') is null or (case when p_filters->>'date_basis'='entry' then ((gd.g).created_at at time zone coalesce(nullif(p_filters->>'timezone',''),'UTC'))::date else coalesce((gd.doc->>'day')::date,m.move_date) end)>=(p_filters->>'from')::date)
 and (nullif(p_filters->>'to','') is null or (case when p_filters->>'date_basis'='entry' then ((gd.g).created_at at time zone coalesce(nullif(p_filters->>'timezone',''),'UTC'))::date else coalesce((gd.doc->>'day')::date,m.move_date) end)<=(p_filters->>'to')::date)
 and (nullif(p_filters->>'main','') is null or i.main_category=p_filters->>'main')
 and (nullif(p_filters->>'sub','') is null or i.sub_category=p_filters->>'sub')
 and (nullif(p_filters->>'employee','') is null or (gd.g).created_by_name=p_filters->>'employee')
 and (nullif(p_filters->>'source','') is null or (gd.g).source=p_filters->>'source')
 and (nullif(p_filters->>'invoice_kind','') is null or (gd.g).is_return=(p_filters->>'invoice_kind'='return'))
 and (nullif(p_filters->>'party','') is null or
 (case when (gd.g).party_id is not null then 'id:'||(gd.g).party_id::text when nullif(btrim((gd.g).party_name),'') is not null then 'name:'||regexp_replace(btrim((gd.g).party_name),'\s+',' ','g') else 'unassigned' end)=p_filters->>'party')
 and (nullif(p_filters->>'search','') is null or strpos(lower(concat_ws(' ',(gd.g).id,(gd.g).party_name,(gd.g).note,(gd.g).source_file_name,(gd.g).created_by_name,(case when (gd.g).type='sale' then gd.doc end)::text,i.item_name,i.color_code,i.color_name,i.main_category,i.sub_category,m.note)),lower(p_filters->>'search'))>0)
 order by m.move_date desc,m.id
$function$;
