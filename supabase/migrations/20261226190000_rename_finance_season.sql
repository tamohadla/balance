create or replace function app_private.rename_finance_season(
  p_party uuid, p_season uuid, p_expected text, p_name text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  current_season public.finance_customer_seasons%rowtype;
  new_name text := btrim(p_name);
begin
  if not coalesce(public.section_access(null,true),false) then
    raise exception 'SEASON_ADMIN_ONLY';
  end if;
  if new_name is null or new_name !~ '[^[:space:]]' or char_length(new_name)>60 then
    raise exception 'SEASON_NAME_INVALID';
  end if;
  perform 1 from public.business_contacts where id=p_party for update;
  select * into current_season from public.finance_customer_seasons
    where party_id=p_party and id=p_season for update;
  if not found then raise exception 'SEASON_NOT_FOUND'; end if;
  if current_season.closed_at is not null or current_season.name is distinct from p_expected then
    raise exception 'SEASON_NAME_STALE';
  end if;
  if current_season.name = new_name then return; end if;
  begin
    update public.finance_customer_seasons set name=new_name
      where party_id=p_party and id=p_season;
  exception when unique_violation then
    raise exception 'SEASON_NAME_TAKEN';
  end;
end;
$$;

create or replace function public.rename_finance_season(
  p_party uuid, p_season uuid, p_expected text, p_name text
) returns void language sql security invoker set search_path = '' as $$
  select app_private.rename_finance_season(p_party,p_season,p_expected,p_name);
$$;

revoke all on function app_private.rename_finance_season(uuid,uuid,text,text),
  public.rename_finance_season(uuid,uuid,text,text) from public, anon;
grant execute on function app_private.rename_finance_season(uuid,uuid,text,text),
  public.rename_finance_season(uuid,uuid,text,text) to authenticated;
