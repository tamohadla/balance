begin;
-- Restriction keys are deny-only; absence preserves existing authorization.
create or replace function public.valid_section_permissions(p jsonb) returns boolean language sql immutable security invoker set search_path='' as $$
 select case when jsonb_typeof(p)='object' then not exists(
 select 1 from jsonb_each_text(p) e where not coalesce(
 (e.key in ('dashboard','items','inventory','purchases','sales','orders','adjustments','customers','suppliers','customer_approval','finance_invoices','finance_customers','finance_approval','invoice_quantity_review')
 and e.value in ('read','manage')
 and (e.key<>'finance_customers' or e.value='read')
 and (e.key not in ('customer_approval','finance_approval','invoice_quantity_review') or e.value='manage'))
 or (e.key in ('page_item_groups','page_color_names','page_item_import','page_stock_sticker','page_purchase_entry','page_purchase_return','page_purchase_review','page_purchase_report','page_purchase_import','page_sale_entry','page_sale_return','page_sale_review','page_sale_report','page_sale_import','page_import_batches','page_order_entry','page_order_review','page_customer_entry','page_reconciliation','page_adjustment_review','action_invoice_edit','action_invoice_delete','action_order_execute','action_export') and e.value='off'), false)) else false end
$$;

create table app_private.quantity_review_settings (
  singleton boolean primary key default true check (singleton),
  starts_on date
);
insert into app_private.quantity_review_settings default values;

-- One case-insensitive number namespace for both paths. Existing financial
-- numbers are indexed here without touching their source documents.
create table app_private.sale_invoice_numbers (
  group_id uuid primary key references public.stock_entry_groups(id) on delete restrict,
  number text not null check (length(number) between 1 and 60),
  reviewed boolean not null default false
);
create unique index sale_invoice_numbers_unique on app_private.sale_invoice_numbers(lower(number));

create table app_private.quantity_reviews (
  group_id uuid primary key references public.stock_entry_groups(id) on delete restrict,
  state text not null check (state in ('approved','correction','recheck')),
  snapshot jsonb not null,
  version bigint not null default 1
);
revoke all on app_private.quantity_review_settings, app_private.sale_invoice_numbers,
  app_private.quantity_reviews from public, anon, authenticated;

create function app_private.sync_financial_invoice_number() returns trigger
language plpgsql security definer set search_path='' as $$
declare entry app_private.sale_invoice_numbers%rowtype;
begin
  select * into entry from app_private.sale_invoice_numbers where group_id=new.id for update;
  if entry.reviewed then
    if new.accountant_number is not null and lower(new.accountant_number) <> lower(entry.number) then
      raise exception 'REVIEW_NUMBER_LOCKED';
    end if;
    new.accountant_number := entry.number;
  elsif new.accountant_number is null then
    delete from app_private.sale_invoice_numbers where group_id=new.id;
  else
    insert into app_private.sale_invoice_numbers(group_id, number) values(new.id,new.accountant_number)
    on conflict(group_id) do update set number=excluded.number;
  end if;
  return new;
end $$;
revoke all on function app_private.sync_financial_invoice_number() from public,anon,authenticated;
create trigger sync_financial_invoice_number before insert or update of accountant_number on public.finance_sales_invoices
for each row execute function app_private.sync_financial_invoice_number();

-- Creating the trigger locks concurrent writes until the number index is seeded.
insert into app_private.sale_invoice_numbers(group_id, number)
select id, accountant_number from public.finance_sales_invoices where accountant_number is not null;

-- Only facts that the accountant checks participate in invalidation. In
-- particular, prices, discounts, notes, image changes, and group labels do not.
create function app_private.quantity_review_source(p_group uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'party_id',g.party_id,'party_name',g.party_name,'cash_customer',g.cash_customer,
    'is_return',g.is_return,'deleted',g.deleted_at is not null,
    'lines',coalesce((select jsonb_agg(jsonb_build_object(
      'id',m.id,'item_id',m.item_id,'move_date',m.move_date,'item_name',i.item_name,
      'color_code',i.color_code,'color_name',i.color_name,'unit_type',i.unit_type,
      'quantity',abs(m.qty_main_out+m.qty_main_in),'rolls',abs(m.qty_rolls_out+m.qty_rolls_in)
    ) order by m.id) from public.stock_moves m join public.items i on i.id=m.item_id
       where m.entry_group_id=g.id),'[]'::jsonb))
  from public.stock_entry_groups g where g.id=p_group and g.type='sale'
$$;

create function app_private.quantity_review_event(p_group uuid,p_action text,p_before jsonb,p_after jsonb)
returns void language sql set search_path='' as $$
  insert into public.operation_events(actor_id,actor_name,entity,record_id,action,before_data,after_data)
  values(auth.uid(), (select display_name from public.app_members where user_id=auth.uid()),
         'invoice_quantity_review',coalesce(p_group::text,'settings'),p_action,p_before,p_after)
$$;
create index quantity_review_events_by_invoice on public.operation_events(record_id,id desc)
where entity='invoice_quantity_review';

