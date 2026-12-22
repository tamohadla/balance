begin;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
set local role authenticated;
do $test$
declare
  customer uuid;
  item uuid;
  first_sale uuid := gen_random_uuid();
  second_sale uuid := gen_random_uuid();
  returned uuid := gen_random_uuid();
  draft uuid := gen_random_uuid();
  receipt uuid := gen_random_uuid();
  autumn uuid;
  winter uuid;
  spring uuid;
  invoice uuid;
  invoice_number text;
  prices jsonb;
  rev bigint;
begin
  insert into public.business_contacts(kind,name) values('customers','Seasons test') returning id into customer;
  insert into public.items(main_category,item_name,color_code,unit_type)
    values('Finance','Season example','1','m') returning id into item;
  autumn := public.create_finance_season(customer,'Autumn',current_date-30,null);
  perform public.create_stock_entry_with_party(first_sale,'sale','manual',null,null,jsonb_build_array(jsonb_build_object(
    'item_id',item,'move_date',current_date-20,'qty_main',10,'qty_rolls',1)),customer,false);
  perform public.create_stock_entry_with_party(second_sale,'sale','manual',null,null,jsonb_build_array(jsonb_build_object(
    'item_id',item,'move_date',current_date-5,'qty_main',20,'qty_rolls',1)),customer,false);
  perform public.create_stock_return(returned,'sale',null,jsonb_build_array(jsonb_build_object(
    'item_id',item,'move_date',current_date-2,'qty_main',2,'qty_rolls',1)),first_sale,customer,false);
  foreach invoice in array array[first_sale,second_sale,returned] loop
    invoice_number := case invoice when first_sale then '201S' when second_sale then '202S' else '203R' end;
    select revision into rev from public.stock_entry_groups where id=invoice;
    select jsonb_object_agg(id::text,10) into prices from public.finance_invoice_lines(invoice);
    perform public.quantity_review_action(invoice,public.quantity_review_detail(invoice)->>'token','approve',invoice_number,null,null);
    perform public.save_finance_sales_invoice(invoice,rev,0,invoice_number,prices,0,true);
  end loop;

  -- Seasons only start after the latest one.
  begin
    perform public.create_finance_season(customer,'Late',current_date-31,null);
    raise exception 'season before the latest accepted';
  exception when others then if sqlerrm<>'SEASON_START' then raise; end if; end;
  winter := public.create_finance_season(customer,'Winter',current_date-10,null);
  if (select season_id from public.finance_invoice_season_map where invoice_id=first_sale) is distinct from autumn
    or (select season_id from public.finance_invoice_season_map where invoice_id=second_sale) is distinct from winter
    or (select season_id from public.finance_invoice_season_map where invoice_id=returned) is distinct from autumn
  then raise exception 'automatic seasons are wrong'; end if;

  perform public.create_finance_receipt(receipt,customer,current_date,'cash',150);
  perform public.set_finance_receipt_allocations(receipt,jsonb_build_array(
    jsonb_build_object('season',autumn,'amount',50),jsonb_build_object('season',winter,'amount',50)));
  if not exists (select 1 from public.finance_season_summary where id=autumn and sales=100 and returns=-20 and paid=50 and balance=30)
    or not exists (select 1 from public.finance_season_summary where id=winter and sales=200 and paid=50 and balance=150)
  then raise exception 'season balances are wrong'; end if;
  begin
    perform public.set_finance_receipt_allocations(receipt,jsonb_build_array(jsonb_build_object('season',autumn,'amount',151)));
    raise exception 'over-allocation accepted';
  exception when others then if sqlerrm<>'ALLOCATION_EXCEEDS' then raise; end if; end;

  perform public.set_finance_invoice_season(second_sale,autumn);
  if not exists (select 1 from public.finance_season_summary where id=autumn and balance=230) then
    raise exception 'manual move ignored'; end if;
  perform public.set_finance_invoice_season(second_sale,null);

  -- Drafts join their season with an estimate and block closing it.
  perform public.create_stock_entry_with_party(draft,'sale','manual',null,null,jsonb_build_array(jsonb_build_object(
    'item_id',item,'move_date',current_date-25,'qty_main',3,'qty_rolls',1)),customer,false);
  select revision into rev from public.stock_entry_groups where id=draft;
  select jsonb_object_agg(id::text,7) into prices from public.finance_invoice_lines(draft);
  perform public.save_finance_sales_invoice(draft,rev,0,null,prices,0,false);
  if not exists (select 1 from public.finance_season_summary where id=autumn
      and draft_count=1 and estimate=21 and invoice_count=2 and balance=30)
  then raise exception 'draft missing from season'; end if;
  begin
    perform public.close_finance_season(autumn,winter);
    raise exception 'season with drafts closed';
  exception when others then if sqlerrm<>'SEASON_HAS_DRAFTS' then raise; end if; end;
  perform public.set_finance_invoice_season(draft,winter);
  if not exists (select 1 from public.finance_season_summary where id=winter and draft_count=1 and estimate=21)
  then raise exception 'draft not moved'; end if;

  if public.close_finance_season(autumn,winter) is distinct from 30.00::numeric then
    raise exception 'wrong closing balance'; end if;
  if not exists (select 1 from public.finance_season_summary where id=winter and carried_in=30 and balance=180)
    or not exists (select 1 from public.finance_invoice_seasons where invoice_id=first_sale and season_id=autumn)
  then raise exception 'carry or freeze missing'; end if;
  begin
    perform public.set_finance_invoice_season(first_sale,winter);
    raise exception 'invoice moved out of a closed season';
  exception when others then if sqlerrm<>'SEASON_CLOSED' then raise; end if; end;
  begin
    perform public.set_finance_receipt_allocations(receipt,'[]');
    raise exception 'closed season allocation changed';
  exception when others then if sqlerrm<>'SEASON_CLOSED' then raise; end if; end;
  begin
    perform public.close_finance_season(autumn,null);
    raise exception 'season closed twice';
  exception when others then if sqlerrm<>'SEASON_CLOSED' then raise; end if; end;

  spring := public.create_finance_season(customer,'Spring',current_date-1,null);
  if (select season_id from public.finance_invoice_season_map where invoice_id=first_sale) is distinct from autumn
    or (select season_id from public.finance_invoice_season_map where invoice_id=second_sale) is distinct from winter
  then raise exception 'new season moved existing invoices'; end if;
  begin
    perform public.create_finance_season(customer,'spring ',current_date,null);
    raise exception 'duplicate season name accepted';
  exception when unique_violation then null; end;
  if (select count(*) from public.operation_events where entity in
      ('finance_customer_seasons','finance_invoice_seasons','finance_receipt_allocations'))<>11
  then raise exception 'season audit events missing: %', (select count(*) from public.operation_events where entity in
      ('finance_customer_seasons','finance_invoice_seasons','finance_receipt_allocations')); end if;
  begin
    perform public.delete_finance_season(customer,autumn);
    raise exception 'deleted closed season';
  exception when others then if sqlerrm<>'SEASON_DELETE_CLOSED' then raise; end if; end;
  begin
    perform public.delete_finance_season(customer,winter);
    raise exception 'deleted populated season';
  exception when others then if sqlerrm<>'SEASON_DELETE_INVOICES' then raise; end if; end;
  perform public.delete_finance_season(customer,spring);
  if exists (select from public.finance_customer_seasons where id=spring)
    or not exists (select from public.operation_events where entity='finance_customer_seasons'
      and action='delete' and record_id=spring::text)
  then raise exception 'empty season deletion or audit failed'; end if;
end $test$;

select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
do $test$
begin
  begin
    perform public.delete_finance_season(gen_random_uuid(),gen_random_uuid());
    raise exception 'viewer can delete seasons';
  exception when insufficient_privilege then null; end;
  if exists (select 1 from public.finance_customer_seasons) or exists (select 1 from public.finance_season_summary)
  then raise exception 'viewer can read seasons'; end if;
  begin
    perform public.create_finance_season(gen_random_uuid(),'x',current_date,null);
    raise exception 'viewer can create seasons';
  exception when insufficient_privilege then null; end;
end $test$;
rollback;
