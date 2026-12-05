begin;

-- Catalog labels remain visible in the snapshots and audit log.
-- The review compares the underlying item and quantities.
create function app_private.quantity_review_facts(p_snapshot jsonb) returns jsonb
language sql immutable strict set search_path='' as $$
  select (p_snapshot-'lines') || jsonb_build_object('lines',
    coalesce((select jsonb_agg(line - 'item_name' - 'color_name' order by position)
      from jsonb_array_elements(p_snapshot->'lines') with ordinality as rows(line,position)), '[]'::jsonb))
$$;

create function app_private.effective_quantity_review_state(p_group uuid,p_state text,p_snapshot jsonb)
returns text language sql stable set search_path='' as $$
  select case
    when p_state is null then 'pending'
    when p_state='recheck' then p_state
    when app_private.quantity_review_facts(p_snapshot) is distinct from
      app_private.quantity_review_facts(app_private.quantity_review_source(p_group)) then 'recheck'
    else p_state
  end
$$;

-- Return only the review state to users with access to the finance register.
create function app_private.finance_quantity_review_state(p_group uuid) returns text
language sql stable security definer set search_path='' as $$
  select app_private.effective_quantity_review_state(g.id,r.state,r.snapshot)
  from public.stock_entry_groups g
  left join app_private.quantity_reviews r on r.group_id=g.id
  where g.id=p_group and g.type='sale' and public.section_access('finance_invoices')
$$;

-- Called only inside the permission-checked quantity review RPCs.
create function app_private.quantity_review_financial_state(p_group uuid,p_revision bigint) returns text
language sql stable set search_path='' as $$
  select coalesce((select case
    when f.approved_at is not null then 'approved'
    when f.source_revision=p_revision and f.total is not null then 'priced'
    else 'pending' end
    from public.finance_sales_invoices f where f.id=p_group), 'pending')
$$;

revoke all on function app_private.quantity_review_facts(jsonb),
  app_private.effective_quantity_review_state(uuid,text,jsonb),
  app_private.finance_quantity_review_state(uuid),
  app_private.quantity_review_financial_state(uuid,bigint) from public,anon,authenticated;
grant execute on function app_private.finance_quantity_review_state(uuid) to authenticated;

create or replace function app_private.invalidate_quantity_review(p_group uuid) returns void
language plpgsql set search_path='' as $$
declare review app_private.quantity_reviews%rowtype; current_snapshot jsonb;
begin
  select * into review from app_private.quantity_reviews where group_id=p_group for update;
  if not found then return; end if;
  current_snapshot := app_private.quantity_review_source(p_group);
  if app_private.quantity_review_facts(current_snapshot) is distinct from app_private.quantity_review_facts(review.snapshot) then
    perform app_private.quantity_review_event(p_group,
      case when review.state='approved' then 'invalidated' else 'corrected' end,
      jsonb_build_object('status',review.state,'snapshot',review.snapshot),
      jsonb_build_object('status','recheck','snapshot',current_snapshot));
    update app_private.quantity_reviews set state='recheck', snapshot=current_snapshot, version=version+1
      where group_id=p_group;
  end if;
end $$;

drop trigger quantity_review_on_item_change on public.items;
create trigger quantity_review_on_item_change
after update of color_code,unit_type on public.items
for each row when ((old.color_code,old.unit_type) is distinct from (new.color_code,new.unit_type))
execute function app_private.quantity_review_on_item_change();

create or replace function app_private.quantity_review_token(p_snapshot jsonb,p_number text,p_version bigint,p_revision bigint)
returns text language sql immutable set search_path='' as $$
  select encode(sha256(convert_to(jsonb_build_array(app_private.quantity_review_facts(p_snapshot),p_number,coalesce(p_version,0),p_revision)::text,'UTF8')),'hex')
$$;

