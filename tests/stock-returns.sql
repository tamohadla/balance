begin;
select set_config('request.jwt.claim.sub',(select user_id::text from public.app_members where role='admin' and is_active limit 1),true);
set local role authenticated;
do $test$
declare
  kind text;
  item uuid;
  original uuid;
  returned uuid;
  standalone uuid;
  move_id uuid;
  rev bigint;
  lines jsonb;
  main_balance numeric;
  rolls_balance bigint;
begin
  foreach kind in array array['purchase','sale'] loop
    item:=gen_random_uuid();
    original:=gen_random_uuid();
    returned:=gen_random_uuid();
    standalone:=gen_random_uuid();
    insert into public.items(id,main_category,item_name,color_code,unit_type) values(item,'returns',item::text,'R','kg');
    lines:=jsonb_build_array(jsonb_build_object('item_id',item,'move_date',current_date-1,'qty_main',100,'qty_rolls',5));
    perform public.create_stock_entry(original,kind,'manual',null,null,lines);
    lines:=jsonb_build_array(jsonb_build_object('item_id',item,'move_date',current_date,'qty_main',40,'qty_rolls',2));
    perform public.create_stock_return(returned,kind,null,lines,original);
    perform public.create_stock_return(returned,kind,null,lines,original);
    if (select count(*) from public.stock_moves where entry_group_id=returned)<>1 then raise exception 'duplicate return'; end if;
    select balance_main,balance_rolls into main_balance,rolls_balance from public.inventory_balances where id=item;
    if main_balance <> (case kind when 'purchase' then 60 else -60 end) or rolls_balance <> (case kind when 'purchase' then 3 else -3 end) then
      raise exception 'incorrect stock';
    end if;
    if kind='purchase' and (select last_purchase_date from public.inventory_balances where id=item)<>current_date-1 then raise exception 'last purchase changed'; end if;
    perform public.create_stock_return(standalone,kind,null,lines,null);
    update public.stock_entry_groups set original_group_id=original where id=standalone;
    if (select qty_main from public.stock_return_remaining(original) where item_id=item)<>20 then raise exception 'late link'; end if;
    begin
      perform public.create_stock_return(gen_random_uuid(),kind,null,lines,original);
      raise exception 'over-return accepted';
    exception when others then if sqlerrm<>'RETURN_EXCEEDS_ORIGINAL' then raise; end if; end;
    select id into move_id from public.stock_moves where entry_group_id=returned;
    select revision into rev from public.stock_entry_groups where id=returned;
    perform public.change_stock_entry(returned,rev,'edit_line',move_id,(lines->0)||'{"qty_main":20,"qty_rolls":1}'::jsonb);
    if (select qty_main from public.stock_return_remaining(original) where item_id=item)<>40 then raise exception 'edit sign'; end if;
    begin
      perform public.change_stock_entry(original,(select revision from public.stock_entry_groups where id=original),'delete_group');
      raise exception 'deleted original';
    exception when others then if sqlerrm not in ('RETURN_EXCEEDS_ORIGINAL','RETURN_ORIGINAL_MISMATCH') then raise; end if; end;
    perform public.change_stock_entry(returned,(select revision from public.stock_entry_groups where id=returned),'delete_group');
    if (select qty_main from public.stock_return_remaining(original) where item_id=item)<>60 then raise exception 'delete return'; end if;
  end loop;
end $test$;
rollback;
