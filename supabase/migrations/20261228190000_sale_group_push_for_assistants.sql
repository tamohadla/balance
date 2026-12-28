-- The new-sales-group notification also goes to active assistants, whatever their page
-- permissions. Tapping it opens the audit page; an assistant without audit access is
-- sent to their own home page by the page guard, as for any page they cannot open.
create or replace function public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_device text default null
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.app_members m
    where m.user_id = (select auth.uid()) and m.is_active and m.role in ('admin', 'assistant'))
  then raise exception 'MEMBER_REQUIRED'; end if;
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth, device)
  values (p_endpoint, (select auth.uid()), p_p256dh, p_auth, left(p_device, 300))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh,
    auth = excluded.auth, device = excluded.device, created_at = now();
end $$;

create or replace function app_private.claim_new_sale_group_push() returns jsonb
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
  ), per_member as (
    select m.user_id, count(*)::int as n, min(g.party) as party, bool_and(g.is_return) as returns
    from public.app_members m
    join groups g on g.created_by is distinct from m.user_id
    where m.is_active and m.role in ('admin', 'assistant')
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
  from per_member a join public.push_subscriptions s on s.user_id = a.user_id;
  return result;
end $$;
