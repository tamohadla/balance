-- An administrator corrects the opening balance of an open season. The new
-- amount replaces the old one; with p_general the difference is taken from, or
-- returned to, the customer's general opening so the customer's total stays the
-- same (for an opening recorded on the wrong season). The season trigger audits
-- the change.
create function app_private.set_season_opening(p_season uuid, p_opening numeric,
  p_as_of date, p_general boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s public.finance_customer_seasons%rowtype;
  prior public.finance_opening_balances%rowtype;
  general_date date;
begin
  if not coalesce(public.section_access(null, true), false) then
    raise exception 'SEASON_ADMIN_ONLY' using errcode = '42501';
  end if;
  select * into s from public.finance_customer_seasons where id = p_season;
  if not found then raise exception 'SEASON_NOT_FOUND'; end if;
  perform 1 from public.business_contacts where id = s.party_id for update;
  select * into s from public.finance_customer_seasons where id = p_season for update;
  if s.closed_at is not null then raise exception 'SEASON_CLOSED'; end if;
  if p_opening is null or abs(p_opening) >= 1e12 or round(p_opening, 2) <> p_opening
    or (p_opening <> 0 and p_as_of is null) or p_as_of > (now() at time zone 'Africa/Cairo')::date
  then raise exception 'OPENING_INVALID'; end if;
  if p_opening = s.opening_amount and (p_opening = 0 or p_as_of = s.opening_date) then return; end if;

  if coalesce(p_general, false) and p_opening <> s.opening_amount then
    select * into prior from public.finance_opening_balances where party_id = s.party_id for update;
    general_date := coalesce(prior.as_of, p_as_of, s.opening_date);
    perform app_private.set_finance_opening_balance(s.party_id, general_date,
      coalesce(prior.amount, 0) + s.opening_amount - p_opening, prior.note);
  end if;

  update public.finance_customer_seasons
    set opening_amount = p_opening, opening_date = case when p_opening <> 0 then p_as_of end
    where id = p_season;
end;
$$;

create function public.set_season_opening(p_season uuid, p_opening numeric,
  p_as_of date, p_general boolean)
returns void language sql security invoker set search_path = '' as $$
  select app_private.set_season_opening(p_season, p_opening, p_as_of, p_general);
$$;

revoke all on function app_private.set_season_opening(uuid,numeric,date,boolean),
  public.set_season_opening(uuid,numeric,date,boolean) from public, anon, authenticated;
grant execute on function app_private.set_season_opening(uuid,numeric,date,boolean),
  public.set_season_opening(uuid,numeric,date,boolean) to authenticated;

notify pgrst, 'reload schema';
