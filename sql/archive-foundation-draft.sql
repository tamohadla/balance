-- SUPERSEDED: use supabase/migrations/20261209093709_central_logical_archive.sql.
-- Historical draft only; DO NOT APPLY alongside the replacement migration.
-- Draft foundation: do not deploy before integration and regression tests.
-- Archive metadata is independent of stock movements and financial revisions.
begin;
create table app_private.archive_batches (
 id uuid primary key default gen_random_uuid(),
 kind text not null check (kind in ('sale','purchase')),
 label text not null check (length(trim(label)) between 1 and 200),
 cutoff date not null,
 created_at timestamptz not null default now(),
 created_by uuid not null
);
create table app_private.archive_entries (
 id uuid primary key default gen_random_uuid(),
 batch_id uuid not null references app_private.archive_batches(id) on delete restrict,
 group_id uuid not null references public.stock_entry_groups(id) on delete restrict,
 archived_at timestamptz not null default now(),
 archived_by uuid not null,
 restored_at timestamptz,
 restored_by uuid,
 restore_reason text,
 check ((restored_at is null and restored_by is null and restore_reason is null) or
        (restored_at is not null and restored_by is not null and length(trim(restore_reason)) between 1 and 500))
);
create unique index archive_one_active_per_group on app_private.archive_entries(group_id) where restored_at is null;
create index archive_entries_batch_idx on app_private.archive_entries(batch_id);
alter table app_private.archive_batches enable row level security;
alter table app_private.archive_entries enable row level security;
revoke all on app_private.archive_batches, app_private.archive_entries from public, anon, authenticated;

-- Internal candidate selection. Phase 1 deliberately excludes linked/financial documents.
-- Legacy incorrect dates are quarantined, not silently corrected.
create function app_private.archive_candidates(p_kind text,p_cutoff date)
returns table(group_id uuid, revision bigint, first_day date, last_day date, line_count bigint, eligibility text)
language sql stable set search_path='' as $$
 select g.id,g.revision,m.first_day,m.last_day,m.n,
 case
 when m.first_day < date '2026-01-01' then 'invalid_date'
 when exists(select 1 from app_private.archive_entries a where a.group_id=g.id and a.restored_at is null) then 'already_archived'
 when g.is_return or g.original_group_id is not null or exists(select 1 from public.stock_entry_groups r where r.original_group_id=g.id and r.deleted_at is null) then 'return_link'
 when exists(select 1 from app_private.invoice_deliveries d where d.delivery=g.id or d.invoice=g.id) then 'delivery_link'
 when exists(select 1 from public.finance_sales_invoices f where f.id=g.id) or exists(select 1 from app_private.quantity_reviews q where q.group_id=g.id) or exists(select 1 from app_private.sale_invoice_numbers n where n.group_id=g.id) then 'financial_or_review_link'
 when exists(select 1 from public.customer_orders o where o.sales_group_id=g.id) then 'order_link'
 when exists(select 1 from public.import_batch_lines l where l.batch_id=g.import_batch_id and l.is_included and not l.is_posted) then 'pending_import'
 else 'eligible' end
 from public.stock_entry_groups g
 join lateral (select min(s.move_date) first_day,max(s.move_date) last_day,count(*) n from public.stock_moves s where s.entry_group_id=g.id) m on m.n>0
 where g.type=p_kind and g.deleted_at is null and m.last_day<p_cutoff
 and p_kind in ('sale','purchase') and p_cutoff between date '2026-01-01' and current_date
$$;
revoke all on function app_private.archive_candidates(text,date) from public,anon,authenticated;

-- Only an active administrator can inspect the proposed batch.
create function app_private.archive_preview(p_kind text,p_cutoff date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not exists(select 1 from public.app_members m where m.user_id=auth.uid() and m.is_active and m.role='admin') then
  raise exception 'ARCHIVE_ACCESS_DENIED';
 end if;
 if p_kind is null or p_kind not in ('sale','purchase') or p_cutoff is null or p_cutoff < date '2026-01-01' or p_cutoff > current_date then
  raise exception 'ARCHIVE_INVALID_FILTER';
 end if;
 return (select jsonb_build_object('kind',p_kind,'cutoff',p_cutoff,'counts',coalesce(jsonb_object_agg(eligibility,n),'{}'::jsonb)) from
 (select eligibility,count(*) n from app_private.archive_candidates(p_kind,p_cutoff) group by eligibility) x);
end $$;
revoke all on function app_private.archive_preview(text,date) from public,anon;
grant execute on function app_private.archive_preview(text,date) to authenticated;
create function public.archive_preview(p_kind text,p_cutoff date)
returns jsonb language sql stable security invoker set search_path='' as $$
 select app_private.archive_preview(p_kind,p_cutoff)
$$;
revoke all on function public.archive_preview(text,date) from public,anon;
grant execute on function public.archive_preview(text,date) to authenticated;
-- No archive/restore writer or filtering is enabled in this foundation.
-- A subsequent migration must atomically revalidate candidates and enforce guards.
commit;