create function app_private.invalidate_quantity_review(p_group uuid) returns void
language plpgsql set search_path='' as $$
declare review app_private.quantity_reviews%rowtype; current_snapshot jsonb;
begin
  select * into review from app_private.quantity_reviews where group_id=p_group for update;
  if not found then return; end if;
  current_snapshot := app_private.quantity_review_source(p_group);
  if current_snapshot is distinct from review.snapshot then
    perform app_private.quantity_review_event(p_group,
      case when review.state='approved' then 'invalidated' else 'corrected' end,
      jsonb_build_object('status',review.state,'snapshot',review.snapshot),
      jsonb_build_object('status','recheck','snapshot',current_snapshot));
    update app_private.quantity_reviews set state='recheck', snapshot=current_snapshot, version=version+1
      where group_id=p_group;
  end if;
end $$;

create function app_private.quantity_review_on_group_change() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.type='sale' then perform app_private.invalidate_quantity_review(new.id); end if;
  return new;
end $$;
create trigger quantity_review_on_group_change after update on public.stock_entry_groups
for each row execute function app_private.quantity_review_on_group_change();

create function app_private.quantity_review_on_item_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare reviewed_group uuid;
begin
  for reviewed_group in
    select distinct m.entry_group_id from public.stock_moves m
    join app_private.quantity_reviews r on r.group_id=m.entry_group_id
    where m.item_id=new.id order by m.entry_group_id
  loop
    perform app_private.invalidate_quantity_review(reviewed_group);
  end loop;
  return new;
end $$;
create trigger quantity_review_on_item_change
after update of item_name,color_code,color_name,unit_type on public.items
for each row when ((old.item_name,old.color_code,old.color_name,old.unit_type)
                is distinct from (new.item_name,new.color_code,new.color_name,new.unit_type))
execute function app_private.quantity_review_on_item_change();
revoke all on function app_private.invalidate_quantity_review(uuid),
  app_private.quantity_review_on_group_change(),app_private.quantity_review_on_item_change()
  from public,anon,authenticated;

create function app_private.quantity_review_token(p_snapshot jsonb,p_number text,p_version bigint,p_revision bigint)
returns text language sql immutable set search_path='' as $$
  select encode(sha256(convert_to(jsonb_build_array(p_snapshot,p_number,coalesce(p_version,0),p_revision)::text,'UTF8')),'hex')
$$;

