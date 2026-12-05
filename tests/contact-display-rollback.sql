begin;
do $test$
declare before_data jsonb; after_data jsonb;
begin

select jsonb_build_array((select md5(string_agg((to_jsonb(g)-'party_name'-'updated_at'-'updated_by_name')::text,'' order by id)) from public.stock_entry_groups g),(select md5(string_agg((to_jsonb(f)-'party_name')::text,'' order by id)) from public.finance_sales_invoices f),(select jsonb_agg(jsonb_build_array(group_id,version,app_private.effective_quantity_review_state(group_id,state,snapshot)) order by group_id) from app_private.quantity_reviews)) into before_data;
update public.business_contacts set name=name||' [test]' where id in (select party_id from public.stock_entry_groups);
select jsonb_build_array((select md5(string_agg((to_jsonb(g)-'party_name'-'updated_at'-'updated_by_name')::text,'' order by id)) from public.stock_entry_groups g),(select md5(string_agg((to_jsonb(f)-'party_name')::text,'' order by id)) from public.finance_sales_invoices f),(select jsonb_agg(jsonb_build_array(group_id,version,app_private.effective_quantity_review_state(group_id,state,snapshot)) order by group_id) from app_private.quantity_reviews)) into after_data;
if before_data is distinct from after_data then raise exception 'changed'; end if;
end $test$;
rollback;
