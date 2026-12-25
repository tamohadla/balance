import { expect, test } from '@playwright/test';
import { item, mockBackend } from './fixture.js';

const day = '2026-12-10';
const base = { issue_date: day, quantity_review_state: 'approved', revision: 1 };
const line = (id, extra = {}) => ({
  id,
  item_id: item.id,
  move_date: day,
  quantity: 10.5,
  rolls: 2,
  unit: 'kg',
  material: 'قطن رسمة 17001',
  color_code: '101',
  color_name: 'أبيض',
  image_path: 'fabric-' + id,
  main_category: 'أقمشة',
  sub_category: 'قطن',
  price: null,
  amount: null,
  ...extra,
});
const metre = (id, extra) =>
  line(id, {
    unit: 'm',
    quantity: 20,
    rolls: 1,
    material: 'لينن',
    sub_category: 'لينن',
    ...extra,
  });

// Register rows (the list) and their quick view rows (the batch RPC).
const invoices = [
  {
    row: {
      ...base,
      id: 'a1000000-0000-4000-8000-000000000001',
      party_name: 'مصنع الهدى',
      accountant_number: '018A',
      status: 'approved',
      approved_at: day,
      total: 418.5,
    },
    view: {
      approved: true,
      draft: 'none',
      total: 418.5,
      discount: 2,
      adjustments: [
        { name: 'شبلونة', kind: 'charge', amount: 15, note: 'رسمة 17001' },
        { name: 'خصم مواسير', kind: 'discount', amount: 5, note: null },
      ],
      lines: [line('l1', { price: 20, amount: 210 }), metre('l2', { price: 10, amount: 200 })],
    },
  },
  {
    row: {
      ...base,
      id: 'b2000000-0000-4000-8000-000000000002',
      party_name: 'شركة النسيج',
      status: 'priced',
      total: 410,
      priced_total: 410,
      line_count: 2,
      priced_lines: 2,
    },
    view: {
      approved: false,
      draft: 'current',
      total: 410,
      discount: 0,
      adjustments: [],
      lines: [line('l3', { price: 20, amount: 210 }), metre('l4', { price: 10, amount: 200 })],
    },
  },
  {
    row: {
      ...base,
      id: 'c3000000-0000-4000-8000-000000000003',
      party_name: 'مصنع القطن',
      status: 'pending',
      priced_total: 210,
      line_count: 2,
      priced_lines: 1,
    },
    view: {
      approved: false,
      draft: 'current',
      total: null,
      discount: 0,
      adjustments: [],
      lines: [line('l5', { price: 20, amount: 210 }), metre('l6')],
    },
  },
  {
    row: { ...base, id: 'd4000000-0000-4000-8000-000000000004', party_name: 'عميل جديد' },
    view: { approved: false, draft: 'none', adjustments: [], lines: [line('l7'), metre('l8')] },
  },
  {
    row: { ...base, id: 'e5000000-0000-4000-8000-000000000005', party_name: 'عميل تغيّر مصدره' },
    view: { approved: false, draft: 'stale', adjustments: [], lines: [line('l9')] },
  },
  ...Array.from({ length: 30 }, (_, index) => ({
    row: {
      ...base,
      id: `f6000000-0000-4000-8000-0000000000${String(index + 10).padStart(2, '0')}`,
      party_name: 'عميل ' + (index + 1),
      issue_date: '2026-12-01',
    },
    view: { approved: false, draft: 'none', adjustments: [], lines: [line('x' + index)] },
  })),
];

async function prepare(page, viewport) {
  await page.setViewportSize(viewport);
  await mockBackend(page);
  await page.route(/^https:\/\/example\.invalid\/.*fabric/, (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="224" height="224"><rect width="224" height="224" fill="#9cc9c4"/></svg>',
    }),
  );
  await page.addInitScript((invoices) => {
    window.rpcCalls = [];
    const views = new Map(invoices.map(({ row, view }) => [row.id, { id: row.id, ...view }]));
    window.mockBalanceRpc = (name, args) => {
      window.rpcCalls.push({ name, ids: args?.p_ids });
      if (name === 'finance_invoice_quick_view')
        return Promise.resolve({ data: args.p_ids.map((id) => views.get(id)), error: null });
      if (name !== 'archive_finance_register') return Promise.resolve({ data: null });
      const query = {
        select: () => query,
        order: () => query,
        range: () => ({ data: invoices.map(({ row }) => row).reverse(), error: null }),
      };
      return query;
    };
  }, invoices);
  await page.goto('/finance-invoices.html');
}

const quickCalls = (page) =>
  page.evaluate(() => window.rpcCalls.filter((call) => call.name === 'finance_invoice_quick_view'));

