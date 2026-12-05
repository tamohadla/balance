begin;
set local lock_timeout='5s';
lock table public.business_contacts,public.stock_entry_groups,public.customer_orders,public.finance_sales_invoices,app_private.quantity_reviews in access exclusive mode;
-- Keep existing API columns as FK-maintained projections. No independent historical name.
alter table public.business_contacts add constraint contact_display_key unique(id,name);
CREATE OR REPLACE FUNCTION app_private.quantity_review_facts(p_snapshot jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE STRICT
 SET search_path TO ''
AS $function$
  select (p_snapshot-'lines' - (case when p_snapshot->>'party_id' is not null then array['party_name'] else array[]::text[] end)) || jsonb_build_object('lines',
    coalesce((select jsonb_agg(line - 'item_name' - 'color_name' order by position)
      from jsonb_array_elements(p_snapshot->'lines') with ordinality as rows(line,position)), '[]'::jsonb))
$function$
;
-- The quantity snapshot needs the identity only; detail uses the live source.
create function app_private.omit_review_display_name() returns trigger language plpgsql set search_path='' as $$
begin
 if new.snapshot->>'party_id' is not null then new.snapshot:=new.snapshot-'party_name'; end if;
 return new;
end $$;
revoke all on function app_private.omit_review_display_name() from public,anon,authenticated;
create trigger omit_display_name before insert or update on app_private.quantity_reviews for each row execute function app_private.omit_review_display_name();
update app_private.quantity_reviews set snapshot=snapshot-'party_name' where snapshot->>'party_id' is not null;

-- Refresh the display field even when the contact ID is unchanged.
do $migration$
declare src text;
begin
 src:=pg_get_functiondef('public.stock_entry_party_snapshot()'::regprocedure);
 execute replace(src,'new.party_name := old.party_name;', 'select c.name into strict new.party_name from public.business_contacts c where c.id=new.party_id and c.kind=case new.type when ''sale'' then ''customers'' when ''purchase'' then ''suppliers'' end;');
end $migration$;
update public.stock_entry_groups d set party_name=c.name from public.business_contacts c
where c.id=d.party_id and d.party_name is distinct from c.name;
alter table public.stock_entry_groups
 add check (party_id is null or party_name is not null),
 add constraint stock_entry_groups_display_fk foreign key (party_id,party_name)
 references public.business_contacts(id,name) on update cascade;
update public.customer_orders d set customer_name=c.name from public.business_contacts c
where c.id=d.customer_id and d.customer_name is distinct from c.name;
alter table public.customer_orders
 add check (customer_id is null or customer_name is not null),
 add constraint customer_orders_display_fk foreign key (customer_id,customer_name)
 references public.business_contacts(id,name) on update cascade;
update public.finance_sales_invoices d set party_name=c.name from public.business_contacts c
where c.id=d.party_id and d.party_name is distinct from c.name;
alter table public.finance_sales_invoices
 add check (party_id is null or party_name is not null),
 add constraint finance_sales_invoices_display_fk foreign key (party_id,party_name)
 references public.business_contacts(id,name) on update cascade;
commit;