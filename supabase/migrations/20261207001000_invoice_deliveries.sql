begin;
set local lock_timeout='5s';
-- Keep existing identifiers: the first delivery's UUID also identifies the invoice.
create table app_private.invoice_deliveries(
 delivery uuid primary key references public.stock_entry_groups(id),
 invoice uuid not null references public.stock_entry_groups(id),
 revision bigint not null, paper_date date not null,
 unique(invoice,revision), check(delivery<>invoice)
);
alter table app_private.invoice_deliveries enable row level security;
revoke all on app_private.invoice_deliveries from public,anon,authenticated;
grant select on app_private.invoice_deliveries to authenticated;
create policy delivery_read on app_private.invoice_deliveries for select to authenticated using ((select public.stock_read_access('sale')));
create function app_private.invoice_key(k uuid) returns uuid language sql stable set search_path='' as $$
 select coalesce((select invoice from app_private.invoice_deliveries where delivery=k),k)
$$;
create function app_private.paper_day(k uuid) returns date language sql stable set search_path='' as $$
 select paper_date from app_private.invoice_deliveries where invoice=k order by revision desc limit 1
$$;
revoke all on function app_private.invoice_key(uuid),app_private.paper_day(uuid) from public,anon;
grant execute on function app_private.invoice_key(uuid),app_private.paper_day(uuid) to authenticated;
CREATE OR REPLACE FUNCTION app_private.quantity_review_source(p_group uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'party_id',g.party_id,'party_name',g.party_name,'cash_customer',g.cash_customer,
    'is_return',g.is_return,'deleted',g.deleted_at is not null,
    'lines',coalesce((select jsonb_agg(jsonb_build_object(
      'id',m.id,'item_id',m.item_id,'move_date',m.move_date,'item_name',i.item_name,
      'color_code',i.color_code,'color_name',i.color_name,'unit_type',i.unit_type,
      'quantity',abs(m.qty_main_out+m.qty_main_in),'rolls',abs(m.qty_rolls_out+m.qty_rolls_in)
    ) || case when m.entry_group_id=g.id then '{}'::jsonb else jsonb_build_object('delivery',m.entry_group_id) end order by m.id) from public.stock_moves m join public.items i on i.id=m.item_id
       where m.entry_group_id = any(array(select g.id union all select delivery from app_private.invoice_deliveries where invoice=g.id))),'[]'::jsonb))
  from public.stock_entry_groups g where g.id=p_group and g.type='sale'
