begin;
-- Legacy accounts remain unchanged. The editor emits a canonical explicit document on save.
create or replace function public.valid_section_permissions(p jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
 select case when jsonb_typeof(p) is distinct from 'object' then false
 when p->>'page_model'='manage' then
  not exists(select 1 from unnest(array['page_dashboard','page_sale_report','page_purchase_report','page_materials','page_item_groups','page_inventory','page_stock_sticker','page_purchase_entry','page_purchase_return','page_purchase_review','page_sale_entry','page_sale_return','page_sale_review','page_audit','page_finance_invoices','page_finance_customers','page_order_entry','page_order_review','page_customer_entry','page_customers','page_suppliers','page_reconciliation','page_adjustment_review','page_import_batches','page_purchase_import','page_sale_import','page_item_import','page_color_names']) k where coalesce(p->>k,'') not in ('off','read','manage'))
  and not exists(select 1 from unnest(array['action_quantity_approve','action_invoice_edit','action_invoice_delete','action_order_execute','action_export']) k where coalesce(p->>k,'') not in ('off','manage'))
  and not exists(select 1 from jsonb_each_text(p) e where e.key not in ('page_dashboard','page_sale_report','page_purchase_report','page_materials','page_item_groups','page_inventory','page_stock_sticker','page_purchase_entry','page_purchase_return','page_purchase_review','page_sale_entry','page_sale_return','page_sale_review','page_audit','page_finance_invoices','page_finance_customers','page_order_entry','page_order_review','page_customer_entry','page_customers','page_suppliers','page_reconciliation','page_adjustment_review','page_import_batches','page_purchase_import','page_sale_import','page_item_import','page_color_names','action_quantity_approve','action_invoice_edit','action_invoice_delete','action_order_execute','action_export','dashboard','sales','purchases','items','inventory','invoice_quantity_review','finance_invoices','finance_customers','orders','customers','suppliers','adjustments','page_model','finance_approval','customer_approval') or e.value is null)
  and not exists(select 1 from jsonb_each_text(p) e where e.key in ('finance_approval','customer_approval') and e.value<>'manage')
  and not exists(
   select 1 from unnest(array['dashboard','sales','purchases','items','inventory','invoice_quantity_review','finance_invoices','finance_customers','orders','customers','suppliers','adjustments']) section
   where p->>section is distinct from (
    select case when bool_or(p->>v.page='manage' and not v.read_only) then 'manage'
     when bool_or(p->>v.page in ('read','manage')) then 'read' else null end
    from (values
      ('page_dashboard','dashboard',false),
      ('page_sale_report','sales',true),
      ('page_purchase_report','purchases',true),
      ('page_materials','items',false),
      ('page_item_groups','items',false),
      ('page_inventory','inventory',false),
      ('page_stock_sticker','inventory',true),
      ('page_purchase_entry','purchases',false),
      ('page_purchase_return','purchases',false),
      ('page_purchase_review','purchases',false),
      ('page_sale_entry','sales',false),
      ('page_sale_return','sales',false),
      ('page_sale_review','sales',false),
      ('page_audit','invoice_quantity_review',false),
      ('page_finance_invoices','finance_invoices',false),
      ('page_finance_customers','finance_customers',true),
      ('page_order_entry','orders',false),
      ('page_order_review','orders',false),
      ('page_customers','customers',false),
      ('page_suppliers','suppliers',false),
      ('page_reconciliation','adjustments',false),
      ('page_adjustment_review','adjustments',true),
      ('page_purchase_import','purchases',false),
      ('page_sale_import','sales',false),
      ('page_item_import','items',false),
      ('page_color_names','items',false)
    ) v(page,parent,read_only) where v.parent=section))
 else not exists(select 1 from jsonb_each_text(p) e where not coalesce(
  (e.key in ('dashboard','items','inventory','purchases','sales','orders','adjustments','customers','suppliers','customer_approval','finance_invoices','finance_customers','finance_approval','invoice_quantity_review')
   and e.value in ('read','manage') and (e.key<>'finance_customers' or e.value='read')
   and (e.key not in ('customer_approval','finance_approval','invoice_quantity_review') or e.value='manage'))
  or (e.key in ('page_item_groups','page_color_names','page_item_import','page_stock_sticker','page_purchase_entry','page_purchase_return','page_purchase_review','page_purchase_report','page_purchase_import','page_sale_entry','page_sale_return','page_sale_review','page_sale_report','page_sale_import','page_import_batches','page_order_entry','page_order_review','page_customer_entry','page_reconciliation','page_adjustment_review','action_invoice_edit','action_invoice_delete','action_order_execute','action_export') and e.value='off'),false))
 end
$$;
-- A page set to read is not permission to perform its writes.
create or replace function public.operation_allowed(p_key text) returns boolean language sql stable security invoker set search_path='' as $$
 select not exists(select 1 from public.app_members m where m.user_id=(select auth.uid())
 and m.role='assistant' and m.is_active and
  (case when m.permissions->>'page_model'='manage' then coalesce(m.permissions->>p_key,'off')<>'manage'
   else m.permissions->>p_key='off' end))
$$;
create function public.explicit_page_permissions() returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.app_members m where m.user_id=(select auth.uid())
 and m.role='assistant' and m.is_active and m.permissions->>'page_model'='manage')
