alter table app_private.sale_invoice_numbers add constraint sale_book_range
check (number ~ '^[0-9]{3}[A-Z]$' and left(number,3)<>'000');
