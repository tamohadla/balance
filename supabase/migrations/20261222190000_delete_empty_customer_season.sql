create function app_private.delete_finance_season(p_party uuid, p_season uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  season public.finance_customer_seasons%rowtype;
begin
  if not coalesce(public.section_access(null, true), false) then
    raise exception 'SEASON_ADMIN_ONLY' using errcode = '42501';
  end if;

  perform 1 from public.business_contacts where id = p_party for update;
  select * into season from public.finance_customer_seasons
    where id = p_season and party_id = p_party for update;
  if not found then raise exception 'SEASON_NOT_FOUND'; end if;
  if season.closed_at is not null then raise exception 'SEASON_DELETE_CLOSED'; end if;

  -- The map includes date-assigned invoices and drafts without a manual link.
  if exists (select 1 from public.finance_invoice_season_map where season_id = p_season)
     or exists (select 1 from public.finance_invoice_seasons where season_id = p_season)
  then raise exception 'SEASON_DELETE_INVOICES'; end if;
  if exists (select 1 from public.finance_receipt_allocations where season_id = p_season)
  then raise exception 'SEASON_DELETE_RECEIPTS'; end if;
  if season.carried_to is not null or season.closing_balance is not null
     or exists (select 1 from public.finance_customer_seasons where carried_to = p_season)
  then raise exception 'SEASON_DELETE_CARRY'; end if;

  delete from public.finance_customer_seasons where id = p_season and party_id = p_party;
end;
$$;

create function public.delete_finance_season(p_party uuid, p_season uuid)
returns void language sql security invoker set search_path = '' as $$
  select app_private.delete_finance_season(p_party, p_season);
$$;

revoke all on function app_private.delete_finance_season(uuid,uuid),
  public.delete_finance_season(uuid,uuid) from public, anon, authenticated;
grant execute on function app_private.delete_finance_season(uuid,uuid),
  public.delete_finance_season(uuid,uuid) to authenticated;