$$;
revoke all on function public.explicit_page_permissions() from public,anon;
grant execute on function public.explicit_page_permissions() to authenticated,service_role;
create or replace function public.order_create_access() returns boolean language sql stable security invoker set search_path='' as $$
 select (public.section_access('orders',true) and
   (not public.explicit_page_permissions() or public.operation_allowed('page_order_entry')))
 or exists(select 1 from public.app_members where user_id=(select auth.uid()) and is_active and role='viewer')
$$;
-- Excel bulk entry and staged import share the import permission in the explicit model.
create or replace function public.stock_entry_operation_allowed(p_type text,p_return boolean,p_source text)
returns boolean language sql stable security invoker set search_path='' as $$
 select public.operation_allowed(case when p_type='sale' then
  case when p_return then 'page_sale_return'
   when p_source='import' or (p_source='excel' and public.explicit_page_permissions()) then 'page_sale_import'
   else 'page_sale_entry' end
 when p_type='purchase' then case when p_return then 'page_purchase_return'
   when p_source='import' or (p_source='excel' and public.explicit_page_permissions()) then 'page_purchase_import'
   else 'page_purchase_entry' end end)
$$;
-- Readonly order review cannot mutate existing orders even if creation is enabled.
create function public.guard_explicit_order_review() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if public.explicit_page_permissions() and not public.operation_allowed('page_order_review') then
  raise exception 'RESTRICTED_OPERATION' using errcode='42501';
 end if;
 return case when tg_op='DELETE' then old else new end;
end $$;
create trigger explicit_order_review before update or delete on public.customer_orders
 for each row execute function public.guard_explicit_order_review();
create trigger explicit_order_line_review before update or delete on public.customer_order_lines
 for each row execute function public.guard_explicit_order_review();
-- New orders and their lines cannot bypass page creation access through the broader manage grant.
alter policy section_insert on public.customer_orders with check (
 public.section_access('orders',true) and (not public.explicit_page_permissions() or public.operation_allowed('page_order_entry'))
 and (status<>'executed' or public.section_access('sales',true)));
create function public.guard_explicit_order_line_insert() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if public.explicit_page_permissions() and not public.operation_allowed('page_order_review') and
  not (public.operation_allowed('page_order_entry') and exists(select 1 from public.customer_orders o
  where o.id=new.order_id and o.created_by=auth.uid() and o.created_at=transaction_timestamp() and o.status='draft'))
 then raise exception 'RESTRICTED_OPERATION' using errcode='42501';end if;
 return new;
end $$;
create trigger explicit_order_line_insert before insert on public.customer_order_lines
 for each row execute function public.guard_explicit_order_line_insert();
-- Explicit customer entry is independent of sales and orders.
alter policy customer_requests_submit on public.customer_requests with check (
 requested_by=auth.uid() and
 (case when public.explicit_page_permissions() then public.operation_allowed('page_customer_entry')
  else (public.section_access('sales',true) or public.order_create_access()) and public.operation_allowed('page_customer_entry') end));
alter policy customer_requests_read on public.customer_requests using (
 (public.section_access('customers',true) and public.section_access('customer_approval',true))
 or (requested_by=auth.uid() and (
  public.section_access('sales',true) or public.order_create_access()
  or exists(select 1 from public.app_members m where m.user_id=auth.uid() and m.is_active
   and m.role='assistant' and m.permissions->>'page_customer_entry' in ('read','manage')))));
-- Keep the existing stock triggers for insert/delete/return rules; add the review page check.
create function public.guard_explicit_stock_review() returns trigger language plpgsql security invoker set search_path='' as $$
declare k text;
begin
 if not public.explicit_page_permissions() then return case when tg_op='DELETE' then old else new end; end if;
 k:=case when old.type='sale' then 'page_sale_review' when old.type='purchase' then 'page_purchase_review' end;
 if k is null then return case when tg_op='DELETE' then old else new end; end if;
 if tg_table_name='stock_entry_groups' and tg_op='UPDATE' then
  if (to_jsonb(new)-array['revision','updated_at','updated_by_name','created_at','created_by','created_by_name'])
     is not distinct from (to_jsonb(old)-array['revision','updated_at','updated_by_name','created_at','created_by','created_by_name'])
     or coalesce(old.created_by=auth.uid() and old.created_at=transaction_timestamp(),false) then return new;end if;
 end if;
 if not public.operation_allowed(k) then raise exception 'RESTRICTED_OPERATION' using errcode='42501';end if;
 return case when tg_op='DELETE' then old else new end;
end $$;
create trigger explicit_stock_group_review before update or delete on public.stock_entry_groups
 for each row execute function public.guard_explicit_stock_review();
create trigger explicit_stock_line_review before update or delete on public.stock_moves
 for each row execute function public.guard_explicit_stock_review();
