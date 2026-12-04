begin;

-- Preserve existing references. New review numbers share a normalized
-- uniqueness namespace with the financial register.
create function app_private.normalize_review_number(value text) returns text
language sql immutable strict set search_path='' as $$
  select upper(translate(value,'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789'))
$$;
revoke all on function app_private.normalize_review_number(text) from public, anon, authenticated;
create unique index sale_invoice_numbers_normalized_unique
  on app_private.sale_invoice_numbers (app_private.normalize_review_number(number));

-- Date ranges below are query filters, never a cutoff for review eligibility.
create or replace function app_private.quantity_review_list(
  p_state text,p_search text,p_from date,p_to date,p_offset integer
) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public.section_access('invoice_quantity_review',true) then
    raise exception 'REVIEW_FORBIDDEN' using errcode='42501';
  end if;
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
    ), statuses as materialized (
      select id,customer,is_return,number,issue_date,created_at,lines,rolls,kg,metres,
        case when reviewed_state is null then 'pending'
          when reviewed_state<>'recheck' and snapshot is distinct from app_private.quantity_review_source(id) then 'recheck'
          else reviewed_state end state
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
      'invoices',count(*),'lines',coalesce(sum(lines),0),'rolls',coalesce(sum(rolls),0)) from matching),'rows',coalesce((select jsonb_agg(to_jsonb(page)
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
  effective_state:=case when r.state is not null and r.snapshot is distinct from s then 'recheck' else coalesce(r.state,'pending') end;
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

notify pgrst,'reload schema';
commit;
