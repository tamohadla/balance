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
  delivery uuid; target uuid; preview jsonb; old_total numeric; old_version integer;
  moves_before jsonb; prices jsonb; extras jsonb;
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
  token:=public.quantity_review_detail(b)->>'token';
  update public.items set item_name='Renamed item',color_name='Renamed color' where id=kg;
  if public.quantity_review_detail(a)->>'state'<>'approved'
    or (select quantity_review_state from public.finance_sales_register where id=a) is distinct from 'approved'
    or public.quantity_review_detail(b)->>'token' is distinct from token
  then raise exception 'Catalog label change affected quantity review';end if;
  update public.items set color_code='3' where id=kg;
  if public.quantity_review_detail(a)->>'state' is distinct from 'approved'
    or public.quantity_review_detail(b)->>'token' is distinct from token
    or public.quantity_review_detail(a)->>'number' is distinct from '025B'
    then raise exception 'Catalog code edit affected approval, token or number'; end if;
  select id into move_id from public.stock_moves where entry_group_id=a and item_id=metres;
  select revision into rev from public.stock_entry_groups where id=a;
  if (select public.sale_document(g)->>'number' from public.stock_entry_groups g where id=a) is distinct from '025B'
    or not exists(select 1 from public.stock_entry_groups g cross join lateral public.find_original_sale(g.party_id,g.cash_customer,'٠٢٥b') found where g.id=a and found.id=a)
  then raise exception 'Renumbered sale not discoverable';end if;
  begin
  perform public.change_stock_entry(a,rev,'edit_line',move_id,jsonb_build_object(
    'item_id',metres,'move_date',current_date,'qty_main',25,'qty_rolls',3));
    raise exception 'Accepted edit after financial approval';
  exception when raise_exception then
    if sqlerrm not like 'الفاتورة معتمدة%' then raise; end if;
  end;
  if public.quantity_review_detail(a)->>'state' is distinct from 'approved' then raise exception 'Blocked edit invalidated review'; end if;
  perform public.quantity_review_action(b,public.quantity_review_detail(b)->>'token','approve','001S',null,null);
  if public.quantity_review_detail(b)->>'state'<>'approved' then raise exception 'Single-unit invoice did not approve';end if;
  if not exists(select 1 from public.operation_events where record_id=a::text and action='approved'
     and actor_id=reviewer::uuid and (after_data->'snapshot'->'lines') is not null) then
     raise exception 'Approval audit missing';
  end if;
  -- A different item ID must still invalidate a quantity-only approval.
  insert into public.items(main_category,item_name,color_code,unit_type)
    values ('Audit','Replacement','4','kg') returning id into move_id;
  update public.stock_moves set item_id=move_id where entry_group_id=b;
  if public.quantity_review_detail(b)->>'state' is distinct from 'recheck' then raise exception 'Replacement missed'; end if;
  if not exists(select 1 from public.operation_events where record_id=b::text and action='invalidated')
    or not exists(select 1 from public.operation_events where record_id=ret::text and action='corrected') then
    raise exception 'Invalidation or correction audit missing';
  end if;
  perform set_config('request.jwt.claim.sub',reviewer,true);
  invoice:=public.quantity_review_detail(a);
  if invoice->>'financial_state' is distinct from 'approved' or invoice ? 'total' or invoice ? 'discount'
    or exists(select 1 from jsonb_array_elements(invoice->'lines') line where line ? 'price' or line ? 'amount')
    or exists(select 1 from public.finance_sales_invoices)
  then raise exception 'Reviewer financial status missing or finance data leaked';end if;
  if not exists(select 1 from jsonb_array_elements(public.quantity_review_list(null,'Audit',null,null,0)->'rows') row
     where row->>'id'=a::text and row->>'financial_state'='approved' and row->>'state'='approved')
  then raise exception 'Review list conflated finance and quantity approval';end if;
  perform set_config('request.jwt.claim.sub',denied,true);
  begin
    perform public.quantity_review_detail(a);
    raise exception 'Assistant with sales read can use audit';
  exception when insufficient_privilege then null;end;
  perform set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
  begin
    perform public.quantity_review_list(null,'',null,null,0);
    raise exception 'Viewer can use audit';
  exception when insufficient_privilege then null;end;
  perform set_config('request.jwt.claim.sub',admin,true);
  perform public.quantity_review_action(b,public.quantity_review_detail(b)->>'token','approve','001S',null,null);
  -- A draft on just the incoming delivery must not price the other lines at zero.
  begin
    delivery:=gen_random_uuid();
    perform public.create_stock_entry_with_party(delivery,'sale','manual','partial',null,jsonb_build_array(
      jsonb_build_object('item_id',kg,'move_date',current_date,'qty_main',7,'qty_rolls',1)),customer,false);
    select revision into rev from public.stock_entry_groups where id=delivery;
    select jsonb_object_agg(id,12) into prices from public.finance_invoice_lines(delivery);
    perform public.save_finance_sales_invoice(delivery,rev,0,null,prices,0,false);
    perform set_config('request.jwt.claim.sub',reviewer,true);
    token:=public.quantity_review_detail(delivery)->>'token';
    preview:=public.attach_delivery(delivery,token,'001S');
    perform public.attach_delivery(delivery,token,'001S',preview->>'confirmation',current_date);
    perform set_config('request.jwt.claim.sub',admin,true);
    if not exists(select from public.finance_invoice_quick_view(array[b])
      where draft='current' and not approved and total is null and lines @> '[{"price":null},{"price":12}]')
    then raise exception 'Partial pricing lost'; end if;
    raise exception 'rollback partial case';
  exception when raise_exception then if sqlerrm<>'rollback partial case' then raise; end if;end;
  -- Keep the original regression cases below independent of the draft examples.
  begin
    delivery:=gen_random_uuid();
    perform public.create_stock_entry_with_party(delivery,'sale','manual','delivery',null,jsonb_build_array(
      jsonb_build_object('item_id',kg,'move_date',current_date,'qty_main',7,'qty_rolls',1)),customer,false);
    select revision into rev from public.stock_entry_groups where id=b;
    select jsonb_object_agg(id,10) into prices from public.finance_invoice_lines(b);
    perform public.save_finance_sales_invoice(b,rev,0,'001S',prices,2,false);
    select revision into rev from public.stock_entry_groups where id=delivery;
    select jsonb_object_agg(id,12) into prices from public.finance_invoice_lines(delivery);
    select jsonb_build_array(jsonb_build_object('type',id,'amount',15,'note','charge'))
      into extras from public.finance_adjustment_types where kind='charge' limit 1;
    perform public.save_finance_sales_invoice(delivery,rev,0,null,prices,3,false,extras);
    select jsonb_agg(to_jsonb(m) order by id) into moves_before from public.stock_moves m;
    perform set_config('request.jwt.claim.sub',reviewer,true);
    token:=public.quantity_review_detail(delivery)->>'token';
    preview:=public.attach_delivery(delivery,token,'001S');
    if not (preview->>'preserve_draft')::boolean or preview::text like '%"price"%' then
      raise exception 'Bad preview or price disclosure'; end if;
    begin
      perform public.pending_delivery_prices(a);
      raise exception 'Reviewer read prices';
    exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claim.sub',admin,true);
    perform public.save_finance_sales_invoice(delivery,rev,1,null,prices,3,false,extras);
    perform set_config('request.jwt.claim.sub',reviewer,true);
    begin
      perform public.attach_delivery(delivery,token,'001S',preview->>'confirmation',current_date);
      raise exception 'Stale draft confirmation accepted';
    exception when raise_exception then if sqlerrm<>'REVIEW_CHANGED' then raise; end if; end;
    for pass in 1..2 loop
      token:=public.quantity_review_detail(delivery)->>'token';
      preview:=public.attach_delivery(delivery,token,'001S');
      perform public.attach_delivery(delivery,token,'001S',preview->>'confirmation',current_date);
      perform set_config('request.jwt.claim.sub',admin,true);
      if not exists(select from public.finance_invoice_quick_view(array[b])
        where draft='current' and not approved and total=144 and discount=5
          and jsonb_array_length(adjustments)=1 and jsonb_array_length(lines)=2
          and lines @> '[{"price":10},{"price":12}]')
        or exists(select from public.finance_sales_invoices where id=delivery)
        or (select jsonb_agg(to_jsonb(m) order by id) from public.stock_moves m) is distinct from moves_before
      then raise exception 'Draft lost, duplicated, approved or stock changed'; end if;
      perform public.detach_delivery(b,delivery,public.quantity_review_detail(b)->>'token');
      if not exists(select from public.finance_invoice_quick_view(array[b]) where draft='current' and total=48 and discount=2)
        or not exists(select from public.finance_invoice_quick_view(array[delivery]) where draft='current' and total=96 and discount=3)
      then raise exception 'Detach lost prices or adjustments';end if;
      perform public.quantity_review_action(b,public.quantity_review_detail(b)->>'token','approve','001S',null,null);
    end loop;
    token:=public.quantity_review_detail(delivery)->>'token';
    preview:=public.attach_delivery(delivery,token,'025B');
    perform public.attach_delivery(delivery,token,'025B',preview->>'confirmation',current_date);
    invoice:=public.pending_delivery_prices(a);
    if (invoice->>'discount')::numeric<>7 or jsonb_array_length(invoice->'adjustments')<>1
      or invoice->'lines'->0->>'price'<>'12' or (select total from public.finance_sales_invoices where id=a)<>716
    then raise exception 'Approved snapshot overwritten or pending draft lost'; end if;
    raise exception 'rollback draft cases';
  exception when raise_exception then if sqlerrm<>'rollback draft cases' then raise; end if;end;
  foreach target in array array[b,a] loop
    delivery:=gen_random_uuid();
    perform public.create_stock_entry_with_party(delivery,'sale','manual','delivery',null,jsonb_build_array(
      jsonb_build_object('item_id',kg,'move_date',current_date+1,'qty_main',7,'qty_rolls',1)),customer,false);
    select total,version into old_total,old_version from public.finance_sales_invoices where id=target;
    select jsonb_agg(to_jsonb(m) order by id) into moves_before from public.stock_moves m;
    perform set_config('request.jwt.claim.sub',reviewer,true);
    token:=public.quantity_review_detail(delivery)->>'token';
    invoice:=public.quantity_review_detail(target);
    begin
      perform public.quantity_review_action(delivery,token,'approve',invoice->>'number',null,null);
      raise exception 'Duplicate did not request confirmation';
    exception when unique_violation then null; end;
    preview:=public.attach_delivery(delivery,token,invoice->>'number');
    begin
      perform public.attach_delivery(delivery,token,invoice->>'number','stale',current_date);
      raise exception 'Accepted stale preview';
    exception when raise_exception then if sqlerrm<>'REVIEW_CHANGED' then raise; end if; end;
    perform public.attach_delivery(delivery,token,invoice->>'number',preview->>'confirmation',current_date);
    if public.quantity_review_detail(target)->>'state'<>'approved' then raise exception 'Combined review missing'; end if;
    perform set_config('request.jwt.claim.sub',admin,true);
    if exists(select from public.finance_sales_register where id=delivery)
      or (select jsonb_agg(to_jsonb(m) order by id) from public.stock_moves m) is distinct from moves_before
      or (select total from public.finance_sales_invoices where id=target) is distinct from old_total
      or (select needs_reprice from public.finance_sales_register where id=target) is distinct from (target=a)
    then raise exception 'Delivery counted twice or previous approval lost'; end if;
    if target=b then
      perform public.detach_delivery(target,delivery,public.quantity_review_detail(target)->>'token');
      if public.quantity_review_detail(delivery)->>'number' is not null
        or public.quantity_review_detail(delivery)->>'state'<>'pending'
        or public.quantity_review_detail(target)->>'state'<>'recheck'
        or (select jsonb_agg(to_jsonb(m) order by id) from public.stock_moves m) is distinct from moves_before
      then raise exception 'Invalid detach'; end if;
      begin
        select revision into rev from public.stock_entry_groups where id=delivery;
        perform public.change_stock_entry(delivery,rev,'delete_group',null,null);
        if exists(select from public.stock_moves where entry_group_id=delivery) then raise exception 'Group deletion failed';end if;
        raise exception 'rollback deletion check';
      exception when raise_exception then if sqlerrm<>'rollback deletion check' then raise;end if;end;
      perform public.quantity_review_action(target,public.quantity_review_detail(target)->>'token','approve','001S',null,null);
      token:=public.quantity_review_detail(delivery)->>'token';
      preview:=public.attach_delivery(delivery,token,'001S');
      perform public.attach_delivery(delivery,token,'001S',preview->>'confirmation',current_date);
    else
      begin
        perform public.detach_delivery(target,delivery,public.quantity_review_detail(target)->>'token');
        raise exception 'Allowed financially approved detach';
      exception when raise_exception then if sqlerrm<>'DETACH_APPROVED' then raise;end if;end;
    end if;
    select revision into rev from public.stock_entry_groups where id=target;
    select jsonb_object_agg(id,10) into prices from public.finance_invoice_lines(target);
    perform public.save_finance_sales_invoice(target,rev,coalesce(old_version,0),invoice->>'number',prices,1,true);
    if (select total from public.finance_sales_invoices where id=target) is distinct from
      (select sum(quantity*10)-1 from public.finance_invoice_lines(target))
      or (select needs_reprice from public.finance_sales_register where id=target)
      or (select public.sale_document(g)->>'number' from public.stock_entry_groups g where id=delivery) is distinct from invoice->>'number'
    then raise exception 'Incorrect replacement'; end if;
  end loop;
  if (select qty_main from public.stock_return_remaining(a) where item_id=kg) is distinct from 18::numeric then
    raise exception 'Return balance missed deliveries or prior returns'; end if;
  insert into public.business_contacts(kind,name) values('customers','Different customer') returning id into customer;
  delivery:=gen_random_uuid();
  perform public.create_stock_entry_with_party(delivery,'sale','manual','other',null,jsonb_build_array(
    jsonb_build_object('item_id',kg,'move_date',current_date,'qty_main',7,'qty_rolls',1)),customer,false);
  begin
    perform public.attach_delivery(delivery,public.quantity_review_detail(delivery)->>'token','025B');
    raise exception 'Different customer accepted';
  exception when raise_exception then if sqlerrm<>'DELIVERY_PARTY' then raise; end if; end;
end $test$;
rollback;
