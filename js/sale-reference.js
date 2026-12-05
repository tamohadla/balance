import { normalizeAccountantNumber } from './accountant-invoice-number.js';
export function invoiceQuery(value) {
  return /^[0-9٠-٩۰-۹]+[a-z]?$/i.test(value.trim())
    ? normalizeAccountantNumber(value.trim())
    : value;
}
export function saleLabel(group) {
  const doc = group?.sale_document;
  if (!doc) return '';
  return [
    group.is_return ? 'مرتجع مبيعات' : 'فاتورة بيع',
    doc.number || 'بانتظار رقم المحاسب',
    doc.original && 'الأصل ' + doc.original,
  ]
    .filter(Boolean)
    .join(' · ');
}
export function saleLink(group, enabled, escape) {
  const label = escape(saleLabel(group));
  return label && enabled
    ? '<a href="sales-review.html?group=' + encodeURIComponent(group.id) + '">' + label + '</a>'
    : label;
}
export function orderLink(id) {
  const link = document.createElement('a');
  link.href = 'orders.html?id=' + encodeURIComponent(id);
  link.textContent = 'فتح الطلب المرتبط';
  return link;
}
