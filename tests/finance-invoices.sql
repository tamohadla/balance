begin;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
set local role authenticated;
do $test$
declare
  customer uuid;
  item uuid;
  sale uuid := gen_random_uuid();
  returned uuid := gen_random_uuid();
  inputs jsonb;
  prices jsonb;
  rev bigint;
begin
  insert into public.business_contacts(kind,name) values('customers','Finance test') returning id into customer;
  insert into public.items(main_category,item_name,color_code,unit_type)
    values('Finance','Example','1','kg') returning id into item;
  inputs := jsonb_build_array(jsonb_build_object(
    'item_id',item,'move_date',current_date-1,'qty_main',10.125,'qty_rolls',2));
  perform public.create_stock_entry_with_party(sale,'sale','manual','Warehouse reference',null,inputs,customer,false);
  select revision into rev from public.stock_entry_groups where id=sale;
  select jsonb_object_agg(id::text,20.22) into prices from public.finance_invoice_lines(sale);
  begin
    perform public.save_finance_sales_invoice(sale,rev,0,'1234',prices,4.73,false);
    raise exception 'Number without suffix accepted';
  exception when others then if sqlerrm<>'REVIEW_NUMBER' then raise; end if; end;
  perform public.save_finance_sales_invoice(sale,rev,0,'0001a',prices,4.73,false);
  if not exists(select 1 from public.finance_sales_register where id=sale and status='priced' and accountant_number='001A')
      or exists (select 1 from public.finance_customer_sales where party_id=customer)
  then raise exception 'incorrect draft state'; end if;
  if not exists(select 1 from public.finance_sales_register where id=sale and priced_total=200.00
      and line_count=1 and priced_lines=1 and quantity_kg=10.125 and quantity_m is null and rolls=2)
  then raise exception 'draft total or quantities missing from register'; end if;
  if public.quantity_review_detail(sale)->>'financial_state' is distinct from 'priced'
  then raise exception 'Draft pricing state missing from review'; end if;
  begin
    perform public.save_finance_sales_invoice(sale,rev,1,'001A',prices,4.73,true);
    raise exception 'Financial approval bypassed quantity review';
  exception when others then if sqlerrm<>'FINANCE_QUANTITIES_NOT_APPROVED' then raise; end if; end;
  perform public.quantity_review_action(sale,public.quantity_review_detail(sale)->>'token','approve','001A',null,null);
  perform public.save_finance_sales_invoice(sale,rev,1,'001A',prices,4.73,true);
  if (select total from public.finance_sales_invoices where id=sale) is distinct from 200.00::numeric
  then raise exception 'incorrect exact invoice total'; end if;
  begin
    perform public.save_finance_sales_invoice(sale,rev,2,'002',prices,0,true);
    raise exception 'duplicate approval accepted';
  exception when others then if sqlerrm<>'FINANCE_ALREADY_APPROVED' then raise; end if; end;

  inputs := jsonb_build_array(jsonb_build_object(
    'item_id',item,'move_date',current_date,'qty_main',2,'qty_rolls',1));
  perform public.create_stock_return(returned,'sale',null,inputs,sale,customer,false);
  select revision into rev from public.stock_entry_groups where id=returned;
  if (select suggested_price from public.finance_invoice_lines(returned)) is distinct from 20.22::numeric
  then raise exception 'expected original invoice price suggestion'; end if;
  select jsonb_object_agg(id::text,20.22) into prices from public.finance_invoice_lines(returned);
  begin
    perform public.save_finance_sales_invoice(returned,rev,0,'1a',prices,0,false);
    raise exception 'duplicate accountant number accepted';
  exception when unique_violation then null; end;
  perform public.quantity_review_action(returned,public.quantity_review_detail(returned)->>'token','approve','002R',null,null);
  -- Charges and discounts are named lines; the net flips sign on a return.
  perform public.save_finance_sales_invoice(returned,rev,0,'002R',prices,0,false,jsonb_build_array(
    jsonb_build_object('type',(select id from public.finance_adjustment_types where name='شبلونة'),'amount',10,'note','2 colours'),
    jsonb_build_object('type',(select id from public.finance_adjustment_types where name='خصم مواسير'),'amount',5.44)));
  if not exists (select 1 from public.finance_sales_register where id=returned and priced_total=-45.00)
    or (select adjustments->0->>'name' from public.finance_sales_invoices where id=returned) is distinct from 'شبلونة'
  then raise exception 'adjustments missing from draft total'; end if;
  begin
    perform public.save_finance_sales_invoice(returned,rev,1,'002R',prices,0,false,jsonb_build_array(
      jsonb_build_object('type',(select id from public.finance_adjustment_types where name='خصم مواسير'),'amount',41)));
    raise exception 'negative net accepted';
  exception when others then if sqlerrm<>'FINANCE_INVALID_VALUES' then raise; end if; end;
  begin
    perform public.save_finance_sales_invoice(returned,rev,1,'002R',prices,0,false,jsonb_build_array(
      jsonb_build_object('type',gen_random_uuid(),'amount',1)));
    raise exception 'unknown adjustment type accepted';
  exception when others then if sqlerrm<>'FINANCE_INVALID_VALUES' then raise; end if; end;
  perform public.save_finance_sales_invoice(returned,rev,1,'002R',prices,0,true);
  if not exists (select 1 from public.finance_customer_sales
    where party_id=customer and sales=200 and returns=40.44 and net=159.56)
  then raise exception 'incorrect customer sales/return aggregates'; end if;

  update public.stock_entry_groups set note='Revised reference', revision=revision+1 where id=sale;
  if not exists (select 1 from public.finance_sales_register
    where id=sale and source_changed and reference='Warehouse reference' and total=200)
  then raise exception 'approved snapshot changed'; end if;
  if (select count(*) from public.operation_events where entity='finance_sales_invoices')<>4
  then raise exception 'missing finance audit events'; end if;
end $test$;

select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
do $test$
begin
  if exists (select 1 from public.finance_sales_invoices)
    or exists (select 1 from public.finance_sales_register)
    or exists (select 1 from public.finance_customer_sales)
  then raise exception 'viewer can read finance'; end if;
  begin
    perform public.save_finance_sales_invoice(null,0,0,null,'{}',0,false);
    raise exception 'viewer can save finance';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.finance_sales_invoices;
    raise exception 'viewer can delete finance';
  exception when insufficient_privilege then null; end;
  if exists (select 1 from public.finance_adjustment_types)
  then raise exception 'viewer can read adjustment types'; end if;
  begin
    insert into public.finance_adjustment_types(name,kind) values('x','charge');
    raise exception 'viewer can add adjustment types';
  exception when insufficient_privilege then null; end;
end $test$;
rollback;
