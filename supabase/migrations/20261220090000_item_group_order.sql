-- Manual display order for material groups.
--
-- Groups are still plain names on public.items (main_category, sub_category).
-- This table only stores where each name appears in lists. A main group row
-- has level 'main' and an empty sub_category; a subgroup row has level 'sub'
-- and is ordered among the subgroups of its own main group. A blank subgroup
-- (null on items) is stored as ''.
--
-- New groups are appended automatically when an item first uses them, so a
-- group nobody has moved keeps the order it was added in.

create table public.item_group_order (
  level text not null check (level in ('main', 'sub')),
  main_category text not null,
  sub_category text not null default '',
  position integer not null,
  updated_at timestamptz not null default now(),
  primary key (level, main_category, sub_category),
  check (level = 'sub' or sub_category = '')
);

-- Initial order: the date each group was first used.
insert into public.item_group_order (level, main_category, sub_category, position)
select 'main', main_category, '', row_number() over (order by min(created_at), main_category)
from public.items
where main_category is not null
group by main_category;

insert into public.item_group_order (level, main_category, sub_category, position)
select 'sub', main_category, coalesce(sub_category, ''),
  row_number() over (partition by main_category order by min(created_at), coalesce(sub_category, ''))
from public.items
where main_category is not null
group by main_category, coalesce(sub_category, '');

alter table public.item_group_order enable row level security;
-- Anyone who can read a group's materials can read its position.
create policy group_order_read on public.item_group_order for select to authenticated using (
  exists (select 1 from public.items i where i.main_category = item_group_order.main_category)
);
revoke all on public.item_group_order from public, anon, authenticated;
grant select on public.item_group_order to authenticated;
grant all on public.item_group_order to service_role;

-- Append groups the first time an item uses them.
create function app_private.append_item_group_order() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.main_category is null then return new; end if;
  insert into public.item_group_order (level, main_category, sub_category, position)
  select 'main', new.main_category, '',
    coalesce((select max(position) from public.item_group_order where level = 'main'), 0) + 1
  on conflict do nothing;
  insert into public.item_group_order (level, main_category, sub_category, position)
  select 'sub', new.main_category, coalesce(new.sub_category, ''),
    coalesce((select max(position) from public.item_group_order
      where level = 'sub' and main_category = new.main_category), 0) + 1
  on conflict do nothing;
  return new;
end $$;
revoke all on function app_private.append_item_group_order() from public, anon, authenticated;

create trigger item_group_order_append
after insert or update of main_category, sub_category on public.items
for each row execute function app_private.append_item_group_order();

-- Reorder main groups (p_main null) or the subgroups of one main group.
-- p_names lists the names in their new order ('' for a blank subgroup).
-- Names left out keep their relative order after the listed ones.
create function public.reorder_item_groups(p_main text, p_names text[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  lvl text := case when p_main is null then 'main' else 'sub' end;
begin
  if not (public.section_access('items', true)
    and (not public.explicit_page_permissions()
      or public.operation_allowed('page_item_groups')
      or public.operation_allowed('page_materials'))) then
    raise exception 'RESTRICTED_OPERATION' using errcode = '42501';
  end if;
  if p_names is null or cardinality(p_names) = 0 then return; end if;
  if cardinality(p_names) <> (select count(distinct n) from unnest(p_names) n) then
    raise exception 'DUPLICATE_GROUP_NAME' using errcode = '22023';
  end if;

  -- Groups that exist on items but were never recorded get a row first.
  if lvl = 'main' then
    insert into public.item_group_order (level, main_category, sub_category, position)
    select 'main', n, '', 1000000 + o from unnest(p_names) with ordinality u(n, o)
    where exists (select 1 from public.items i where i.main_category = n)
    on conflict do nothing;
  else
    insert into public.item_group_order (level, main_category, sub_category, position)
    select 'sub', p_main, n, 1000000 + o from unnest(p_names) with ordinality u(n, o)
    where exists (select 1 from public.items i
      where i.main_category = p_main and coalesce(i.sub_category, '') = n)
    on conflict do nothing;
  end if;

  with wanted as (
    select n, o from unnest(p_names) with ordinality u(n, o)
  ), ranked as (
    select g.main_category, g.sub_category,
      row_number() over (order by w.o nulls last, g.position, g.main_category, g.sub_category) as pos
    from public.item_group_order g
    left join wanted w on w.n = case when lvl = 'main' then g.main_category else g.sub_category end
    where g.level = lvl and (lvl = 'main' or g.main_category = p_main)
  )
  update public.item_group_order g
  set position = r.pos, updated_at = now()
  from ranked r
  where g.level = lvl and g.main_category = r.main_category and g.sub_category = r.sub_category
    and g.position is distinct from r.pos;
end $$;
revoke all on function public.reorder_item_groups(text, text[]) from public, anon;
grant execute on function public.reorder_item_groups(text, text[]) to authenticated, service_role;
