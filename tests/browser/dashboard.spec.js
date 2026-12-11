import { test, expect } from '@playwright/test';
import { mockBackend } from './fixture.js';

test('dashboard renders daily movements, switches units, and links the selected period', async ({
  page,
}) => {
  await mockBackend(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.addInitScript(() => {
    globalThis.mockBalanceRpc = (name, args) => {
      if (name === 'dashboard_daily_movements') {
        return {
          data: [{ day: args.p_to, rolls: args.p_kind === 'sale' ? -3 : 10, kg: 42, m: 0 }],
        };
      }
      if (name === 'quantity_review_archive_list') return { data: { pending: 5, correction: 2 } };
      const failure = { error: { message: 'Unavailable' } };
      return { select: () => ({ or: async () => failure }) };
    };
  });
  await page.goto('/index.html');
  await expect(page.locator('.dashboard-panel:visible h2')).toHaveCount(5);
  await expect(page.locator('#stockOverview strong')).toHaveText(['1', '10']);
  await expect(page.locator('#movementOverview strong')).toHaveText(['-3', '10']);
  await expect(page.locator('#accountingOverview strong')).toHaveText(['5', '—']);
  await expect(page.locator('#alerts a')).toHaveAttribute(
    'href',
    'invoice-audit.html?state=correction',
  );
  await expect(page.locator('#chart button')).toHaveCount(7);
  await page.getByRole('button', { name: 'الكيلوغرام', exact: true }).click();
  await expect(page.locator('#movementOverview strong')).toHaveText(['42', '42']);
  await page.getByRole('button', { name: 'آخر 30 يومًا', exact: true }).click();
  await expect(page.locator('#chart button')).toHaveCount(30);
  await page.locator('#chart button').last().click();
  await expect(page.locator('#dayDetail')).toContainText('42 كغ');
  await page.getByRole('button', { name: 'اليوم', exact: true }).click();
  await expect(page.locator('#chart button')).toHaveCount(1);
  const href = await page.locator('#movementOverview a').first().getAttribute('href');
  const filters = new URL(href, page.url()).searchParams;
  expect(filters.get('from')).toBe(filters.get('to'));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByRole('navigation', { name: 'إجراءات سريعة' })).toHaveCount(0);
});

test('dashboard omits restricted sections and shows an empty state for permitted alerts', async ({
  page,
}) => {
  await mockBackend(page, {
    role: 'assistant',
    permissions: { page_model: 'manage', page_dashboard: 'read', page_inventory: 'read' },
  });
  await page.goto('/index.html');
  await expect(page.locator('#stockOverview strong')).toHaveText(['1', '10']);
  await expect(page.locator('#movement')).toBeHidden();
  await expect(page.locator('#accounting')).toBeHidden();
  await expect(page.locator('#orders')).toBeHidden();
  await expect(page.locator('#alerts')).toHaveText('لا توجد تنبيهات.');
});

test('dashboard shows every nonzero stock alert without expanding a menu', async ({ page }) => {
  await mockBackend(page, {
    role: 'assistant',
    permissions: { page_model: 'manage', page_dashboard: 'read', page_inventory: 'read' },
    materialRows: [
      { id: 'negative', is_active: true, balance_rolls: -1, balance_main: -2 },
      { id: 'zero', is_active: true, balance_rolls: 0, balance_main: 0 },
      { id: 'low', is_active: true, balance_rolls: 4, balance_main: 5 },
    ],
  });
  await page.goto('/index.html');
  const alerts = page.locator('#alerts');
  await expect(alerts.getByRole('link')).toHaveCount(3);
  await expect(alerts.getByRole('link', { name: /نفاد الأثواب/ })).toBeVisible();
  await expect(alerts.getByRole('link', { name: /الرصيد المنخفض/ })).toBeVisible();
  await expect(alerts.locator('summary')).toHaveCount(0);
});
