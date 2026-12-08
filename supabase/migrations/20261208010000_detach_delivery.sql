begin;
create function app_private.detach_delivery(p_invoice uuid,p_delivery uuid,p_token text) returns void
language plpgsql security definer set search_path='' as $$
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
 if exists(select from public.stock_return_remaining(p_invoice) where qty_main<0 or qty_rolls<0) then raise exception 'DETACH_RETURNS'; end if;
 update app_private.invoice_deliveries set paper_date=old_day where invoice=p_invoice and paper_date is distinct from old_day;
 delete from app_private.quantity_reviews where group_id=p_delivery;
 update public.stock_entry_groups set revision=revision+1 where id in (p_invoice,p_delivery);
 perform app_private.quantity_review_event(p_invoice,'delivery_detached',null,jsonb_build_object('note','فكّ ضم التسليم '||p_delivery,'delivery',p_delivery));
 perform app_private.quantity_review_event(p_delivery,'delivery_detached',null,jsonb_build_object('note','فصل من الفاتورة '||(select number from app_private.sale_invoice_numbers where group_id=p_invoice),'invoice',p_invoice));
end $$;
create function public.detach_delivery(p_invoice uuid,p_delivery uuid,p_token text) returns void language sql set search_path='' as $$
 select app_private.detach_delivery(p_invoice,p_delivery,p_token)
$$;
revoke all on function app_private.detach_delivery(uuid,uuid,text),public.detach_delivery(uuid,uuid,text) from public,anon;
grant execute on function app_private.detach_delivery(uuid,uuid,text),public.detach_delivery(uuid,uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;
