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
  const cards = list.locator('[data-invoice]');
  await expect(counts).toHaveText(['٤', '١', '٢']);
  await expect(cards).toHaveCount(4);
  await expect(cards.filter({ hasText: 'لم يتم التسعير بعد' })).toHaveCount(1);
  await expect(cards.filter({ hasText: 'مرتجع' })).toHaveAttribute('data-return', 'true');
  await expect(cards.filter({ hasText: 'مرتجع' })).toContainText(
    new Intl.NumberFormat('ar-EG', { minimumFractionDigits: 2 }).format(-125.5),
  );
  await page.locator('[data-invoice-status=approved]').click();
  await expect(page.locator('[name=status]')).toHaveValue('approved');
  await expect(counts).toHaveText(['٤', '١', '٢']);
  await expect(cards).toHaveCount(2);
  const amounts = await cards.locator('.invoice-card-footer strong').allTextContents();
  await page.locator('[data-invoice-view=table]').click();
  await expect(list.locator('tbody tr')).toHaveCount(2);
  await expect(list.locator('tbody tr td:nth-child(6)')).toHaveText(amounts);
  expect(await page.evaluate(() => window.financeScopes)).toEqual(['active']);

  await page.locator('[name=status]').selectOption('');
  for (const [search, result] of [
    ['إذن مخزن', '١'],
    ['#AA0011BB', '١'],
    ['018A', '١'],
    ['مصنع الهدى', '٢'],
  ]) {
    await page.getByRole('searchbox').fill(search);
    await expect(page.locator('#invoice-result-count')).toHaveText(result + ' فاتورة');
  }
  await page.locator('#financeArchiveScope').selectOption('archived');
  await expect(counts).toHaveText(['١', '٠', '١']);
  await expect(page.getByRole('searchbox')).toHaveValue('مصنع الهدى');
  await page.getByRole('searchbox').fill('لا يوجد');
  await expect(list).toContainText('لا توجد فواتير مطابقة');
  await page.evaluate(() => {
    window.financeOffline = true;
  });
  await page.locator('#financeArchiveScope').selectOption('all');
  await expect(counts).toHaveText(['—', '—', '—']);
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
  await expect(page.locator('#invoice-result-count')).toHaveText('٣٥ فاتورة');
  await expect(page.locator('#finance-results tbody tr')).toHaveCount(30);
  await page.locator('#finance-more').click();
  await expect(page.locator('#finance-results tbody tr')).toHaveCount(35);
});
