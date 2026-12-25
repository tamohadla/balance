import { expect, test } from '@playwright/test';
import { mockBackend } from './fixture.js';

const starter = { issue_date: '2026-12-10', quantity_review_state: 'approved' };
const baseRows = [
  {
    ...starter,
    id: 'aa0011bb-a',
    party_name: 'شركة النسيج',
    reference: 'إذن مخزن',
    status: 'pending',
  },
  {
    ...starter,
    id: 'bb0022aa-b',
    party_name: 'مصنع الهدى',
    accountant_number: '018A',
    status: 'approved',
    approved_at: '2026-12-10',
    total: 1940.75,
  },
  {
    ...starter,
    id: 'cc0033bb-c',
    party_name: 'مصنع الهدى',
    accountant_number: '019A',
    status: 'approved',
    approved_at: '2026-12-10',
    is_return: true,
    total: -125.5,
  },
  { ...starter, id: 'dd0044bb-d', party_name: 'مصنع القطن', status: 'priced', total: 411 },
];

test('financial invoice cards keep counts independent of state and match the existing table', async ({
  page,
}) => {
  await mockBackend(page);
  await page.setViewportSize({ width: 390, height: 850 });
  await page.addInitScript((baseRows) => {
    window.financeScopes = [];
    window.mockBalanceRpc = (name, args) => {
      if (name === 'finance_invoice_quick_view') return Promise.resolve({ data: [], error: null });
      if (name !== 'archive_finance_register') return { data: null };
      window.financeScopes.push(args.p_scope);
      const query = {
        select: () => query,
        order: () => query,
        range: () => ({
          data: args.p_scope === 'archived' ? [baseRows[1]] : baseRows,
          error: window.financeOffline ? { code: 'offline' } : null,
        }),
      };
      return query;
    };
  }, baseRows);
  await page.goto('/finance-invoices.html');
  const list = page.locator('#finance-results');
  const counts = page.locator('[data-invoice-status] strong');
  const cards = list.locator('[data-card-invoice]');
  await expect(counts).toHaveText(['4', '1', '1', '2']);
  await expect(cards).toHaveCount(4);
  await expect(cards.filter({ hasText: 'لم يتم التسعير بعد' })).toHaveCount(1);
  await expect(cards.filter({ hasText: 'مرتجع' })).toHaveAttribute('data-return', 'true');
  await expect(cards.filter({ hasText: 'مرتجع' })).toContainText('-125.50 ج.م');
  await page.locator('[data-invoice-status=approved]').click();
  await expect(page.locator('[name=status]')).toHaveValue('approved');
  await expect(counts).toHaveText(['4', '1', '1', '2']);
  await expect(cards).toHaveCount(2);
  const amounts = await cards.locator('.invoice-card-footer strong').allTextContents();
  await page.locator('[data-invoice-view=table]').click();
  await expect(list.locator('tbody tr')).toHaveCount(2);
  await expect(list.locator('tbody tr td:nth-child(7)')).toHaveText(amounts);
  expect(await page.evaluate(() => window.financeScopes)).toEqual(['active']);

  await page.locator('[data-invoice-status=""]').click();
  for (const [search, result] of [
    ['إذن مخزن', '1'],
    ['#AA0011BB', '1'],
    ['018A', '1'],
    ['مصنع الهدى', '2'],
  ]) {
    await page.getByRole('searchbox').fill(search);
    await expect(page.locator('#invoice-result-count')).toHaveText(result + ' فاتورة');
  }
  await page.locator('[data-filter-panel]').click();
  await page.locator('#financeArchiveScope').selectOption('archived');
  await expect(counts).toHaveText(['1', '0', '0', '1']);
  await expect(page.getByRole('searchbox')).toHaveValue('مصنع الهدى');
  await page.getByRole('searchbox').fill('لا يوجد');
  await expect(list).toContainText('لا توجد فواتير مطابقة');
  await page.evaluate(() => {
    window.financeOffline = true;
  });
  await page.locator('#financeArchiveScope').selectOption('all');
  await expect(counts).toHaveText(['—', '—', '—', '—']);
  await expect(page.locator('#finance-status')).toHaveClass(/error/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.reload();
  await expect(page.locator('[data-invoice-view=table]')).toHaveAttribute('aria-pressed', 'true');
});

test('invoice list count includes rows beyond the current batch', async ({ page }) => {
  const rows = Array.from({ length: 35 }, (_, index) => ({
    ...baseRows[0],
    id: 'invoice-' + index,
  }));
  await mockBackend(page, { tableRows: { finance_sales_register: rows } });
  await page.goto('/finance-invoices.html');
  await page.locator('[data-invoice-view=table]').click();
  await expect(page.locator('#invoice-result-count')).toHaveText('35 فاتورة');
  await expect(page.locator('#finance-results tbody tr')).toHaveCount(30);
  await page.locator('#finance-more').click();
  await expect(page.locator('#finance-results tbody tr')).toHaveCount(35);
});

// Newest first, as listed; the register returns them oldest first.
const attentionRows = [
  {
    ...starter,
    id: 'f1',
    party_id: 'p1',
    party_name: 'أحمد حلمي',
    status: 'priced',
    priced_total: 900,
    quantity_review_state: 'pending',
  },
  {
    ...starter,
    id: 'f2',
    party_id: 'p1',
    party_name: 'أحمد حلمي',
    status: 'pending',
    accountant_number: '283B',
    quantity_review_state: 'correction',
    issue_date: '2026-11-20',
  },
  {
    ...starter,
    id: 'f3',
    party_id: 'p2',
    party_name: 'عمرو لطفي',
    status: 'priced',
    priced_total: 5000,
    issue_date: '2026-11-10',
  },
  {
    ...starter,
    id: 'f4',
    party_id: 'p2',
    party_name: 'عمرو لطفي',
    status: 'approved',
    approved_at: '2026-12-01',
    needs_reprice: true,
    accountant_number: '282B',
    total: 100,
    issue_date: '2026-11-01',
  },
];

test('shortcuts find unreviewed and unnumbered invoices and filters survive a reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await mockBackend(page, { tableRows: { finance_sales_register: attentionRows.toReversed() } });
  await page.goto('/finance-invoices.html?status=priced');
  const counts = page.locator('[data-invoice-status] strong');
  const found = page.locator('#invoice-result-count');
  const cards = page.locator('[data-card-invoice]');
  const open = page.getByRole('button', { name: /^كميات غير معتمدة/ });
  const unnumbered = page.getByRole('button', { name: /^بلا رقم/ });
  const clear = page.getByRole('button', { name: 'مسح الفلاتر' });
  // The link from another page opens its state, and the groups add up.
  await expect(found).toHaveText('2 فاتورة');
  await expect(counts).toHaveText(['4', '2', '2', '0']);
  await clear.click();
  await expect(found).toHaveText('4 فاتورة');
  await expect(clear).toBeHidden();

  await expect(open).toContainText('2');
  await open.click();
  await expect(found).toHaveText('2 فاتورة');
  await expect(cards.filter({ hasText: 'بانتظار تدقيق الكميات' })).toHaveCount(1);
  await expect(unnumbered).toContainText('1');
  await unnumbered.click();
  await expect(cards).toHaveCount(1);
  await expect(cards).toHaveAttribute('data-card-invoice', 'f1');
  await expect(counts).toHaveText(['1', '0', '1', '0']);

  await page.reload();
  await expect(open).toHaveAttribute('aria-pressed', 'true');
  await expect(unnumbered).toHaveAttribute('aria-pressed', 'true');
  await expect(cards).toHaveCount(1);
  await clear.click();

  // Hamza forms do not matter.
  await page.getByRole('searchbox').fill('احمد');
  await expect(found).toHaveText('2 فاتورة');
  await clear.click();

  const panel = page.getByRole('button', { name: /^فلاتر/ });
  await panel.click();
  await page.getByLabel('الزبون').selectOption({ label: 'عمرو لطفي' });
  await page.getByLabel('الترتيب').selectOption('oldest');
  await expect(cards.first()).toHaveAttribute('data-card-invoice', 'f4');
  await expect(panel).toHaveText(/فلاتر\s*2/);
  await page.getByLabel('من تاريخ').fill('2026-11-05');
  await expect(cards).toHaveCount(1);
  await page.getByLabel('إلى تاريخ').fill('2026-11-01');
  await expect(page.locator('#invoice-period-error')).toBeVisible();
  await page.getByLabel('إلى تاريخ').fill('2026-11-15');
  await page.reload();
  await expect(panel).toHaveText(/فلاتر\s*3/);
  await expect(cards).toHaveCount(1);
  await expect(cards).toHaveAttribute('data-card-invoice', 'f3');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
