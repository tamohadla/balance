begin;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
set local role authenticated;
do $test$
declare
  customer uuid;
  supplier uuid;
  item uuid;
  sale uuid := gen_random_uuid();
  receipt uuid := gen_random_uuid();
  cheque uuid := gen_random_uuid();
  prices jsonb;
  rev bigint;
  first_number bigint;
begin
  insert into public.business_contacts(kind,name) values('customers','Receipts test') returning id into customer;
  insert into public.business_contacts(kind,name) values('suppliers','Receipts supplier') returning id into supplier;
  insert into public.items(main_category,item_name,color_code,unit_type)
    values('Finance','Receipt example','1','m') returning id into item;
  perform public.create_stock_entry_with_party(sale,'sale','manual',null,null,jsonb_build_array(jsonb_build_object(
    'item_id',item,'move_date',current_date-3,'qty_main',10,'qty_rolls',1)),customer,false);
  select revision into rev from public.stock_entry_groups where id=sale;
  select jsonb_object_agg(id::text,50) into prices from public.finance_invoice_lines(sale);
  perform public.quantity_review_action(sale,public.quantity_review_detail(sale)->>'token','approve','101R',null,null);
  perform public.save_finance_sales_invoice(sale,rev,0,'101R',prices,0,true);

  perform public.set_finance_opening_balance(customer,current_date-30,120.50,'Carried over');
  first_number := public.create_finance_receipt(receipt,customer,current_date-1,'cash',200);
  if public.create_finance_receipt(receipt,customer,current_date-1,'cash',200) is distinct from first_number
  then raise exception 'retrying a receipt recorded it twice'; end if;
  perform public.create_finance_receipt(cheque,customer,current_date,'cheque',150.25,'CHQ-9','Arab Bank',current_date+30,null);

  if not exists (select 1 from public.finance_customer_balances where party_id=customer
      and opening=120.50 and invoiced=500 and received=350.25 and balance=270.25)
  then raise exception 'incorrect customer balance'; end if;
  if (select count(*) from public.finance_customer_ledger where party_id=customer)<>4
  then raise exception 'ledger entries missing'; end if;

  begin
    perform public.create_finance_receipt(gen_random_uuid(),customer,current_date+5,'cash',1);
    raise exception 'future receipt accepted';
  exception when others then if sqlerrm<>'RECEIPT_INVALID' then raise; end if; end;
  begin
    perform public.create_finance_receipt(gen_random_uuid(),customer,current_date,'cash',1.005);
    raise exception 'fractional cents accepted';
  exception when others then if sqlerrm<>'RECEIPT_INVALID' then raise; end if; end;
  begin
    perform public.create_finance_receipt(gen_random_uuid(),customer,current_date,'cash',10,null,null,current_date,null);
    raise exception 'due date on cash accepted';
  exception when others then if sqlerrm<>'RECEIPT_INVALID' then raise; end if; end;
  begin
    perform public.create_finance_receipt(gen_random_uuid(),supplier,current_date,'cash',10);
    raise exception 'receipt for supplier accepted';
  exception when others then if sqlerrm<>'RECEIPT_INVALID' then raise; end if; end;

  begin
    perform public.void_finance_receipt(cheque,' ');
    raise exception 'void without reason accepted';
  exception when others then if sqlerrm<>'RECEIPT_REASON' then raise; end if; end;
  perform public.void_finance_receipt(cheque,'Cheque returned');
  begin
    perform public.void_finance_receipt(cheque,'again');
    raise exception 'double void accepted';
  exception when others then if sqlerrm<>'RECEIPT_ALREADY_VOIDED' then raise; end if; end;
  if not exists (select 1 from public.finance_customer_balances where party_id=customer and balance=420.50)
    or not exists (select 1 from public.finance_customer_ledger where source_id=cheque and amount=0
      and description='Cheque returned' and voided_at is not null)
  then raise exception 'voided receipt still counted'; end if;

  perform public.set_finance_opening_balance(customer,null,0,null);
  if exists (select 1 from public.finance_opening_balances where party_id=customer)
  then raise exception 'opening balance not removed'; end if;
  if (select count(*) from public.operation_events where entity in ('finance_receipts','finance_opening_balances'))<>5
  then raise exception 'receipt audit events missing'; end if;

  begin
    update public.finance_receipts set amount=1 where id=receipt;
    raise exception 'receipt edited directly';
  exception when insufficient_privilege then null; end;
end $test$;

select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
do $test$
begin
  if exists (select 1 from public.finance_receipts) or exists (select 1 from public.finance_customer_ledger)
  then raise exception 'viewer can read receipts'; end if;
  begin
    perform public.create_finance_receipt(gen_random_uuid(),gen_random_uuid(),current_date,'cash',1);
    raise exception 'viewer can record receipts';
  exception when insufficient_privilege then null; end;
  begin
    perform public.set_finance_opening_balance(gen_random_uuid(),current_date,1,null);
    raise exception 'viewer can set opening balances';
  exception when insufficient_privilege then null; end;
end $test$;
rollback;