create or replace function app_private.quantity_review_list(
  p_state text,p_search text,p_from date,p_to date,p_offset integer
) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public.section_access('invoice_quantity_review',true) then
    raise exception 'REVIEW_FORBIDDEN' using errcode='42501';
  end if;
  return (with
    summary as materialized (
      select g.id, g.revision, g.created_at, coalesce(g.party_name,case when g.cash_customer then 'نقدي' end) as customer,
        g.is_return,n.number, r.state as reviewed_state,r.snapshot,
        x.issue_date,x.lines,x.rolls,x.kg,x.metres
      from public.stock_entry_groups g
      left join app_private.quantity_reviews r on r.group_id=g.id
      left join app_private.sale_invoice_numbers n on n.group_id=g.id
      cross join lateral (
        select min(m.move_date) issue_date, count(*) lines,
          sum(abs(m.qty_rolls_out+m.qty_rolls_in)) rolls,
          sum(abs(m.qty_main_out+m.qty_main_in)) filter(where i.unit_type='kg') kg,
          sum(abs(m.qty_main_out+m.qty_main_in)) filter(where i.unit_type='m') metres
        from public.stock_moves m join public.items i on i.id=m.item_id where m.entry_group_id=g.id
      ) x
      where g.type='sale' and g.deleted_at is null and x.issue_date is not null
    ), statuses as materialized (
      select id,customer,is_return,number,issue_date,created_at,lines,rolls,kg,metres,revision,
        app_private.effective_quantity_review_state(id,reviewed_state,snapshot) as state
      from summary
    ), matching as (
      select * from statuses
      where (p_state is null or state=p_state or (p_state='pending' and state='recheck'))
      and (p_from is null or issue_date>=p_from) and (p_to is null or issue_date<=p_to)
      and (nullif(trim(p_search),'') is null
        or strpos(lower(coalesce(customer,'')),lower(trim(p_search)))>0
        or strpos(app_private.normalize_review_number(coalesce(number,'')),app_private.normalize_review_number(trim(p_search)))>0
        or strpos(id::text, lower(ltrim(trim(p_search),'#')))>0)
    ), page as (
      select * from matching order by issue_date desc,created_at desc,id desc
        limit 31 offset greatest(coalesce(p_offset,0),0)
    )
    select jsonb_build_object('starts_on','-infinity','summary',(select jsonb_build_object(
      'invoices',count(*),'lines',coalesce(sum(lines),0),'rolls',coalesce(sum(rolls),0)) from matching),'rows',coalesce((select jsonb_agg((to_jsonb(page)-'revision') || jsonb_build_object(
        'financial_state',app_private.quantity_review_financial_state(id,revision))
      order by issue_date desc,created_at desc,id desc) from page),'[]'::jsonb),
      'pending',(select count(*) from statuses where state in ('pending','recheck')),
      'correction',(select count(*) from statuses where state='correction'),
      'approved',(select count(*) from statuses where state='approved')));
end $$;

