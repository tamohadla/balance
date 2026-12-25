-- Financial unapproval and re-approval on synthetic data, rolled back at the end.
begin;
-- An assistant with every finance permission, to prove the action is administrators' only.
insert into auth.users(id,email_confirmed_at) values('44444444-4444-4444-8444-444444444444',now());
insert into public.app_members(user_id,display_name,role,is_active,permissions)
values('44444444-4444-4444-8444-444444444444','Finance assistant','assistant',true,
  '{"sales":"manage","finance_invoices":"manage","finance_approval":"manage","finance_customers":"read"}');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
set local role authenticated;
do $test$
declare
  admin_id constant text := '11111111-1111-4111-8111-111111111111';
  assistant_id constant text := '44444444-4444-4444-8444-444444444444';
  customer uuid;
  item uuid;
  sale uuid := gen_random_uuid();
  returned uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  draft uuid := gen_random_uuid();
  receipt uuid := gen_random_uuid();
  autumn uuid;
  winter uuid;
  prices jsonb;
  charges jsonb;
  rev bigint;
  ver integer;
  moves_before jsonb;
  view_row record;
  audit public.finance_invoice_approval_events%rowtype;
begin
  insert into public.business_contacts(kind,name) values('customers','Unapproval test') returning id into customer;
  insert into public.items(main_category,sub_category,item_name,color_code,unit_type)
    values('Finance','Cotton','Cotton design 17001','7','m') returning id into item;
  autumn := public.create_finance_season(customer,'Autumn',current_date-30,null);
  perform public.create_stock_entry_with_party(sale,'sale','manual','Warehouse ref',null,jsonb_build_array(
    jsonb_build_object('item_id',item,'move_date',current_date-20,'qty_main',10,'qty_rolls',2)),customer,false);
  select revision into rev from public.stock_entry_groups where id=sale;
  select jsonb_object_agg(id::text,10) into prices from public.finance_invoice_lines(sale);
  charges := jsonb_build_array(
    jsonb_build_object('type',(select id from public.finance_adjustment_types where name='شبلونة'),'amount',15,'note','رسمة 17001'),
    jsonb_build_object('type',(select id from public.finance_adjustment_types where name='خصم مواسير'),'amount',5));
  perform public.quantity_review_action(sale,public.quantity_review_detail(sale)->>'token','approve','301U',null,null);
  perform public.save_finance_sales_invoice(sale,rev,0,'301U',prices,2,true,charges);
  perform public.create_finance_receipt(receipt,customer,current_date,'cash',50);
  perform public.set_finance_receipt_allocations(receipt,jsonb_build_array(jsonb_build_object('season',autumn,'amount',50)));
  select jsonb_agg(to_jsonb(m) order by m.id) into moves_before from public.stock_moves m where m.entry_group_id=sale;

  if (select total from public.finance_sales_invoices where id=sale) is distinct from 108.00::numeric
    or (select balance from public.finance_customer_balances where party_id=customer) is distinct from 58.00::numeric
    or (select balance from public.finance_season_summary where id=autumn) is distinct from 58.00::numeric
  then raise exception 'unexpected approved figures'; end if;

  -- The quick view returns the approved snapshot with its charges and discounts.
  select * into view_row from public.finance_invoice_quick_view(array[sale]);
  if not view_row.approved or view_row.total is distinct from 108.00::numeric
    or jsonb_array_length(view_row.adjustments)<>2 or (view_row.lines->0->>'price')::numeric<>10
    or view_row.lines->0->>'sub_category' is distinct from 'Cotton'
  then raise exception 'quick view of an approved invoice is wrong'; end if;

  -- An assistant with full finance permissions is refused by the database.
  perform set_config('request.jwt.claim.sub',assistant_id,true);
  begin
    perform public.unapprove_finance_sales_invoice(sale,1,'Wrong price');
    raise exception 'assistant unapproved an invoice';
  exception when insufficient_privilege then
    if sqlerrm<>'FINANCE_UNAPPROVE_FORBIDDEN' then raise; end if;
  end;
  begin
    update public.finance_sales_invoices set approved_at=null where id=sale;
    raise exception 'assistant cleared an approval directly';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',admin_id,true);

  select version into ver from public.finance_sales_invoices where id=sale;
  begin
    perform public.unapprove_finance_sales_invoice(sale,ver,'  ');
    raise exception 'unapproval without a reason';
  exception when others then if sqlerrm<>'FINANCE_UNAPPROVE_REASON' then raise; end if; end;
  begin
    perform public.unapprove_finance_sales_invoice(sale,ver-1,'Wrong price');
    raise exception 'unapproval of a stale version';
  exception when others then if sqlerrm<>'FINANCE_DRAFT_CHANGED' then raise; end if; end;

  -- A linked return stays approved and untouched.
  perform public.create_stock_return(returned,'sale',null,jsonb_build_array(jsonb_build_object(
    'item_id',item,'move_date',current_date-2,'qty_main',1,'qty_rolls',1)),sale,customer,false);
  select revision into rev from public.stock_entry_groups where id=returned;
  select jsonb_object_agg(id::text,10) into prices from public.finance_invoice_lines(returned);
  perform public.quantity_review_action(returned,public.quantity_review_detail(returned)->>'token','approve','302U',null,null);
  perform public.save_finance_sales_invoice(returned,rev,0,'302U',prices,0,true);
  if (select balance from public.finance_customer_balances where party_id=customer) is distinct from 48.00::numeric
  then raise exception 'return not posted'; end if;

  if public.unapprove_finance_sales_invoice(sale,ver,'Wrong price on cotton') <> ver+1
  then raise exception 'unapproval did not return the new version'; end if;

  -- Back to a priced draft: prices, charges, discount and number kept.
  if exists (select 1 from public.finance_sales_invoices where id=sale and approved_at is not null)
    or not exists (select 1 from public.finance_sales_invoices where id=sale and accountant_number='301U'
      and total=108 and discount=2 and jsonb_array_length(adjustments)=2 and (lines->0->>'price')::numeric=10
      and version=ver+1 and approved_by is null)
    or not exists (select 1 from public.finance_sales_register where id=sale and status='priced'
      and priced_total=108 and not source_changed)
  then raise exception 'draft after unapproval is wrong'; end if;
  -- The accounts lose the invoice and only the invoice.
  if (select balance from public.finance_customer_balances where party_id=customer) is distinct from -60.00::numeric
    or exists (select 1 from public.finance_journal where source_id=sale)
    or (select sum(amount) from public.finance_journal) <> 0
    or exists (select 1 from public.finance_customer_ledger where source_id=sale)
    or not exists (select 1 from public.finance_season_summary where id=autumn
      and sales=0 and returns=-10 and paid=50 and draft_count=1 and estimate=108 and balance=-60)
  then raise exception 'accounts still include the unapproved invoice'; end if;
  -- Inventory, quantity review, receipts, allocations and the return are untouched.
  if (select jsonb_agg(to_jsonb(m) order by m.id) from public.stock_moves m where m.entry_group_id=sale) <> moves_before
    or app_private.finance_quantity_review_state(sale) <> 'approved'
    or not exists (select 1 from public.finance_receipts where id=receipt and voided_at is null)
    or not exists (select 1 from public.finance_receipt_allocations where receipt_id=receipt and season_id=autumn and amount=50)
    or not exists (select 1 from public.finance_sales_invoices where id=returned and approved_at is not null and total=-10)
  then raise exception 'unapproval changed other records'; end if;
  select * into audit from public.finance_invoice_approval_events where invoice_id=sale;
  if audit.action<>'unapprove' or audit.reason<>'Wrong price on cotton' or audit.total_before<>108
    or audit.actor_id::text<>admin_id or audit.accountant_number<>'301U' or audit.new_state<>'priced'
    or (audit.snapshot->>'approved_at') is null or audit.version_after<>ver+1
    or not exists (select 1 from public.operation_events where entity='finance_sales_invoices'
      and record_id=sale::text and before_data->>'approved_at' is not null and after_data->>'approved_at' is null)
  then raise exception 'unapproval audit missing'; end if;

  select * into view_row from public.finance_invoice_quick_view(array[sale]);
  if view_row.approved or view_row.draft<>'current' or (view_row.lines->0->>'price')::numeric<>10
    or (view_row.lines->0->>'amount')::numeric<>100 or view_row.total<>108
  then raise exception 'quick view of the draft is wrong'; end if;

  -- A repeated or stale request cannot act twice.
  begin
    perform public.unapprove_finance_sales_invoice(sale,ver+1,'Again');
    raise exception 'second unapproval accepted';
  exception when others then if sqlerrm<>'FINANCE_NOT_APPROVED' then raise; end if; end;
  select revision into rev from public.stock_entry_groups where id=sale;
  select jsonb_object_agg(id::text,12) into prices from public.finance_invoice_lines(sale);
  begin
    perform public.save_finance_sales_invoice(sale,rev,ver,'301U',prices,2,true,charges);
    raise exception 'approval of a stale draft accepted';
  exception when others then if sqlerrm<>'FINANCE_DRAFT_CHANGED' then raise; end if; end;

  -- A saved correction does not approve by itself.
  perform public.save_finance_sales_invoice(sale,rev,ver+1,'301U',prices,2,false,charges);
  if exists (select 1 from public.finance_sales_invoices where id=sale and approved_at is not null)
    or exists (select 1 from public.finance_invoice_approval_events where action='reapprove')
  then raise exception 'draft save approved the invoice'; end if;
  -- Re-approval posts the corrected total once.
  perform public.save_finance_sales_invoice(sale,rev,ver+2,'301U',prices,2,true,charges);
  if (select total from public.finance_sales_invoices where id=sale) is distinct from 128.00::numeric
    or (select balance from public.finance_customer_balances where party_id=customer) is distinct from 68.00::numeric
    or (select count(*) from public.finance_journal j join public.finance_accounts a on a.id=j.account_id
        where j.source_id=sale and a.system_key='receivables') <> 1
    or (select sum(amount) from public.finance_journal where source_id=sale) <> 0
    or (select count(*) from public.finance_customer_ledger where source_id=sale) <> 1
  then raise exception 're-approval posted wrong or twice'; end if;
  select * into audit from public.finance_invoice_approval_events where invoice_id=sale and action='reapprove';
  if audit.total_before<>108 or audit.total_after<>128 or audit.unapproval_id is null
    or audit.new_state<>'approved' or audit.actor_id::text<>admin_id
  then raise exception 're-approval audit missing'; end if;
  begin
    update public.finance_invoice_approval_events set reason='edited';
    raise exception 'audit rows editable';
  exception when insufficient_privilege then null; end;

  -- A settled (closed) season blocks the unapproval and nothing changes.
  winter := public.create_finance_season(customer,'Winter',current_date-10,null);
  perform public.settle_customer_season(autumn,winter,0,(select balance from public.finance_season_summary where id=autumn));
  select version into ver from public.finance_sales_invoices where id=sale;
  begin
    perform public.unapprove_finance_sales_invoice(sale,ver,'After closing');
    raise exception 'unapproval in a closed season';
  exception when others then if sqlerrm<>'FINANCE_UNAPPROVE_SEASON_CLOSED' then raise; end if; end;
  if not exists (select 1 from public.finance_sales_invoices where id=sale and approved_at is not null and version=ver)
    or exists (select 1 from public.finance_invoice_approval_events where invoice_id=sale and action='unapprove' and reason='After closing')
  then raise exception 'refused unapproval left changes'; end if;

  -- A sale changed after approval is refused until it is repriced another way.
  perform public.create_stock_entry_with_party(other,'sale','manual',null,null,jsonb_build_array(
    jsonb_build_object('item_id',item,'move_date',current_date-1,'qty_main',3,'qty_rolls',1)),customer,false);
  select revision into rev from public.stock_entry_groups where id=other;
  select jsonb_object_agg(id::text,10) into prices from public.finance_invoice_lines(other);
  perform public.quantity_review_action(other,public.quantity_review_detail(other)->>'token','approve','303U',null,null);
  perform public.save_finance_sales_invoice(other,rev,0,'303U',prices,0,true);
  update public.stock_entry_groups set note='Changed after approval', revision=revision+1 where id=other;
  begin
    perform public.unapprove_finance_sales_invoice(other,1,'Source changed');
    raise exception 'unapproval of a changed source';
  exception when others then if sqlerrm<>'FINANCE_UNAPPROVE_SOURCE_CHANGED' then raise; end if; end;
  perform set_config('test.other_invoice',other::text,true);

  -- One call serves a page of invoices; a stale draft shows no prices.
  update public.stock_entry_groups set revision=revision+1 where id=returned;
  if (select count(*) from public.finance_invoice_quick_view(array[sale,returned,other])) <> 3 then
    raise exception 'quick view missed invoices of the page'; end if;
  perform public.create_stock_entry_with_party(draft,'sale','manual',null,null,jsonb_build_array(
    jsonb_build_object('item_id',item,'move_date',current_date,'qty_main',4,'qty_rolls',1)),customer,false);
  select revision into rev from public.stock_entry_groups where id=draft;
  select jsonb_object_agg(id::text,9) into prices from public.finance_invoice_lines(draft);
  perform public.save_finance_sales_invoice(draft,rev,0,null,prices,0,false);
  select * into view_row from public.finance_invoice_quick_view(array[draft]);
  if view_row.draft<>'current' or (view_row.lines->0->>'amount')::numeric<>36 then
    raise exception 'current draft prices missing'; end if;
  update public.stock_entry_groups set note='later edit', revision=revision+1 where id=draft;
  select * into view_row from public.finance_invoice_quick_view(array[draft]);
  if view_row.draft<>'stale' or view_row.lines->0->'price' <> 'null'::jsonb or view_row.total is not null
    or view_row.lines->0->>'quantity' <> '4' then
    raise exception 'stale draft shown as current'; end if;

  -- A viewer reads nothing and cannot act.
  perform set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
  if exists (select 1 from public.finance_invoice_quick_view(array[sale]))
    or exists (select 1 from public.finance_invoice_approval_events)
    or exists (select 1 from public.finance_settings)
  then raise exception 'viewer reads finance quick view or audit'; end if;
  begin
    perform public.unapprove_finance_sales_invoice(sale,ver,'Viewer');
    raise exception 'viewer unapproved';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',admin_id,true);
end $test$;

-- The permission can be switched off after the trial.
reset role;
update public.finance_settings set enabled = false where key = 'invoice_unapproval';
set local role authenticated;
do $test$
begin
  perform public.unapprove_finance_sales_invoice(current_setting('test.other_invoice')::uuid,1,'Switched off');
  raise exception 'disabled unapproval accepted';
exception when others then if sqlerrm<>'FINANCE_UNAPPROVE_DISABLED' then raise; end if;
end $test$;
rollback;
