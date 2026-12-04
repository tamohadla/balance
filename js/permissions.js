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
  ['invoice_quantity_review', 'تدقيق واعتماد كميات الفواتير'],
];
export const PERMISSION_GROUPS = [
  ['العامة', ['dashboard']],
  ['المواد والمخزون', ['items', 'inventory']],
  ['الحركات والتقارير', ['purchases', 'sales']],
  ['الطلبات والتسويات', ['orders', 'adjustments']],
  ['الزبائن والموردون', ['customers', 'suppliers', 'customer_approval']],
  [
    'الحسابات المالية',
    ['invoice_quantity_review', 'finance_invoices', 'finance_customers', 'finance_approval'],
  ],
];
export const READ_ONLY_SECTIONS = ['finance_customers'];
export const MANAGE_ONLY_SECTIONS = [
  'finance_approval',
  'customer_approval',
  'invoice_quantity_review',
];
// Restrictions never grant data access or expand a parent section.
export const RESTRICTIONS = [
  ['page_item_groups', 'إدارة مجموعات المواد'],
  ['page_color_names', 'أسماء الألوان'],
  ['page_item_import', 'استيراد المواد المطبوعة'],
  ['page_stock_sticker', 'طباعة ستيكر المخزون'],
  ['page_purchase_entry', 'إدخال المشتريات'],
  ['page_purchase_return', 'إدخال مرتجع المشتريات'],
  ['page_purchase_review', 'سجل المشتريات'],
  ['page_purchase_report', 'تقارير المشتريات'],
  ['page_purchase_import', 'استيراد المشتريات'],
  ['page_sale_entry', 'إدخال المبيعات'],
  ['page_sale_return', 'إدخال مرتجع المبيعات'],
  ['page_sale_review', 'سجل المبيعات'],
  ['page_sale_report', 'تقارير المبيعات'],
  ['page_sale_import', 'استيراد المبيعات'],
  ['page_import_batches', 'سجل دفعات الاستيراد'],
  ['page_order_entry', 'إنشاء الطلبات'],
  ['page_order_review', 'متابعة الطلبات'],
  ['page_customer_entry', 'إدخال الزبائن'],
  ['page_reconciliation', 'إجراء التسويات'],
  ['page_adjustment_review', 'سجل التسويات'],
  ['action_invoice_edit', 'تعديل الفواتير السابقة'],
  ['action_invoice_delete', 'حذف الفواتير السابقة'],
  ['action_order_execute', 'تنفيذ الطلبات وتحويلها إلى مبيعات'],
  ['action_export', 'أدوات الطباعة والتصدير'],
];
export const RESTRICTION_GROUPS = [
  [
    'صفحات المواد والمخزون',
    ['page_item_groups', 'page_color_names', 'page_item_import', 'page_stock_sticker'],
  ],
  [
    'صفحات المشتريات',
    [
      'page_purchase_entry',
      'page_purchase_return',
      'page_purchase_review',
      'page_purchase_report',
      'page_purchase_import',
    ],
  ],
  [
    'صفحات المبيعات',
    [
      'page_sale_entry',
      'page_sale_return',
      'page_sale_review',
      'page_sale_report',
      'page_sale_import',
    ],
  ],
  [
    'صفحات الطلبات والتسويات والأدوات',
    [
      'page_order_entry',
      'page_order_review',
      'page_customer_entry',
      'page_reconciliation',
      'page_adjustment_review',
      'page_import_batches',
    ],
  ],
  [
    'العمليات الحساسة',
    ['action_invoice_edit', 'action_invoice_delete', 'action_order_execute', 'action_export'],
  ],
];
const PAGE_RESTRICTIONS = {
  'item-groups.html': 'page_item_groups',
  'color-names.html': 'page_color_names',
  'import-printed.html': 'page_item_import',
  'import-v2.html': 'page_item_import',
  'stock-sticker.html': 'page_stock_sticker',
  'purchases.html': 'page_purchase_entry',
  'purchases.html?return=1': 'page_purchase_return',
  'purchases-review.html': 'page_purchase_review',
  'purchases-report.html': 'page_purchase_report',
  'purchases-report-preview.html': 'page_purchase_report',
  'purchases-report-test.html': 'page_purchase_report',
  'purchases-import-review.html': 'page_purchase_import',
  'sales.html': 'page_sale_entry',
  'sales.html?return=1': 'page_sale_return',
  'sales-review.html': 'page_sale_review',
  'sales-report.html': 'page_sale_report',
  'sales-report-preview.html': 'page_sale_report',
  'sales-report-test.html': 'page_sale_report',
  'sales-import-review.html': 'page_sale_import',
  'import-batches.html': 'page_import_batches',
  'import-batch-details.html': 'page_import_batches',
  'preorders.html': 'page_order_entry',
  'orders.html': 'page_order_review',
  'order-preview.html': 'page_order_review',
  'customer-entry.html': 'page_customer_entry',
  'reconciliation.html': 'page_reconciliation',
  'adjustments.html': 'page_adjustment_review',
};
export function allowed(member, key) {
  return (
    !!member?.is_active && (member.role !== 'assistant' || member.permissions?.[key] !== 'off')
  );
}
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
  'invoice-audit.html': 'invoice_quantity_review',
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
  const [name, query] = page.split('?');
  const returnPage = new URLSearchParams(query).get('return') === '1';
  const route =
    returnPage && ['sales.html', 'purchases.html'].includes(name) ? name + '?return=1' : name;
  const restriction = PAGE_RESTRICTIONS[route];
  if (restriction && !allowed(member, restriction)) return false;
  if (name === 'stock-sticker.html' && !allowed(member, 'action_export')) return false;
  page = name;
  if (page === 'account.html') return true;
  if (['users.html', 'operation-history.html'].includes(page)) return member.role === 'admin';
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
      'invoice-audit.html',
      'adjustments.html',
      'customers.html',
      'suppliers.html',
      'finance-invoices.html',
      'finance-customers.html',
      'purchases-report.html',
      'sales-report.html',
      'purchases.html',
      'purchases.html?return=1',
      'sales.html',
      'sales.html?return=1',
      'preorders.html',
      'customer-entry.html',
      'reconciliation.html',
      'import-batches.html',
      'item-groups.html',
      'color-names.html',
      'import-printed.html',
    ].find((p) => canAccessPage(member, p)) || 'account.html'
  );
}
