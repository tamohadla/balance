-- Reviewed replacement for archive-foundation-draft.sql. Test locally before deployment.
begin;
create table app_private.archive_batches (
 id uuid primary key, module text not null default 'stock' check(module='stock'),
 label text not null check(length(btrim(label)) between 1 and 200),
 reason text not null check(length(btrim(reason)) between 1 and 1000),
 criteria jsonb not null, preview_token text not null, request_hash text not null,
 created_at timestamptz not null default now(), created_by uuid not null references public.app_members(user_id) on delete restrict,
 actor_name text not null
);
-- Typed FK, never an unchecked polymorphic identifier. Future modules add their own
-- typed entry adapter referencing the shared batch/event infrastructure.
create table app_private.archive_entries (
 id uuid primary key default gen_random_uuid(), batch_id uuid not null references app_private.archive_batches(id) on delete restrict,
 group_id uuid not null references public.stock_entry_groups(id) on delete restrict,
 archived_at timestamptz not null default now(), archived_by uuid not null references public.app_members(user_id) on delete restrict,
 restored_at timestamptz, restored_by uuid references public.app_members(user_id) on delete restrict, restore_reason text,
 check ((restored_at is null and restored_by is null and restore_reason is null) or
 (restored_at is not null and restored_by is not null and length(btrim(restore_reason)) between 1 and 1000))
);
create unique index archive_one_active_per_group on app_private.archive_entries(group_id) where restored_at is null;
create index archive_entries_batch_idx on app_private.archive_entries(batch_id,group_id);
create table app_private.archive_requests (
 id uuid primary key, request_hash text not null, result jsonb not null,
 actor uuid not null references public.app_members(user_id) on delete restrict, created_at timestamptz not null default now()
);
alter table app_private.archive_batches enable row level security;
alter table app_private.archive_entries enable row level security;
alter table app_private.archive_requests enable row level security;
revoke all on app_private.archive_batches,app_private.archive_entries,app_private.archive_requests from public,anon,authenticated,service_role;

create function app_private.archive_admin() returns void language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.section_access(null,true) then raise exception 'ARCHIVE_ACCESS_DENIED' using errcode='42501'; end if;
end $$;

-- A conservative transaction gate shared by archive and all dependency writers.
-- Default PostgREST READ COMMITTED is required so checks after waiting get a fresh snapshot.
-- No rows in stock tables are updated by archive/restore. Acquire before row locks
-- in new RPCs; existing conflicting RPCs may deadlock and must retry their transaction.
create function app_private.archive_lock() returns void language plpgsql volatile set search_path='' as $$
begin
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'ARCHIVE_REQUIRES_READ_COMMITTED'; end if;
 perform pg_catalog.pg_advisory_xact_lock(873021,1);
end $$;
create function app_private.archive_write_gate() returns trigger language plpgsql security definer set search_path='' as $$
begin perform app_private.archive_lock(); return null; end $$;
create function app_private.is_archived(p_group uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from app_private.archive_entries where group_id=p_group and restored_at is null)
$$;
create function app_private.archive_assert_editable(p_group uuid) returns void language plpgsql volatile security definer set search_path='' as $$
begin
 if app_private.is_archived(p_group) then raise exception 'ARCHIVED_DOCUMENT_RESTORE_FIRST' using errcode='55000'; end if;
