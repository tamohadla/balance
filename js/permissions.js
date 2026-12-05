import { PAGE_OPTIONS, SENSITIVE_ACTIONS, pageOption } from './page-catalog.js';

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
export const explicitPages = (member) =>
  member?.role === 'assistant' && member.permissions?.page_model === 'manage';

export function allowed(member, key) {
  if (explicitPages(member) && key.startsWith('action_'))
    return !!member.is_active && member.permissions[key] === 'manage';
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
  if (explicitPages(member)) return canManagePage(member, 'preorders.html');
  return canManage(member, 'orders') || (member?.is_active && member.role === 'viewer');
}
function legacyCanAccessPage(member, page) {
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
export function canAccessPage(member, page) {
  if (!explicitPages(member)) return legacyCanAccessPage(member, page);
  if (!member.is_active) return false;
  const name = page.split('?')[0];
  if (name === 'account.html') return true;
  const option = pageOption(page);
  if (!option) return false;
  if (name === 'stock-sticker.html' && !allowed(member, 'action_export')) return false;
  return ['read', 'manage'].includes(member.permissions[option[2]]);
}

export function canManagePage(member, page) {
  if (!member?.is_active) return false;
  if (explicitPages(member)) return member.permissions[pageOption(page)?.[2]] === 'manage';
  if (!legacyCanAccessPage(member, page)) return false;
  if (member.role === 'admin') return true;
  const name = page.split('?')[0];
  if (name === 'preorders.html') return canCreateOrder(member);
  if (name === 'customer-entry.html') return canManage(member, 'sales') || canCreateOrder(member);
  if (name === 'import-batches.html' || name === 'import-batch-details.html')
    return canManage(member, 'sales') || canManage(member, 'purchases');
  return canManage(member, PAGE_SECTIONS[name]);
}

export function pageEditorValues(permissions = {}) {
  if (permissions.page_model === 'manage') return permissions;
  const member = { role: 'assistant', is_active: true, permissions };
  const values = {};
  for (const [href, , key] of PAGE_OPTIONS)
    values[key] = canManagePage(member, href)
      ? 'manage'
      : canAccessPage(member, href)
        ? 'read'
        : 'off';
  for (const [key] of SENSITIVE_ACTIONS) {
    let enabled;
    if (key === 'action_quantity_approve') enabled = canManage(member, 'invoice_quantity_review');
    else if (key === 'finance_approval' || key === 'customer_approval')
      enabled = canManage(member, key);
    else if (key === 'action_order_execute')
      enabled = canManage(member, 'orders') && canManage(member, 'sales') && allowed(member, key);
    else if (key === 'action_export')
      enabled = PAGE_OPTIONS.some(([href]) => canAccessPage(member, href)) && allowed(member, key);
    else
      enabled =
        (canManage(member, 'sales') || canManage(member, 'purchases')) && allowed(member, key);
    values[key] = enabled ? 'manage' : 'off';
  }
  return values;
}

export function encodePagePermissions(values) {
  const result = { page_model: 'manage' };
  for (const [, , key, section, , readOnly] of PAGE_OPTIONS) {
    const value = ['read', 'manage'].includes(values[key]) ? values[key] : 'off';
    result[key] = value;
    if (section && value !== 'off') {
      const grant = readOnly ? 'read' : value;
      if (result[section] !== 'manage') result[section] = grant;
    }
  }
  for (const [key] of SENSITIVE_ACTIONS) {
    const enabled = values[key] === 'manage';
    if (key === 'finance_approval' || key === 'customer_approval') {
      if (enabled) result[key] = 'manage';
    } else result[key] = enabled ? 'manage' : 'off';
  }
  return result;
}

export function homePage(member) {
  if (explicitPages(member))
    return PAGE_OPTIONS.find(([href]) => canAccessPage(member, href))?.[0] || 'account.html';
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
