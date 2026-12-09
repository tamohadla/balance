-- Emergency CODE rollback only. Restore ALL active entries through the normal
-- administrator archive UI first, verify balances, then run as migration owner.
-- Never delete archive history or fabricate compensating stock movements.
begin;
do $$ declare t text; begin
 if exists(select from app_private.archive_entries where restored_at is null) then
  raise exception 'ARCHIVE_RESTORE_REQUIRED';
 end if;
 foreach t in array array['public.stock_entry_groups','public.stock_moves','public.items','public.finance_sales_invoices',
 'public.customer_orders','public.import_batches','public.import_batch_lines','app_private.quantity_reviews','app_private.sale_invoice_numbers','app_private.invoice_deliveries'] loop
  execute format('drop trigger a_archive_gate on %s',t);
  execute format('drop trigger z_archive_guard on %s',t);
 end loop;
end $$;
revoke execute on function public.archive_apply(uuid,jsonb,text,text,text,text),app_private.archive_apply(uuid,jsonb,text,text,text,text) from authenticated,anon,public,service_role;
-- Keep metadata, audit history, and read RPCs. No source table data is changed.
commit;