end $$;
create function app_private.archive_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare a jsonb; b jsonb; v uuid;
begin
 if tg_op<>'INSERT' then a:=to_jsonb(old); end if;
 if tg_op<>'DELETE' then b:=to_jsonb(new); end if;
 if tg_table_name='items' then
   if tg_op='DELETE' and (exists(select from public.stock_moves where item_id=old.id) or exists(select from public.recon_lines where item_id=old.id)) then
     raise exception 'HISTORICAL_ITEM_DELETE_FORBIDDEN' using errcode='55000';
   end if;
   -- Freeze inventory identity/dimension, while retaining ordinary catalogue editing.
   if tg_op='UPDATE' and ((a->'id') is distinct from (b->'id') or (a->'unit_type') is distinct from (b->'unit_type') or (a->'color_code') is distinct from (b->'color_code')) then
     for v in select distinct m.entry_group_id from public.stock_moves m where m.item_id=old.id loop perform app_private.archive_assert_editable(v); end loop;
   end if;
 elsif tg_table_name='stock_entry_groups' then
   -- A new return may reference an archived original; the original is not changed.
   if tg_op<>'INSERT' then perform app_private.archive_assert_editable(old.id); end if;
 elsif tg_table_name in ('import_batches','import_batch_lines') then
   for v in select g.id from public.stock_entry_groups g where g.import_batch_id in
     (case when tg_table_name='import_batches' then (a->>'id')::uuid else (a->>'batch_id')::uuid end,
      case when tg_table_name='import_batches' then (b->>'id')::uuid else (b->>'batch_id')::uuid end)
   loop perform app_private.archive_assert_editable(v); end loop;
 else
   for v in select distinct x from unnest(array[
    (a->>'entry_group_id')::uuid,(b->>'entry_group_id')::uuid,
    (a->>'group_id')::uuid,(b->>'group_id')::uuid,
    (a->>'sales_group_id')::uuid,(b->>'sales_group_id')::uuid,
    (a->>'delivery')::uuid,(b->>'delivery')::uuid,(a->>'invoice')::uuid,(b->>'invoice')::uuid,
    case when tg_table_name='finance_sales_invoices' then (a->>'id')::uuid end,
    case when tg_table_name='finance_sales_invoices' then (b->>'id')::uuid end]) x where x is not null
   loop perform app_private.archive_assert_editable(v); end loop;
 end if;
 if tg_op='DELETE' then return old; else return new; end if;
end $$;
do $$ declare t text; begin
 foreach t in array array['public.stock_entry_groups','public.stock_moves','public.items','public.finance_sales_invoices',
 'public.customer_orders','public.import_batches','public.import_batch_lines','app_private.quantity_reviews','app_private.sale_invoice_numbers','app_private.invoice_deliveries'] loop
 execute format('create trigger a_archive_gate before insert or update or delete on %s for each statement execute function app_private.archive_write_gate()',t);
 -- Moves must first acquire their group through the existing assign trigger.
 execute format('create trigger z_archive_guard before insert or update or delete on %s for each row execute function app_private.archive_guard()',t);
 end loop;
end $$;