create or replace function app_private.quantity_review_detail(p_group uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  g public.stock_entry_groups%rowtype;
  r app_private.quantity_reviews%rowtype;
  s jsonb;
  n text;
  line_set jsonb;
begin
  if not public.section_access('invoice_quantity_review',true) then
    raise exception 'REVIEW_FORBIDDEN' using errcode='42501';
  end if;
  select * into g from public.stock_entry_groups where id=p_group and type='sale' and deleted_at is null;
  if not found then raise exception 'REVIEW_NOT_FOUND'; end if;
  select * into r from app_private.quantity_reviews where group_id=p_group;
  select number into n from app_private.sale_invoice_numbers where group_id=p_group;
  s := app_private.quantity_review_source(p_group);
  select jsonb_agg(l.value || jsonb_build_object('image_path',i.image_path,'main_category',i.main_category,
      'sub_category',i.sub_category) order by l.value->>'id') into line_set
    from jsonb_array_elements(s->'lines') l join public.items i on i.id=(l.value->>'item_id')::uuid;
  if line_set is null then raise exception 'REVIEW_NOT_FOUND'; end if;
  return (s-'lines'-'party_id'-'deleted') || jsonb_build_object(
    'id',p_group,'number',n,'lines',line_set,
    'state',app_private.effective_quantity_review_state(p_group,r.state,r.snapshot),
    'financial_state',app_private.quantity_review_financial_state(p_group,g.revision),
    'token',app_private.quantity_review_token(s,n,r.version,g.revision),
    'history',jsonb_build_array(jsonb_build_object('action','created','actor_name',g.created_by_name,
      'created_at',g.created_at)) || coalesce((select jsonb_agg(jsonb_build_object(
      'action',e.action,'actor_name',e.actor_name,'created_at',e.created_at,
      'note',e.after_data->>'note','number',e.after_data->>'number','previous_number',e.before_data->>'number',
      'previous',case when e.action in ('invalidated','corrected') then e.before_data->'snapshot' end,
      'current',case when e.action in ('invalidated','corrected') then e.after_data->'snapshot' end
    ) order by e.id) from public.operation_events e
      where e.entity='invoice_quantity_review' and e.record_id=p_group::text),'[]'::jsonb));
end $$;

create or replace function app_private.quantity_review_action(p_group uuid,p_token text,p_action text,p_number text,p_note text,p_start date)
returns void language plpgsql security definer set search_path='' as $$
declare
  r app_private.quantity_reviews%rowtype; n text; s jsonb; next_state text; effective_state text;
  administrator boolean:=public.section_access(null,true);
  note_text text:=nullif(btrim(p_note),'');
  submitted_number text:=nullif(translate(btrim(p_number),'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789'),'');
  number_text text:=upper(submitted_number);
  event_action text; source_revision bigint;
begin
  if not public.section_access('invoice_quantity_review',true) then
    raise exception 'REVIEW_FORBIDDEN' using errcode='42501';
  end if;
  select revision into source_revision from public.stock_entry_groups where id=p_group and type='sale' and deleted_at is null for update;
  if not found then raise exception 'REVIEW_CHANGED'; end if;
  perform 1 from public.items i where i.id in (select m.item_id from public.stock_moves m where m.entry_group_id=p_group)
    order by i.id for share;
  perform app_private.quantity_review_detail(p_group);
  select * into r from app_private.quantity_reviews where group_id=p_group;
  select number into n from app_private.sale_invoice_numbers where group_id=p_group;
  s:=app_private.quantity_review_source(p_group);
  if p_token is distinct from app_private.quantity_review_token(s,n,r.version,source_revision) then raise exception 'REVIEW_CHANGED'; end if;
  effective_state:=app_private.effective_quantity_review_state(p_group,r.state,r.snapshot);
  case p_action
    when 'approve' then
      if effective_state not in ('pending','recheck') then raise exception 'REVIEW_STATE'; end if;
      if n is null and (submitted_number is null or submitted_number !~ '^[0-9A-Za-z]{4}$') then
        raise exception 'REVIEW_NUMBER';
      end if;
      if n is not null and app_private.normalize_review_number(n) is distinct from number_text then
        raise exception 'REVIEW_NUMBER_LOCKED';
      end if;
      number_text:=coalesce(n,number_text);
      insert into app_private.sale_invoice_numbers(group_id,number,reviewed) values(p_group,number_text,true)
        on conflict(group_id) do update set reviewed=true;
      next_state:='approved';
      event_action:=case when exists(select 1 from public.operation_events
        where entity='invoice_quantity_review' and record_id=p_group::text and action in ('approved','reapproved'))
        then 'reapproved' else 'approved' end;
      if n is null then
        perform app_private.quantity_review_event(p_group,'number_registered',null,jsonb_build_object('number',number_text));
      end if;
    when 'discrepancy' then
      if effective_state not in ('pending','recheck') then raise exception 'REVIEW_STATE'; end if;
      next_state:='correction'; event_action:='discrepancy';
    when 'reopen' then
      if not administrator then raise exception 'REVIEW_FORBIDDEN' using errcode='42501'; end if;
      if effective_state not in ('approved','correction') then raise exception 'REVIEW_STATE'; end if;
      next_state:='recheck'; event_action:='reopened';
    when 'renumber' then
      if not administrator then raise exception 'REVIEW_FORBIDDEN' using errcode='42501'; end if;
      if n is null or submitted_number is null or submitted_number !~ '^[0-9A-Za-z]{4}$' or n=number_text then
        raise exception 'REVIEW_NUMBER';
      end if;
      if r.group_id is null then raise exception 'REVIEW_STATE'; end if;
      update app_private.sale_invoice_numbers set number=number_text where group_id=p_group;
      update public.finance_sales_invoices set accountant_number=number_text,version=version+1,updated_at=now() where id=p_group;
      next_state:=effective_state; event_action:='renumbered';
    else raise exception 'REVIEW_STATE';
  end case;
  if p_action in ('discrepancy','reopen','renumber') and (note_text is null or length(note_text)>2000) then
    raise exception 'REVIEW_NOTE';
  end if;
  if r.state in ('approved','correction') and effective_state='recheck' then
    perform app_private.quantity_review_event(p_group,case when r.state='approved' then 'invalidated' else 'corrected' end,
      jsonb_build_object('status',r.state,'snapshot',r.snapshot),jsonb_build_object('status','recheck','snapshot',s));
  end if;
  insert into app_private.quantity_reviews(group_id,state,snapshot) values(p_group,next_state,s)
    on conflict(group_id) do update set state=excluded.state,snapshot=excluded.snapshot,version=app_private.quantity_reviews.version+1;
  perform app_private.quantity_review_event(p_group,event_action,
    jsonb_build_object('number',n,'status',effective_state),
    jsonb_build_object('number',case when p_action in ('approve','renumber') then number_text else n end,
      'status',next_state,'note',note_text,'snapshot',s));
end $$;

create or replace view public.finance_sales_register with (security_invoker = true) as
select g.id, g.created_at, g.revision,
  case when f.approved_at is not null then f.party_id else g.party_id end as party_id,
  case when f.approved_at is not null then f.party_name else g.party_name end as party_name,
  coalesce(f.cash_customer, g.cash_customer) as cash_customer,
  g.is_return, g.original_group_id,
  case when f.approved_at is not null then f.reference else g.note end as reference,
  coalesce(f.accountant_number, public.reviewed_accountant_number(g.id)) as accountant_number,
  f.total, f.approved_at, f.version,
  coalesce(case when f.approved_at is not null then f.issue_date end, movement.first_day) as issue_date,
  f.approved_at is not null and (g.revision <> f.source_revision or g.deleted_at is not null) as source_changed,
  case when f.approved_at is not null then 'approved'
       when f.id is not null and g.revision = f.source_revision and f.total is not null then 'priced'
       else 'pending' end as status,
  app_private.finance_quantity_review_state(g.id) as quantity_review_state
from public.stock_entry_groups g
left join public.finance_sales_invoices f on f.id = g.id
left join lateral (
  select min(m.move_date) as first_day from public.stock_moves m where m.entry_group_id = g.id
) movement on true
where ((select public.section_access('finance_invoices')) or ((select public.section_access('finance_customers')) and f.approved_at is not null))
  and g.type = 'sale'
  and (f.approved_at is not null or (g.deleted_at is null and movement.first_day is not null));

create or replace function app_private.save_finance_sales_invoice(
  p_group uuid, p_revision bigint, p_version integer, p_number text,
  p_prices jsonb, p_discount numeric, p_approve boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare
  g public.stock_entry_groups%rowtype;
  previous public.finance_sales_invoices%rowtype;
  snapshot jsonb;
  all_priced boolean;
  gross numeric;
  invoice_date date;
  number_text text := nullif(btrim(p_number), '');
begin
  if not public.section_access('finance_invoices', true) or (p_approve is true and not public.section_access('finance_approval', true)) then
    raise exception 'FINANCE_FORBIDDEN' using errcode = '42501';
  end if;

  select * into g from public.stock_entry_groups where id = p_group for update;
  if not found or g.type <> 'sale' or g.deleted_at is not null or g.revision is distinct from p_revision then
    raise exception 'FINANCE_SOURCE_CHANGED';
  end if;
  select * into previous from public.finance_sales_invoices where id = p_group;
  if previous.approved_at is not null then raise exception 'FINANCE_ALREADY_APPROVED'; end if;
  if coalesce(previous.version, 0) is distinct from p_version then raise exception 'FINANCE_DRAFT_CHANGED'; end if;
  if p_approve then
    -- Serialize with quantity review actions on the source group and with catalog changes.
    perform 1 from public.items i
      where i.id in (select m.item_id from public.stock_moves m where m.entry_group_id=p_group)
      order by i.id for share;
    if app_private.finance_quantity_review_state(p_group) is distinct from 'approved' then
      raise exception 'FINANCE_QUANTITIES_NOT_APPROVED';
    end if;
  end if;
  if char_length(number_text) > 60 or p_approve is null
    or jsonb_typeof(p_prices) is distinct from 'object'
    or p_discount is null or p_discount < 0 or p_discount >= 1e12 or p_discount <> round(p_discount, 2) then
    raise exception 'FINANCE_INVALID_VALUES';
  end if;
  if exists (select 1 from jsonb_each(p_prices) v
    where jsonb_typeof(v.value) not in ('number','null')
      or (jsonb_typeof(v.value) = 'number' and (v.value::text !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$'))) then
    raise exception 'FINANCE_INVALID_VALUES';
  end if;

  select jsonb_agg((to_jsonb(line) - 'suggested_price') || jsonb_build_object('price', price, 'amount',
      round(line.quantity * price, 2)) order by line.move_date, line.id),
      min(line.move_date), bool_and(price is not null),
      coalesce(sum(round(line.quantity * price, 2)), 0)
    into snapshot, invoice_date, all_priced, gross
    from public.finance_invoice_lines(p_group) line
    cross join lateral (select (p_prices->>line.id::text)::numeric as price) input;

  if snapshot is null or (select count(*) from jsonb_object_keys(p_prices)) <> jsonb_array_length(snapshot)
    or exists (select 1 from jsonb_array_elements(snapshot) line where not (p_prices ? (line->>'id')))
    or p_discount > gross then
    raise exception 'FINANCE_INVALID_VALUES';
  end if;
  if p_approve and (number_text is null or not all_priced or gross <= p_discount
    or (g.party_id is null and not g.cash_customer)) then
    raise exception 'FINANCE_INCOMPLETE';
  end if;

  insert into public.finance_sales_invoices (
    id, source_revision, version, accountant_number, issue_date, party_id, party_name,
    cash_customer, is_return, original_group_id, reference, lines, discount, total, approved_at, approved_by
  ) values (
    g.id, g.revision, p_version + 1, number_text, invoice_date, g.party_id,
    coalesce((select c.name from public.business_contacts c where c.id = g.party_id), g.party_name),
    g.cash_customer, g.is_return, g.original_group_id, g.note, snapshot, p_discount,
    case when all_priced then (gross - p_discount) * (case when g.is_return then -1 else 1 end) end,
    case when p_approve then now() end, case when p_approve then auth.uid() end
  ) on conflict (id) do update set
    source_revision = excluded.source_revision, version = excluded.version,
    accountant_number = excluded.accountant_number, issue_date = excluded.issue_date,
    party_id = excluded.party_id, party_name = excluded.party_name, cash_customer = excluded.cash_customer,
    is_return = excluded.is_return, original_group_id = excluded.original_group_id, reference = excluded.reference,
    lines = excluded.lines, discount = excluded.discount, total = excluded.total,
    approved_at = excluded.approved_at, approved_by = excluded.approved_by, updated_at = now();
end;
$$;

notify pgrst,'reload schema';
commit;
