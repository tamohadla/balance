begin;
insert into auth.users(id,email_confirmed_at) values('66666666-6666-4666-8666-666666666666',now());
insert into public.app_members(user_id,display_name,role,is_active,permissions)
 values('66666666-6666-4666-8666-666666666666','Group order test','assistant',true,
 '{"page_dashboard":"off","page_sale_report":"off","page_purchase_report":"off","page_materials":"off","page_item_groups":"off","page_inventory":"off","page_stock_sticker":"off","page_purchase_entry":"off","page_purchase_return":"off","page_purchase_review":"off","page_sale_entry":"manage","page_sale_return":"off","page_sale_review":"read","page_audit":"read","page_finance_invoices":"off","page_finance_customers":"off","page_order_entry":"off","page_order_review":"off","page_customer_entry":"off","page_customers":"off","page_suppliers":"off","page_reconciliation":"off","page_adjustment_review":"off","page_import_batches":"off","page_purchase_import":"off","page_sale_import":"off","page_item_import":"off","page_color_names":"manage","action_quantity_approve":"off","action_invoice_edit":"off","action_invoice_delete":"off","action_order_execute":"off","action_export":"off","page_model":"manage","items":"manage","sales":"manage","invoice_quantity_review":"read"}');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
set local role authenticated;
do $test$
declare
  got text;
begin
  insert into public.items(main_category,sub_category,item_name,color_code,unit_type) values
    ('Order A','A1','Group order 1','1','m'),
    ('Order B',null,'Group order 2','1','m'),
    ('Order A','A2','Group order 3','1','m'),
    ('Order C','C1','Group order 4','1','m');
  -- New groups are appended in the order they were first used.
  select string_agg(main_category, ',' order by position) into got
    from public.item_group_order where level = 'main' and main_category like 'Order %';
  if got <> 'Order A,Order B,Order C' then raise exception 'main groups not appended: %', got; end if;
  select string_agg(sub_category, ',' order by position) into got
    from public.item_group_order where level = 'sub' and main_category = 'Order A';
  if got <> 'A1,A2' then raise exception 'subgroups not appended: %', got; end if;
  if not exists (select 1 from public.item_group_order
    where level = 'sub' and main_category = 'Order B' and sub_category = '')
  then raise exception 'blank subgroup not recorded'; end if;

  -- Moving one main group keeps the rest in their previous order.
  perform public.reorder_item_groups(null, array['Order C','Order A']);
  select string_agg(main_category, ',' order by position) into got
    from public.item_group_order where level = 'main' and main_category like 'Order %';
  if got <> 'Order C,Order A,Order B' then raise exception 'main reorder failed: %', got; end if;

  perform public.reorder_item_groups('Order A', array['A2','A1']);
  select string_agg(sub_category, ',' order by position) into got
    from public.item_group_order where level = 'sub' and main_category = 'Order A';
  if got <> 'A2,A1' then raise exception 'sub reorder failed: %', got; end if;
  if (select position from public.item_group_order where level = 'sub' and main_category = 'Order C') <> 1
  then raise exception 'sub reorder leaked into another main group'; end if;

  -- Renaming a subgroup appends the new name; the order survives.
  update public.items set sub_category = 'A3' where item_name = 'Group order 1';
  select string_agg(sub_category, ',' order by position) into got
    from public.item_group_order where level = 'sub' and main_category = 'Order A';
  if got <> 'A2,A1,A3' then raise exception 'renamed subgroup not appended: %', got; end if;

  begin
    perform public.reorder_item_groups(null, array['Order A','Order A']);
    raise exception 'duplicate names accepted';
  exception when sqlstate '22023' then null;
  end;
  begin
    insert into public.item_group_order(level,main_category,position) values('main','Direct',1);
    raise exception 'direct writes accepted';
  exception when insufficient_privilege then null;
  end;
end
$test$;
-- An assistant without the item groups page cannot reorder.
select set_config('request.jwt.claim.sub','66666666-6666-4666-8666-666666666666',true);
do $test$
begin
  perform public.reorder_item_groups(null, array['Order B']);
  raise exception 'restricted member reordered groups';
exception when insufficient_privilege then null;
end
$test$;
rollback;