create function app_private.archive_candidates(p_filters jsonb)
returns table(group_id uuid,kind text,revision bigint,party_name text,first_day date,last_day date,line_count bigint,kg numeric,metres numeric,rolls bigint,eligibility text,entry_id uuid,source_hash text)
language sql stable set search_path='' as $$
 select g.id,g.type,g.revision,g.party_name,m.first_day,m.last_day,m.n,m.kg,m.metres,m.rolls,
 case
 when a.id is not null then 'already_archived'
 when m.first_day<date '1900-01-01' or not isfinite(m.first_day) or not isfinite(m.last_day)
   or g.id='a4b5017c-1cb8-4f39-840d-dd8b515ae816' or exists(select from public.stock_moves s where s.entry_group_id=g.id and s.id='a4b5017c-1cb8-4f39-840d-dd8b515ae816') then 'invalid_date'
 when exists(select from public.stock_moves s where s.entry_group_id=g.id and (s.type<>g.type or s.session_id is not null)) then 'mixed_document'
 when g.is_return or g.original_group_id is not null or exists(select from public.stock_entry_groups r where r.original_group_id=g.id and r.deleted_at is null) then 'return_link'
 when exists(select from app_private.invoice_deliveries d where d.delivery=g.id or d.invoice=g.id) then 'delivery_link'
 when exists(select from public.finance_sales_invoices f where f.id=g.id) or exists(select from app_private.quantity_reviews q where q.group_id=g.id) or exists(select from app_private.sale_invoice_numbers n where n.group_id=g.id) then 'financial_or_review_link'
 when exists(select from public.customer_orders o where o.sales_group_id=g.id) then 'order_link'
 when g.import_batch_id is not null and (not exists(select from public.import_batches b where b.id=g.import_batch_id and b.status='approved') or exists(select from public.import_batch_lines l where l.batch_id=g.import_batch_id and l.is_included and not l.is_posted)) then 'pending_import'
 else 'eligible' end,a.id,md5(to_jsonb(g)::text||m.fingerprint)
 from public.stock_entry_groups g
 join lateral (select min(s.move_date) first_day,max(s.move_date) last_day,count(*) n,
 coalesce(sum(abs(s.qty_main_in+s.qty_main_out)) filter(where i.unit_type='kg'),0) kg,
 coalesce(sum(abs(s.qty_main_in+s.qty_main_out)) filter(where i.unit_type='m'),0) metres,
 md5(string_agg(to_jsonb(s)::text||to_jsonb(i)::text,'' order by s.id)) fingerprint,
 coalesce(sum(abs(s.qty_rolls_in+s.qty_rolls_out)),0)::bigint rolls
 from public.stock_moves s join public.items i on i.id=s.item_id where s.entry_group_id=g.id) m on m.n>0
 left join app_private.archive_entries a on a.group_id=g.id and a.restored_at is null
 where g.type in ('sale','purchase') and g.deleted_at is null
 and (nullif(p_filters->>'kind','') is null or g.type=p_filters->>'kind')
 -- Dates apply to EVERY line; filtering by item still selects the WHOLE document.
 and (nullif(p_filters->>'from','') is null or m.first_day>=(p_filters->>'from')::date)
 and (nullif(p_filters->>'before','') is null or m.last_day<(p_filters->>'before')::date)
 and (nullif(p_filters->>'party','') is null or strpos(lower(coalesce(g.party_name,'')),lower(p_filters->>'party'))>0)
 and (nullif(p_filters->>'search','') is null or strpos(lower(g.id::text||' '||coalesce(g.party_name,'')||' '||coalesce(g.note,'')),lower(p_filters->>'search'))>0)
 and (not(p_filters ? 'ids') or g.id in(select value::uuid from jsonb_array_elements_text(p_filters->'ids')))
 and (nullif(p_filters->>'batch','') is null or a.batch_id=(p_filters->>'batch')::uuid)
 and ((nullif(p_filters->>'item','') is null and nullif(p_filters->>'subcategory','') is null) or exists(
 select from public.stock_moves s join public.items i on i.id=s.item_id where s.entry_group_id=g.id
 and (nullif(p_filters->>'item','') is null or s.item_id=(p_filters->>'item')::uuid)
 and (nullif(p_filters->>'subcategory','') is null or i.sub_category=p_filters->>'subcategory')))
$$;