test('cards open one invoice at a time from the batch already in memory', async ({ page }) => {
  await prepare(page, { width: 390, height: 844 });
  const cards = page.locator('#finance-results [data-card-invoice]');
  await expect(cards).toHaveCount(30);
  // Closed by default, with no detail markup.
  await expect(page.locator('.report-card-details:not([hidden])')).toHaveCount(0);
  await expect.poll(async () => (await quickCalls(page)).length).toBe(1);
  expect((await quickCalls(page))[0].ids).toHaveLength(30);

  const approved = cards.filter({ hasText: '018A' });
  await approved.locator('.report-card-toggle').click();
  const opened = approved.locator('.report-card-details');
  await expect(opened).toBeVisible();
  await expect(opened).toContainText('معتمدة ماليًا');
  await expect(opened.locator('.report-card-detail-line')).toHaveCount(2);
  await expect(opened.locator('.report-card-detail-line img').first()).toHaveAttribute(
    'loading',
    'lazy',
  );
  await expect(opened).toContainText('رقم الرسمة 17001');
  await expect(opened).toContainText('سعر الوحدة 20.00 ج.م');
  await expect(opened).toContainText('رسمة 17001');
  await expect(opened.locator('.finance-adjustment-list li')).toHaveText([
    /قيمة البضاعة\s*410\.00 ج\.م/,
    /شبلونة.*\+ 15\.00 ج\.م/,
    /خصم مواسير\s*− 5\.00 ج\.م/,
    /خصم الفاتورة\s*− 2\.00 ج\.م/,
    /صافي الفاتورة المعتمد\s*418\.50 ج\.م/,
  ]);
  // Kilograms and metres are totalled apart.
  await expect(opened.locator('.report-card-measures dt')).toHaveText(['بند', 'توب', 'كغ', 'متر']);
  await expect(opened.locator('.report-card-measures dd')).toHaveText(['2', '3', '10.5', '20']);
  await page.screenshot({ path: 'test-results/quick-view-mobile-card.png', fullPage: false });

  const partial = cards.filter({ hasText: 'مصنع القطن' });
  await partial.locator('.report-card-toggle').click();
  await expect(opened).toBeHidden();
  await expect(page.locator('.report-card-details:not([hidden])')).toHaveCount(1);
  const partialView = partial.locator('.report-card-details');
  await expect(partialView).toContainText('مسودة تسعير جزئية');
  await expect(partialView).toContainText('1 من 2 بنود بلا سعر');
  await expect(partialView.locator('.finance-missing-price')).toHaveCount(1);
  await expect(partialView).toContainText('صافي جزئي للبنود المسعّرة فقط');

  const unpriced = cards.filter({ hasText: 'عميل جديد' });
  await unpriced.locator('.report-card-toggle').click();
  await expect(unpriced).toContainText('لم تُسعّر بعد');
  await expect(unpriced.locator('.finance-quick-price, .finance-adjustment-list')).toHaveCount(0);

  const stale = cards.filter({ hasText: 'عميل تغيّر مصدره' });
  await stale.locator('.report-card-toggle').click();
  await expect(stale).toContainText('تغيّرت بيانات الجرد بعد حفظ المسودة');
  await expect(stale.locator('.finance-quick-price')).toHaveCount(0);

  await stale.locator('.report-card-toggle').click();
  await expect(page.locator('.report-card-details:not([hidden])')).toHaveCount(0);
  // Opening and closing never read the invoice again.
  expect(await quickCalls(page)).toHaveLength(1);

  await page.locator('#finance-more').click();
  await expect(cards).toHaveCount(35);
  await expect.poll(async () => (await quickCalls(page)).length).toBe(2);
  expect((await quickCalls(page))[1].ids).toHaveLength(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('table rows open the same quick view in a full-width row', async ({ page }) => {
  await prepare(page, { width: 1440, height: 900 });
  await expect(page.locator('[data-invoice-view=table]')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await quickCalls(page)).length).toBe(1);
  const rows = page.locator('.finance-invoice-row');
  await rows.filter({ hasText: '018A' }).locator('[data-toggle-invoice]').click();
  const detail = page.locator('.finance-detail-row');
  await expect(detail).toHaveCount(1);
  await expect(detail.locator('.mini-table thead th')).toHaveText([
    'الصنف واللون',
    'الأتواب',
    'الكمية',
    'سعر الوحدة',
    'قيمة البند',
  ]);
  await expect(detail.locator('.mini-table tbody tr')).toHaveCount(2);
  await expect(detail.locator('.item-thumb').first()).toHaveAttribute('loading', 'lazy');
  await page.screenshot({ path: 'test-results/quick-view-desktop-table.png', fullPage: false });

  // A row click opens another invoice and closes the previous one.
  await rows.filter({ hasText: 'شركة النسيج' }).locator('td').nth(1).click();
  await expect(detail).toHaveCount(1);
  await expect(detail).toContainText('مسودة تسعير — غير معتمدة');
  await expect(detail).toContainText('صافي المسودة (غير معتمد)');
  await expect(rows.filter({ hasText: '018A' }).locator('[data-toggle-invoice]')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  expect(await quickCalls(page)).toHaveLength(1);
  // Filtering keeps working on the whole list, not only the loaded page.
  await page.getByRole('searchbox').fill('عميل 30');
  await expect(page.locator('#invoice-result-count')).toHaveText('1 فاتورة');
  await expect.poll(async () => (await quickCalls(page)).length).toBe(2);
});
