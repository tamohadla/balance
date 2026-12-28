-- Push notification to active administrators when a new sales group is registered.
-- Nothing here runs while a group is saved: a scheduled job (next migration) reads
-- committed groups afterwards, so a notification can never block or slow an invoice.

create table public.push_subscriptions (
  endpoint text primary key check (endpoint like 'https://%' and char_length(endpoint) <= 2000),
  user_id uuid not null references auth.users (id) on delete cascade,
  p256dh text not null check (char_length(p256dh) between 1 and 200),
  auth text not null check (char_length(auth) between 1 and 100),
  device text check (char_length(device) <= 300),
  created_at timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

-- A device belongs to whoever enabled notifications on it last.
create function public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_device text default null
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.app_members m
    where m.user_id = (select auth.uid()) and m.is_active and m.role = 'admin')
  then raise exception 'ADMIN_REQUIRED'; end if;
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth, device)
  values (p_endpoint, (select auth.uid()), p_p256dh, p_auth, left(p_device, 300))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh,
    auth = excluded.auth, device = excluded.device, created_at = now();
end $$;

create function public.delete_push_subscription(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions
  where endpoint = p_endpoint and user_id = (select auth.uid());
$$;

revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
revoke all on function public.delete_push_subscription(text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;
grant execute on function public.delete_push_subscription(text) to authenticated;

-- Groups already announced. Rows older than three days are pruned.
create table app_private.push_sale_groups_sent (
  group_id uuid primary key,
  sent_at timestamptz not null default now()
);
-- Start from now: groups registered before this migration are never announced.
insert into app_private.push_sale_groups_sent (group_id)
select id from public.stock_entry_groups where created_at > now() - interval '1 day';

-- Claims the sales groups not yet announced and returns one message per
-- administrator device, or null when there is nothing to send. Groups an
-- administrator registered themselves are left out of their own message.
create function app_private.claim_new_sale_group_push() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
begin
  delete from app_private.push_sale_groups_sent where sent_at < now() - interval '3 days';
  with fresh as (
    insert into app_private.push_sale_groups_sent (group_id)
    select g.id from public.stock_entry_groups g
    where g.type = 'sale' and g.deleted_at is null and g.created_at > now() - interval '1 day'
    on conflict do nothing
    returning group_id
  ), groups as (
    select g.id, g.created_by, g.is_return,
      coalesce(g.party_name, case when g.cash_customer then 'زبون نقدي' end) as party
    from fresh join public.stock_entry_groups g on g.id = fresh.group_id
  ), per_admin as (
    select m.user_id, count(*)::int as n, min(g.party) as party, bool_and(g.is_return) as returns
    from public.app_members m
    join groups g on g.created_by is distinct from m.user_id
    where m.is_active and m.role = 'admin'
    group by m.user_id
  )
  select jsonb_agg(jsonb_build_object(
    'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth,
    'title', 'ADLATEX',
    'body', case
      when a.n = 1 and a.returns then 'تم تسجيل مرتجع مبيعات جديد بانتظار التدقيق'
      when a.n = 1 then 'تم تسجيل مجموعة مبيعات جديدة بانتظار التدقيق'
      else 'تم تسجيل ' || a.n || ' مجموعات مبيعات جديدة بانتظار التدقيق'
    end || case when a.n = 1 and a.party is not null then ': ' || a.party else '' end,
    'url', 'invoice-audit.html?state=pending',
    'tag', 'new-sale-groups'))
  into result
  from per_admin a join public.push_subscriptions s on s.user_id = a.user_id;
  return result;
end $$;
revoke all on function app_private.claim_new_sale_group_push() from public, anon, authenticated;
