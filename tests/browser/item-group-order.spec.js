import { test, expect } from '@playwright/test';
import { mockBackend, item } from './fixture.js';

const rows = [
  { ...item, id: 'a1', main_category: 'صيفي محلي', sub_category: 'قطن' },
  { ...item, id: 'a2', main_category: 'صيفي محلي', sub_category: 'بوليستر' },
  { ...item, id: 'b1', main_category: 'مستورد صيفي', sub_category: 'حرير' },
  { ...item, id: 'c1', main_category: 'شتوي محلي', sub_category: 'صوف' },
];
const order = [
  { level: 'main', main_category: 'صيفي محلي', sub_category: '', position: 1 },
  { level: 'main', main_category: 'مستورد صيفي', sub_category: '', position: 2 },
  { level: 'main', main_category: 'شتوي محلي', sub_category: '', position: 3 },
  { level: 'sub', main_category: 'صيفي محلي', sub_category: 'قطن', position: 1 },
  { level: 'sub', main_category: 'صيفي محلي', sub_category: 'بوليستر', position: 2 },
];

test('item groups follow the stored order and can be moved up and down', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockBackend(page, { materialRows: rows, tableRows: { item_group_order: order } });
  await page.addInitScript(() => {
    globalThis.reorderCalls = [];
    globalThis.mockBalanceRpc = async (name, args) => {
      globalThis.reorderCalls.push({ name, args });
      return { data: null, error: null };
    };
  });
  await page.goto('/item-groups.html');
  const mains = page.locator('.main-group h2');
  await expect(mains).toHaveCount(3);
  await expect(mains.nth(0)).toContainText('صيفي محلي');
  await expect(mains.nth(1)).toContainText('مستورد صيفي');
  await expect(mains.nth(2)).toContainText('شتوي محلي');
  const first = page.locator('.main-group').first();
  await expect(first.locator('.sub-group strong')).toHaveText(['قطن', 'بوليستر']);
  await expect(first.locator('header [title="نقل للأعلى"]')).toBeDisabled();

  await page.locator('.main-group').nth(2).locator('header [title="نقل للأعلى"]').click();
  await expect(page.locator('#groupsMsg')).toContainText('تم حفظ الترتيب');
  await first.locator('.sub-group').first().locator('[title="نقل للأسفل"]').click();
  await expect
    .poll(() => page.evaluate(() => globalThis.reorderCalls))
    .toEqual([
      {
        name: 'reorder_item_groups',
        args: { p_main: null, p_names: ['صيفي محلي', 'شتوي محلي', 'مستورد صيفي'] },
      },
      {
        name: 'reorder_item_groups',
        args: { p_main: 'صيفي محلي', p_names: ['بوليستر', 'قطن'] },
      },
    ]);
  expect(errors).toEqual([]);
});
