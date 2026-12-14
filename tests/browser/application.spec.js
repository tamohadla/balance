import { test, expect } from '@playwright/test';
import { mockBackend } from './fixture.js';

for (const width of [390, 1440]) {
  test(`login is usable at ${width}px and protects direct page access`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockBackend(page, { signedIn: false });
    await page.goto('/inventory.html');
    await expect(page).toHaveURL(/login\.html/);
    await expect(page.locator('#loginForm')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}
for (const name of [
  'index',
  'inventory',
  'items',
  'orders',
  'preorders',
  'purchases',
  'sales',
  'purchases-review',
  'sales-review',
  'reconciliation',
  'adjustments',
  'item-groups',
  'color-names',
  'import-batches',
  'operation-history',
  'account',
  'users',
]) {
  test(`${name} initializes without JavaScript errors`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await mockBackend(page);
    await page.goto(`/${name}.html`);
    await expect(page.locator('html')).not.toHaveAttribute('data-auth-pending');
    await expect(page.locator('.site-header')).toBeVisible();
    await expect(page.locator('body')).not.toHaveText('');
    if (name === 'items') await expect(page.locator('#itemsTbody tr')).toHaveCount(1);
    if (name === 'inventory') await expect(page.locator('#tbody tr')).toHaveCount(1);
    if (name === 'preorders')
      await expect(page.locator('#productGrid .product-card')).toHaveCount(1);
    expect(errors).toEqual([]);
  });
}
test('import preview treats file contents as text and never executes markup', async ({ page }) => {
  await mockBackend(page);
  await page.goto('/items.html');
  await page.locator('#btnBulk').click();
  await page
    .locator('#bulkText')
    .fill('group|sub|name|code|color|kg|<img src=x onerror="window.__importExecuted=true">');
  await page.locator('#bulkPreview').click();
  await expect(page.locator('#bulkTbody')).toContainText('<img src=x');
  await expect(page.locator('#bulkTbody img')).toHaveCount(0);
  expect(await page.evaluate(() => window.__importExecuted)).toBeUndefined();
});
test('Excel pages fetch the reviewed local library only when it is needed', async ({ page }) => {
  await mockBackend(page);
  const vendor = [];
  page.on('request', (request) => {
    if (request.url().includes('/vendor/xlsx-')) vendor.push(request.url());
  });
  for (const name of [
    'items',
    'purchases',
    'sales',
    'purchases-import-review',
    'sales-import-review',
    'customers',
    'suppliers',
  ]) {
    await page.goto(`/${name}.html`);
    await page.waitForLoadState('networkidle');
    expect(vendor, name).toEqual([]);
    const roundTrip = await page.evaluate(async () => {
      const { loadXlsx } = await import('./js/ui/xlsx-loader.js');
      const XLSX = await loadXlsx();
      const sheet = XLSX.utils.aoa_to_sheet([
        ['اسم', 'عدد'],
        ['اختبار', 0],
      ]);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, sheet, 'Sheet1');
      const bytes = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
      const read = XLSX.read(bytes, { type: 'array' });
      return [XLSX.version, XLSX.utils.sheet_to_json(read.Sheets.Sheet1, { header: 1 })];
    });
    expect(roundTrip).toEqual([
      '0.20.3',
      [
        ['اسم', 'عدد'],
        ['اختبار', 0],
      ],
    ]);
    expect(vendor, name).toHaveLength(1);
    vendor.length = 0;
  }
});

test('Excel buttons load the library on demand and download workbooks', async ({ page }) => {
  await mockBackend(page);
  await page.goto('/items.html');
  const exported = page.waitForEvent('download');
  await page.locator('#btnExportExcel').click();
  expect((await exported).suggestedFilename()).toMatch(/^items-.*\.xlsx$/);

  await page.goto('/customers.html');
  await page.locator('#contactFile').evaluate((input) => input.closest('dialog')?.showModal());
  const template = page.waitForEvent('download');
  await page.locator('#downloadContactTemplate').click();
  expect((await template).suggestedFilename()).toBe('customers-template.xlsx');
});
