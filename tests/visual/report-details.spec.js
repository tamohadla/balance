import { test, expect } from '@playwright/test';
import { mockBackend } from '../browser/fixture.js';
import { materialRows } from './data.js';

// Opened group details in the sales report, so changes to the shared item
// display (cards and table rows) are compared too, not only closed lists.
const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

for (const viewport of [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
]) {
  test(`${viewport.name} sales report with an opened group`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.clock.setFixedTime(new Date('2026-12-01T10:00:00+02:00'));
    await mockBackend(page);
    await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) =>
      route.request().resourceType() === 'image'
        ? route.fulfill({ contentType: 'image/png', body: pixel })
        : route.abort(),
    );
    await page.addInitScript((materials) => {
      const group = {
        id: 'group-visual',
        sale_document: { number: '125B' },
        party_name: 'عميل اختبار',
        source: 'manual',
        created_at: '2026-11-28T11:00:00Z',
        created_by_name: 'موظف الاختبار',
      };
      const rows = materials.slice(0, 4).map((items, index) => ({
        id: 'move-' + index,
        items: { ...items, image_path: index % 2 ? null : 'visual-' + index },
        item_id: items.id,
        group_data: group,
        entry_group_id: group.id,
        move_date: '2026-11-2' + index,
        qty_main_out: 10.5 + index,
        qty_rolls_out: 2 + index,
        note: index ? null : 'ملاحظة',
      }));
      window.mockBalanceRpc = (name) => {
        if (name === 'archive_report_options')
          return Promise.resolve({
            data: { categories: materials, staff: [group], parties: [group] },
          });
        if (name !== 'archive_report_moves') return Promise.resolve({ data: null });
        const chain = { order: () => chain, range: () => Promise.resolve({ data: rows }) };
        return chain;
      };
    }, materialRows);
    await page.goto('/sales-report.html?from=2026-11-01&to=2026-12-01');
    await expect(page.locator('html')).not.toHaveAttribute('data-auth-pending');
    const toggle = page.locator('#reportResult [data-expand]').first();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator('#reportResult')).toHaveScreenshot(
      `${viewport.name}-sales-report-opened.png`,
    );
  });
}
