-- Show draft pricing totals and invoice quantities in the financial register.
-- New columns are appended so dependent views and functions keep their shape.
--   priced_total: net from saved prices (approved total, or a current draft's priced lines)
--   line_count, priced_lines: lines in the current draft, and how many carry a price
--   quantity_m, quantity_kg, rolls: invoiced quantities, deliveries included,
--     from the approved snapshot once approved and from the live moves before that.
create or replace view public.finance_sales_register with (security_invoker=true) as  SELECT g.id,
    g.created_at,
    g.revision,
        CASE
            WHEN (f.approved_at IS NOT NULL) THEN f.party_id
            ELSE g.party_id
        END AS party_id,
        CASE
            WHEN (f.approved_at IS NOT NULL) THEN f.party_name
            ELSE g.party_name
        END AS party_name,
    COALESCE(f.cash_customer, g.cash_customer) AS cash_customer,
    g.is_return,
    g.original_group_id,
        CASE
            WHEN (f.approved_at IS NOT NULL) THEN f.reference
            ELSE g.note
        END AS reference,
    COALESCE(f.accountant_number, reviewed_accountant_number(g.id)) AS accountant_number,
    f.total,
    f.approved_at,
    f.version,
    COALESCE(
        CASE
            WHEN (f.approved_at IS NOT NULL) THEN f.issue_date
            ELSE NULL::date
        END, app_private.paper_day(g.id), movement.first_day) AS issue_date,
    ((f.approved_at IS NOT NULL) AND ((g.revision <> f.source_revision) OR (g.deleted_at IS NOT NULL))) AS source_changed,
        CASE
            WHEN (f.approved_at IS NOT NULL) THEN 'approved'::text
            WHEN ((f.id IS NOT NULL) AND (g.revision = f.source_revision) AND (f.total IS NOT NULL)) THEN 'priced'::text
            ELSE 'pending'::text
        END AS status,
    app_private.finance_quantity_review_state(g.id) AS quantity_review_state,
 (f.approved_at is not null and exists(select from app_private.invoice_deliveries d where d.invoice=f.id and d.revision>f.source_revision)) as needs_reprice, app_private.paper_day(g.id) as paper_date,
    CASE
        WHEN f.approved_at IS NOT NULL THEN f.total
        WHEN draft.priced_lines > 0 THEN (draft.gross - f.discount) * (CASE WHEN g.is_return THEN -1 ELSE 1 END)
        ELSE NULL::numeric
    END AS priced_total,
    draft.line_count,
    draft.priced_lines,
    COALESCE(snapshot.quantity_m, live.quantity_m) AS quantity_m,
    COALESCE(snapshot.quantity_kg, live.quantity_kg) AS quantity_kg,
    COALESCE(snapshot.rolls, live.rolls) AS rolls
   FROM ((stock_entry_groups g
     LEFT JOIN finance_sales_invoices f ON ((f.id = g.id)))
     LEFT JOIN LATERAL ( SELECT min(m.move_date) AS first_day
           FROM stock_moves m
          WHERE (m.entry_group_id = g.id)) movement ON (true))
     LEFT JOIN LATERAL ( SELECT count(*)::integer AS line_count,
            count(line.value->'price') FILTER (WHERE jsonb_typeof(line.value->'price') = 'number')::integer AS priced_lines,
            COALESCE(sum((line.value->>'amount')::numeric) FILTER (WHERE jsonb_typeof(line.value->'amount') = 'number'), 0) AS gross
           FROM jsonb_array_elements(f.lines) line
          WHERE f.approved_at IS NULL AND g.revision = f.source_revision) draft ON (true)
     LEFT JOIN LATERAL ( SELECT sum((line.value->>'quantity')::numeric) FILTER (WHERE line.value->>'unit' = 'm') AS quantity_m,
            sum((line.value->>'quantity')::numeric) FILTER (WHERE line.value->>'unit' = 'kg') AS quantity_kg,
            COALESCE(sum((line.value->>'rolls')::numeric), 0) AS rolls
           FROM jsonb_array_elements(f.lines) line
          WHERE f.approved_at IS NOT NULL
         HAVING count(*) > 0) snapshot ON (true)
     LEFT JOIN LATERAL ( SELECT sum(abs(m.qty_main_out + m.qty_main_in)) FILTER (WHERE i.unit_type = 'm') AS quantity_m,
            sum(abs(m.qty_main_out + m.qty_main_in)) FILTER (WHERE i.unit_type = 'kg') AS quantity_kg,
            COALESCE(sum(abs(m.qty_rolls_out + m.qty_rolls_in)), 0) AS rolls
           FROM stock_moves m
             JOIN items i ON i.id = m.item_id
          WHERE f.approved_at IS NULL
            AND m.entry_group_id = ANY (ARRAY(SELECT g.id UNION ALL SELECT d.delivery FROM app_private.invoice_deliveries d WHERE d.invoice = g.id))) live ON (true)
  WHERE ((( SELECT section_access('finance_invoices'::text) AS section_access) OR (( SELECT section_access('finance_customers'::text) AS section_access) AND (f.approved_at IS NOT NULL))) AND not exists(select from app_private.invoice_deliveries where delivery=g.id) AND (g.type = 'sale'::text) AND ((f.approved_at IS NOT NULL) OR ((g.deleted_at IS NULL) AND (movement.first_day IS NOT NULL))));
