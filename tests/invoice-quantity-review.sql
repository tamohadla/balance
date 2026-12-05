begin;
insert into auth.users(id,email_confirmed_at) values
('33333333-3333-4333-8333-333333333333',now()),
('44444444-4444-4444-8444-444444444444',now()) on conflict do nothing;
insert into public.app_members(user_id, display_name, role, is_active, permissions) values
('33333333-3333-4333-8333-333333333333','Audit accountant','assistant',true,'{"invoice_quantity_review":"manage"}'),
('44444444-4444-4444-8444-444444444444','Audit denied','assistant',true,'{"sales":"read"}');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
set local role authenticated;
do $test$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); ret uuid:=gen_random_uuid();
  kg uuid; metres uuid; customer uuid; invoice jsonb; token text; move_id uuid; rev bigint;
  admin constant text:='11111111-1111-4111-8111-111111111111';
  reviewer constant text:='33333333-3333-4333-8333-333333333333';
  denied constant text:='44444444-4444-4444-8444-444444444444';
  moves_before jsonb; prices jsonb;
begin
  insert into public.business_contacts(kind,name) values('customers','Audit test') returning id into customer;
  insert into public.items(main_category,item_name,color_code,unit_type)
    values('Audit','Item kg','1','kg') returning id into kg;
  insert into public.items(main_category,item_name,color_code,unit_type)
    values('Audit','Item m','2','m') returning id into metres;
  perform public.create_stock_entry_with_party(a,'sale','manual','',null,jsonb_build_array(
    jsonb_build_object('item_id',kg,'move_date',current_date,'qty_main',12,'qty_rolls',2),
    jsonb_build_object('item_id',metres,'move_date',current_date,'qty_main',24,'qty_rolls',3)),customer,false);
  perform public.create_stock_entry_with_party(b,'sale','manual','',null,jsonb_build_array(
    jsonb_build_object('item_id',kg,'move_date',current_date - 1,'qty_main',5,'qty_rolls',1)),customer,false);
  perform public.create_stock_return(ret,'sale','',jsonb_build_array(
    jsonb_build_object('item_id',kg,'move_date',current_date,'qty_main',2,'qty_rolls',1)),a,customer,false);
  invoice:=public.quantity_review_list('pending','',null,null,30);
  if invoice->'summary' <> '{"invoices":3,"lines":4,"rolls":7}'::jsonb or invoice->'rows'<>'[]'::jsonb then
    raise exception 'Full summary should include historical invoices and ignore paging';
  end if;
  invoice:=public.quantity_review_list('pending','',current_date,current_date,0);
  if invoice->'summary' <> '{"invoices":2,"lines":3,"rolls":6}'::jsonb then
    raise exception 'Incorrect date-filtered summary';
  end if;
  select jsonb_agg(to_jsonb(m) order by id) into moves_before from public.stock_moves m;
  perform set_config('request.jwt.claim.sub',reviewer,true);
  if exists(select 1 from public.stock_moves) or exists(select 1 from public.finance_sales_invoices)
    or exists(select 1 from public.operation_events) then raise exception 'Auditor data scope expanded';end if;
  invoice:=public.quantity_review_list('pending','Audit',null,null,0);
  if not exists(select 1 from jsonb_array_elements(invoice->'rows') row
    where row->>'id'=a::text and (row->>'kg')::numeric=12 and (row->>'metres')::numeric=24 and (row->>'rolls')::int=5)
  then raise exception 'Incorrect mixed units';end if;
  if (public.quantity_review_detail(ret)->>'is_return')::boolean is not true then raise exception 'Return not flagged';end if;
  invoice:=public.quantity_review_detail(a);
  token:=invoice->>'token';
  begin
    perform public.quantity_review_action(a,token,'approve','22-B',null,null);
    raise exception 'Invalid format accepted';
  exception when others then if sqlerrm<>'REVIEW_NUMBER' then raise;end if;end;
  begin
    perform public.quantity_review_action(a,token,'approve','2B3',null,null);
    raise exception 'Embedded letter accepted';
  exception when others then if sqlerrm<>'REVIEW_NUMBER' then raise;end if;end;
  perform public.quantity_review_action(a,token,'approve','٢۳b',null,null);
  if public.quantity_review_detail(a)->>'number'<>'023B' then raise exception 'Number not normalized';end if;
  if public.quantity_review_detail(a)->>'state'<>'approved' then raise exception 'Approval missing';end if;
  if exists(select 1 from public.finance_sales_register) then raise exception 'Auditor can read the finance register';end if;
  begin
    perform public.quantity_review_action(ret,public.quantity_review_detail(ret)->>'token','approve','0023b',null,null);
    raise exception 'Duplicate number accepted';
  exception when unique_violation then null;end;
  begin
    perform public.quantity_review_action(a,public.quantity_review_detail(a)->>'token','reopen',null,'test',null);
    raise exception 'Auditor can reopen';
  exception when insufficient_privilege then null;end;
  token:=public.quantity_review_detail(ret)->>'token';
  perform public.quantity_review_action(ret,token,'discrepancy',null,'Wrong rolls',null);
  if public.quantity_review_detail(ret)->>'state'<>'correction' then raise exception 'Correction missing';end if;
  token:=public.quantity_review_detail(ret)->>'token';

  perform set_config('request.jwt.claim.sub',admin,true);
  if (select jsonb_agg(to_jsonb(m) order by id) from public.stock_moves m) is distinct from moves_before
    or exists(select 1 from public.finance_sales_invoices) then raise exception 'Review mutated stock or finance';end if;
  if not exists(select 1 from public.finance_sales_register
    where id=a and accountant_number='023B' and quantity_review_state='approved' and status='pending' and total is null and approved_at is null)
    or exists(select 1 from public.finance_customer_sales where party_id=customer)
  then raise exception 'Review number missing from unactioned finance list or changed finance state';end if;
  update public.stock_entry_groups set note='different notes',revision=revision+1 where id=a;
  if public.quantity_review_detail(a)->>'state'<>'approved' then raise exception 'Note invalidated approval';end if;
  select id into move_id from public.stock_moves where entry_group_id=ret;
  select revision into rev from public.stock_entry_groups where id=ret;
  perform public.change_stock_entry(ret,rev,'edit_line',move_id,jsonb_build_object(
    'item_id',kg,'move_date',current_date,'qty_main',1,'qty_rolls',1));
  if public.quantity_review_detail(ret)->>'state'<>'recheck' then raise exception 'Correction did not requeue';end if;
  begin
    perform public.quantity_review_action(ret,token,'approve','002R',null,null);
    raise exception 'Stale review accepted';
  exception when others then if sqlerrm<>'REVIEW_CHANGED' then raise;end if;end;
  perform public.quantity_review_action(ret,public.quantity_review_detail(ret)->>'token','approve','002R',null,null);
  select jsonb_object_agg(id::text,20) into prices from public.finance_invoice_lines(a);
  select revision into rev from public.stock_entry_groups where id=a;
  perform public.save_finance_sales_invoice(a,rev,0,'023B',prices,4,true);
  if public.quantity_review_detail(a)->>'state'<>'approved' then raise exception 'Financial approval invalidated quantities';end if;
  perform public.quantity_review_action(a,public.quantity_review_detail(a)->>'token','renumber','0025B','Paper number corrected',null);
  if (select accountant_number from public.finance_sales_invoices where id=a)<>'025B'
    or (select total from public.finance_sales_invoices where id=a)<>716 then raise exception 'Number change did not preserve financial values';end if;
  update public.business_contacts set name='Audit renamed customer' where id=customer;
  if not exists(select 1 from public.finance_sales_register
      where id=b and current_party_name='Audit renamed customer' and party_name='Audit test' and status='pending')
    or not exists(select 1 from public.finance_sales_register
      where id=a and current_party_name='Audit renamed customer' and party_name='Audit test'
        and status='approved' and quantity_review_state='approved' and total=716)
    or (select party_name from public.finance_sales_invoices where id=a) is distinct from 'Audit test'
  then raise exception 'Customer rename was not shown or altered an approved invoice';end if;
  token:=public.quantity_review_detail(b)->>'token';
  update public.items set item_name='Renamed item',color_name='Renamed color' where id=kg;
  if public.quantity_review_detail(a)->>'state'<>'approved'
    or (select quantity_review_state from public.finance_sales_register where id=a) is distinct from 'approved'
    or public.quantity_review_detail(b)->>'token' is distinct from token
  then raise exception 'Catalog label change affected quantity review';end if;
  update public.items set color_code='3' where id=kg;
  if public.quantity_review_detail(a)->>'state'<>'recheck' then raise exception 'Color code change did not invalidate';end if;
  if public.quantity_review_detail(a)->>'number'<>'025B' then raise exception 'Number lost on recheck';end if;
  perform public.quantity_review_action(a,public.quantity_review_detail(a)->>'token','approve','025B',null,null);
  select id into move_id from public.stock_moves where entry_group_id=a and item_id=metres;
  select revision into rev from public.stock_entry_groups where id=a;
  perform public.change_stock_entry(a,rev,'edit_line',move_id,jsonb_build_object(
    'item_id',metres,'move_date',current_date,'qty_main',25,'qty_rolls',3));
  if public.quantity_review_detail(a)->>'state'<>'recheck' then raise exception 'Approved quantity edit did not requeue';end if;
  perform public.quantity_review_action(b,public.quantity_review_detail(b)->>'token','approve','001S',null,null);
  if public.quantity_review_detail(b)->>'state'<>'approved' then raise exception 'Single-unit invoice did not approve';end if;
  if not exists(select 1 from public.operation_events where record_id=a::text and action='approved'
     and actor_id=reviewer::uuid and (after_data->'snapshot'->'lines') is not null) then
     raise exception 'Approval audit missing';
  end if;
  if not exists(select 1 from public.operation_events where record_id=a::text and action='invalidated')
    or not exists(select 1 from public.operation_events where record_id=ret::text and action='corrected') then
    raise exception 'Invalidation or correction audit missing';
  end if;
  perform set_config('request.jwt.claim.sub',reviewer,true);
  invoice:=public.quantity_review_detail(a);
  if invoice->>'party_name' is distinct from 'Audit renamed customer'
    or invoice->>'financial_state' is distinct from 'approved' or invoice ? 'total' or invoice ? 'discount'
    or exists(select 1 from jsonb_array_elements(invoice->'lines') line where line ? 'price' or line ? 'amount')
    or exists(select 1 from public.finance_sales_invoices)
  then raise exception 'Reviewer financial status missing or finance data leaked';end if;
  if not exists(select 1 from jsonb_array_elements(public.quantity_review_list(null,'renamed customer',null,null,0)->'rows') row
     where row->>'id'=a::text and row->>'customer'='Audit renamed customer'
       and row->>'financial_state'='approved' and row->>'state'='recheck')
  then raise exception 'Review list conflated finance and quantity approval';end if;
  perform set_config('request.jwt.claim.sub',denied,true);
  if app_private.finance_invoice_current_customer_name(a) is not null then
    raise exception 'Restricted user can resolve finance customer name';
  end if;
  begin
    perform public.quantity_review_detail(a);
    raise exception 'Assistant with sales read can use audit';
  exception when insufficient_privilege then null;end;
  perform set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
  begin
    perform public.quantity_review_list(null,'',null,null,0);
    raise exception 'Viewer can use audit';
  exception when insufficient_privilege then null;end;
end $test$;
rollback;