$function$
;
CREATE OR REPLACE FUNCTION app_private.quantity_review_list(p_state text, p_search text, p_from date, p_to date, p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.section_access('invoice_quantity_review') then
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
        select coalesce(app_private.paper_day(g.id),min(m.move_date)) issue_date, count(*) lines,
          sum(abs(m.qty_rolls_out+m.qty_rolls_in)) rolls,
          sum(abs(m.qty_main_out+m.qty_main_in)) filter(where i.unit_type='kg') kg,
          sum(abs(m.qty_main_out+m.qty_main_in)) filter(where i.unit_type='m') metres
        from public.stock_moves m join public.items i on i.id=m.item_id where m.entry_group_id = any(array(select g.id union all select delivery from app_private.invoice_deliveries where invoice=g.id))
      ) x
      where not exists(select from app_private.invoice_deliveries where delivery=g.id) and g.type='sale' and g.deleted_at is null and x.issue_date is not null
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
end $function$
;
CREATE OR REPLACE FUNCTION app_private.quantity_review_detail(p_group uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  select * into g from public.stock_entry_groups where id=p_group and app_private.invoice_key(p_group)=p_group and type='sale' and deleted_at is null;
  if not found then raise exception 'REVIEW_NOT_FOUND'; end if;
  select * into r from app_private.quantity_reviews where group_id=p_group;
  select number into n from app_private.sale_invoice_numbers where group_id=p_group;
  s := app_private.quantity_review_source(p_group);
  select jsonb_agg(l.value || jsonb_build_object('image_path',i.image_path,'main_category',i.main_category,
      'sub_category',i.sub_category) order by l.value->>'id') into line_set
    from jsonb_array_elements(s->'lines') l join public.items i on i.id=(l.value->>'item_id')::uuid;
  if line_set is null then raise exception 'REVIEW_NOT_FOUND'; end if;
  return (s-'lines'-'party_id'-'deleted') || jsonb_build_object(
    'issue_date',app_private.paper_day(p_group),'id',p_group,'number',n,'lines',line_set,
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
end $function$
;
CREATE OR REPLACE FUNCTION app_private.quantity_review_action(p_group uuid, p_token text, p_action text, p_number text, p_note text, p_start date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r app_private.quantity_reviews%rowtype; n text; s jsonb; next_state text; effective_state text;
  administrator boolean:=public.section_access(null,true);
  note_text text:=nullif(btrim(p_note),'');
  number_text text:=app_private.format_accountant_number(p_number);
  event_action text; source_revision bigint;
begin
  if not public.section_access('invoice_quantity_review',true) or (p_action='approve' and not public.operation_allowed('action_quantity_approve')) then
    raise exception 'REVIEW_FORBIDDEN' using errcode='42501';
  end if;
  select revision into source_revision from public.stock_entry_groups where id=p_group and type='sale' and deleted_at is null for update;
  if not found then raise exception 'REVIEW_CHANGED'; end if;
  perform 1 from public.items i where i.id in (select m.item_id from public.stock_moves m where m.entry_group_id = any(array(select p_group union all select delivery from app_private.invoice_deliveries where invoice=p_group)))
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
      if n is null and number_text is null then
        raise exception 'REVIEW_NUMBER';
      end if;
      if n is not null
        and app_private.normalize_review_number(n) is distinct from app_private.normalize_review_number(p_number)
        and (number_text is null or number_text is distinct from app_private.format_accountant_number(n)) then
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
      if n is null or number_text is null or n=number_text then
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
end $function$
;
CREATE OR REPLACE FUNCTION app_private.quantity_review_financial_state(p_group uuid, p_revision bigint)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce((select case
    when f.approved_at is not null and exists(select from app_private.invoice_deliveries d where d.invoice=f.id and d.revision>f.source_revision) then 'reprice' when f.approved_at is not null then 'approved'
    when f.source_revision=p_revision and f.total is not null then 'priced'
    else 'pending' end
    from public.finance_sales_invoices f where f.id=p_group), 'pending')
$function$
;
CREATE OR REPLACE FUNCTION public.finance_invoice_lines(p_group uuid)
 RETURNS TABLE(id uuid, item_id uuid, move_date date, quantity numeric, rolls integer, material text, color_code text, color_name text, unit text, image_path text, suggested_price numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select m.id, m.item_id, m.move_date, abs(m.qty_main_out + m.qty_main_in),
    abs(m.qty_rolls_out + m.qty_rolls_in), i.item_name, i.color_code, i.color_name, i.unit_type, i.image_path,
    (select (line->>'price')::numeric
       from public.finance_sales_invoices prior
       cross join lateral jsonb_array_elements(prior.lines) line
       where prior.approved_at is not null and not prior.is_return and prior.id <> g.id
         and prior.party_id = g.party_id and line->>'item_id' = m.item_id::text
         and prior.issue_date <= m.move_date
       order by (prior.id = g.original_group_id) desc nulls last, prior.issue_date desc, prior.approved_at desc, prior.id, line->>'id'
       limit 1)
  from public.stock_entry_groups g
  join public.stock_moves m on m.entry_group_id = any(array(select g.id union all select delivery from app_private.invoice_deliveries where invoice=g.id))
  join public.items i on i.id = m.item_id
  where (select public.section_access('finance_invoices')) and g.id = p_group and g.type = 'sale' and g.deleted_at is null
  order by m.move_date, m.id;
$function$
;
CREATE OR REPLACE FUNCTION app_private.save_finance_sales_invoice(p_group uuid, p_revision bigint, p_version integer, p_number text, p_prices jsonb, p_discount numeric, p_approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if app_private.invoice_key(p_group)<>p_group then raise exception 'FINANCE_SOURCE_CHANGED'; end if;
  if previous.approved_at is not null and (p_approve is not true or not exists(select from app_private.invoice_deliveries where invoice=p_group and revision>previous.source_revision)) then raise exception 'FINANCE_ALREADY_APPROVED'; end if;
  if coalesce(previous.version, 0) is distinct from p_version then raise exception 'FINANCE_DRAFT_CHANGED'; end if;
  if p_approve then
    -- Serialize with quantity review actions on the source group and with catalog changes.
    perform 1 from public.items i
      where i.id in (select m.item_id from public.stock_moves m where m.entry_group_id = any(array(select p_group union all select delivery from app_private.invoice_deliveries where invoice=p_group)))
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
    g.id, g.revision, p_version + 1, number_text, coalesce(app_private.paper_day(p_group),invoice_date), g.party_id,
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
$function$
;
CREATE OR REPLACE FUNCTION app_private.sale_reference(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select jsonb_build_object('invoice_id',app_private.invoice_key(g.id),'number',n.number,'original',a.number,
 'locked',f.approved_at is not null,'day',coalesce(case when app_private.paper_day(f.id) is null and f.approved_at is not null then f.issue_date end,
 (select min(m.move_date) from public.stock_moves m where m.entry_group_id=g.id)))
 from public.stock_entry_groups g
 left join app_private.sale_invoice_numbers n on n.group_id=app_private.invoice_key(g.id)
 left join app_private.sale_invoice_numbers a on a.group_id=g.original_group_id
 left join public.finance_sales_invoices f on f.id=app_private.invoice_key(g.id)
 where g.id=p_id and g.type='sale' and g.deleted_at is null and public.stock_read_access('sale')
$function$
;
CREATE OR REPLACE FUNCTION public.find_original_sale(p_party uuid, p_cash boolean, p_query text)
 RETURNS TABLE(id uuid, note text, created_at timestamp with time zone, sale_document jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with candidates as materialized (
 select g.id,g.note,g.created_at,public.sale_document(g) doc from public.stock_entry_groups g
 where not exists(select from app_private.invoice_deliveries where delivery=g.id) and g.type='sale' and not g.is_return and g.deleted_at is null
 and g.party_id is not distinct from p_party and g.cash_customer=p_cash and length(trim(p_query)) between 1 and 150
 ), search as (select lower(trim(translate(p_query,'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789'))) q)
 select id,note,created_at,doc from candidates,search
 where starts_with(id::text,q) or strpos(lower(note),lower(trim(p_query)))>0 or strpos(lower(doc->>'number'),q)>0
 order by (lower(doc->>'number')=q) desc nulls last,doc->>'day' desc,id limit 20
$function$
;
CREATE OR REPLACE FUNCTION public.stock_return_remaining(p_original uuid)
 RETURNS TABLE(item_id uuid, qty_main numeric, qty_rolls bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select m.item_id, sum(m.qty_main_in + m.qty_main_out), sum(m.qty_rolls_in::bigint + m.qty_rolls_out)::bigint
  from public.stock_entry_groups g join public.stock_moves m on m.entry_group_id=g.id
  where g.deleted_at is null and (g.id=app_private.invoice_key(p_original) or g.id in (select delivery from app_private.invoice_deliveries where invoice=app_private.invoice_key(p_original)) or g.original_group_id=app_private.invoice_key(p_original))
  group by m.item_id
$function$
;
CREATE OR REPLACE FUNCTION app_private.protect_approved_sale()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare ids uuid[]; k uuid;
begin
 if tg_table_name='stock_entry_groups' then
  ids:=array[old.id];
 elsif tg_table_name='items' then
  if exists(select from public.stock_moves m join public.finance_sales_invoices f on f.id=app_private.invoice_key(m.entry_group_id) where m.item_id=old.id and f.approved_at is not null) then
   raise exception 'لا يمكن تغيير وحدة صنف في فاتورة معتمدة ماليًا';
  end if;
  return new;
 else
  if tg_op='UPDATE' and (to_jsonb(old)-'note')=(to_jsonb(new)-'note') then return new; end if;
  ids:=array[old.entry_group_id,new.entry_group_id];
 end if;
 for k in select id from public.stock_entry_groups where id=any(ids) and type='sale' order by id for update loop
  perform 1 from public.stock_entry_groups where id=app_private.invoice_key(k) for update;
  if exists(select from public.finance_sales_invoices where id=app_private.invoice_key(k) and approved_at is not null) then
   raise exception 'الفاتورة معتمدة ماليًا. استخدم مرتجعًا مرتبطًا بالأصل لتصحيح الكميات';
  end if;
 end loop;
 return case when tg_op='DELETE' then old else new end;
end $function$
;
create or replace view public.finance_sales_register with (security_invoker=true) as  SELECT g.id,
    g.created_at,
    g.revision,
        CASE
            WHEN (f.approved_at IS NOT NULL) THEN f.party_id
            ELSE g.party_id
        END AS party_id,
        CASE
            WHEN (f.approved_at IS NOT NULL) THEN f.party_name
            ELSE g.party_name
        END AS party_name,
    COALESCE(f.cash_customer, g.cash_customer) AS cash_customer,
    g.is_return,
    g.original_group_id,
        CASE
            WHEN (f.approved_at IS NOT NULL) THEN f.reference
            ELSE g.note
        END AS reference,
    COALESCE(f.accountant_number, reviewed_accountant_number(g.id)) AS accountant_number,
    f.total,
    f.approved_at,
    f.version,
    COALESCE(
        CASE
            WHEN (f.approved_at IS NOT NULL) THEN f.issue_date
            ELSE NULL::date
        END, app_private.paper_day(g.id), movement.first_day) AS issue_date,
    ((f.approved_at IS NOT NULL) AND ((g.revision <> f.source_revision) OR (g.deleted_at IS NOT NULL))) AS source_changed,
        CASE
            WHEN (f.approved_at IS NOT NULL) THEN 'approved'::text
            WHEN ((f.id IS NOT NULL) AND (g.revision = f.source_revision) AND (f.total IS NOT NULL)) THEN 'priced'::text
            ELSE 'pending'::text
        END AS status,
    app_private.finance_quantity_review_state(g.id) AS quantity_review_state,
 (f.approved_at is not null and exists(select from app_private.invoice_deliveries d where d.invoice=f.id and d.revision>f.source_revision)) as needs_reprice, app_private.paper_day(g.id) as paper_date
   FROM ((stock_entry_groups g
     LEFT JOIN finance_sales_invoices f ON ((f.id = g.id)))
     LEFT JOIN LATERAL ( SELECT min(m.move_date) AS first_day
           FROM stock_moves m
          WHERE (m.entry_group_id = g.id)) movement ON (true))
  WHERE ((( SELECT section_access('finance_invoices'::text) AS section_access) OR (( SELECT section_access('finance_customers'::text) AS section_access) AND (f.approved_at IS NOT NULL))) AND not exists(select from app_private.invoice_deliveries where delivery=g.id) AND (g.type = 'sale'::text) AND ((f.approved_at IS NOT NULL) OR ((g.deleted_at IS NULL) AND (movement.first_day IS NOT NULL))));

create function app_private.guard_delivery() returns trigger language plpgsql security definer set search_path='' as $$
declare root uuid;
begin
 if new.type<>'sale' then return new; end if;
 if new.original_group_id is not null and app_private.invoice_key(new.original_group_id)<>new.original_group_id then
   raise exception 'استخدم الفاتورة المجمعة كأصل المرتجع';
 end if;
 if tg_op='UPDATE' then
   root:=app_private.invoice_key(new.id);
   if (root<>new.id or app_private.paper_day(root) is not null)
     and row(new.party_id,new.cash_customer,new.deleted_at,new.is_return,new.original_group_id)
      is distinct from row(old.party_id,old.cash_customer,old.deleted_at,old.is_return,old.original_group_id) then
     raise exception 'لا يمكن حذف تسليم مضموم أو تغيير زبونه';
   end if;
   if root<>new.id and new.revision<>old.revision then
     update public.stock_entry_groups set revision=revision+1 where id=root;
   end if;
 end if;
 return new;
end $$;
revoke all on function app_private.guard_delivery() from public,anon,authenticated;
create trigger zz_guard_delivery after insert or update on public.stock_entry_groups for each row execute function app_private.guard_delivery();

create function app_private.attach_delivery(p_group uuid,p_token text,p_number text,p_confirmation text,p_day date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 root uuid; num text:=app_private.format_accountant_number(p_number);
 src public.stock_entry_groups%rowtype; dest public.stock_entry_groups%rowtype;
 prev jsonb; incoming jsonb; signature text; ver integer; approved boolean;
begin
 if not public.section_access('invoice_quantity_review',true) or not public.operation_allowed('action_quantity_approve') then
   raise exception 'REVIEW_FORBIDDEN' using errcode='42501';
 end if;
 select group_id into root from app_private.sale_invoice_numbers where number=num;
 if root is null or root=p_group then raise exception 'REVIEW_CHANGED'; end if;
 perform 1 from public.stock_entry_groups where id in (root,p_group) order by id for update;
 select * into strict src from public.stock_entry_groups where id=p_group;
 select * into strict dest from public.stock_entry_groups where id=root;
 if src.party_id is null or src.party_id is distinct from dest.party_id or src.cash_customer or dest.cash_customer
   or exists(select from app_private.invoice_deliveries d join public.stock_entry_groups g on g.id=d.delivery where d.invoice=root and g.party_id is distinct from src.party_id)
 then raise exception 'DELIVERY_PARTY'; end if;
 if src.type<>'sale' or dest.type<>'sale' or src.is_return or dest.is_return
 or src.deleted_at is not null or dest.deleted_at is not null
 or exists(select from app_private.invoice_deliveries where delivery in (root,p_group) or invoice=p_group)
 or exists(select from app_private.sale_invoice_numbers where group_id=p_group)
 or exists(select from public.finance_sales_invoices where id=p_group)
 or exists(select from public.stock_entry_groups where original_group_id=p_group and deleted_at is null)
 then raise exception 'DELIVERY_INELIGIBLE'; end if;
 perform 1 from public.items where id in (select item_id from public.stock_moves where entry_group_id in (root,p_group)
 or entry_group_id in (select delivery from app_private.invoice_deliveries where invoice=root)) order by id for share;
 prev:=app_private.quantity_review_detail(root);
 incoming:=app_private.quantity_review_detail(p_group);
 if prev->>'number' is distinct from num or incoming->>'token' is distinct from p_token then raise exception 'REVIEW_CHANGED'; end if;
 if prev->>'state'<>'approved' or incoming->>'state' not in ('pending','recheck') then raise exception 'DELIVERY_REVIEW'; end if;
 select version,approved_at is not null into ver,approved from public.finance_sales_invoices where id=root;
 if exists(select from public.finance_sales_invoices where id=root and approved_at is not null and party_id is distinct from src.party_id) then raise exception 'DELIVERY_PARTY'; end if;
 signature:=encode(sha256(convert_to(jsonb_build_array(root,p_group,num,prev->>'token',p_token,ver,src.party_id)::text,'UTF8')),'hex');
 if p_confirmation is null then
   return jsonb_build_object('confirmation',signature,'previous',prev,'incoming',incoming,'approved',coalesce(approved,false));
 end if;
 if signature<>p_confirmation or p_day is null or not isfinite(p_day) then raise exception 'REVIEW_CHANGED'; end if;
 update public.stock_entry_groups set revision=revision+1 where id=root returning * into dest;
 insert into app_private.invoice_deliveries values(p_group,root,dest.revision,p_day);
 -- Re-approve the newly combined facts using the normal approval and audit path.
 perform app_private.quantity_review_action(root,app_private.quantity_review_detail(root)->>'token','approve',num,
   'ضم تسليم '||p_group::text||' · تاريخ الفاتورة '||p_day::text,null);
 return jsonb_build_object('id',root);
end $$;
create function public.attach_delivery(p_group uuid,p_token text,p_number text,p_confirmation text default null,p_day date default null)
returns jsonb language sql set search_path='' as $$
 select app_private.attach_delivery(p_group,p_token,p_number,p_confirmation,p_day)
$$;
revoke all on function app_private.attach_delivery(uuid,text,text,text,date),public.attach_delivery(uuid,text,text,text,date) from public,anon;
grant execute on function app_private.attach_delivery(uuid,text,text,text,date),public.attach_delivery(uuid,text,text,text,date) to authenticated;
notify pgrst,'reload schema';
commit;
