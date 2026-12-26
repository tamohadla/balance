-- Keep linked drafts intact for undo, but never count their prices a second
-- time in consumers reading the invoice table directly (e.g. order estimates).
create policy hide_linked_delivery_drafts on public.finance_sales_invoices
  as restrictive for select to authenticated
  using (approved_at is not null or not exists (
    select from app_private.invoice_deliveries d where d.delivery=finance_sales_invoices.id
  ));

-- Called only after the source groups are locked and the delivery link is changed.
-- A reviewer may carry existing prices across the link, never supply or read prices.
create function app_private.rebuild_delivery_draft(k uuid, saved jsonb, extras jsonb, reduction numeric)
returns void language plpgsql security definer set search_path='' as $$
declare
  g public.stock_entry_groups%rowtype;
  snapshot jsonb;
  first_day date;
  net numeric;
begin
  select * into strict g from public.stock_entry_groups where id=k;
  if exists(select from public.finance_sales_invoices where id=k and approved_at is not null)
  then raise exception 'DELIVERY_INELIGIBLE'; end if;
  with prices as (
    select (l->>'id')::uuid id,(l->>'item_id')::uuid item_id,(l->>'price')::numeric price
    from jsonb_array_elements(saved) l
  ), lines as (
    select m.id,m.item_id,m.move_date,abs(m.qty_main_out+m.qty_main_in) quantity,
      abs(m.qty_rolls_out+m.qty_rolls_in) rolls,i.item_name material,i.color_code,
      i.color_name,i.unit_type unit,i.image_path,p.price
    from public.stock_moves m join public.items i on i.id=m.item_id
    left join prices p on p.id=m.id and p.item_id=m.item_id
    where m.entry_group_id=k or m.entry_group_id in
      (select delivery from app_private.invoice_deliveries where invoice=k)
  )
  select jsonb_agg(to_jsonb(l)||jsonb_build_object('amount',round(quantity*price,2))
           order by move_date,id),min(move_date),
         case when bool_and(price is not null) then sum(round(quantity*price,2)) end
  into snapshot,first_day,net from lines l;
  net:=net-reduction+coalesce((select sum((a->>'amount')::numeric *
    case a->>'kind' when 'charge' then 1 else -1 end) from jsonb_array_elements(extras) a),0);
  if snapshot is null or net<0 or net>=1e12 or reduction<0 or reduction>=1e12
     or jsonb_array_length(extras)>20 then raise exception 'DELIVERY_DRAFT_LIMIT'; end if;
  insert into public.finance_sales_invoices as f
    (id,source_revision,accountant_number,issue_date,party_id,party_name,cash_customer,
     is_return,original_group_id,reference,lines,adjustments,discount,total)
  values(k,g.revision,(select number from app_private.sale_invoice_numbers where group_id=k),
    coalesce(app_private.paper_day(k),first_day),g.party_id,
    coalesce((select name from public.business_contacts where id=g.party_id),g.party_name),
    false,false,null,g.note,snapshot,extras,reduction,net)
  on conflict(id) do update set source_revision=excluded.source_revision,version=f.version+1,
    accountant_number=excluded.accountant_number,issue_date=excluded.issue_date,
    party_id=excluded.party_id,party_name=excluded.party_name,reference=excluded.reference,
    lines=excluded.lines,adjustments=excluded.adjustments,discount=excluded.discount,
    total=excluded.total,updated_at=now();
end $$;
revoke all on function app_private.rebuild_delivery_draft(uuid,jsonb,jsonb,numeric) from public,anon,authenticated;

