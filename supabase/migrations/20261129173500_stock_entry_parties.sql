begin;

alter table public.stock_entry_groups
  add column party_id uuid references public.business_contacts(id),
  add column party_name text,
  add column cash_customer boolean not null default false,
  add constraint stock_entry_cash_customer_check
    check (not cash_customer or (type = 'sale' and party_id is null));

create index stock_entry_groups_party_idx on public.stock_entry_groups(party_id)
  where party_id is not null;

create function public.search_stock_entry_parties(p_type text, p_search text)
returns table(id uuid, name text, brand_name text)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, c.brand_name
  from public.business_contacts c
  where auth.uid() is not null and p_type in ('sale', 'purchase')
    and public.stock_write_access(p_type)
    and c.kind = case when p_type = 'sale' then 'customers' else 'suppliers' end
    and length(btrim(p_search)) between 1 and 150
    and (strpos(lower(c.name), lower(btrim(p_search))) > 0
      or strpos(lower(c.brand_name), lower(btrim(p_search))) > 0)
  order by c.name, c.id limit 20
$$;
revoke all on function public.search_stock_entry_parties(text,text) from public, anon;
grant execute on function public.search_stock_entry_parties(text,text) to authenticated;

create function public.stock_entry_party_snapshot() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.cash_customer then
    new.party_name := 'زبون نقدي';
  elsif new.party_id is not null then
    if tg_op = 'UPDATE' and old.party_id = new.party_id then
      new.party_name := old.party_name;
    else
      select c.name into new.party_name from public.business_contacts c
      where c.id = new.party_id and c.kind =
        case new.type when 'sale' then 'customers' when 'purchase' then 'suppliers' end;
      if not found then raise exception 'INVALID_ENTRY_PARTY'; end if;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.stock_entry_party_snapshot() from public, anon, authenticated;
create trigger stock_entry_party_snapshot before insert or update of party_id, cash_customer
on public.stock_entry_groups for each row execute function public.stock_entry_party_snapshot();

create function public.create_stock_entry_with_party(
  p_id uuid, p_type text, p_source text, p_note text, p_file text, p_lines jsonb,
  p_party_id uuid, p_cash_customer boolean
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  existing public.stock_entry_groups%rowtype;
begin
  if not public.stock_write_access(p_type) then raise exception 'ENTRY_ACCESS_DENIED'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_id::text,83291));
  select * into existing from public.stock_entry_groups where id = p_id;
  if found and (existing.party_id is distinct from p_party_id
      or existing.cash_customer is distinct from p_cash_customer) then
    raise exception 'ENTRY_REQUEST_CONFLICT';
  end if;
  perform public.create_stock_entry(p_id,p_type,p_source,p_note,p_file,p_lines);
  if existing.id is null then
    update public.stock_entry_groups
    set party_id = p_party_id, cash_customer = p_cash_customer where id = p_id;
  end if;
  return p_id;
end;
$$;
revoke all on function public.create_stock_entry_with_party(uuid,text,text,text,text,jsonb,uuid,boolean) from public, anon;
grant execute on function public.create_stock_entry_with_party(uuid,text,text,text,text,jsonb,uuid,boolean) to authenticated;

create function public.copy_order_party_to_sale() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  update public.stock_entry_groups
  set party_id = new.customer_id, party_name = nullif(btrim(new.customer_name), ''),
      cash_customer = new.customer_id is null and coalesce(new.customer_name = 'زبون نقدي', false)
  where id = new.sales_group_id and type = 'sale';
  return new;
end;
$$;
revoke all on function public.copy_order_party_to_sale() from public, anon, authenticated;
create trigger copy_order_party_to_sale after update of sales_group_id on public.customer_orders
for each row when (new.sales_group_id is not null and old.sales_group_id is distinct from new.sales_group_id)
execute function public.copy_order_party_to_sale();

commit;
