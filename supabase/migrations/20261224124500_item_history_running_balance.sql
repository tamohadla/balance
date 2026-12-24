CREATE OR REPLACE FUNCTION public.archive_item_history(p_item uuid, p_scope text DEFAULT 'active'::text, p_offset integer DEFAULT 0, p_search text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
 if not public.section_access('inventory') or p_scope not in ('active','archived','all') or p_scope is null or p_offset<0 then raise exception 'ARCHIVE_ACCESS_DENIED' using errcode='42501'; end if;
 return (with history as materialized (
 -- Compute over the whole item before applying scope, invoice search or pagination.
 select m.*,
 round(sum(m.qty_main_in - m.qty_main_out) over movement, 3) as running_main,
 sum(m.qty_rolls_in::bigint - m.qty_rolls_out::bigint) over movement as running_rolls,
 case when g.id is null or m.type='adjustment' then false else public.archive_status(g) end is_archived,
 case when g.id is not null then to_jsonb(g)||jsonb_build_object('sale_document',public.sale_document(g)) end stock_entry_groups
 from public.stock_moves m left join public.stock_entry_groups g on g.id=m.entry_group_id where m.item_id=p_item
 window movement as (order by m.move_date, m.created_at, m.id rows between unbounded preceding and current row)
 ), matching as(select * from history where (p_scope='all' or is_archived=(p_scope='archived')) and (nullif(p_search,'') is null or strpos(coalesce(stock_entry_groups->'sale_document'->>'number','')||' '||coalesce(stock_entry_groups->'sale_document'->>'original',''),p_search)>0)),
 page as(select * from matching order by move_date desc,created_at desc,id desc limit 50 offset p_offset)
 select jsonb_build_object('balance',coalesce((select jsonb_build_object('main',balance_main,'rolls',balance_rolls) from public.inventory_balances where id=p_item),jsonb_build_object('main',0,'rolls',0)),
 'archived_net',(select jsonb_build_object('main',coalesce(sum(qty_main_in-qty_main_out),0),'rolls',coalesce(sum(qty_rolls_in-qty_rolls_out),0)) from history where is_archived),
 'count',(select count(*) from matching),'rows',coalesce((select jsonb_agg(to_jsonb(page) order by move_date desc,created_at desc,id desc) from page),'[]')));
end $function$
;
