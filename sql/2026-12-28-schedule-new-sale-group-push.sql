-- Production only: needs pg_net, pg_cron and Vault, which the local PGlite test database
-- does not have. Apply after migration 20261228170000_new_sale_group_push.sql.
-- Every minute, hand any new sales-group messages to the send-push Edge Function.
-- pg_net queues the request and returns at once; the job never touches the group tables
-- beyond reading them, and a failed send only loses that notification.
-- Before this runs, store the shared secret in Vault (outside Git):
--   select vault.create_secret('<random secret>', 'push_dispatch_secret');
-- and set the same value as the PUSH_DISPATCH_SECRET Edge Function secret.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

create function app_private.dispatch_new_sale_group_push() returns void
language plpgsql security definer set search_path = '' as $$
declare
  secret text := (select decrypted_secret from vault.decrypted_secrets
                  where name = 'push_dispatch_secret' limit 1);
  messages jsonb;
begin
  if secret is null then return; end if;
  messages := app_private.claim_new_sale_group_push();
  if messages is null then return; end if;
  perform net.http_post(
    url := 'https://zgcwnshcafxrtucbmdck.supabase.co/functions/v1/send-push',
    body := jsonb_build_object('messages', messages),
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'Authorization', 'Bearer ' || secret),
    timeout_milliseconds := 10000);
end $$;
revoke all on function app_private.dispatch_new_sale_group_push() from public, anon, authenticated;

select cron.schedule('new-sale-group-push', '* * * * *',
  'select app_private.dispatch_new_sale_group_push()');
