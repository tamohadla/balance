begin;

alter table public.finance_sales_invoices
  add constraint finance_sales_invoices_accountant_number_format
  check (accountant_number collate "C" ~ '^[0-9]{3}[A-Z]$');

alter table app_private.sale_invoice_numbers
  add constraint sale_invoice_numbers_format
  check (number collate "C" ~ '^[0-9]{3}[A-Z]$');

create or replace function app_private.format_accountant_number(input text) returns text
language sql immutable strict set search_path='' as $$
  select case
    when value collate "C" ~ '^[0-9]+[A-Z]$' and length(ltrim(left(value,-1),'0'))<=3
      then lpad(ltrim(left(value,-1),'0'),3,'0')||right(value,1)
  end
  from (select translate(input,
    '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹abcdefghijklmnopqrstuvwxyz',
    '01234567890123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ') as value) normalized
$$;

-- Rebuild the expression index after changing its formatter.
reindex index app_private.sale_invoice_numbers_accountant_format_unique;

commit;
