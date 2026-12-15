begin;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
set local role authenticated;
do $test$
declare
  customer uuid;
  supplier uuid;
  season uuid;
  first_cheque uuid := gen_random_uuid();
  second_cheque uuid := gen_random_uuid();
  third_cheque uuid := gen_random_uuid();
  deposit uuid := gen_random_uuid();
  bank uuid;
  box uuid;
  cheques uuid;
  payables uuid;
  receivables uuid;
begin
  select id into bank from public.finance_accounts where system_key = 'bank';
  select id into box from public.finance_accounts where system_key = 'cash';
  select id into cheques from public.finance_accounts where system_key = 'cheques';
  select id into payables from public.finance_accounts where system_key = 'payables';
  select id into receivables from public.finance_accounts where system_key = 'receivables';
  insert into public.business_contacts(kind,name) values('customers','Cheque customer') returning id into customer;
  insert into public.business_contacts(kind,name) values('suppliers','Cheque supplier') returning id into supplier;
  perform public.set_finance_opening_balance(customer,current_date-20,1000);
  season := public.create_finance_season(customer,'Main',current_date-30,null);

  perform public.create_finance_receipt(first_cheque,customer,current_date-5,'cheque',300,'C-1','Bank A',current_date+10);
  perform public.create_finance_receipt(second_cheque,customer,current_date-5,'cheque',200,'C-2','Bank A',current_date+20);
  perform public.create_finance_receipt(third_cheque,customer,current_date-5,'cheque',100,'C-3','Bank B',current_date+30);
  perform public.set_finance_receipt_allocations(first_cheque,jsonb_build_array(jsonb_build_object('season',season,'amount',300)));
  if (select status from public.finance_cheques where id = first_cheque) <> 'portfolio'
  then raise exception 'a new cheque must sit in the portfolio'; end if;

  -- Deposit, then collect into the deposit bank.
  perform public.record_finance_cheque_event(deposit,first_cheque,'deposit',current_date-4,bank);
  perform public.record_finance_cheque_event(deposit,first_cheque,'deposit',current_date-4,bank);
  if (select count(*) from public.finance_cheque_events where receipt_id = first_cheque) <> 1
  then raise exception 'retrying a cheque event recorded it twice'; end if;
  if exists (select 1 from public.finance_journal where source_id = deposit)
  then raise exception 'a deposit must not post'; end if;
  begin
    perform public.record_finance_cheque_event(gen_random_uuid(),first_cheque,'endorse',current_date,null,supplier);
    raise exception 'deposited cheque endorsed';
  exception when others then if sqlerrm<>'CHEQUE_STATUS' then raise; end if; end;
  begin
    perform public.record_finance_cheque_event(gen_random_uuid(),first_cheque,'collect',current_date-6);
    raise exception 'event dated before the previous one accepted';
  exception when others then if sqlerrm<>'CHEQUE_EVENT_INVALID' then raise; end if; end;
  perform public.record_finance_cheque_event(gen_random_uuid(),first_cheque,'collect',current_date-1);
  if (select status from public.finance_cheques where id = first_cheque) <> 'collect'
  then raise exception 'collected cheque status incorrect'; end if;
  if (select sum(amount) from public.finance_journal where account_id = bank) <> 300
    or (select sum(amount) from public.finance_journal where account_id = cheques) <> 300
  then raise exception 'collection must move the cheque into the bank'; end if;

  -- Endorse to a supplier, then it comes back bounced.
  begin
    perform public.record_finance_cheque_event(gen_random_uuid(),second_cheque,'endorse',current_date,null,customer);
    raise exception 'endorsed to a customer';
  exception when others then if sqlerrm<>'CHEQUE_EVENT_INVALID' then raise; end if; end;
  perform public.record_finance_cheque_event(gen_random_uuid(),second_cheque,'endorse',current_date,null,supplier);
  if (select sum(amount) from public.finance_journal where account_id = payables and party_id = supplier) <> 200
  then raise exception 'endorsement must reduce what we owe the supplier'; end if;
  perform public.record_finance_cheque_event(gen_random_uuid(),second_cheque,'bounce',current_date,null,null,'Returned by supplier');
  if (select coalesce(sum(amount),0) from public.finance_journal where account_id = payables) <> 0
  then raise exception 'a bounced endorsed cheque must restore the supplier balance'; end if;

  -- A portfolio cheque that bounces goes back on the customer and its season.
  if (select paid from public.finance_season_summary where id = season) <> 300
  then raise exception 'season paid incorrect before bounce'; end if;
  perform public.record_finance_cheque_event(gen_random_uuid(),third_cheque,'bounce',current_date);
  perform public.undo_finance_cheque_event(third_cheque);
  if (select status from public.finance_cheques where id = third_cheque) <> 'portfolio'
  then raise exception 'undo must restore the previous status'; end if;
  perform public.record_finance_cheque_event(gen_random_uuid(),third_cheque,'bounce',current_date);
  perform public.set_finance_receipt_allocations(third_cheque,jsonb_build_array(jsonb_build_object('season',season,'amount',100)));
  if (select paid from public.finance_season_summary where id = season) <> 300
  then raise exception 'a bounced cheque must not pay its season'; end if;
  -- 1000 opening - 600 cheques + 200 + 100 bounced = 700.
  if (select balance from public.finance_customer_balances where party_id = customer) <> 700
    or (select received from public.finance_customer_balances where party_id = customer) <> 300
  then raise exception 'customer balance after bounces incorrect'; end if;
  if (select count(*) from public.finance_customer_ledger where party_id = customer and kind = 'bounce') <> 2
  then raise exception 'bounces missing from the statement'; end if;
  if (select sum(amount) from public.finance_journal where account_id = receivables and party_id = customer) <> 700
  then raise exception 'receivables do not match the customer balance'; end if;
  perform public.record_finance_cheque_event(gen_random_uuid(),third_cheque,'returned',current_date);

  begin
    perform public.void_finance_receipt(third_cheque,'Mistake');
    raise exception 'cheque with events voided';
  exception when others then if sqlerrm<>'CHEQUE_HAS_EVENTS' then raise; end if; end;
  begin
    perform public.record_finance_cheque_event(gen_random_uuid(),third_cheque,'collect',current_date,box);
    raise exception 'returned cheque collected';
  exception when others then if sqlerrm<>'CHEQUE_STATUS' then raise; end if; end;

  if (select sum(amount) from public.finance_journal) <> 0
  then raise exception 'the journal does not balance'; end if;
  if exists (select source_id from public.finance_journal group by source_id having sum(amount) <> 0)
  then raise exception 'an entry does not balance'; end if;
  if not exists (select 1 from public.operation_events where entity = 'finance_cheque_events')
  then raise exception 'cheque events are not audited'; end if;
end
$test$;
rollback;