create function app_private.archive_preview(p_filters jsonb,p_action text,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform app_private.archive_admin();
 if p_filters is null or exists(select from jsonb_object_keys(p_filters) k where k not in ('kind','from','before','party','search','ids','batch','item','subcategory')) or jsonb_typeof(p_filters)<>'object' or p_action not in ('archive','restore') or p_action is null or p_offset<0
 or (p_filters ? 'kind' and coalesce(p_filters->>'kind','') not in ('','sale','purchase'))
 or (p_filters ? 'ids' and jsonb_typeof(p_filters->'ids')<>'array') then raise exception 'ARCHIVE_INVALID_FILTER'; end if;
 return (with matching as materialized(select * from app_private.archive_candidates(p_filters)
 where (p_action='archive' and entry_id is null) or (p_action='restore' and entry_id is not null)),
 eligible as(select * from matching where p_action='restore' or eligibility='eligible'),
 page as(select * from matching order by last_day,group_id limit 50 offset p_offset)
 select jsonb_build_object('token',md5(p_filters::text||p_action||coalesce((select jsonb_agg(to_jsonb(e) order by group_id)::text from eligible e),'[]')),
 'summary',(select jsonb_build_object('groups',count(*),'lines',coalesce(sum(line_count),0),'kg',coalesce(sum(kg),0),'metres',coalesce(sum(metres),0),'rolls',coalesce(sum(rolls),0)) from eligible),
 'matching',(select count(*) from matching), 'excluded',(select coalesce(jsonb_object_agg(eligibility,n),'{}') from(select eligibility,count(*) n from matching where p_action='archive' and eligibility<>'eligible' group by eligibility)x),
 'rows',coalesce((select jsonb_agg(to_jsonb(page) order by last_day,group_id) from page),'[]')));
end $$;

create function app_private.archive_apply(p_request uuid,p_filters jsonb,p_action text,p_token text,p_label text,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare proof jsonb; old_request app_private.archive_requests%rowtype; fp text; v record; result jsonb; actor_name text; n int:=0;
begin
 perform app_private.archive_admin(); perform app_private.archive_lock();
 if p_request is null or p_token is null or p_reason is null or length(btrim(p_reason)) not between 1 and 1000
 or p_label is null or length(btrim(p_label)) not between 1 and 200 then raise exception 'ARCHIVE_INVALID_REQUEST'; end if;
 fp:=md5(jsonb_build_array(p_filters,p_action,p_token,p_label,p_reason)::text);
 select * into old_request from app_private.archive_requests where id=p_request;
 if found then
  if old_request.request_hash<>fp or old_request.actor<>auth.uid() then raise exception 'ARCHIVE_REQUEST_CONFLICT'; end if;
  return old_request.result;
 end if;
 proof:=app_private.archive_preview(p_filters,p_action,0);
 if proof->>'token' is distinct from p_token then raise exception 'ARCHIVE_PREVIEW_CHANGED'; end if;
 if (proof->'summary'->>'groups')::int not between 1 and 5000 then raise exception 'ARCHIVE_EMPTY_OR_TOO_LARGE'; end if;
 select coalesce(nullif(display_name,''),'مستخدم') into actor_name from public.app_members where user_id=auth.uid();
 if p_action='archive' then
  insert into app_private.archive_batches(id,label,reason,criteria,preview_token,request_hash,created_by,actor_name)
   values(p_request,btrim(p_label),btrim(p_reason),p_filters,p_token,fp,auth.uid(),actor_name);
 end if;
 for v in select * from app_private.archive_candidates(p_filters) where
  (p_action='archive' and eligibility='eligible') or (p_action='restore' and entry_id is not null) order by group_id loop
  if p_action='archive' then
   insert into app_private.archive_entries(batch_id,group_id,archived_by) values(p_request,v.group_id,auth.uid());
  else
   update app_private.archive_entries set restored_at=now(),restored_by=auth.uid(),restore_reason=btrim(p_reason) where id=v.entry_id and restored_at is null;
  end if;
  insert into public.operation_events(actor_id,actor_name,entity,record_id,action,after_data)
  values(auth.uid(),actor_name,'archive',v.group_id::text,p_action,jsonb_build_object('module','stock','request',p_request,'reason',btrim(p_reason),'entry',v.entry_id,'batch',case when p_action='archive' then p_request end));
  n:=n+1;
 end loop;
 result:=jsonb_build_object('request',p_request,'affected',n,'action',p_action);
 insert into app_private.archive_requests(id,request_hash,result,actor) values(p_request,fp,result,auth.uid());
 return result;
end $$;
create function app_private.archive_history(p_offset integer default 0,p_group uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform app_private.archive_admin();
 return jsonb_build_object('summary',(select coalesce(jsonb_object_agg(kind,n),'{}') from
 (select g.type kind,count(*) n from app_private.archive_entries a join public.stock_entry_groups g on g.id=a.group_id where a.restored_at is null group by g.type)x),
 'batches',coalesce((select jsonb_agg(to_jsonb(x)) from(select b.*,count(a.id) entries,count(a.id) filter(where a.restored_at is null) active
 from app_private.archive_batches b join app_private.archive_entries a on a.batch_id=b.id group by b.id order by b.created_at desc,b.id limit 30 offset greatest(p_offset,0))x),'[]'),
 'events',coalesce((select jsonb_agg(to_jsonb(x)) from(select * from public.operation_events where entity='archive' and (p_group is null or record_id=p_group::text) order by id desc limit 30 offset greatest(p_offset,0))x),'[]'));
end $$;
-- Preserve existing row-level visibility. These computed relationships are only
-- callable for documents the caller can already read; never globally filter RLS.
create function public.archive_status(g public.stock_entry_groups) returns boolean language plpgsql stable security definer set search_path='' as $$
declare actual_kind text;
begin
 -- Composite RPC arguments can be forged. Authorize the stored row's kind,
 -- never a type supplied by the caller. Unreadable/missing rows reveal no state.
 select type into actual_kind from public.stock_entry_groups where id=g.id;
 if actual_kind is null or (not public.stock_read_access(actual_kind)
   and not (actual_kind='sale' and public.section_access('invoice_quantity_review'))) then return false; end if;
 return app_private.is_archived(g.id);
end $$;

-- Revoke default PUBLIC execute on ALL new private helpers, including triggers.
revoke all on function app_private.archive_admin(),app_private.archive_lock(),app_private.archive_write_gate(),app_private.is_archived(uuid),app_private.archive_assert_editable(uuid),app_private.archive_guard(),app_private.archive_candidates(jsonb),app_private.archive_preview(jsonb,text,integer),app_private.archive_apply(uuid,jsonb,text,text,text,text),app_private.archive_history(integer,uuid) from public,anon,authenticated,service_role;
create function public.archive_preview(p_filters jsonb,p_action text,p_offset integer default 0) returns jsonb language sql security invoker set search_path='' as $$select app_private.archive_preview(p_filters,p_action,p_offset)$$;
create function public.archive_apply(p_request uuid,p_filters jsonb,p_action text,p_token text,p_label text,p_reason text) returns jsonb language sql security invoker set search_path='' as $$select app_private.archive_apply(p_request,p_filters,p_action,p_token,p_label,p_reason)$$;
create function public.archive_history(p_offset integer default 0,p_group uuid default null) returns jsonb language sql security invoker set search_path='' as $$select app_private.archive_history(p_offset,p_group)$$;
revoke all on function public.archive_preview(jsonb,text,integer),public.archive_apply(uuid,jsonb,text,text,text,text),public.archive_history(integer,uuid),public.archive_status(public.stock_entry_groups) from public,anon;
grant execute on function app_private.archive_preview(jsonb,text,integer),app_private.archive_apply(uuid,jsonb,text,text,text,text),app_private.archive_history(integer,uuid),public.archive_preview(jsonb,text,integer),public.archive_apply(uuid,jsonb,text,text,text,text),public.archive_history(integer,uuid),public.archive_status(public.stock_entry_groups) to authenticated;


create function public.archive_stock_list(p_filters jsonb,p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
 if not public.section_access(case p_filters->>'kind' when 'sale' then 'sales' when 'purchase' then 'purchases' end) then raise exception 'ARCHIVE_ACCESS_DENIED' using errcode='42501'; end if;
 if coalesce(p_filters->>'scope','active') not in ('active','archived','all') or p_offset<0 then raise exception 'ARCHIVE_INVALID_FILTER'; end if;
 return (with matching as materialized (
 select g.*,public.archive_status(g) is_archived,
 case when g.type='sale' then public.sale_document(g) end sale_document,
 x.lines,x.kg,x.metres,x.rolls
 from public.stock_entry_groups g cross join lateral(
  select count(*) lines,coalesce(sum(m.qty_main_in+m.qty_main_out) filter(where i.unit_type='kg'),0) kg,
  coalesce(sum(m.qty_main_in+m.qty_main_out) filter(where i.unit_type='m'),0) metres,
  coalesce(sum(m.qty_rolls_in+m.qty_rolls_out),0) rolls
  from public.stock_moves m join public.items i on i.id=m.item_id where m.entry_group_id=g.id
 )x
 where g.type=p_filters->>'kind' and g.deleted_at is null and x.lines>0
 and (coalesce(p_filters->>'scope','active')='all' or public.archive_status(g)=(coalesce(p_filters->>'scope','active')='archived'))
 and (nullif(p_filters->>'source','') is null or p_filters->>'source'='all' or g.source=p_filters->>'source' or (p_filters->>'source'='excel' and g.source='import'))
 and (nullif(p_filters->>'invoice_kind','') is null or g.is_return=(p_filters->>'invoice_kind'='return'))
 and (nullif(p_filters->>'id','') is null or g.id=(p_filters->>'id')::uuid)
 and (case when p_filters->>'date_basis'='entry' then
 (nullif(p_filters->>'from','') is null or (g.created_at at time zone coalesce(nullif(p_filters->>'timezone',''),'UTC'))::date>=(p_filters->>'from')::date) and (nullif(p_filters->>'to','') is null or (g.created_at at time zone coalesce(nullif(p_filters->>'timezone',''),'UTC'))::date<=(p_filters->>'to')::date)
 else exists(select from public.stock_moves m where m.entry_group_id=g.id
 and (nullif(p_filters->>'from','') is null or coalesce((public.sale_document(g)->>'day')::date,m.move_date)>=(p_filters->>'from')::date)
 and (nullif(p_filters->>'to','') is null or coalesce((public.sale_document(g)->>'day')::date,m.move_date)<=(p_filters->>'to')::date)) end)
 and (nullif(p_filters->>'search','') is null or strpos(lower(g.id::text||' '||coalesce(g.party_name,'')||' '||coalesce(g.note,'')||' '||coalesce(g.source_file_name,'')||' '||coalesce(g.created_by_name,'')||' '||coalesce(public.sale_document(g)::text,'')),lower(p_filters->>'search'))>0
 or exists(select from public.stock_moves m join public.items i on i.id=m.item_id where m.entry_group_id=g.id and strpos(lower(concat_ws(' ',i.item_name,i.color_code,i.color_name,i.main_category,i.sub_category,m.note)),lower(p_filters->>'search'))>0))
 ), page as materialized(select * from matching order by created_at desc,id limit 20 offset p_offset)
 select jsonb_build_object('summary',(select jsonb_build_object('groups',count(*),'lines',coalesce(sum(lines),0),'rolls',coalesce(sum(rolls),0),'kg',coalesce(sum(kg),0),'metres',coalesce(sum(metres),0)) from matching),
 'groups',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('customer_orders',case when public.section_access('orders') then coalesce((select jsonb_agg(jsonb_build_object('id',o.id)) from public.customer_orders o where o.sales_group_id=p.id),'[]') end) order by created_at desc,id) from page p),'[]'),
 'moves',coalesce((select jsonb_agg(to_jsonb(m)||jsonb_build_object('items',to_jsonb(i)) order by m.id) from public.stock_moves m join public.items i on i.id=m.item_id where m.entry_group_id in(select id from page)),'[]')));
end $$;
revoke all on function public.archive_stock_list(jsonb,integer) from public,anon;
grant execute on function public.archive_stock_list(jsonb,integer) to authenticated;

-- Current balance comes from the existing canonical view, including its precision.
-- The raw archived subtotal remains a display-only subtotal, not an opening entry.
create function public.archive_item_history(p_item uuid,p_scope text default 'active',p_offset integer default 0,p_search text default '')
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
 if not public.section_access('inventory') or p_scope not in ('active','archived','all') or p_scope is null or p_offset<0 then raise exception 'ARCHIVE_ACCESS_DENIED' using errcode='42501'; end if;
 return (with history as materialized (
 select m.*,case when g.id is null or m.type='adjustment' then false else public.archive_status(g) end is_archived,
 case when g.id is not null then to_jsonb(g)||jsonb_build_object('sale_document',public.sale_document(g)) end stock_entry_groups
 from public.stock_moves m left join public.stock_entry_groups g on g.id=m.entry_group_id where m.item_id=p_item
 ), matching as(select * from history where (p_scope='all' or is_archived=(p_scope='archived')) and (nullif(p_search,'') is null or strpos(coalesce(stock_entry_groups->'sale_document'->>'number','')||' '||coalesce(stock_entry_groups->'sale_document'->>'original',''),p_search)>0)),
 page as(select * from matching order by move_date desc,created_at desc,id limit 50 offset p_offset)
 select jsonb_build_object('balance',coalesce((select jsonb_build_object('main',balance_main,'rolls',balance_rolls) from public.inventory_balances where id=p_item),jsonb_build_object('main',0,'rolls',0)),
 'archived_net',(select jsonb_build_object('main',coalesce(sum(qty_main_in-qty_main_out),0),'rolls',coalesce(sum(qty_rolls_in-qty_rolls_out),0)) from history where is_archived),
 'count',(select count(*) from matching),'rows',coalesce((select jsonb_agg(to_jsonb(page) order by move_date desc,created_at desc,id) from page),'[]')));
end $$;
revoke all on function public.archive_item_history(uuid,text,integer,text) from public,anon;
grant execute on function public.archive_item_history(uuid,text,integer,text) to authenticated;
CREATE OR REPLACE FUNCTION app_private.quantity_review_list(p_state text, p_search text, p_from date, p_to date, p_offset integer, p_scope text, p_book text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_scope is null or p_scope not in ('active','archived','all') then raise exception 'ARCHIVE_INVALID_FILTER'; end if;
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
      where not exists(select from app_private.invoice_deliveries where delivery=g.id) and (p_scope='all' or app_private.is_archived(g.id)=(p_scope='archived')) and g.type='sale' and g.deleted_at is null and x.issue_date is not null
    ), statuses as materialized (
      select id,customer,is_return,number,issue_date,created_at,lines,rolls,kg,metres,revision,
        app_private.effective_quantity_review_state(id,reviewed_state,snapshot) as state
      from summary
    ), matching as (
      select * from statuses
      where (p_book is distinct from 'missing' or number is null) and (p_state is null or state=p_state or (p_state='pending' and state='recheck'))
      and (p_from is null or issue_date>=p_from) and (p_to is null or issue_date<=p_to)
      and (nullif(trim(p_search),'') is null
        or strpos(lower(coalesce(customer,'')),lower(trim(p_search)))>0
        or strpos(app_private.normalize_review_number(coalesce(number,'')),app_private.normalize_review_number(trim(p_search)))>0
        or strpos(id::text, lower(ltrim(trim(p_search),'#')))>0)
    ), page as (
      select * from matching order by case when p_book='number' then coalesce(right(number,1)||left(number,length(number)-1),'~') end,issue_date desc,created_at desc,id desc
        limit 31 offset greatest(coalesce(p_offset,0),0)
    )
    select jsonb_build_object('starts_on','-infinity','summary',(select jsonb_build_object(
      'invoices',count(*),'lines',coalesce(sum(lines),0),'rolls',coalesce(sum(rolls),0)) from matching),'rows',coalesce((select jsonb_agg((to_jsonb(page)-'revision') || jsonb_build_object(
        'financial_state',app_private.quantity_review_financial_state(id,revision))
      order by case when p_book='number' then coalesce(right(number,1)||left(number,length(number)-1),'~') end,issue_date desc,created_at desc,id desc) from page),'[]'::jsonb),
      'pending',(select count(*) from statuses where state in ('pending','recheck')),
      'correction',(select count(*) from statuses where state='correction'),
      'approved',(select count(*) from statuses where state='approved')));
