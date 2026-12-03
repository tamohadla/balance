begin;
-- Existing role and permission values stay unchanged; new keys default to closed.
create or replace function public.valid_section_permissions(p jsonb) returns boolean language sql immutable security invoker set search_path='' as $$
 select case when jsonb_typeof(p)='object' then not exists(
 select 1 from jsonb_each_text(p) e where e.key not in ('dashboard','items','inventory','purchases','sales','orders','adjustments','customers', 'suppliers', 'customer_approval', 'finance_invoices', 'finance_customers', 'finance_approval')
 or e.value not in ('read','manage') or e.value is null
 or (e.key='finance_customers' and e.value<>'read')
 or (e.key in ('customer_approval','finance_approval') and e.value<>'manage')) else false end
$$;
alter policy business_contacts_admin_select on public.business_contacts using (public.section_access(kind));
alter policy business_contacts_admin_insert on public.business_contacts with check (public.section_access(kind,true));
alter policy business_contacts_admin_update on public.business_contacts using (public.section_access(kind,true)) with check (public.section_access(kind,true));
alter policy customer_requests_read on public.customer_requests using (
 (public.section_access('customers',true) and public.section_access('customer_approval',true))
 or (requested_by=auth.uid() and (public.section_access('sales',true) or public.order_create_access())));
alter policy customer_requests_review on public.customer_requests using (public.section_access('customers',true) and public.section_access('customer_approval',true)) with check (public.section_access('customers',true) and public.section_access('customer_approval',true));
create or replace function public.review_customer_request(
  request_id uuid, decision text, linked_id uuid, details jsonb, note text
) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  approved_id uuid;
begin
  if not (public.section_access('customers', true) and public.section_access('customer_approval', true)) then
    raise exception 'Review requires an active administrator';
  end if;
  perform 1 from public.customer_requests where id = request_id and status = 'pending' for update;
  if not found then raise exception 'Request is no longer pending'; end if;

  case decision
    when 'approved' then
      insert into public.business_contacts (kind, name, brand_name, phone, address, customer_category)
      values ('customers', btrim(details->>'name'), coalesce(details->>'brand_name', ''),
        coalesce(details->>'phone', ''), coalesce(details->>'address', ''),
        coalesce(details->>'customer_category', 'regular'))
      returning id into approved_id;
    when 'linked' then
      select id into approved_id from public.business_contacts where id = linked_id and kind = 'customers';
      if not found then raise exception 'Choose an existing customer'; end if;
    when 'returned' then
      if nullif(btrim(note), '') is null then raise exception 'Provide a reason'; end if;
    else raise exception 'Unknown decision';
  end case;

  update public.customer_requests
  set status = decision, reviewed_by = auth.uid(), reviewed_at = now(),
      customer_id = approved_id, review_note = left(coalesce(note, ''), 500)
  where id = request_id;
  return approved_id;
end;
$$;

-- Finance register needs read-only access to underlying sale rows, not stock writes.
create or replace function public.stock_read_access(kind text) returns boolean language sql stable security invoker set search_path='' as $$
 select public.section_access('inventory') or public.section_access('orders') or public.section_access('adjustments') or public.section_access(public.stock_section(kind))
 or (kind='sale' and (public.section_access('finance_invoices') or public.section_access('finance_customers')))
$$;
alter policy finance_admin_read on public.finance_sales_invoices using (
 public.section_access('finance_invoices') or (public.section_access('finance_customers') and approved_at is not null));
create or replace view public.finance_sales_register with (security_invoker = true) as
select g.id, g.created_at, g.revision,
  case when f.approved_at is not null then f.party_id else g.party_id end as party_id,
  case when f.approved_at is not null then f.party_name else g.party_name end as party_name,
  coalesce(f.cash_customer, g.cash_customer) as cash_customer,
  g.is_return, g.original_group_id,
  case when f.approved_at is not null then f.reference else g.note end as reference,
  f.accountant_number, f.total, f.approved_at, f.version,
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


create or replace function public.finance_invoice_lines(p_group uuid)
returns table(id uuid, item_id uuid, move_date date, quantity numeric, rolls integer,
  material text, color_code text, color_name text, unit text, image_path text, suggested_price numeric)
language sql stable security invoker set search_path = '' as $$
  select m.id, m.item_id, m.move_date, abs(m.qty_main_out + m.qty_main_in),
    abs(m.qty_rolls_out + m.qty_rolls_in), i.item_name, i.color_code, i.color_name, i.unit_type, i.image_path,
    (select (line->>'price')::numeric
       from public.finance_sales_invoices prior
       cross join lateral jsonb_array_elements(prior.lines) line
       where prior.approved_at is not null and not prior.is_return and prior.id <> g.id
         and prior.party_id = g.party_id and line->>'item_id' = m.item_id::text
         and prior.issue_date <= m.move_date
       order by (prior.id = g.original_group_id) desc nulls last, prior.issue_date desc, prior.approved_at desc, prior.id, line->>'id'
       limit 1)
  from public.stock_entry_groups g
  join public.stock_moves m on m.entry_group_id = g.id
  join public.items i on i.id = m.item_id
  where (select public.section_access('finance_invoices')) and g.id = p_group and g.type = 'sale' and g.deleted_at is null
  order by m.move_date, m.id;
