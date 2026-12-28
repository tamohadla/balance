-- Production only (pg_net, Vault). Apply after migration 20261228210000_audited_invoice_push.sql.
-- The scheduled job now sends both notifications in one request per minute.
create or replace function app_private.dispatch_new_sale_group_push() returns void
language plpgsql security definer set search_path = '' as $$
declare
  secret text := (select decrypted_secret from vault.decrypted_secrets
                  where name = 'push_dispatch_secret' limit 1);
  messages jsonb;
begin
  if secret is null then return; end if;
  messages := coalesce(app_private.claim_new_sale_group_push(), '[]'::jsonb)
           || coalesce(app_private.claim_audited_invoice_push(), '[]'::jsonb);
  if jsonb_array_length(messages) = 0 then return; end if;
  perform net.http_post(
    url := 'https://zgcwnshcafxrtucbmdck.supabase.co/functions/v1/send-push',
    body := jsonb_build_object('messages', messages),
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'Authorization', 'Bearer ' || secret),
    timeout_milliseconds := 10000);
end $$;
