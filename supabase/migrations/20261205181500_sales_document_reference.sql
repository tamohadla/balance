begin;
set local lock_timeout='5s';
-- Same access predicate as stock_entry_groups SELECT. No pricing data.
create function app_private.sale_reference(p_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('number',n.number,'original',a.number,
 'locked',f.approved_at is not null,'day',coalesce(case when f.approved_at is not null then f.issue_date end,
 (select min(m.move_date) from public.stock_moves m where m.entry_group_id=g.id)))
 from public.stock_entry_groups g
 left join app_private.sale_invoice_numbers n on n.group_id=g.id
 left join app_private.sale_invoice_numbers a on a.group_id=g.original_group_id
 left join public.finance_sales_invoices f on f.id=g.id
 where g.id=p_id and g.type='sale' and g.deleted_at is null and public.stock_read_access('sale')
$$;
create function public.sale_document(public.stock_entry_groups) returns jsonb
language sql stable set search_path='' as $$
 select case when $1.type='sale' then app_private.sale_reference($1.id) end
$$;
create function public.find_original_sale(p_party uuid,p_cash boolean,p_query text)
returns table(id uuid,note text,created_at timestamptz,sale_document jsonb)
language sql stable set search_path='' as $$
 with candidates as materialized (
 select g.id,g.note,g.created_at,public.sale_document(g) doc from public.stock_entry_groups g
 where g.type='sale' and not g.is_return and g.deleted_at is null
 and g.party_id is not distinct from p_party and g.cash_customer=p_cash and length(trim(p_query)) between 1 and 150
 ), search as (select lower(trim(translate(p_query,'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789'))) q)
 select id,note,created_at,doc from candidates,search
 where starts_with(id::text,q) or strpos(lower(note),lower(trim(p_query)))>0 or strpos(lower(doc->>'number'),q)>0
 order by (lower(doc->>'number')=q) desc nulls last,doc->>'day' desc,id limit 20
$$;
revoke all on function app_private.sale_reference(uuid),public.sale_document(public.stock_entry_groups),public.find_original_sale(uuid,boolean,text) from public,anon;
grant execute on function app_private.sale_reference(uuid),public.sale_document(public.stock_entry_groups),public.find_original_sale(uuid,boolean,text) to authenticated;
-- Serialize changes with the source group lock taken during financial approval.
create function app_private.protect_approved_sale() returns trigger language plpgsql security definer set search_path='' as $$
declare ids uuid[]; k uuid;
begin
 if tg_table_name='stock_entry_groups' then
  ids:=array[old.id];
 elsif tg_table_name='items' then
  if exists(select from public.stock_moves m join public.finance_sales_invoices f on f.id=m.entry_group_id where m.item_id=old.id and f.approved_at is not null) then
   raise exception 'لا يمكن تغيير وحدة صنف في فاتورة معتمدة ماليًا';
  end if;
  return new;
 else
  if tg_op='UPDATE' and (to_jsonb(old)-'note')=(to_jsonb(new)-'note') then return new; end if;
  ids:=array[old.entry_group_id,new.entry_group_id];
 end if;
 for k in select id from public.stock_entry_groups where id=any(ids) and type='sale' order by id for update loop
  if exists(select from public.finance_sales_invoices where id=k and approved_at is not null) then
   raise exception 'الفاتورة معتمدة ماليًا. استخدم مرتجعًا مرتبطًا بالأصل لتصحيح الكميات';
  end if;
 end loop;
 return case when tg_op='DELETE' then old else new end;
end $$;
revoke all on function app_private.protect_approved_sale() from public,anon,authenticated;
create trigger zz_protect_sale_lines before insert or update or delete on public.stock_moves for each row execute function app_private.protect_approved_sale();
create trigger protect_sale_deletion before update of deleted_at on public.stock_entry_groups for each row when (old.type='sale' and new.deleted_at is distinct from old.deleted_at) execute function app_private.protect_approved_sale();
create trigger protect_sale_unit before update of unit_type on public.items for each row when (old.unit_type is distinct from new.unit_type) execute function app_private.protect_approved_sale();
notify pgrst,'reload schema';
commit;