end $function$
;

-- Preserve the original signature for existing clients; its work queue is active only.
create or replace function app_private.quantity_review_list(p_state text,p_search text,p_from date,p_to date,p_offset integer)
returns jsonb language sql security invoker set search_path='' as $$ select app_private.quantity_review_list(p_state,p_search,p_from,p_to,p_offset,'active',null) $$;
create function public.quantity_review_archive_list(p_state text,p_search text,p_from date,p_to date,p_offset integer,p_scope text,p_book text default null)
returns jsonb language sql security invoker set search_path='' as $$ select app_private.quantity_review_list(p_state,p_search,p_from,p_to,p_offset,p_scope,p_book) $$;
revoke all on function app_private.quantity_review_list(text,text,date,date,integer,text,text),public.quantity_review_archive_list(text,text,date,date,integer,text,text) from public,anon;
grant execute on function app_private.quantity_review_list(text,text,date,date,integer,text,text),public.quantity_review_archive_list(text,text,date,date,integer,text,text) to authenticated;

create function public.archive_finance_register(p_scope text default 'active') returns setof public.finance_sales_register
language sql stable security invoker set search_path='' as $$
 select f.* from public.finance_sales_register f join public.stock_entry_groups g on g.id=f.id
 where p_scope='all' or (p_scope in ('active','archived') and public.archive_status(g)=(p_scope='archived'))
