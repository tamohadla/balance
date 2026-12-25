// One source for navigation and the account editor. A false nav flag is a subpage.
export const PAGE_GROUPS = [
  ['الإدارة', 'group', [['archive.html', 'إدارة الأرشيف', null, null, true, false]]],
  [
    'الرئيسية',
    'main',
    [['index.html', 'الرئيسية', 'page_dashboard', 'dashboard', true, false, '⌂']],
  ],
  [
    'التقارير',
    'reports',
    [
      ['sales-report.html', 'تقارير المبيعات', 'page_sale_report', 'sales', false, true],
      [
        'purchases-report.html',
        'تقارير المشتريات',
        'page_purchase_report',
        'purchases',
        false,
        true,
      ],
    ],
  ],
  [
    'المواد',
    'main',
    [
      ['items.html', 'المواد', 'page_materials', 'items', true, false, '▦'],
      ['item-groups.html', 'إدارة مجموعات المواد', 'page_item_groups', 'items', false, false],
    ],
  ],
  [
    'المخزون',
    'main',
    [
      ['inventory.html', 'المخزون', 'page_inventory', 'inventory', true, false, '▤'],
      ['stock-sticker.html', 'طباعة ستيكر المخزون', 'page_stock_sticker', 'inventory', false, true],
    ],
  ],
  [
    'المشتريات',
    'group',
    [
      ['purchases.html', 'إدخال مشتريات', 'page_purchase_entry', 'purchases', true, false],
      [
        'purchases.html?return=1',
        'إدخال مرتجع مشتريات',
        'page_purchase_return',
        'purchases',
        true,
        false,
      ],
      ['purchases-review.html', 'سجل المشتريات', 'page_purchase_review', 'purchases', true, false],
    ],
  ],
  [
    'المبيعات',
    'group',
    [
      ['sales.html', 'إدخال مبيعات', 'page_sale_entry', 'sales', true, false],
      ['sales.html?return=1', 'إدخال مرتجع مبيعات', 'page_sale_return', 'sales', true, false],
      ['sales-review.html', 'سجل المبيعات', 'page_sale_review', 'sales', true, false],
    ],
  ],
  [
    'الحسابات',
    'group',
    [
      // Also the order of the section tabs. Rows without a permission key follow the other
      // finance pages, so they have no permission of their own.
      ['finance-home.html', 'ملخص الحسابات', null, 'finance_shared', true, true],
      [
        'invoice-audit.html',
        'تدقيق الفواتير',
        'page_audit',
        'invoice_quantity_review',
        true,
        false,
      ],
      [
        'finance-invoices.html',
        'الفواتير المالية',
        'page_finance_invoices',
        'finance_invoices',
        true,
        false,
      ],
      [
        'finance-customers.html',
        'حسابات العملاء',
        'page_finance_customers',
        'finance_customers',
        true,
        true,
      ],
      ['finance-journal.html', 'اليومية', null, 'finance_shared', true, true],
      ['finance-accounts.html', 'دليل الحسابات', null, 'finance_shared', true, true],
      ['finance-cheques.html', 'الشيكات', null, 'finance_shared', true, true],
    ],
  ],
  [
    'الطلبات',
    'group',
    [
      ['preorders.html', 'إنشاء طلب', 'page_order_entry', 'orders', true, false],
      ['orders.html', 'متابعة الطلبات', 'page_order_review', 'orders', true, false],
    ],
  ],
  [
    'العملاء والموردون',
    'group',
    [
      ['customer-entry.html', 'إدخال العملاء', 'page_customer_entry', null, true, false],
      ['customers.html', 'إدارة العملاء', 'page_customers', 'customers', true, false],
      ['suppliers.html', 'الموردون', 'page_suppliers', 'suppliers', true, false],
    ],
  ],
  [
    'التسويات',
    'group',
    [
      ['reconciliation.html', 'التسوية الشهرية', 'page_reconciliation', 'adjustments', true, false],
      ['adjustments.html', 'سجل التسويات', 'page_adjustment_review', 'adjustments', true, true],
    ],
  ],
  [
    'أدوات واستيراد',
    'group',
    [
      ['operation-history.html', 'سجل العمليات', null, null, true, true],
      [
        'import-batches.html',
        'استيراد المشتريات والمبيعات',
        'page_import_batches',
        null,
        true,
        true,
      ],
      [
        'purchases-import-review.html',
        'استيراد المشتريات',
        'page_purchase_import',
        'purchases',
        false,
        false,
      ],
      ['sales-import-review.html', 'استيراد المبيعات', 'page_sale_import', 'sales', false, false],
      ['color-names.html', 'أسماء الألوان', 'page_color_names', 'items', true, false],
    ],
  ],
];
export const PAGE_OPTIONS = PAGE_GROUPS.flatMap(([, , pages]) => pages).filter((page) => page[2]);
export const SENSITIVE_ACTIONS = [
  ['action_quantity_approve', 'اعتماد كميات الفواتير'],
  ['finance_approval', 'الاعتماد المالي للفواتير'],
  ['customer_approval', 'اعتماد طلبات إضافة العملاء'],
  ['action_invoice_edit', 'تعديل الفواتير السابقة'],
  ['action_invoice_delete', 'حذف الفواتير السابقة'],
  ['action_order_execute', 'تنفيذ الطلبات وتحويلها إلى مبيعات'],
  ['action_export', 'الطباعة والتصدير'],
];
const aliases = {
  'image-preview.html': 'items.html',
  'purchases-report-preview.html': 'purchases-report.html',
  'purchases-report-test.html': 'purchases-report.html',
  'sales-report-preview.html': 'sales-report.html',
  'sales-report-test.html': 'sales-report.html',
  'order-preview.html': 'orders.html',
  'import-batch-details.html': 'import-batches.html',
};
export function pageOption(page) {
  const [name, query] = page.split('?');
  const route =
    new URLSearchParams(query).get('return') === '1' &&
    ['sales.html', 'purchases.html'].includes(name)
      ? name + '?return=1'
      : aliases[name] || name;
  return PAGE_OPTIONS.find(([href]) => href === route);
}
