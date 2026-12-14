CREATE OR REPLACE FUNCTION public.stock_return_remaining(p_original uuid)
 RETURNS TABLE(item_id uuid, qty_main numeric, qty_rolls bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with members(id) as (
    select app_private.invoice_key(p_original)
    union all
    select delivery from app_private.invoice_deliveries
    where invoice = app_private.invoice_key(p_original)
  )
  select m.item_id, sum(m.qty_main_in + m.qty_main_out), sum(m.qty_rolls_in::bigint + m.qty_rolls_out)::bigint
  from public.stock_entry_groups g join public.stock_moves m on m.entry_group_id=g.id
  where g.deleted_at is null
    and (g.id in (select id from members) or g.original_group_id in (select id from members))
  group by m.item_id
$function$;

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
 or exists(select from public.finance_sales_invoices where id=p_group)
 then raise exception 'DELIVERY_INELIGIBLE'; end if;
 perform 1 from public.items where id in (select item_id from public.stock_moves where entry_group_id in (root,p_group)
 or entry_group_id in (select delivery from app_private.invoice_deliveries where invoice=root)) order by id for share;
 prev:=app_private.quantity_review_detail(root);
 incoming:=app_private.quantity_review_detail(p_group);
 if prev->>'number' is distinct from num or incoming->>'token' is distinct from p_token then raise exception 'REVIEW_CHANGED'; end if;
 if prev->>'state'<>'approved' or incoming->>'state' not in ('pending','recheck') then raise exception 'DELIVERY_REVIEW'; end if;
 select version,approved_at is not null into ver,approved from public.finance_sales_invoices where id=root;
 if exists(select from public.finance_sales_invoices where id=root and approved_at is not null and party_id is distinct from src.party_id) then raise exception 'DELIVERY_PARTY'; end if;
 signature:=encode(sha256(convert_to(jsonb_build_array(root,p_group,num,prev->>'token',p_token,ver,src.party_id)::text,'UTF8')),'hex');
 if p_confirmation is null then
   return jsonb_build_object('confirmation',signature,'previous',prev,'incoming',incoming,'approved',coalesce(approved,false));
 end if;
 if signature<>p_confirmation or p_day is null or not isfinite(p_day) then raise exception 'REVIEW_CHANGED'; end if;
 update public.stock_entry_groups set revision=revision+1 where id=root returning * into dest;
 insert into app_private.invoice_deliveries values(p_group,root,dest.revision,p_day);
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
begin
 if not public.section_access('invoice_quantity_review',true) or not public.operation_allowed('action_quantity_approve') then
   raise exception 'REVIEW_FORBIDDEN' using errcode='42501';
 end if;
 perform id from public.stock_entry_groups where id in (p_invoice,p_delivery) order by id for update;
 if not exists(select from app_private.invoice_deliveries where invoice=p_invoice and delivery=p_delivery)
 or p_token is distinct from (app_private.quantity_review_detail(p_invoice)->>'token') then raise exception 'REVIEW_CHANGED'; end if;
 if exists(select from public.finance_sales_invoices where id=p_invoice and approved_at is not null) then raise exception 'DETACH_APPROVED'; end if;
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
 perform app_private.quantity_review_event(p_invoice,'delivery_detached',null,jsonb_build_object('note','فكّ ضم التسليم '||p_delivery,'delivery',p_delivery));
 perform app_private.quantity_review_event(p_delivery,'delivery_detached',null,jsonb_build_object('note','فصل من الفاتورة '||(select number from app_private.sale_invoice_numbers where group_id=p_invoice),'invoice',p_invoice));
end $function$;