$$;
revoke all on function public.archive_finance_register(text) from public,anon;
grant execute on function public.archive_finance_register(text) to authenticated;
create function public.archive_report_options(p_kind text) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('categories',(select coalesce(jsonb_agg(x),'[]') from(select distinct main_category,sub_category from public.items)x),
 'staff',(select coalesce(jsonb_agg(x),'[]') from(select distinct created_by_name from public.stock_entry_groups where type=p_kind and deleted_at is null)x),
 'parties',(select coalesce(jsonb_agg(x),'[]') from(select distinct party_id,party_name,cash_customer from public.stock_entry_groups where type=p_kind and deleted_at is null)x))
 where public.section_access(public.stock_section(p_kind))
$$;
create function public.archive_report_moves(p_filters jsonb)
returns table(id uuid,entry_group_id uuid,item_id uuid,move_date date,note text,qty_main_in numeric,qty_main_out numeric,qty_rolls_in integer,qty_rolls_out integer,items jsonb,group_data jsonb)
language sql stable security invoker set search_path='' as $$
 select m.id,m.entry_group_id,m.item_id,m.move_date,m.note,m.qty_main_in,m.qty_main_out,m.qty_rolls_in,m.qty_rolls_out,to_jsonb(i),to_jsonb(g)||jsonb_build_object('sale_document',case when g.type='sale' then public.sale_document(g) end)
 from public.stock_moves m join public.stock_entry_groups g on g.id=m.entry_group_id join public.items i on i.id=m.item_id
 where public.section_access(public.stock_section(p_filters->>'kind')) and m.type=p_filters->>'kind' and g.deleted_at is null
 and (nullif(p_filters->>'from','') is null or (case when p_filters->>'date_basis'='entry' then (g.created_at at time zone coalesce(nullif(p_filters->>'timezone',''),'UTC'))::date else coalesce((public.sale_document(g)->>'day')::date,m.move_date) end)>=(p_filters->>'from')::date)
 and (nullif(p_filters->>'to','') is null or (case when p_filters->>'date_basis'='entry' then (g.created_at at time zone coalesce(nullif(p_filters->>'timezone',''),'UTC'))::date else coalesce((public.sale_document(g)->>'day')::date,m.move_date) end)<=(p_filters->>'to')::date)
 and (nullif(p_filters->>'main','') is null or i.main_category=p_filters->>'main')
 and (nullif(p_filters->>'sub','') is null or i.sub_category=p_filters->>'sub')
 and (nullif(p_filters->>'employee','') is null or g.created_by_name=p_filters->>'employee')
 and (nullif(p_filters->>'source','') is null or g.source=p_filters->>'source')
 and (nullif(p_filters->>'invoice_kind','') is null or g.is_return=(p_filters->>'invoice_kind'='return'))
 and (nullif(p_filters->>'party','') is null or
 (case when g.party_id is not null then 'id:'||g.party_id::text when nullif(btrim(g.party_name),'') is not null then 'name:'||regexp_replace(btrim(g.party_name),'\s+',' ','g') else 'unassigned' end)=p_filters->>'party')
 and (nullif(p_filters->>'search','') is null or strpos(lower(concat_ws(' ',g.id,g.party_name,g.note,g.source_file_name,g.created_by_name,public.sale_document(g)::text,i.item_name,i.color_code,i.color_name,i.main_category,i.sub_category,m.note)),lower(p_filters->>'search'))>0)
 order by m.move_date desc,m.id
$$;
revoke all on function public.archive_report_options(text),public.archive_report_moves(jsonb) from public,anon;
grant execute on function public.archive_report_options(text),public.archive_report_moves(jsonb) to authenticated;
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

commit;