-- Existing groups may only receive more manual lines through review management.
create function public.guard_explicit_stock_append() returns trigger language plpgsql security invoker set search_path='' as $$
declare g public.stock_entry_groups%rowtype;
begin
 if not public.explicit_page_permissions() then return new;end if;
 if new.type='adjustment' then
  if not (public.operation_allowed('page_inventory') or public.operation_allowed('page_reconciliation'))
  then raise exception 'RESTRICTED_OPERATION' using errcode='42501';end if;
  return new;
 end if;
 select * into g from public.stock_entry_groups where id=new.entry_group_id;
 if g.id is not null and g.source<>'import' and g.created_at<>transaction_timestamp() and
  not public.operation_allowed(case when g.type='sale' then 'page_sale_review' else 'page_purchase_review' end)
 then raise exception 'RESTRICTED_OPERATION' using errcode='42501';end if;
 return new;
end $$;
create trigger explicit_stock_append before insert on public.stock_moves
 for each row execute function public.guard_explicit_stock_append();
-- Separate material operations. Identical changes are not distinguishable by UI origin.
create function public.guard_explicit_material() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if not public.explicit_page_permissions() or public.operation_allowed('page_materials')
 then return case when tg_op='DELETE' then old else new end;end if;
 if tg_op='INSERT' and public.operation_allowed('page_item_import') then return new;end if;
 if tg_op='UPDATE' then
  if public.operation_allowed('page_item_groups') and
   (to_jsonb(new)-'is_active') is not distinct from (to_jsonb(old)-'is_active') then return new;end if;
  if public.operation_allowed('page_color_names') and
   (to_jsonb(new)-'color_name') is not distinct from (to_jsonb(old)-'color_name') then return new;end if;
 end if;
 raise exception 'RESTRICTED_OPERATION' using errcode='42501';
end $$;
create trigger explicit_material_permissions before insert or update or delete on public.items
 for each row execute function public.guard_explicit_material();
-- Import review is separate from ordinary entry/review. Internal invoice-delete cleanup is allowed.
create function public.guard_explicit_import() returns trigger language plpgsql security invoker set search_path='' as $$
declare kind text; rec jsonb;
begin
 if not public.explicit_page_permissions() then return case when tg_op='DELETE' then old else new end;end if;
 rec:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 if tg_table_name='import_batches' then kind:=rec->>'batch_type';
 else select batch_type into kind from public.import_batches where id=(rec->>'batch_id')::uuid;end if;
 if public.operation_allowed(case when kind='sale' then 'page_sale_import' when kind='purchase' then 'page_purchase_import' end)
 then return case when tg_op='DELETE' then old else new end;end if;
 -- Related cleanup after deleting a posted line must remain atomic.
 if tg_op='UPDATE' and public.operation_allowed('action_invoice_delete') and
  public.operation_allowed(case when kind='sale' then 'page_sale_review' when kind='purchase' then 'page_purchase_review' end)
 then
  if tg_table_name='import_batch_lines' and
   (to_jsonb(new)-array['is_included','is_posted','posted_at','match_status']) is not distinct from
   (to_jsonb(old)-array['is_included','is_posted','posted_at','match_status']) and
   rec->>'is_included'='false' and rec->>'is_posted'='false' and rec->>'match_status'='excluded'
  then return new;end if;
  if tg_table_name='import_batches' and
   (to_jsonb(new)-array['status','approved_lines_count','pending_lines_count','excluded_lines']) is not distinct from
   (to_jsonb(old)-array['status','approved_lines_count','pending_lines_count','excluded_lines'])
  then return new;end if;
 end if;
 raise exception 'RESTRICTED_OPERATION' using errcode='42501';
end $$;
create trigger explicit_import_batch before insert or update or delete on public.import_batches
 for each row execute function public.guard_explicit_import();
create trigger explicit_import_line before insert or update or delete on public.import_batch_lines
 for each row execute function public.guard_explicit_import();
-- Recon data and stock changes share the same business operation.
create function public.guard_explicit_reconciliation() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if public.explicit_page_permissions() and not
  (public.operation_allowed('page_inventory') or public.operation_allowed('page_reconciliation'))
 then raise exception 'RESTRICTED_OPERATION' using errcode='42501';end if;
 return case when tg_op='DELETE' then old else new end;
end $$;
create trigger explicit_recon_session before insert or update or delete on public.recon_sessions
 for each row execute function public.guard_explicit_reconciliation();
create trigger explicit_recon_line before insert or update or delete on public.recon_lines
 for each row execute function public.guard_explicit_reconciliation();
-- Read-only quantity review is independent of approval.
create or replace function app_private.quantity_review_list(
  p_state text,p_search text,p_from date,p_to date,p_offset integer
) returns jsonb language plpgsql stable security definer set search_path='' as $$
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
  number_text text:=app_private.format_accountant_number(p_number);
  event_action text; source_revision bigint;
begin
  if not public.section_access('invoice_quantity_review',true) or (p_action='approve' and not public.operation_allowed('action_quantity_approve')) then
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
end $$;

commit;
