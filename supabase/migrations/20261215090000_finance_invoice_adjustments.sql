-- Invoice charges and discounts (e.g. stencil fees, pipe discounts) as named
-- adjustment lines, in the style of "other charges" lines in common ERPs.
-- Each line refers to a maintained adjustment type and is snapshotted on the
-- invoice with its name and kind, so renaming a type never rewrites history.
-- Net = item lines + charges - discounts - the general discount.

create table public.finance_adjustment_types (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  kind text not null check (kind in ('charge', 'discount')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create unique index finance_adjustment_types_name on public.finance_adjustment_types (lower(btrim(name)));
alter table public.finance_adjustment_types enable row level security;
create policy finance_adjustment_types_read on public.finance_adjustment_types for select to authenticated
  using ((select public.section_access('finance_invoices')) or (select public.section_access('finance_customers')));
create policy finance_adjustment_types_insert on public.finance_adjustment_types for insert to authenticated
  with check ((select public.section_access('finance_invoices', true)));
create policy finance_adjustment_types_update on public.finance_adjustment_types for update to authenticated
  using ((select public.section_access('finance_invoices', true)))
  with check ((select public.section_access('finance_invoices', true)));
revoke all on public.finance_adjustment_types from anon, public;
grant select, insert, update (name, active) on public.finance_adjustment_types to authenticated;

insert into public.finance_adjustment_types (name, kind, created_by) values
  ('شبلونة', 'charge', null),
  ('مصاريف', 'charge', null),
  ('خصم شبلونة', 'discount', null),
  ('خصم مواسير', 'discount', null);

alter table public.finance_sales_invoices
  add column adjustments jsonb not null default '[]'::jsonb
  check (jsonb_typeof(adjustments) = 'array');

drop function public.save_finance_sales_invoice(uuid,bigint,integer,text,jsonb,numeric,boolean);
drop function app_private.save_finance_sales_invoice(uuid,bigint,integer,text,jsonb,numeric,boolean);

create function app_private.save_finance_sales_invoice(p_group uuid, p_revision bigint, p_version integer, p_number text, p_prices jsonb, p_discount numeric, p_approve boolean, p_adjustments jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g public.stock_entry_groups%rowtype;
  previous public.finance_sales_invoices%rowtype;
  snapshot jsonb;
  adjustment_snapshot jsonb;
  adjustment_net numeric;
  all_priced boolean;
  types_found boolean;
  gross numeric;
  net numeric;
  invoice_date date;
  number_text text := nullif(btrim(p_number), '');
begin
  if not public.section_access('finance_invoices', true) or (p_approve is true and not public.section_access('finance_approval', true)) then
    raise exception 'FINANCE_FORBIDDEN' using errcode = '42501';
  end if;

  select * into g from public.stock_entry_groups where id = p_group for update;
  if not found or g.type <> 'sale' or g.deleted_at is not null or g.revision is distinct from p_revision then
    raise exception 'FINANCE_SOURCE_CHANGED';
  end if;
  select * into previous from public.finance_sales_invoices where id = p_group;
  if app_private.invoice_key(p_group)<>p_group then raise exception 'FINANCE_SOURCE_CHANGED'; end if;
  if previous.approved_at is not null and (p_approve is not true or not exists(select from app_private.invoice_deliveries where invoice=p_group and revision>previous.source_revision)) then raise exception 'FINANCE_ALREADY_APPROVED'; end if;
  if coalesce(previous.version, 0) is distinct from p_version then raise exception 'FINANCE_DRAFT_CHANGED'; end if;
  if p_approve then
    -- Serialize with quantity review actions on the source group and with catalog changes.
    perform 1 from public.items i
      where i.id in (select m.item_id from public.stock_moves m where m.entry_group_id = any(array(select p_group union all select delivery from app_private.invoice_deliveries where invoice=p_group)))
      order by i.id for share;
    if app_private.finance_quantity_review_state(p_group) is distinct from 'approved' then
      raise exception 'FINANCE_QUANTITIES_NOT_APPROVED';
    end if;
  end if;
  if char_length(number_text) > 60 or p_approve is null
    or jsonb_typeof(p_prices) is distinct from 'object'
    or jsonb_typeof(p_adjustments) is distinct from 'array' or jsonb_array_length(p_adjustments) > 20
    or p_discount is null or p_discount < 0 or p_discount >= 1e12 or p_discount <> round(p_discount, 2) then
    raise exception 'FINANCE_INVALID_VALUES';
  end if;
  if exists (select 1 from jsonb_each(p_prices) v
    where jsonb_typeof(v.value) not in ('number','null')
      or (jsonb_typeof(v.value) = 'number' and (v.value::text !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$'))) then
    raise exception 'FINANCE_INVALID_VALUES';
  end if;

  -- Adjustment lines: {"type": <uuid>, "amount": <number>, "note": <text?>}
  if exists (select 1 from jsonb_array_elements(p_adjustments) a
    where jsonb_typeof(a) <> 'object'
      or jsonb_typeof(a->'amount') is distinct from 'number'
      or (a->'amount')::text !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$'
      or (a->>'amount')::numeric <= 0
      or jsonb_typeof(a->'type') is distinct from 'string'
      or (a->>'type') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or (a ? 'note' and jsonb_typeof(a->'note') not in ('string','null'))
      or char_length(a->>'note') > 120) then
    raise exception 'FINANCE_INVALID_VALUES';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('type', t.id, 'name', t.name, 'kind', t.kind,
           'amount', (a.value->>'amount')::numeric, 'note', nullif(btrim(a.value->>'note'), ''))
           order by a.ordinality), '[]'::jsonb),
         coalesce(sum(case t.kind when 'charge' then 1 else -1 end * (a.value->>'amount')::numeric), 0),
         count(t.id) = count(*)
    into adjustment_snapshot, adjustment_net, types_found
    from jsonb_array_elements(p_adjustments) with ordinality a(value, ordinality)
    left join public.finance_adjustment_types t on t.id = (a.value->>'type')::uuid;
  if not types_found then raise exception 'FINANCE_INVALID_VALUES'; end if;

  select jsonb_agg((to_jsonb(line) - 'suggested_price') || jsonb_build_object('price', price, 'amount',
      round(line.quantity * price, 2)) order by line.move_date, line.id),
      min(line.move_date), bool_and(price is not null),
      coalesce(sum(round(line.quantity * price, 2)), 0)
    into snapshot, invoice_date, all_priced, gross
    from public.finance_invoice_lines(p_group) line
    cross join lateral (select (p_prices->>line.id::text)::numeric as price) input;

  net := gross + adjustment_net - p_discount;
  if snapshot is null or (select count(*) from jsonb_object_keys(p_prices)) <> jsonb_array_length(snapshot)
    or exists (select 1 from jsonb_array_elements(snapshot) line where not (p_prices ? (line->>'id')))
    or (all_priced and net < 0) or net >= 1e12 then
    raise exception 'FINANCE_INVALID_VALUES';
  end if;
  if p_approve and (number_text is null or not all_priced or net <= 0
    or (g.party_id is null and not g.cash_customer)) then
    raise exception 'FINANCE_INCOMPLETE';
  end if;

  insert into public.finance_sales_invoices (
    id, source_revision, version, accountant_number, issue_date, party_id, party_name,
    cash_customer, is_return, original_group_id, reference, lines, adjustments, discount, total, approved_at, approved_by
  ) values (
    g.id, g.revision, p_version + 1, number_text, coalesce(app_private.paper_day(p_group),invoice_date), g.party_id,
    coalesce((select c.name from public.business_contacts c where c.id = g.party_id), g.party_name),
    g.cash_customer, g.is_return, g.original_group_id, g.note, snapshot, adjustment_snapshot, p_discount,
    case when all_priced then net * (case when g.is_return then -1 else 1 end) end,
    case when p_approve then now() end, case when p_approve then auth.uid() end
  ) on conflict (id) do update set
    source_revision = excluded.source_revision, version = excluded.version,
    accountant_number = excluded.accountant_number, issue_date = excluded.issue_date,
    party_id = excluded.party_id, party_name = excluded.party_name, cash_customer = excluded.cash_customer,
    is_return = excluded.is_return, original_group_id = excluded.original_group_id, reference = excluded.reference,
    lines = excluded.lines, adjustments = excluded.adjustments, discount = excluded.discount, total = excluded.total,
    approved_at = excluded.approved_at, approved_by = excluded.approved_by, updated_at = now();
end;
$function$;

create function public.save_finance_sales_invoice(
  p_group uuid, p_revision bigint, p_version integer, p_number text,
  p_prices jsonb, p_discount numeric, p_approve boolean, p_adjustments jsonb default '[]'::jsonb
) returns void language sql security invoker set search_path = '' as $$
  select app_private.save_finance_sales_invoice(p_group, p_revision, p_version, p_number, p_prices, p_discount, p_approve, p_adjustments);
$$;

revoke all on function app_private.save_finance_sales_invoice(uuid,bigint,integer,text,jsonb,numeric,boolean,jsonb),
  public.save_finance_sales_invoice(uuid,bigint,integer,text,jsonb,numeric,boolean,jsonb) from public, anon, authenticated;
grant execute on function app_private.save_finance_sales_invoice(uuid,bigint,integer,text,jsonb,numeric,boolean,jsonb),
  public.save_finance_sales_invoice(uuid,bigint,integer,text,jsonb,numeric,boolean,jsonb) to authenticated;

-- Draft totals in the register include adjustment lines.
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
        WHEN draft.priced_lines > 0 THEN (draft.gross + COALESCE(extra.net, 0) - f.discount) * (CASE WHEN g.is_return THEN -1 ELSE 1 END)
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
     LEFT JOIN LATERAL ( SELECT sum(CASE adj.value->>'kind' WHEN 'charge' THEN 1 ELSE -1 END * (adj.value->>'amount')::numeric) AS net
           FROM jsonb_array_elements(f.adjustments) adj
          WHERE f.approved_at IS NULL) extra ON (true)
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
