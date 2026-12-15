begin;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
set local role authenticated;
do $test$
declare
  customer uuid;
  season uuid;
  box uuid;
  bank uuid;
  rent uuid;
  capital uuid;
  equity uuid;
  cheques uuid;
  receivables uuid;
  cheque uuid := gen_random_uuid();
  number bigint;
begin
  select id into box from public.finance_accounts where system_key = 'cash';
  select id into bank from public.finance_accounts where system_key = 'bank';
  select id into capital from public.finance_accounts where system_key = 'capital';
  select id into equity from public.finance_accounts where system_key = 'opening_equity';
  select id into cheques from public.finance_accounts where system_key = 'cheques';
  select id into receivables from public.finance_accounts where system_key = 'receivables';
  select id into rent from public.finance_accounts where code = '5104';
  insert into public.business_contacts(kind,name) values('customers','Opening customer') returning id into customer;
  perform public.set_finance_opening_balance(customer,current_date-30,500);
  season := public.create_finance_season(customer,'Start',current_date-30,null);

  perform public.set_finance_account_openings(current_date-30,jsonb_build_array(
    jsonb_build_object('account',box,'amount',1200.5),
    jsonb_build_object('account',bank,'amount',3000),
    jsonb_build_object('account',capital,'amount',-4000)));
  if (select sum(amount) from public.finance_journal where account_id = box) <> 1200.5
  then raise exception 'cash box opening not posted'; end if;
  if (select sum(amount) from public.finance_journal where account_id = equity) <> -700.5
  then raise exception 'the difference must land in opening balances'; end if;

  -- Saving again replaces the amounts and moves every opening to the new date.
  perform public.set_finance_account_openings(current_date-31,jsonb_build_array(
    jsonb_build_object('account',box,'amount',0),
    jsonb_build_object('account',rent,'amount',10)));
  if exists (select 1 from public.finance_journal where account_id = box)
  then raise exception 'a zero opening must clear the account'; end if;
  if exists (select 1 from public.finance_account_openings where as_of <> current_date-31)
  then raise exception 'openings must share one start date'; end if;
  if (select count(*) from public.finance_account_openings) <> 4
  then raise exception 'unlisted openings must stay'; end if;
  begin
    perform public.set_finance_account_openings(current_date,jsonb_build_array(
      jsonb_build_object('account',receivables,'amount',5)));
    raise exception 'receivables opening accepted';
  exception when others then if sqlerrm<>'OPENING_INVALID' then raise; end if; end;

  number := public.create_finance_opening_cheque(cheque,customer,current_date-30,250,'OC-1','Bank A',current_date+5);
  if public.create_finance_opening_cheque(cheque,customer,current_date-30,250,'OC-1','Bank A',current_date+5) <> number
  then raise exception 'retrying an opening cheque recorded it twice'; end if;
  if (select balance from public.finance_customer_balances where party_id = customer) <> 500
  then raise exception 'an opening cheque must not change the customer balance'; end if;
  if (select sum(amount) from public.finance_journal where account_id = cheques) <> 250
  then raise exception 'opening cheque not in cheques under collection'; end if;
  if not (select is_opening from public.finance_cheques where id = cheque) or
    (select status from public.finance_cheques where id = cheque) <> 'portfolio'
  then raise exception 'opening cheque missing from the cheques list'; end if;
  begin
    perform public.set_finance_receipt_allocations(cheque,jsonb_build_array(jsonb_build_object('season',season,'amount',250)));
    raise exception 'opening cheque allocated to a season';
  exception when others then if sqlerrm<>'ALLOCATION_INVALID' then raise; end if; end;

  perform public.record_finance_cheque_event(gen_random_uuid(),cheque,'bounce',current_date);
  if (select balance from public.finance_customer_balances where party_id = customer) <> 750
    or (select sum(amount) from public.finance_journal where account_id = receivables and party_id = customer) <> 750
  then raise exception 'a bounced opening cheque must charge the customer'; end if;

  if (select sum(amount) from public.finance_journal) <> 0
  then raise exception 'the journal does not balance'; end if;
  if not exists (select 1 from public.operation_events where entity = 'finance_account_openings')
  then raise exception 'account openings are not audited'; end if;
end
$test$;
rollback;
