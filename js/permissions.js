export const SECTIONS = [
  ['dashboard', 'الرئيسية والتلخيص'],
  ['items', 'المواد والمجموعات والصور'],
  ['inventory', 'المخزون وحركة المادة'],
  ['purchases', 'المشتريات والاستيراد'],
  ['sales', 'المبيعات والاستيراد'],
  ['orders', 'الطلبات'],
  ['adjustments', 'التسويات'],
  ['customers', 'إدارة الزبائن (بما فيها بيانات الاتصال)'],
  ['suppliers', 'إدارة الموردين (بما فيها بيانات الاتصال)'],
  ['customer_approval', 'اعتماد طلبات الزبائن'],
  ['finance_invoices', 'الفواتير المالية والتسعير'],
  ['finance_customers', 'حسابات الزبائن'],
  ['finance_approval', 'الاعتماد المالي'],
];
export const PERMISSION_GROUPS = [
  ['العامة', ['dashboard']],
  ['المواد والمخزون', ['items', 'inventory']],
  ['الحركات والتقارير', ['purchases', 'sales']],
  ['الطلبات والتسويات', ['orders', 'adjustments']],
  ['الزبائن والموردون', ['customers', 'suppliers', 'customer_approval']],
  ['الحسابات المالية', ['finance_invoices', 'finance_customers', 'finance_approval']],
];
export const READ_ONLY_SECTIONS = ['finance_customers'];
export const MANAGE_ONLY_SECTIONS = ['finance_approval', 'customer_approval'];
export const ROLE_LABELS = { admin: 'أدمن', assistant: 'مساعد أدمن', viewer: 'عرض وإنشاء طلبات' };
export const PAGE_SECTIONS = {
  'index.html': 'dashboard',
  'items.html': 'items',
  'item-groups.html': 'items',
  'image-preview.html': 'items',
  'color-names.html': 'items',
  'import-printed.html': 'items',
  'import-v2.html': 'items',
  'inventory.html': 'inventory',
  'stock-sticker.html': 'inventory',
  'purchases.html': 'purchases',
  'purchases-review.html': 'purchases',
  'purchases-report.html': 'purchases',
  'purchases-report-preview.html': 'purchases',
  'purchases-report-test.html': 'purchases',
  'purchases-import-review.html': 'purchases',
  'sales.html': 'sales',
  'sales-review.html': 'sales',
  'sales-report.html': 'sales',
  'sales-report-preview.html': 'sales',
  'sales-report-test.html': 'sales',
  'sales-import-review.html': 'sales',
  'preorders.html': 'orders',
  'orders.html': 'orders',
  'order-preview.html': 'orders',
  'reconciliation.html': 'adjustments',
  'adjustments.html': 'adjustments',
  'customers.html': 'customers',
  'suppliers.html': 'suppliers',
  'finance-invoices.html': 'finance_invoices',
  'finance-customers.html': 'finance_customers',
};
export function canView(member, section) {
  return (
    !!member?.is_active &&
    (member.role === 'admin' ||
      (member.role === 'viewer' && ['inventory', 'orders'].includes(section)) ||
      (member.role === 'assistant' && ['read', 'manage'].includes(member.permissions?.[section])))
  );
}
export function canManage(member, section) {
  return (
    !!member?.is_active &&
    (member.role === 'admin' ||
      (member.role === 'assistant' && member.permissions?.[section] === 'manage'))
  );
}
export function canCreateOrder(member) {
  return canManage(member, 'orders') || (member?.is_active && member.role === 'viewer');
}
export function canAccessPage(member, page) {
  if (!member?.is_active) return false;
  if (page === 'account.html') return true;
  if (
    [
      'users.html',
      'operation-history.html',
    ].includes(page)
  )
    return member.role === 'admin';
  if (['import-batches.html', 'import-batch-details.html'].includes(page))
    return canView(member, 'purchases') || canView(member, 'sales');
  if (page === 'preorders.html') return canCreateOrder(member);
  if (['purchases.html', 'sales.html', 'import-printed.html', 'import-v2.html'].includes(page))
    return canManage(member, PAGE_SECTIONS[page]);
  if (page === 'customer-entry.html') return canManage(member, 'sales') || canCreateOrder(member);
  return !!PAGE_SECTIONS[page] && canView(member, PAGE_SECTIONS[page]);
}
export function homePage(member) {
  return (
    [
      'index.html',
      'inventory.html',
      'orders.html',
      'items.html',
      'purchases-review.html',
      'sales-review.html',
      'adjustments.html',
      'customers.html',
      'suppliers.html',
      'finance-invoices.html',
      'finance-customers.html',
    ].find((p) => canAccessPage(member, p)) || 'account.html'
  );
}
