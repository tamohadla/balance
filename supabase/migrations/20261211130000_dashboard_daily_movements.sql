create function public.dashboard_daily_movements(p_kind text, p_from date, p_to date)
returns table(day date, rolls bigint, kg numeric, m numeric)
language sql stable security invoker set search_path = '' as $$
  select coalesce((line.group_data->'sale_document'->>'day')::date, line.move_date),
    sum(case when p_kind = 'sale' then line.qty_rolls_out else line.qty_rolls_in end),
    coalesce(sum(case when p_kind = 'sale' then line.qty_main_out else line.qty_main_in end)
      filter (where line.items->>'unit_type' = 'kg'), 0),
    coalesce(sum(case when p_kind = 'sale' then line.qty_main_out else line.qty_main_in end)
      filter (where line.items->>'unit_type' = 'm'), 0)
  from (select p_kind kind, p_from start_day, p_to end_day
    where p_kind in ('sale', 'purchase') and p_to - p_from between 0 and 29) bounds
  cross join lateral public.archive_report_moves(jsonb_build_object(
    'kind', bounds.kind, 'from', bounds.start_day, 'to', bounds.end_day, 'date_basis', 'movement'
  )) line
  group by 1
  order by 1
$$;
revoke all on function public.dashboard_daily_movements(text,date,date) from public,anon;
grant execute on function public.dashboard_daily_movements(text,date,date) to authenticated;
