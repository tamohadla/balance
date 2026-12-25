-- Quick view of financial invoices on the invoice list.
--
-- One call returns the lines of a whole page of invoices (the list shows 30 at
-- a time), so opening an invoice in place needs no further request and the page
-- never reads invoice by invoice. Read only; it prices nothing itself:
--   * an approved invoice returns its approved snapshot, as stored;
--   * otherwise the current sale lines (including attached deliveries, exactly
--     as finance_invoice_lines lists them) with the price and amount saved in
--     the draft for the same line, only while the draft was saved on the current
--     source revision. A stale draft returns its lines without prices, so prices
--     saved for older quantities are never shown as matching the warehouse.
-- Material names, colours and photos follow the current catalogue, as when the
-- invoice is opened.

create function public.finance_invoice_quick_view(p_ids uuid[])
returns table(id uuid, approved boolean, draft text, source_revision bigint, revision bigint,
  version integer, discount numeric, total numeric, adjustments jsonb, lines jsonb)
language sql stable security invoker set search_path = '' as $$
  select g.id,
    f.approved_at is not null,
    case when f.id is null or f.approved_at is not null then 'none'
         when f.source_revision = g.revision then 'current' else 'stale' end,
    f.source_revision, g.revision, f.version,
    case when f.approved_at is not null or f.source_revision = g.revision then f.discount end,
    case when f.approved_at is not null or f.source_revision = g.revision then f.total end,
    case when f.approved_at is not null or f.source_revision = g.revision
      then f.adjustments else '[]'::jsonb end,
    case when f.approved_at is not null then (
      select coalesce(jsonb_agg(line.value || jsonb_strip_nulls(jsonb_build_object(
          'material', i.item_name, 'color_code', i.color_code, 'color_name', i.color_name,
          'image_path', i.image_path)) || jsonb_build_object(
          'main_category', i.main_category, 'sub_category', i.sub_category)
        order by line.ordinality), '[]'::jsonb)
      from jsonb_array_elements(f.lines) with ordinality line(value, ordinality)
      left join public.items i on i.id::text = line.value->>'item_id')
    else (
      select coalesce(jsonb_agg(jsonb_build_object(
          'id', m.id, 'item_id', m.item_id, 'move_date', m.move_date,
          'quantity', abs(m.qty_main_out + m.qty_main_in), 'rolls', abs(m.qty_rolls_out + m.qty_rolls_in),
          'unit', i.unit_type, 'material', i.item_name, 'color_code', i.color_code,
          'color_name', i.color_name, 'image_path', i.image_path,
          'main_category', i.main_category, 'sub_category', i.sub_category,
          'price', saved.value->'price', 'amount', saved.value->'amount')
        order by m.move_date, m.id), '[]'::jsonb)
      from public.stock_moves m
      join public.items i on i.id = m.item_id
      left join lateral (
        select line.value from jsonb_array_elements(f.lines) line(value)
        where f.source_revision = g.revision and line.value->>'id' = m.id::text
          and jsonb_typeof(line.value->'price') = 'number'
        limit 1
      ) saved on true
      where m.entry_group_id = any(array(select g.id union all
        select d.delivery from app_private.invoice_deliveries d where d.invoice = g.id)))
    end
  from public.stock_entry_groups g
  left join public.finance_sales_invoices f on f.id = g.id
  where (select public.section_access('finance_invoices'))
    and cardinality(p_ids) <= 200
    and g.id = any(p_ids) and g.type = 'sale'
    and (f.approved_at is not null or g.deleted_at is null);
$$;

revoke all on function public.finance_invoice_quick_view(uuid[]) from public, anon;
grant execute on function public.finance_invoice_quick_view(uuid[]) to authenticated;

notify pgrst, 'reload schema';