create function app_private.quantity_review_list(
  p_state text,p_search text,p_from date,p_to date,p_offset integer
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare start_date date;
begin
  if not public.section_access('invoice_quantity_review',true) then
    raise exception 'REVIEW_FORBIDDEN' using errcode='42501';
  end if;
  select starts_on into start_date from app_private.quantity_review_settings;
  return (with
    summary as materialized (
      select g.id, g.created_at, coalesce(g.party_name,case when g.cash_customer then 'نقدي' end) as customer,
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
        and (x.issue_date>=start_date or r.group_id is not null)
    ), statuses as materialized (
      select id,customer,is_return,number,issue_date,created_at,lines,rolls,kg,metres,
        case when reviewed_state is null then 'pending'
          when reviewed_state<>'recheck' and snapshot is distinct from app_private.quantity_review_source(id) then 'recheck'
          else reviewed_state end state
      from summary
    ), page as (
      select * from statuses
      where (p_state is null or state=p_state or (p_state='pending' and state='recheck'))
      and (p_from is null or issue_date>=p_from) and (p_to is null or issue_date<=p_to)
      and (nullif(trim(p_search),'') is null
        or strpos(lower(coalesce(customer,'')),lower(trim(p_search)))>0
        or strpos(lower(coalesce(number,'')),lower(trim(p_search)))>0
        or strpos(id::text, lower(ltrim(trim(p_search),'#')))>0)
      order by issue_date desc,created_at desc,id desc limit 31 offset greatest(coalesce(p_offset,0),0)
    )
    select jsonb_build_object('starts_on',start_date,'rows',coalesce((select jsonb_agg(to_jsonb(page)
      order by issue_date desc,created_at desc,id desc) from page),'[]'::jsonb),
      'pending',(select count(*) from statuses where state in ('pending','recheck')),
      'correction',(select count(*) from statuses where state='correction'),
      'approved',(select count(*) from statuses where state='approved')));
end $$;

create function app_private.quantity_review_detail(p_group uuid) returns jsonb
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
  if r.group_id is null and not exists (
    select 1 from app_private.quantity_review_settings setting, jsonb_array_elements(s->'lines') l
    having min((l->>'move_date')::date)>=max(setting.starts_on)
  ) then raise exception 'REVIEW_NOT_FOUND'; end if;
  select jsonb_agg(l.value || jsonb_build_object('image_path',i.image_path,'main_category',i.main_category,
      'sub_category',i.sub_category) order by l.value->>'id') into line_set
    from jsonb_array_elements(s->'lines') l join public.items i on i.id=(l.value->>'item_id')::uuid;
  if line_set is null then raise exception 'REVIEW_NOT_FOUND'; end if;
  return (s-'lines'-'party_id'-'deleted') || jsonb_build_object(
    'id',p_group,'number',n,'lines',line_set,
    'state',case when r.state is not null and r.snapshot is distinct from s then 'recheck' else coalesce(r.state,'pending') end,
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

create function app_private.quantity_review_action(p_group uuid,p_token text,p_action text,p_number text,p_note text,p_start date)
returns void language plpgsql security definer set search_path='' as $$
declare
  r app_private.quantity_reviews%rowtype; n text; s jsonb; next_state text; effective_state text;
  administrator boolean:=public.section_access(null,true);
  note_text text:=nullif(btrim(p_note),''); number_text text:=nullif(btrim(p_number),''); old_start date;
  event_action text; source_revision bigint;
begin
  if not public.section_access('invoice_quantity_review',true) then
    raise exception 'REVIEW_FORBIDDEN' using errcode='42501';
  end if;
  if p_action='settings' then
    if not administrator then raise exception 'REVIEW_FORBIDDEN' using errcode='42501'; end if;
    select starts_on into old_start from app_private.quantity_review_settings for update;
    if old_start is distinct from p_start then
      update app_private.quantity_review_settings set starts_on=p_start;
      perform app_private.quantity_review_event(null,'settings',jsonb_build_object('starts_on',old_start),
        jsonb_build_object('starts_on',p_start));
    end if;
    return;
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
  effective_state:=case when r.state is not null and r.snapshot is distinct from s then 'recheck' else coalesce(r.state,'pending') end;
  case p_action
    when 'approve' then
      if effective_state not in ('pending','recheck') then raise exception 'REVIEW_STATE'; end if;
      if number_text is null or length(number_text)>60 then raise exception 'REVIEW_NUMBER'; end if;
      if n is not null and lower(n)<>lower(number_text) then raise exception 'REVIEW_NUMBER_LOCKED'; end if;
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
      if n is null or number_text is null or length(number_text)>60 or n=number_text then raise exception 'REVIEW_NUMBER'; end if;
      if r.group_id is null then raise exception 'REVIEW_STATE'; end if;
      update app_private.sale_invoice_numbers set number=number_text where group_id=p_group;
      update public.finance_sales_invoices set accountant_number=number_text,version=version+1,updated_at=now() where id=p_group;
      next_state:=effective_state; event_action:='renumbered';
    else raise exception 'REVIEW_STATE';
  end case;
  if p_action in ('discrepancy','reopen','renumber') and (note_text is null or length(note_text)>2000) then
    raise exception 'REVIEW_NOTE';
  end if;
  if r.state in ('approved','correction') and r.snapshot is distinct from s then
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

create function public.quantity_review_list(p_state text,p_search text,p_from date,p_to date,p_offset integer)
returns jsonb language sql security invoker set search_path='' as $$
  select app_private.quantity_review_list(p_state,p_search,p_from,p_to,p_offset)
$$;
create function public.quantity_review_detail(p_group uuid) returns jsonb
language sql security invoker set search_path='' as $$ select app_private.quantity_review_detail(p_group) $$;
create function public.quantity_review_action(p_group uuid,p_token text,p_action text,p_number text,p_note text,p_start date)
returns void language sql security invoker set search_path='' as $$
  select app_private.quantity_review_action(p_group,p_token,p_action,p_number,p_note,p_start)
$$;
revoke all on function app_private.quantity_review_source(uuid),
  app_private.quantity_review_event(uuid,text,jsonb,jsonb),app_private.quantity_review_token(jsonb,text,bigint,bigint)
  from public,anon,authenticated;
revoke all on function public.quantity_review_list(text,text,date,date,integer),public.quantity_review_detail(uuid),
  public.quantity_review_action(uuid,text,text,text,text,date),
  app_private.quantity_review_list(text,text,date,date,integer),app_private.quantity_review_detail(uuid),
  app_private.quantity_review_action(uuid,text,text,text,text,date) from public,anon,authenticated;
grant execute on function public.quantity_review_list(text,text,date,date,integer),public.quantity_review_detail(uuid),
  public.quantity_review_action(uuid,text,text,text,text,date),
  app_private.quantity_review_list(text,text,date,date,integer),app_private.quantity_review_detail(uuid),
  app_private.quantity_review_action(uuid,text,text,text,text,date) to authenticated;
create function app_private.reviewed_accountant_number(p_group uuid) returns text
language sql stable security definer set search_path='' as $$
  select number from app_private.sale_invoice_numbers where group_id=p_group and reviewed
    and public.section_access('finance_invoices')
$$;
create function public.reviewed_accountant_number(p_group uuid) returns text
language sql stable security invoker set search_path='' as $$
  select app_private.reviewed_accountant_number(p_group)
$$;
revoke all on function app_private.reviewed_accountant_number(uuid),public.reviewed_accountant_number(uuid)
  from public,anon,authenticated;
grant execute on function app_private.reviewed_accountant_number(uuid),public.reviewed_accountant_number(uuid)
  to authenticated;
notify pgrst,'reload schema';
commit;
