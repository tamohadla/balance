begin;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
set local role authenticated;
do $test$
declare
  cash_party uuid;
  item uuid;
  sale uuid := gen_random_uuid();
  returned uuid := gen_random_uuid();
  draft uuid := gen_random_uuid();
  prices jsonb;
  rev bigint;
begin
  select id into strict cash_party from public.business_contacts where system_key='cash_customer' and kind='customers';
  insert into public.items(main_category,item_name,color_code,unit_type)
    values('Finance','Cash example','1','m') returning id into item;

  -- A cash sale keeps no party on the inventory side.
  perform public.create_stock_entry_with_party(sale,'sale','manual','Walk-in buyer',null,jsonb_build_array(jsonb_build_object(
    'item_id',item,'move_date',current_date-2,'qty_main',10,'qty_rolls',1)),null,true);
  if exists (select 1 from public.stock_entry_groups where id=sale and (party_id is not null or not cash_customer))
  then raise exception 'cash sale changed on the inventory side'; end if;

  select revision into rev from public.stock_entry_groups where id=sale;
  select jsonb_object_agg(id::text,30) into prices from public.finance_invoice_lines(sale);
  perform public.quantity_review_action(sale,public.quantity_review_detail(sale)->>'token','approve','301C',null,null);
  perform public.save_finance_sales_invoice(sale,rev,0,'301C',prices,0,true);

  -- Its financial invoice belongs to the cash account and posts receivables to it.
  if not exists (select 1 from public.finance_sales_invoices where id=sale
      and party_id=cash_party and party_name='عميل نقدي' and cash_customer and reference='Walk-in buyer')
  then raise exception 'cash invoice not on the cash account'; end if;
  if not exists (select 1 from public.finance_sales_register where id=sale and party_id=cash_party)
  then raise exception 'cash invoice missing from the cash customer page'; end if;
  if exists (select 1 from public.finance_journal j join public.finance_accounts a on a.id=j.account_id
      where j.source_id=sale and a.system_key='receivables' and j.party_id is distinct from cash_party)
  then raise exception 'receivables posted without the cash account'; end if;
  if not exists (select 1 from public.finance_customer_balances where party_id=cash_party and invoiced=300 and balance=300)
  then raise exception 'cash invoice missing from the cash statement'; end if;

  -- A return from the cash sale reduces the same account.
  perform public.create_stock_return(returned,'sale',null,jsonb_build_array(jsonb_build_object(
    'item_id',item,'move_date',current_date-1,'qty_main',2,'qty_rolls',1)),sale,null,true);
  select revision into rev from public.stock_entry_groups where id=returned;
  select jsonb_object_agg(id::text,30) into prices from public.finance_invoice_lines(returned);
  perform public.quantity_review_action(returned,public.quantity_review_detail(returned)->>'token','approve','302R',null,null);
  perform public.save_finance_sales_invoice(returned,rev,0,'302R',prices,0,true);
  if not exists (select 1 from public.finance_customer_balances where party_id=cash_party and invoiced=240 and balance=240)
  then raise exception 'cash return missing from the cash statement'; end if;

  -- The day's cash is recorded with a normal receipt and closes the account.
  perform public.create_finance_receipt(gen_random_uuid(),cash_party,current_date,'cash',240);
  if not exists (select 1 from public.finance_customer_balances where party_id=cash_party and received=240 and balance=0)
  then raise exception 'receipt did not close the cash account'; end if;

  -- Drafts of cash sales are saved on the account too.
  perform public.create_stock_entry_with_party(draft,'sale','manual',null,null,jsonb_build_array(jsonb_build_object(
    'item_id',item,'move_date',current_date,'qty_main',1,'qty_rolls',1)),null,true);
  select revision into rev from public.stock_entry_groups where id=draft;
  select jsonb_object_agg(id::text,30) into prices from public.finance_invoice_lines(draft);
  perform public.save_finance_sales_invoice(draft,rev,0,null,prices,0,false);
  if not exists (select 1 from public.finance_sales_invoices where id=draft and party_id=cash_party and approved_at is null)
  then raise exception 'cash draft not on the cash account'; end if;

  -- One continuous statement: no seasons.
  begin
    perform public.create_finance_season(cash_party,'Cash season',current_date-30,null);
    raise exception 'season started for the cash account';
  exception when others then if sqlerrm<>'SEASON_CASH_CUSTOMER' then raise; end if; end;

  -- Sales reach the account through the cash button, not the party search.
  if exists (select 1 from public.search_stock_entry_parties('sale','نقدي') where id=cash_party)
  then raise exception 'cash account offered as a named party'; end if;

  -- Users cannot mark another contact as the cash account.
  begin
    update public.business_contacts set system_key=null where id=cash_party;
    raise exception 'system key changed by a user';
  exception when insufficient_privilege then null; end;
end;
$test$;
rollback;
