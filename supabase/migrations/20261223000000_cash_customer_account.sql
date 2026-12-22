-- One general account for walk-in (cash) customers.
--
-- A cash sale keeps its inventory identity (cash_customer, no party on the
-- sale group), but its financial invoice now belongs to a fixed system
-- customer, "عميل نقدي". Every cash invoice and return therefore posts to
-- receivables under that customer and shows on its statement, and a normal
-- receipt for that customer records the money that was collected. At the end
-- of a day the account should be at zero; whatever remains is cash that was
-- not yet recorded, invoice by invoice.
--
-- The buyer's name typed on the sale stays in the reference column, which the
-- statement shows next to each invoice.

alter table public.business_contacts
  add column system_key text unique check (system_key in ('cash_customer'));

insert into public.business_contacts (kind, name, notes, system_key)
values ('customers', 'عميل نقدي', 'حساب عام لكل فواتير البيع النقدي. يُقفل رصيده بسندات القبض.', 'cash_customer');

create function app_private.cash_customer_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.business_contacts where system_key = 'cash_customer'
$$;
revoke all on function app_private.cash_customer_id() from public, anon, authenticated;

-- Every save path of a financial invoice (draft, approval, repricing) goes
-- through this table, so the mapping lives here and not in each function.
create function app_private.cash_invoice_party() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.cash_customer and new.party_id is null then
    select c.id, c.name into strict new.party_id, new.party_name
    from public.business_contacts c where c.system_key = 'cash_customer';
  end if;
  return new;
end;
$$;
revoke all on function app_private.cash_invoice_party() from public, anon, authenticated;
create trigger cash_invoice_party before insert or update on public.finance_sales_invoices
  for each row execute function app_private.cash_invoice_party();

-- Existing cash invoices and returns, approved or draft, join the account.
update public.finance_sales_invoices f
set party_id = c.id, party_name = c.name
from public.business_contacts c
where c.system_key = 'cash_customer' and f.cash_customer and f.party_id is null;

-- The cash account keeps one continuous statement, without seasons.
create function app_private.no_cash_customer_season() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.party_id = app_private.cash_customer_id() then
    raise exception 'SEASON_CASH_CUSTOMER';
  end if;
  return new;
end;
$$;
revoke all on function app_private.no_cash_customer_season() from public, anon, authenticated;
create trigger no_cash_customer_season before insert or update of party_id on public.finance_customer_seasons
  for each row execute function app_private.no_cash_customer_season();

-- Sales pick the cash account with the "عميل نقدي" button only. Choosing the
-- system customer as a named party would let its sales merge deliveries.
create or replace function public.search_stock_entry_parties(p_type text, p_search text)
returns table(id uuid, name text, brand_name text)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, c.brand_name
  from public.business_contacts c
  where auth.uid() is not null and p_type in ('sale', 'purchase')
    and public.stock_write_access(p_type)
    and c.kind = case when p_type = 'sale' then 'customers' else 'suppliers' end
    and c.system_key is null
    and length(btrim(p_search)) between 1 and 150
    and (strpos(lower(c.name), lower(btrim(p_search))) > 0
      or strpos(lower(c.brand_name), lower(btrim(p_search))) > 0)
  order by c.name, c.id limit 20
$$;

notify pgrst, 'reload schema';