$$;


create or replace function app_private.save_finance_sales_invoice(
  p_group uuid, p_revision bigint, p_version integer, p_number text,
  p_prices jsonb, p_discount numeric, p_approve boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare
  g public.stock_entry_groups%rowtype;
  previous public.finance_sales_invoices%rowtype;
  snapshot jsonb;
  all_priced boolean;
  gross numeric;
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
  if previous.approved_at is not null then raise exception 'FINANCE_ALREADY_APPROVED'; end if;
  if coalesce(previous.version, 0) is distinct from p_version then raise exception 'FINANCE_DRAFT_CHANGED'; end if;
  if char_length(number_text) > 60 or p_approve is null
    or jsonb_typeof(p_prices) is distinct from 'object'
    or p_discount is null or p_discount < 0 or p_discount >= 1e12 or p_discount <> round(p_discount, 2) then
    raise exception 'FINANCE_INVALID_VALUES';
  end if;
  if exists (select 1 from jsonb_each(p_prices) v
    where jsonb_typeof(v.value) not in ('number','null')
      or (jsonb_typeof(v.value) = 'number' and (v.value::text !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$'))) then
    raise exception 'FINANCE_INVALID_VALUES';
  end if;

  select jsonb_agg((to_jsonb(line) - 'suggested_price') || jsonb_build_object('price', price, 'amount',
      round(line.quantity * price, 2)) order by line.move_date, line.id),
      min(line.move_date), bool_and(price is not null),
      coalesce(sum(round(line.quantity * price, 2)), 0)
    into snapshot, invoice_date, all_priced, gross
    from public.finance_invoice_lines(p_group) line
    cross join lateral (select (p_prices->>line.id::text)::numeric as price) input;

  if snapshot is null or (select count(*) from jsonb_object_keys(p_prices)) <> jsonb_array_length(snapshot)
    or exists (select 1 from jsonb_array_elements(snapshot) line where not (p_prices ? (line->>'id')))
    or p_discount > gross then
    raise exception 'FINANCE_INVALID_VALUES';
  end if;
  if p_approve and (number_text is null or not all_priced or gross <= p_discount
    or (g.party_id is null and not g.cash_customer)) then
    raise exception 'FINANCE_INCOMPLETE';
  end if;

  insert into public.finance_sales_invoices (
    id, source_revision, version, accountant_number, issue_date, party_id, party_name,
    cash_customer, is_return, original_group_id, reference, lines, discount, total, approved_at, approved_by
  ) values (
    g.id, g.revision, p_version + 1, number_text, invoice_date, g.party_id,
    coalesce((select c.name from public.business_contacts c where c.id = g.party_id), g.party_name),
    g.cash_customer, g.is_return, g.original_group_id, g.note, snapshot, p_discount,
    case when all_priced then (gross - p_discount) * (case when g.is_return then -1 else 1 end) end,
    case when p_approve then now() end, case when p_approve then auth.uid() end
  ) on conflict (id) do update set
    source_revision = excluded.source_revision, version = excluded.version,
    accountant_number = excluded.accountant_number, issue_date = excluded.issue_date,
    party_id = excluded.party_id, party_name = excluded.party_name, cash_customer = excluded.cash_customer,
    is_return = excluded.is_return, original_group_id = excluded.original_group_id, reference = excluded.reference,
    lines = excluded.lines, discount = excluded.discount, total = excluded.total,
    approved_at = excluded.approved_at, approved_by = excluded.approved_by, updated_at = now();
end;
$$;


-- Narrow finance directory: no contact phone/address exposed through finance alone.
create function app_private.finance_contact_directory() returns table(id uuid, name text, brand_name text, kind text)
language sql stable security definer set search_path='' as $$
 select c.id,c.name,c.brand_name,c.kind from public.business_contacts c
 where c.kind='customers' and public.section_access('finance_customers')
$$;
create function public.finance_contact_directory() returns table(id uuid, name text, brand_name text, kind text)
language sql stable security invoker set search_path='' as $$
 select * from app_private.finance_contact_directory()
$$;
revoke all on function app_private.finance_contact_directory(), public.finance_contact_directory() from public, anon, authenticated;
grant execute on function app_private.finance_contact_directory(), public.finance_contact_directory() to authenticated;
commit;