-- When the original is approved, its saved total and lines remain untouched.
-- Only the finance page can read the additional drafts for the repricing form.
create function app_private.pending_delivery_prices(p_group uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  f public.finance_sales_invoices%rowtype;
  part record;
  extra_lines jsonb:='[]';
begin
  if not coalesce(public.section_access('finance_invoices'),false)
    then raise exception 'FINANCE_FORBIDDEN' using errcode='42501'; end if;
  select * into f from public.finance_sales_invoices where id=p_group and approved_at is not null;
  if not found then return null; end if;
  for part in select child.lines,child.discount,child.adjustments from app_private.invoice_deliveries d
    join public.finance_sales_invoices child on child.id=d.delivery
    where d.invoice=p_group and d.revision>f.source_revision and child.approved_at is null
    order by d.revision
  loop
    extra_lines:=extra_lines||part.lines;
    f.discount:=f.discount+part.discount;
    f.adjustments:=f.adjustments||part.adjustments;
  end loop;
  return jsonb_build_object('lines',extra_lines,'discount',f.discount,'adjustments',f.adjustments);
end $$;
create function public.pending_delivery_prices(p_group uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select app_private.pending_delivery_prices(p_group)
$$;
revoke all on function app_private.pending_delivery_prices(uuid),public.pending_delivery_prices(uuid)
  from public,anon;
grant execute on function app_private.pending_delivery_prices(uuid),public.pending_delivery_prices(uuid)
  to authenticated;

CREATE OR REPLACE FUNCTION app_private.attach_delivery(p_group uuid, p_token text, p_number text, p_confirmation text, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 root uuid; num text:=app_private.format_accountant_number(p_number);
 src public.stock_entry_groups%rowtype; dest public.stock_entry_groups%rowtype;
 prev jsonb; incoming jsonb; signature text; ver integer; approved boolean;
 base public.finance_sales_invoices%rowtype;
 child public.finance_sales_invoices%rowtype;
begin
 if not public.section_access('invoice_quantity_review',true) or not public.operation_allowed('action_quantity_approve') then
   raise exception 'REVIEW_FORBIDDEN' using errcode='42501';
 end if;
 select group_id into root from app_private.sale_invoice_numbers where number=num;
 if root is null or root=p_group then raise exception 'REVIEW_CHANGED'; end if;
 perform 1 from public.stock_entry_groups where id in (root,p_group) order by id for update;
 select * into strict src from public.stock_entry_groups where id=p_group;
 select * into strict dest from public.stock_entry_groups where id=root;
 if src.party_id is null or src.party_id is distinct from dest.party_id or src.cash_customer or dest.cash_customer
   or exists(select from app_private.invoice_deliveries d join public.stock_entry_groups g on g.id=d.delivery where d.invoice=root and g.party_id is distinct from src.party_id)
 then raise exception 'DELIVERY_PARTY'; end if;
 if src.type<>'sale' or dest.type<>'sale' or src.is_return or dest.is_return
 or src.deleted_at is not null or dest.deleted_at is not null
 or exists(select from app_private.invoice_deliveries where delivery in (root,p_group) or invoice=p_group)
 or exists(select from app_private.sale_invoice_numbers where group_id=p_group)
 or exists(select from public.finance_sales_invoices where id=p_group
           and (approved_at is not null or accountant_number is not null))
 then raise exception 'DELIVERY_INELIGIBLE'; end if;
 perform 1 from public.items where id in (select item_id from public.stock_moves where entry_group_id in (root,p_group)
 or entry_group_id in (select delivery from app_private.invoice_deliveries where invoice=root)) order by id for share;
 prev:=app_private.quantity_review_detail(root);
 incoming:=app_private.quantity_review_detail(p_group);
 if prev->>'number' is distinct from num or incoming->>'token' is distinct from p_token then raise exception 'REVIEW_CHANGED'; end if;
 if prev->>'state'<>'approved' or incoming->>'state' not in ('pending','recheck') then raise exception 'DELIVERY_REVIEW'; end if;
 select * into base from public.finance_sales_invoices where id=root for update;
 select * into child from public.finance_sales_invoices where id=p_group for update;
 ver:=base.version;
 approved:=base.approved_at is not null;
 if (child.id is not null and (child.source_revision<>src.revision or child.party_id is distinct from src.party_id))
    or (base.id is not null and not approved and
       (base.source_revision<>dest.revision or base.party_id is distinct from dest.party_id))
 then raise exception 'DELIVERY_DRAFT_CHANGED'; end if;
 if exists(select from public.finance_sales_invoices where id=root and approved_at is not null and party_id is distinct from src.party_id) then raise exception 'DELIVERY_PARTY'; end if;
 signature:=encode(sha256(convert_to(jsonb_build_array(root,p_group,num,prev->>'token',p_token,ver,child.version,src.party_id)::text,'UTF8')),'hex');
 if p_confirmation is null then
   return jsonb_build_object('confirmation',signature,'previous',prev,'incoming',incoming,'approved',approved,'preserve_draft',child.id is not null or (base.id is not null and not approved));
 end if;
 if signature<>p_confirmation or p_day is null or not isfinite(p_day) then raise exception 'REVIEW_CHANGED'; end if;
 update public.stock_entry_groups set revision=revision+1 where id=root returning * into dest;
 insert into app_private.invoice_deliveries values(p_group,root,dest.revision,p_day);
 if not approved and (base.id is not null or child.id is not null) then
   perform app_private.rebuild_delivery_draft(root,
     coalesce(base.lines,'[]')||coalesce(child.lines,'[]'),
     coalesce(base.adjustments,'[]')||coalesce(child.adjustments,'[]'),
     coalesce(base.discount,0)+coalesce(child.discount,0));
 end if;
 -- Re-approve the newly combined facts using the normal approval and audit path.
 perform app_private.quantity_review_action(root,app_private.quantity_review_detail(root)->>'token','approve',num,
   'ضم تسليم '||p_group::text||' · تاريخ الفاتورة '||p_day::text,null);
 return jsonb_build_object('id',root);
end $function$;

CREATE OR REPLACE FUNCTION app_private.detach_delivery(p_invoice uuid, p_delivery uuid, p_token text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare old_day date;
 base public.finance_sales_invoices%rowtype;
 child public.finance_sales_invoices%rowtype;
 extras jsonb; part jsonb; pos integer;
begin
 if not public.section_access('invoice_quantity_review',true) or not public.operation_allowed('action_quantity_approve') then
   raise exception 'REVIEW_FORBIDDEN' using errcode='42501';
 end if;
 perform id from public.stock_entry_groups where id in (p_invoice,p_delivery) order by id for update;
 if not exists(select from app_private.invoice_deliveries where invoice=p_invoice and delivery=p_delivery)
 or p_token is distinct from (app_private.quantity_review_detail(p_invoice)->>'token') then raise exception 'REVIEW_CHANGED'; end if;
 if exists(select from public.finance_sales_invoices where id=p_invoice and approved_at is not null) then raise exception 'DETACH_APPROVED'; end if;
 select * into base from public.finance_sales_invoices where id=p_invoice for update;
 select * into child from public.finance_sales_invoices where id=p_delivery for update;
 if base.id is not null and base.source_revision<>(select revision from public.stock_entry_groups where id=p_invoice)
 then raise exception 'DELIVERY_DRAFT_CHANGED'; end if;
 old_day:=app_private.paper_day(p_invoice);
 delete from app_private.invoice_deliveries where delivery=p_delivery and invoice=p_invoice;
 if exists(select from public.stock_return_remaining(p_invoice) where qty_main<0 or qty_rolls<0)
    or exists(select from public.stock_return_remaining(p_delivery) where qty_main<0 or qty_rolls<0)
 then
   raise exception 'DETACH_RETURNS';
 end if;
 update app_private.invoice_deliveries set paper_date=old_day where invoice=p_invoice and paper_date is distinct from old_day;
 delete from app_private.quantity_reviews where group_id=p_delivery;
 update public.stock_entry_groups set revision=revision+1 where id in (p_invoice,p_delivery);
 if base.id is not null then
   -- Split by move id, including later edits. Remove exactly one copy of each
   -- incoming adjustment. Never guess who owns a subsequently modified charge.
   extras:=base.adjustments;
   for part in select value from jsonb_array_elements(child.adjustments) loop
     select ordinality::int-1 into pos from jsonb_array_elements(extras) with ordinality
       where value=part order by ordinality desc limit 1;
     if pos is null then raise exception 'DELIVERY_SPLIT_ADJUSTMENTS'; end if;
     extras:=extras-pos;
   end loop;
   if base.discount<coalesce(child.discount,0) then raise exception 'DELIVERY_SPLIT_ADJUSTMENTS'; end if;
   perform app_private.rebuild_delivery_draft(p_invoice,base.lines,extras,base.discount-coalesce(child.discount,0));
   if child.id is not null or exists(select from jsonb_array_elements(base.lines) l
       join public.stock_moves m on m.id=(l->>'id')::uuid where m.entry_group_id=p_delivery and l->>'price' is not null)
   then
     perform app_private.rebuild_delivery_draft(p_delivery,base.lines,coalesce(child.adjustments,'[]'),coalesce(child.discount,0));
   end if;
 end if;
 perform app_private.quantity_review_event(p_invoice,'delivery_detached',null,jsonb_build_object('note','فكّ ضم التسليم '||p_delivery,'delivery',p_delivery));
 perform app_private.quantity_review_event(p_delivery,'delivery_detached',null,jsonb_build_object('note','فصل من الفاتورة '||(select number from app_private.sale_invoice_numbers where group_id=p_invoice),'invoice',p_invoice));
end $function$;
