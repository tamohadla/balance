begin;

-- A finance user can resolve only the name for a sale in their register.
create function app_private.finance_invoice_current_customer_name(p_group uuid) returns text
language sql stable security definer set search_path='' as $$
  select c.name
  from public.stock_entry_groups g
  left join public.finance_sales_invoices f on f.id=g.id
  join public.business_contacts c on c.id=case when f.approved_at is not null then f.party_id else g.party_id end
    and c.kind='customers'
  where g.id=p_group and g.type='sale'
    and ((select public.section_access('finance_invoices'))
      or ((select public.section_access('finance_customers')) and f.approved_at is not null))
    and (f.approved_at is not null or (g.deleted_at is null and exists(
      select 1 from public.stock_moves m where m.entry_group_id=g.id and m.move_date is not null)))
$$;
revoke all on function app_private.finance_invoice_current_customer_name(uuid) from public, anon, authenticated;
grant execute on function app_private.finance_invoice_current_customer_name(uuid) to authenticated;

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
  app_private.finance_quantity_review_state(g.id) as quantity_review_state,
  app_private.finance_invoice_current_customer_name(g.id) as current_party_name
from public.stock_entry_groups g
left join public.finance_sales_invoices f on f.id = g.id
left join lateral (
  select min(m.move_date) as first_day from public.stock_moves m where m.entry_group_id = g.id
) movement on true
where ((select public.section_access('finance_invoices')) or ((select public.section_access('finance_customers')) and f.approved_at is not null))
  and g.type = 'sale'
  and (f.approved_at is not null or (g.deleted_at is null and movement.first_day is not null));

create or replace function app_private.quantity_review_list(
  p_state text,p_search text,p_from date,p_to date,p_offset integer
) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public.section_access('invoice_quantity_review') then
    raise exception 'REVIEW_FORBIDDEN' using errcode='42501';
  end if;
  return (with
    summary as materialized (
      select g.id, g.revision, g.created_at, coalesce(c.name,g.party_name,case when g.cash_customer then 'نقدي' end) as customer,
        g.is_return,n.number, r.state as reviewed_state,r.snapshot,
        x.issue_date,x.lines,x.rolls,x.kg,x.metres
      from public.stock_entry_groups g
      left join public.business_contacts c on c.id=g.party_id and c.kind='customers'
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
  if not public.section_access('invoice_quantity_review') then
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
    'party_name',coalesce((select c.name from public.business_contacts c where c.id=g.party_id and c.kind='customers'),g.party_name),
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

notify pgrst,'reload schema';
commit;
