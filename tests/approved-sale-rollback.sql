begin;
do $$ declare k uuid; begin
select id into strict k from finance_sales_invoices where approved_at is not null limit 1;
begin
update stock_moves set qty_main_out=qty_main_out+1 where entry_group_id=k;
raise exception 'missing lock';
exception when raise_exception then if sqlerrm not like 'الفاتورة معتمدة%' then raise; end if; end;
end $$;
rollback;