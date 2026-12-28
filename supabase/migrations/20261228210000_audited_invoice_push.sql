-- Push notification when an invoice's quantities are audited (state becomes 'approved').
-- Like the new-sales-group notification, it reads the review table after the fact, so it
-- also catches reviews written straight into the database and never slows the audit.

-- The last state seen for each review. A notification goes out when it turns 'approved'.
create table app_private.push_audit_states (
  group_id uuid primary key,
  state text not null
);
-- Start from now: invoices audited before this migration are never announced.
insert into app_private.push_audit_states (group_id, state)
select group_id, state from app_private.quantity_reviews;

create function app_private.claim_audited_invoice_push() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
begin
  with changed as (
    insert into app_private.push_audit_states as s (group_id, state)
    select q.group_id, q.state from app_private.quantity_reviews q
    on conflict (group_id) do update set state = excluded.state
      where s.state is distinct from excluded.state
    returning s.group_id, s.state
  ), audited as (
    select c.group_id, n.number,
      (select e.actor_id from public.operation_events e
       where e.entity = 'invoice_quantity_review' and e.record_id = c.group_id::text
         and e.action in ('approved', 'reapproved')
       order by e.id desc limit 1) as auditor
    from changed c
    join public.stock_entry_groups g on g.id = c.group_id and g.type = 'sale' and g.deleted_at is null
    left join app_private.sale_invoice_numbers n on n.group_id = c.group_id
    where c.state = 'approved'
  ), per_member as (
    select m.user_id, count(*)::int as n,
      (array_agg(a.number order by a.number) filter (where a.number is not null))[1:5] as numbers
    from public.app_members m
    join audited a on a.auditor is distinct from m.user_id
    where m.is_active and m.role in ('admin', 'assistant')
    group by m.user_id
  )
  select jsonb_agg(jsonb_build_object(
    'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth,
    'title', 'ADLATEX',
    'body', case
      when p.n = 1 and cardinality(p.numbers) = 1 then 'تم تدقيق الفاتورة رقم ' || p.numbers[1]
      when p.n = 1 then 'تم تدقيق فاتورة مبيعات'
      else 'تم تدقيق ' || p.n || ' فواتير'
        || case when cardinality(p.numbers) > 0
             then ': ' || array_to_string(p.numbers, '، ') || case when p.n > 5 then '…' else '' end
             else '' end
    end,
    'url', 'finance-invoices.html',
    'tag', 'audited-invoices'))
  into result
  from per_member p join public.push_subscriptions s on s.user_id = p.user_id;
  return result;
end $$;
revoke all on function app_private.claim_audited_invoice_push() from public, anon, authenticated;
