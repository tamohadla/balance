begin;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
set local role authenticated;
do $test$
declare
  customer uuid;
  item uuid;
  sale uuid := gen_random_uuid();
  receipt uuid := gen_random_uuid();
  expense uuid := gen_random_uuid();
  transfer uuid := gen_random_uuid();
  prices jsonb;
  rev bigint;
  pipe uuid;
  stencil uuid;
  pipe_account uuid;
  box uuid;
  bank uuid;
  fuel uuid;
  number bigint;
  new_type uuid;
begin
  select id, account_id into pipe, pipe_account from public.finance_adjustment_types where name = 'خصم مواسير';
  select id into stencil from public.finance_adjustment_types where name = 'شبلونة';
  if pipe_account is null or (select code from public.finance_accounts where id = pipe_account) !~ '^44[0-9]{2}$'
  then raise exception 'discount types need their own sub-account'; end if;
  select id into box from public.finance_accounts where system_key = 'cash';
  select id into bank from public.finance_accounts where system_key = 'bank';

  insert into public.business_contacts(kind,name) values('customers','Journal test') returning id into customer;
  insert into public.items(main_category,item_name,color_code,unit_type)
    values('Finance','Journal example','1','m') returning id into item;
  perform public.create_stock_entry_with_party(sale,'sale','manual',null,null,jsonb_build_array(jsonb_build_object(
    'item_id',item,'move_date',current_date-3,'qty_main',10,'qty_rolls',1)),customer,false);
  select revision into rev from public.stock_entry_groups where id=sale;
  select jsonb_object_agg(id::text,50) into prices from public.finance_invoice_lines(sale);
  perform public.quantity_review_action(sale,public.quantity_review_detail(sale)->>'token','approve','201J',null,null);
  -- 500 of goods + 30 stencil - 40 pipe discount - 10 general discount = 480.
  perform public.save_finance_sales_invoice(sale,rev,0,'201J',prices,10,true,jsonb_build_array(
    jsonb_build_object('type',stencil,'amount',30),jsonb_build_object('type',pipe,'amount',40)));

  if (select sum(amount) from public.finance_journal where source_id = sale) <> 0
  then raise exception 'invoice entry does not balance'; end if;
  if (select amount from public.finance_journal where source_id = sale and account_id = pipe_account) <> 40
  then raise exception 'pipe discount not posted to its sub-account'; end if;
  if (select -amount from public.finance_journal j join public.finance_accounts a on a.id = j.account_id
      where j.source_id = sale and a.system_key = 'sales_goods') <> 500
  then raise exception 'goods sales must exclude charges and discounts'; end if;

  perform public.record_finance_receipt(receipt,customer,current_date,'transfer',300,box);
  if (select account_id from public.finance_journal where source_id = receipt and amount > 0) <> box
  then raise exception 'receipt not placed in the chosen cash account'; end if;

  select id into fuel from public.finance_accounts where code = '5101';
  number := public.create_finance_cash_entry(expense,current_date,'expense',box,fuel,75.5,null,'Delivery');
  if public.create_finance_cash_entry(expense,current_date,'expense',box,fuel,75.5,null,'Delivery') <> number
  then raise exception 'retrying a cash entry recorded it twice'; end if;
  perform public.create_finance_cash_entry(transfer,current_date,'transfer',box,bank,100,null,null);
  if (select sum(amount) from public.finance_journal where account_id = box) <> 124.5
  then raise exception 'incorrect cash box balance'; end if;

  begin
    perform public.create_finance_cash_entry(gen_random_uuid(),current_date,'expense',box,pipe_account,5,null,null);
    raise exception 'expense on a revenue account accepted';
  exception when others then if sqlerrm<>'CASH_ENTRY_INVALID' then raise; end if; end;
  begin
    perform public.create_finance_cash_entry(gen_random_uuid(),current_date,'expense',fuel,box,5,null,null);
    raise exception 'expense paid from a non-cash account accepted';
  exception when others then if sqlerrm<>'CASH_ENTRY_INVALID' then raise; end if; end;

  perform public.void_finance_cash_entry(transfer,'Typed twice');
  if (select sum(amount) from public.finance_journal where account_id = box) <> 224.5
  then raise exception 'voided entry still posted'; end if;
  perform public.set_finance_reviewed('cash',expense,true);
  if (select reviewed_at from public.finance_cash_entries where id = expense) is null
  then raise exception 'review mark not saved'; end if;

  if (select sum(amount) from public.finance_journal) <> 0
  then raise exception 'the journal does not balance'; end if;

  insert into public.finance_adjustment_types(name,kind) values('خصم كمية','discount') returning id into new_type;
  if not exists (select 1 from public.finance_adjustment_types t join public.finance_accounts a on a.id = t.account_id
      where t.id = new_type and a.name = 'خصم كمية' and a.code ~ '^44[0-9]{2}$')
  then raise exception 'new discount types need a sub-account'; end if;
  perform public.update_finance_account((select account_id from public.finance_adjustment_types where id = new_type),'خصم كميات',true);
  if (select name from public.finance_adjustment_types where id = new_type) <> 'خصم كميات'
  then raise exception 'renaming the account must rename its type'; end if;

  perform public.create_finance_account((select id from public.finance_accounts where code = '51'),'صيانة');
  if not exists (select 1 from public.finance_accounts where code = '5105' and name = 'صيانة' and kind = 'expense')
  then raise exception 'sub-account code or kind incorrect'; end if;
  begin
    perform public.update_finance_account(box,'الصندوق',false);
    raise exception 'system account closed';
  exception when others then if sqlerrm<>'ACCOUNT_INVALID' then raise; end if; end;
  if not exists (select 1 from public.operation_events where entity = 'finance_cash_entries' and record_id = expense::text)
  then raise exception 'cash entries are not audited'; end if;
end
$test$;
rollback;
