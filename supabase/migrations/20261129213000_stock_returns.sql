begin;
alter table public.stock_entry_groups
  add column is_return boolean not null default false,
  add column original_group_id uuid references public.stock_entry_groups(id),
  add constraint original_for_returns check (original_group_id is null or (is_return and original_group_id <> id));
create index stock_returns_original on public.stock_entry_groups(original_group_id)
  where original_group_id is not null and deleted_at is null;

-- Group by material/color ID because the same material may occur on several invoice lines.
create function public.stock_return_remaining(p_original uuid)
returns table(item_id uuid, qty_main numeric, qty_rolls bigint)
language sql stable security invoker set search_path='' as $$
  select m.item_id, sum(m.qty_main_in + m.qty_main_out), sum(m.qty_rolls_in::bigint + m.qty_rolls_out)::bigint
  from public.stock_entry_groups g join public.stock_moves m on m.entry_group_id=g.id
  where g.deleted_at is null and (g.id=p_original or g.original_group_id=p_original)
  group by m.item_id
$$;

create function public.check_stock_return_group() returns trigger
language plpgsql security invoker set search_path='' as $$
declare original public.stock_entry_groups%rowtype;
begin
  if tg_op='UPDATE' and new.is_return <> old.is_return then raise exception 'RETURN_KIND_FIXED'; end if;
  if new.deleted_at is null and new.original_group_id is not null then
    select * into original from public.stock_entry_groups where id=new.original_group_id for update;
    if not found or original.deleted_at is not null or original.is_return or original.type<>new.type
      or original.party_id is distinct from new.party_id or original.cash_customer<>new.cash_customer then
      raise exception 'RETURN_ORIGINAL_MISMATCH';
    end if;
  elsif not new.is_return and exists (select 1 from public.stock_entry_groups r
    where r.original_group_id=new.id and r.deleted_at is null) then
    if new.deleted_at is not null or exists (select 1 from public.stock_entry_groups r where
      r.original_group_id=new.id and r.deleted_at is null and
      (r.party_id is distinct from new.party_id or r.cash_customer<>new.cash_customer)) then
      raise exception 'RETURN_ORIGINAL_MISMATCH';
    end if;
  else return null;
  end if;
  if exists (select 1 from public.stock_return_remaining(coalesce(new.original_group_id,new.id))
    where qty_main<0 or qty_rolls<0) then raise exception 'RETURN_EXCEEDS_ORIGINAL'; end if;
  return null;
end $$;
-- Existing move triggers bump the group revision on insert, update and deletion.
create trigger check_stock_return_group after insert or update on public.stock_entry_groups
for each row execute function public.check_stock_return_group();

create function public.sign_return_quantity() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if exists(select 1 from public.stock_entry_groups where id=new.entry_group_id and is_return) then
    new.qty_main_in:=-abs(new.qty_main_in);
    new.qty_main_out:=-abs(new.qty_main_out);
    new.qty_rolls_in:=-abs(new.qty_rolls_in);
    new.qty_rolls_out:=-abs(new.qty_rolls_out);
  end if;
  return new;
end $$;
create trigger sign_return_quantity before insert or update on public.stock_moves
for each row execute function public.sign_return_quantity();

create function public.create_stock_return(p_id uuid,p_type text,p_note text,p_lines jsonb,
  p_original uuid,p_party_id uuid default null,p_cash_customer boolean default false)
returns uuid language plpgsql security invoker set search_path='' as $$
declare existing public.stock_entry_groups%rowtype; fp text;
begin
  if not coalesce(public.stock_write_access(p_type),false) then raise exception 'ENTRY_ACCESS_DENIED'; end if;
  if p_id is null or p_type not in ('purchase','sale') or jsonb_typeof(p_lines) is distinct from 'array'
    or length(p_note)>2000 then raise exception 'INVALID_ENTRY'; end if;
  fp:=md5(jsonb_build_array('return',p_type,p_note,p_lines,p_original,p_party_id,p_cash_customer)::text);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_id::text,83291));
  select * into existing from public.stock_entry_groups where id=p_id;
  if found then
    if existing.created_by is distinct from auth.uid() or existing.fingerprint is distinct from fp
      or existing.deleted_at is not null then raise exception 'ENTRY_REQUEST_CONFLICT'; end if;
    return p_id;
  end if;
  if jsonb_array_length(p_lines) not between 1 and 10000 or exists(
    select 1 from jsonb_to_recordset(p_lines) l(item_id uuid,move_date date,qty_main numeric,qty_rolls numeric,note text)
    where l.item_id is null or l.move_date is null or l.qty_main is null or not(l.qty_main>=0.001 and l.qty_main<1000000000)
    or l.qty_rolls is null or not(l.qty_rolls between 0 and 1000000 and trunc(l.qty_rolls)=l.qty_rolls)
    or length(l.note)>2000) then raise exception 'INVALID_ENTRY_LINES'; end if;
  insert into public.stock_entry_groups(id,type,source,note,is_return,original_group_id,party_id,cash_customer,fingerprint)
    values(p_id,p_type,'manual',p_note,true,p_original,p_party_id,p_cash_customer,fp);
  insert into public.stock_moves(entry_group_id,type,item_id,move_date,note,qty_main_in,qty_main_out,qty_rolls_in,qty_rolls_out)
    select p_id,p_type,l.item_id,l.move_date,l.note,
      case when p_type='purchase' then l.qty_main else 0 end,case when p_type='sale' then l.qty_main else 0 end,
      case when p_type='purchase' then l.qty_rolls else 0 end,case when p_type='sale' then l.qty_rolls else 0 end
    from jsonb_to_recordset(p_lines) l(item_id uuid,move_date date,qty_main numeric,qty_rolls integer,note text);
  return p_id;
end $$;
create function public.search_return_original(p_type text,p_party uuid,p_cash boolean,p_query text)
returns table(id uuid,note text,created_at timestamptz)
language sql stable security invoker set search_path='' as $$
  select g.id,g.note,g.created_at from public.stock_entry_groups g where g.type=p_type and not g.is_return
  and g.deleted_at is null and g.party_id is not distinct from p_party and g.cash_customer=p_cash
  and length(trim(p_query)) between 1 and 150 and (starts_with(g.id::text,lower(trim(p_query)))
    or strpos(lower(coalesce(g.note,'')),lower(trim(p_query)))>0)
  order by g.created_at desc,g.id limit 20
$$;
revoke all on function public.sign_return_quantity(),public.check_stock_return_group(),
public.stock_return_remaining(uuid),public.search_return_original(text,uuid,boolean,text),
public.create_stock_return(uuid,text,text,jsonb,uuid,uuid,boolean) from public,anon;
grant execute on function public.stock_return_remaining(uuid),public.search_return_original(text,uuid,boolean,text),
public.create_stock_return(uuid,text,text,jsonb,uuid,uuid,boolean) to authenticated;
create or replace view public.inventory_balances with (security_invoker=true) as
select i.*,round(coalesce(m.balance_main,0),3) balance_main,coalesce(m.balance_rolls,0)::bigint balance_rolls,
 m.last_move_date,m.last_purchase_date,m.last_purchase_key
from public.items i left join (
 select item_id,sum(qty_main_in-qty_main_out) balance_main,sum(qty_rolls_in::bigint-qty_rolls_out::bigint) balance_rolls,
 max(move_date) last_move_date,max(move_date) filter(where type='purchase' and qty_main_in>=0) last_purchase_date,
 max(move_date::text||'|'||created_at::text) filter(where type='purchase' and qty_main_in>=0) last_purchase_key
 from public.stock_moves group by item_id
) m on m.item_id=i.id;
commit;
