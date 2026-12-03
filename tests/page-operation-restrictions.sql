begin;
-- Synthetic user and items; all writes roll back.
insert into auth.users(id,email_confirmed_at) values('33333333-3333-4333-8333-333333333333',now());
insert into public.app_members(user_id,display_name,role,is_active,permissions)
 values('33333333-3333-4333-8333-333333333333','Permission test','assistant',true,
 '{"sales":"manage","orders":"manage","page_sale_return":"off","action_invoice_edit":"off","action_invoice_delete":"off","action_order_execute":"off"}');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
set local role authenticated;
insert into public.items(id,main_category,item_name,color_code,unit_type)
 values('44444444-4444-4444-8444-444444444444','Permission','Test','1','kg');
select public.create_stock_entry('55555555-5555-4555-8555-555555555555','sale','manual',null,null,
 '[{"item_id":"44444444-4444-4444-8444-444444444444","move_date":"2026-12-01","qty_main":1,"qty_rolls":1}]'::jsonb);
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
do $test$
begin
 if not public.valid_section_permissions('{"sales":"manage","page_sale_return":"off"}') or
 public.valid_section_permissions('{"page_sale_return":"manage"}') then raise exception 'invalid restriction validation';end if;
 if public.operation_allowed('action_invoice_edit') then raise exception 'restriction not applied';end if;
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
