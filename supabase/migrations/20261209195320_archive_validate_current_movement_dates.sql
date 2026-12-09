CREATE OR REPLACE FUNCTION app_private.archive_candidates(p_filters jsonb)
 RETURNS TABLE(group_id uuid, kind text, revision bigint, party_name text, first_day date, last_day date, line_count bigint, kg numeric, metres numeric, rolls bigint, eligibility text, entry_id uuid, source_hash text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select g.id,g.type,g.revision,g.party_name,m.first_day,m.last_day,m.n,m.kg,m.metres,m.rolls,
 case
 when a.id is not null then 'already_archived'
 when m.first_day<date '1900-01-01' or not isfinite(m.first_day) or not isfinite(m.last_day) then 'invalid_date'
 when exists(select from public.stock_moves s where s.entry_group_id=g.id and (s.type<>g.type or s.session_id is not null)) then 'mixed_document'
 when g.is_return or g.original_group_id is not null or exists(select from public.stock_entry_groups r where r.original_group_id=g.id and r.deleted_at is null) then 'return_link'
 when exists(select from app_private.invoice_deliveries d where d.delivery=g.id or d.invoice=g.id) then 'delivery_link'
 when exists(select from public.finance_sales_invoices f where f.id=g.id) or exists(select from app_private.quantity_reviews q where q.group_id=g.id) or exists(select from app_private.sale_invoice_numbers n where n.group_id=g.id) then 'financial_or_review_link'
 when exists(select from public.customer_orders o where o.sales_group_id=g.id) then 'order_link'
 when g.import_batch_id is not null and (not exists(select from public.import_batches b where b.id=g.import_batch_id and b.status='approved') or exists(select from public.import_batch_lines l where l.batch_id=g.import_batch_id and l.is_included and not l.is_posted)) then 'pending_import'
 else 'eligible' end,a.id,md5(to_jsonb(g)::text||m.fingerprint)
 from public.stock_entry_groups g
 join lateral (select min(s.move_date) first_day,max(s.move_date) last_day,count(*) n,
 coalesce(sum(abs(s.qty_main_in+s.qty_main_out)) filter(where i.unit_type='kg'),0) kg,
 coalesce(sum(abs(s.qty_main_in+s.qty_main_out)) filter(where i.unit_type='m'),0) metres,
 md5(string_agg(to_jsonb(s)::text||to_jsonb(i)::text,'' order by s.id)) fingerprint,
 coalesce(sum(abs(s.qty_rolls_in+s.qty_rolls_out)),0)::bigint rolls
 from public.stock_moves s join public.items i on i.id=s.item_id where s.entry_group_id=g.id) m on m.n>0
 left join app_private.archive_entries a on a.group_id=g.id and a.restored_at is null
 where g.type in ('sale','purchase') and g.deleted_at is null
 and (nullif(p_filters->>'kind','') is null or g.type=p_filters->>'kind')
 -- Dates apply to EVERY line; filtering by item still selects the WHOLE document.
 and (nullif(p_filters->>'from','') is null or m.first_day>=(p_filters->>'from')::date)
 and (nullif(p_filters->>'before','') is null or m.last_day<(p_filters->>'before')::date)
 and (nullif(p_filters->>'party','') is null or strpos(lower(coalesce(g.party_name,'')),lower(p_filters->>'party'))>0)
 and (nullif(p_filters->>'search','') is null or strpos(lower(g.id::text||' '||coalesce(g.party_name,'')||' '||coalesce(g.note,'')),lower(p_filters->>'search'))>0)
 and (not(p_filters ? 'ids') or g.id in(select value::uuid from jsonb_array_elements_text(p_filters->'ids')))
 and (nullif(p_filters->>'batch','') is null or a.batch_id=(p_filters->>'batch')::uuid)
 and ((nullif(p_filters->>'item','') is null and nullif(p_filters->>'subcategory','') is null) or exists(
 select from public.stock_moves s join public.items i on i.id=s.item_id where s.entry_group_id=g.id
 and (nullif(p_filters->>'item','') is null or s.item_id=(p_filters->>'item')::uuid)
 and (nullif(p_filters->>'subcategory','') is null or i.sub_category=p_filters->>'subcategory')))
$function$;
