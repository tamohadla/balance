begin;
insert into auth.users(id,email_confirmed_at) values('33333333-3333-4333-8333-333333333333',now());
insert into public.app_members(user_id,display_name,role,is_active,permissions)
 values('33333333-3333-4333-8333-333333333333','Page permissions test','assistant',true,
 '{"page_dashboard":"off","page_sale_report":"off","page_purchase_report":"off","page_materials":"off","page_item_groups":"off","page_inventory":"off","page_stock_sticker":"off","page_purchase_entry":"off","page_purchase_return":"off","page_purchase_review":"off","page_sale_entry":"manage","page_sale_return":"off","page_sale_review":"read","page_audit":"read","page_finance_invoices":"off","page_finance_customers":"off","page_order_entry":"off","page_order_review":"off","page_customer_entry":"off","page_customers":"off","page_suppliers":"off","page_reconciliation":"off","page_adjustment_review":"off","page_import_batches":"off","page_purchase_import":"off","page_sale_import":"off","page_item_import":"off","page_color_names":"off","action_quantity_approve":"off","action_invoice_edit":"off","action_invoice_delete":"off","action_order_execute":"off","action_export":"off","page_model":"manage","sales":"manage","invoice_quantity_review":"read"}');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
set local role authenticated;
insert into public.items(id,main_category,item_name,color_code,unit_type)
 values('44444444-4444-4444-8444-444444444444','Permission','Test','1','kg');
select public.create_stock_entry('55555555-5555-4555-8555-555555555555','sale','manual',null,null,
 '[{"item_id":"44444444-4444-4444-8444-444444444444","move_date":"2026-12-01","qty_main":1,"qty_rolls":1}]'::jsonb);
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
do $test$
begin
 if public.operation_allowed('page_sale_review') or not public.operation_allowed('page_sale_entry') then
  raise exception 'incorrect page modes';end if;
 if public.valid_section_permissions('{"page_dashboard":"off","page_sale_report":"off","page_purchase_report":"off","page_materials":"off","page_item_groups":"off","page_inventory":"off","page_stock_sticker":"off","page_purchase_entry":"off","page_purchase_return":"off","page_purchase_review":"off","page_sale_entry":"manage","page_sale_return":"off","page_sale_review":"read","page_audit":"read","page_finance_invoices":"off","page_finance_customers":"off","page_order_entry":"off","page_order_review":"off","page_customer_entry":"off","page_customers":"off","page_suppliers":"off","page_reconciliation":"off","page_adjustment_review":"off","page_import_batches":"off","page_purchase_import":"off","page_sale_import":"off","page_item_import":"off","page_color_names":"off","action_quantity_approve":"off","action_invoice_edit":"off","action_invoice_delete":"off","action_order_execute":"off","action_export":"off","page_model":"manage","sales":"manage","invoice_quantity_review":"read","orders":"manage"}') then raise exception 'unbacked section grant';end if;
 if not public.section_access('invoice_quantity_review') or public.section_access('invoice_quantity_review',true) then
  raise exception 'incorrect audit readonly';end if;
 perform public.quantity_review_list('pending','',null,null,0);
 begin
  perform public.create_stock_return('66666666-6666-4666-8666-666666666666','sale',null,
   '[{"item_id":"44444444-4444-4444-8444-444444444444","move_date":"2026-12-01","qty_main":1,"qty_rolls":1}]'::jsonb,null,null,true);
  raise exception 'return unexpectedly allowed';
 exception when insufficient_privilege then null;end;
 begin
  update public.stock_entry_groups set note='forbidden' where id='55555555-5555-4555-8555-555555555555';
  raise exception 'edit unexpectedly allowed';
 exception when insufficient_privilege then null;end;
 begin
  delete from public.stock_moves where entry_group_id='55555555-5555-4555-8555-555555555555';
  raise exception 'delete unexpectedly allowed';
 exception when insufficient_privilege then null;end;
 perform public.create_stock_entry_with_party('77777777-7777-4777-8777-777777777777','sale','manual',null,null,
 '[{"item_id":"44444444-4444-4444-8444-444444444444","move_date":"2026-12-01","qty_main":2,"qty_rolls":1}]'::jsonb,null,true);
end $test$;
rollback;
