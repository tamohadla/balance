begin;
-- Restriction keys are deny-only; absence preserves existing authorization.
create or replace function public.valid_section_permissions(p jsonb) returns boolean language sql immutable security invoker set search_path='' as $$
 select case when jsonb_typeof(p)='object' then not exists(
 select 1 from jsonb_each_text(p) e where not coalesce(
 (e.key in ('dashboard','items','inventory','purchases','sales','orders','adjustments','customers','suppliers','customer_approval','finance_invoices','finance_customers','finance_approval')
 and e.value in ('read','manage')
 and (e.key<>'finance_customers' or e.value='read')
 and (e.key not in ('customer_approval','finance_approval') or e.value='manage'))
 or (e.key in ('page_item_groups','page_color_names','page_item_import','page_stock_sticker','page_purchase_entry','page_purchase_return','page_purchase_review','page_purchase_report','page_purchase_import','page_sale_entry','page_sale_return','page_sale_review','page_sale_report','page_sale_import','page_import_batches','page_order_entry','page_order_review','page_customer_entry','page_reconciliation','page_adjustment_review','action_invoice_edit','action_invoice_delete','action_order_execute','action_export') and e.value='off'), false)) else false end
$$;
-- A deny-only setting must not count as a grant to read material data.
alter policy section_read on public.items using (
 exists(select 1 from public.app_members m where m.user_id=(select auth.uid()) and m.is_active
 and (m.role in ('admin','viewer') or (m.role='assistant' and exists(
  select 1 from jsonb_each_text(m.permissions) e where e.value in ('read','manage')
   and e.key in ('dashboard','items','inventory','purchases','sales','orders','adjustments','customers','suppliers','finance_invoices','finance_customers')
 )))));
create function public.operation_allowed(p_key text) returns boolean language sql stable security invoker set search_path='' as $$
 select not exists(select 1 from public.app_members m where m.user_id=(select auth.uid())
 and m.role='assistant' and m.is_active and m.permissions->>p_key='off')
$$;
revoke all on function public.operation_allowed(text) from public,anon;
grant execute on function public.operation_allowed(text) to authenticated,service_role;

create function public.stock_entry_operation_allowed(p_type text,p_return boolean,p_source text) returns boolean language sql stable security invoker set search_path='' as $$
 select public.operation_allowed(case when p_type='sale' then
 case when p_return then 'page_sale_return' when p_source='import' then 'page_sale_import' else 'page_sale_entry' end
 when p_type='purchase' then case when p_return then 'page_purchase_return' when p_source='import' then 'page_purchase_import' else 'page_purchase_entry' end end)
$$;
revoke all on function public.stock_entry_operation_allowed(text,boolean,text) from public,anon;
grant execute on function public.stock_entry_operation_allowed(text,boolean,text) to authenticated,service_role;

-- Guard direct writes as well as RPC entry points; existing RLS still applies.
create function public.guard_stock_group_restrictions() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='INSERT' then
  if not public.stock_entry_operation_allowed(new.type,new.is_return,new.source) then raise exception 'RESTRICTED_OPERATION' using errcode='42501';end if;
  return new;
 elsif tg_op='DELETE' then
  if not public.operation_allowed('action_invoice_delete') then raise exception 'RESTRICTED_OPERATION' using errcode='42501';end if;
  return old;
 end if;
 if new.deleted_at is distinct from old.deleted_at then
  if not public.operation_allowed('action_invoice_delete') then raise exception 'RESTRICTED_OPERATION' using errcode='42501';end if;
 elsif (to_jsonb(new)-array['revision','updated_at','updated_by_name','created_at','created_by','created_by_name']) is distinct from
       (to_jsonb(old)-array['revision','updated_at','updated_by_name','created_at','created_by','created_by_name'])
 and not coalesce(old.created_by=auth.uid() and old.created_at=transaction_timestamp(),false)
 and not public.operation_allowed('action_invoice_edit') then
  raise exception 'RESTRICTED_OPERATION' using errcode='42501';
 end if;
 return new;
end $$;
create trigger permission_stock_group before insert or update or delete on public.stock_entry_groups
for each row execute function public.guard_stock_group_restrictions();

create function public.guard_stock_move_restrictions() returns trigger language plpgsql security invoker set search_path='' as $$
declare g public.stock_entry_groups%rowtype;
begin
 if tg_op='DELETE' then
  if old.type in ('purchase','sale') and not public.operation_allowed('action_invoice_delete') then raise exception 'RESTRICTED_OPERATION' using errcode='42501';end if;
  return old;
 end if;
 if new.type not in ('purchase','sale') then return new;end if;
 if tg_op='UPDATE' then
  if not public.operation_allowed('action_invoice_edit') then raise exception 'RESTRICTED_OPERATION' using errcode='42501';end if;
 else
  select * into g from public.stock_entry_groups where id=new.entry_group_id;
  if not public.stock_entry_operation_allowed(new.type,g.is_return,coalesce(g.source,'manual')) then raise exception 'RESTRICTED_OPERATION' using errcode='42501';end if;
  if g.id is not null and g.source<>'import' and g.created_at<>transaction_timestamp()
     and not public.operation_allowed('action_invoice_edit') then raise exception 'RESTRICTED_OPERATION' using errcode='42501';end if;
 end if;
 return new;
end $$;
-- Alphabetical order runs after assign_stock_entry_group, before quantity signing.
create trigger permission_stock_move before insert or update or delete on public.stock_moves
for each row execute function public.guard_stock_move_restrictions();

create function public.guard_order_execution_restrictions() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='INSERT' then
  if not public.operation_allowed('page_order_entry') then raise exception 'RESTRICTED_OPERATION' using errcode='42501';end if;
  if new.status in ('pending_sale','executed') or new.sales_group_id is not null then
   if not public.operation_allowed('action_order_execute') then raise exception 'RESTRICTED_OPERATION' using errcode='42501';end if;
  end if;
 elsif (new.status in ('pending_sale','executed') and new.status is distinct from old.status)
 or new.sales_group_id is distinct from old.sales_group_id then
  if not public.operation_allowed('action_order_execute') then raise exception 'RESTRICTED_OPERATION' using errcode='42501';end if;
 end if;
 return new;
end $$;
create trigger permission_order_execution before insert or update on public.customer_orders
for each row execute function public.guard_order_execution_restrictions();

alter policy customer_requests_submit on public.customer_requests with check (
 requested_by=auth.uid() and (public.section_access('sales',true) or public.order_create_access())
 and public.operation_allowed('page_customer_entry'));
commit;
