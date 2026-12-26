import { expect, test } from '@playwright/test';
import { item, mockBackend } from './fixture.js';

function material(id, rolls, age, details = {}) {
  return {
    ...item,
    id,
    item_name: id,
    balance_rolls: rolls,
    balance_main: rolls * 2,
    last_move_date: new Date(Date.now() - age * 86400000).toISOString().slice(0, 10),
    ...details,
  };
}

const materialRows = [
  material('الفا', 3, 35),
  material('بيتا', 10, 65, { sub_category: 'ريب' }),
  material('جاما', 0, 95, { color_code: 'REF-307' }),
  material('دلتا', -1, 95),
  material('إيتا', 12, 95, { main_category: 'مستورد', sub_category: 'لينن', unit_type: 'm' }),
  material('ثيتا', 7, 5, { is_active: false }),
  material('كابا', 0, 5, { is_active: false }),
];
const order = { id: 'order-1', status: 'confirmed', customer_name: 'عميل اختبار' };
const tableRows = {
  customer_order_lines: [
    { id: 'line-1', order_id: order.id, item_id: 'الفا', qty_rolls: 4, customer_orders: order },
  ],
};

function names(page) {
  return page
    .locator('#tbody tr')
    .evaluateAll((rows) =>
      rows.map((row) => row.querySelector('button[data-act]').dataset.id).sort(),
    );
}

test('inventory filters keep their existing results and restore linked and saved state', async ({
  page,
}) => {
  await mockBackend(page, { materialRows, tableRows });
  await page.goto('/inventory.html?filter=negative&threshold=10&scope=active');
  const filter = page.locator('#stockFilter');
  await expect(filter).toHaveValue('negative');
  await expect(filter).toBeHidden();
  await expect(page.locator('#stockAdvancedStatus')).toBeVisible();
  await page.locator('#stockAdvancedToggle').click();
  await expect(filter).toBeVisible();
  await expect.poll(() => names(page)).toEqual(['دلتا']);

  for (const [key, expected] of [
    ['all', ['الفا', 'بيتا', 'جاما', 'دلتا', 'إيتا']],
    ['positive_rolls', ['الفا', 'بيتا', 'إيتا']],
    ['has_orders', ['الفا']],
    ['zero_rolls', ['جاما']],
    ['low_stock', ['الفا']],
    ['negative', ['دلتا']],
    ['shortage', ['الفا']],
    ['idle_30', ['الفا', 'بيتا', 'إيتا']],
    ['idle_60', ['بيتا', 'إيتا']],
    ['idle_90', ['إيتا']],
    ['inactive_stock', ['ثيتا']],
  ]) {
    await filter.selectOption(key);
    await expect.poll(() => names(page)).toEqual(expected.sort());
  }
  await page.locator('#stockAdvancedToggle').click();
  await expect(page.locator('#stockAdvanced')).toBeHidden();
  await expect(page.locator('#stockAdvancedStatus')).toBeVisible();
  await page.locator('#stockAdvancedToggle').click();
  await expect(page.locator('#scope')).toHaveValue('inactive');
  await filter.selectOption('all');
  await expect.poll(() => names(page)).toEqual(['ثيتا', 'كابا']);
  await page.locator('#scope').selectOption('all');
  await expect(page.locator('#tbody tr')).toHaveCount(7);
  await page.locator('#scope').selectOption('active');
  await filter.selectOption('low_stock');
  await page.locator('#stockThreshold').fill('11');
  await page.locator('#stockThreshold').press('Tab');
  await expect.poll(() => names(page)).toEqual(['الفا', 'بيتا']);
  await page.locator('#stockUnit').selectOption('kg');
  const main = page.getByRole('group', { name: 'المجموعة الرئيسية' });
  const fabric = main.getByRole('button', { name: 'أقمشة' });
  await fabric.click();
  await expect(fabric).toHaveAttribute('aria-pressed', 'true');
  const sub = page.getByRole('group', { name: 'المجموعة الفرعية' });
  const cotton = sub.getByRole('button', { name: 'قطن', exact: true });
  await expect(sub.getByRole('button')).toHaveText(['كل المجموعات الفرعية', 'ريب', 'قطن']);
  await cotton.click();
  await main.getByRole('button', { name: 'مستورد' }).click();
  await expect(sub.getByRole('button')).toHaveText(['كل المجموعات الفرعية', 'لينن']);
  await expect(sub.getByRole('button', { pressed: true })).toHaveText('كل المجموعات الفرعية');
  await fabric.press('Enter');
  await cotton.click();
  await page.locator('#search').fill('101');
  await page.locator('#preset').selectOption('most_rolls');
  await page.locator('#btnReload').click();
  await expect.poll(() => names(page)).toEqual(['الفا']);
  await page.locator('button[data-act="view-moves"]').first().click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#search')).toHaveValue('101');
  await page.goto('/inventory.html');
  await expect.poll(() => names(page)).toEqual(['الفا']);
  await expect(page.locator('#preset')).toHaveValue('most_rolls');
  await expect(fabric).toHaveAttribute('aria-pressed', 'true');
  await expect(cotton).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#stockThreshold')).toHaveValue('11');
  await page.locator('#btnClearFilters').click();
  await expect(main.getByRole('button', { name: 'كل المجموعات' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(sub.getByRole('button', { pressed: true })).toHaveText('كل المجموعات الفرعية');
  await expect(filter).toHaveValue('all');
  await expect(page.locator('#stockThreshold')).toHaveValue('10');
  await expect(page.locator('#stockAdvancedStatus')).toBeHidden();
  await page.locator('#search').fill('REF-307');
  await expect.poll(() => names(page)).toEqual(['جاما']);
  for (const key of ['low_stock', 'shortage']) {
    await page.goto('/inventory.html?scope=active&threshold=10&filter=' + key);
    await expect(filter).toHaveValue(key);
    await expect.poll(() => names(page)).toEqual(['الفا']);
  }
});

test('inventory shows compact controls and exports only the filtered rows', async ({ page }) => {
  const groups = Array.from({ length: 8 }, (_, index) =>
    material('extra-' + index, 4, 5, {
      main_category: 'مجموعة اختبار ' + index,
      sub_category: 'مجموعة فرعية ' + index,
    }),
  );
  await mockBackend(page, { materialRows: [...materialRows, ...groups] });
  await page.setViewportSize({ width: 360, height: 820 });
  await page.addInitScript(() => {
    const originalClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (!this.href.startsWith('blob:')) return originalClick.call(this);
      window.inventoryExport = fetch(this.href).then((response) => response.text());
    };
  });
  await page.goto('/inventory.html?search=REF-307');
  await expect.poll(() => names(page)).toEqual(['جاما']);
  const controls = page.locator('.inventory-controls');
  await expect(controls.locator('a')).toHaveCount(0);
  await expect(page.locator('#summary, #quickFilters')).toHaveCount(0);
  const preview = page.locator('#previewStock');
  const csv = page.locator('#exportStock');
  expect((await preview.boundingBox()).y).toBe((await csv.boundingBox()).y);
  const main = page.locator('#filterMain');
  const sub = page.locator('#filterSub');
  expect((await main.boundingBox()).y).toBeLessThan((await sub.boundingBox()).y);
  for (const strip of [main, sub]) {
    expect(await strip.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
  }
  await expect(main.getByRole('button').first()).toHaveText('كل المجموعات');
  expect(await controls.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  for (const width of [360, 1366]) {
    await page.setViewportSize({ width, height: 820 });
    await expect(page.locator('#inventoryEmpty')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  await preview.click();
  const html = await page.evaluate(() => window.inventoryExport);
  expect(html).toContain('معاينة المخزون');
  expect(html).toContain('جاما');
  expect(html).not.toContain('الفا');
  await csv.click();
  const content = await page.evaluate(() => window.inventoryExport);
  expect(content).toContain('REF-307');
  expect(content).not.toContain('الفا');
});

test('admin totals follow visible inventory, keeping kg and metres separate', async ({ page }) => {
  await mockBackend(page, { materialRows, tableRows });
  await page.goto('/inventory.html');
  const totals = page.locator('#inventoryMetrics strong');
  await expect(totals).toHaveText(['3', '25', '26', '24']);
  await page.locator('#inStockOnly').click();
  await expect(totals).toHaveText(['5', '24', '24', '24']);
  await page.locator('#search').fill('إيتا');
  await expect(totals).toHaveText(['1', '12', '0', '24']);
  await page.locator('#search').fill('unknown-000');
  await expect(totals).toHaveText(['0', '0', '0', '0']);
});

test('inventory management and export do not grant admin totals', async ({ page }) => {
  await mockBackend(page, {
    role: 'assistant',
    permissions: { page_model: 'manage', page_inventory: 'manage', action_export: 'manage' },
  });
  await page.goto('/inventory.html');
  await expect(page.locator('#tbody tr')).toHaveCount(1);
  await expect(page.locator('#inventoryMetrics')).toHaveCount(0);
});

test('an employee without export permission can use the filters without seeing exports or totals', async ({
  page,
}) => {
  await mockBackend(page, {
    role: 'assistant',
    permissions: { page_model: 'manage', page_inventory: 'read', action_export: 'off' },
  });
  await page.goto('/inventory.html');
  await expect(page.locator('#tbody tr')).toHaveCount(1);
  await expect(page.locator('#previewStock')).toBeHidden();
  await expect(page.locator('#exportStock')).toBeHidden();
  await expect(page.locator('#inventoryMetrics, #summary')).toHaveCount(0);
});

test('inventory actions fit left of the heading on mobile and desktop', async ({ page }) => {
  await mockBackend(page);
  await page.goto('/inventory.html');
  await expect(page.locator('#previewStock')).toBeVisible();
  for (const width of [320, 360, 375, 390, 402, 1366]) {
    await page.setViewportSize({ width, height: 820 });
    await page.evaluate(() => document.fonts.ready);
    const title = await page.locator('.stock-heading h1').boundingBox();
    const buttons = await page.locator('.stock-heading button').evaluateAll((nodes) =>
      nodes.map((node) => ({
        id: node.id,
        left: node.getBoundingClientRect().left,
        top: node.getBoundingClientRect().top,
        width: node.offsetWidth,
        height: node.offsetHeight,
        fits: node.scrollWidth <= node.clientWidth,
      })),
    );
    expect(buttons.map((b) => b.id)).toEqual(['previewStock', 'exportStock', 'btnReload']);
    expect(buttons[0].left + buttons[0].width).toBeLessThan(title.x);
    expect(buttons[2].left).toBeGreaterThanOrEqual(0);
    expect(
      buttons.every(
        (b) =>
          b.fits &&
          b.top === buttons[0].top &&
          b.height === 36 &&
          b.width === (width === 320 ? 68 : 80),
      ),
    ).toBe(true);
  }
});

test('materials with no rolls stay hidden until the in-stock toggle is switched off', async ({
  page,
}) => {
  await mockBackend(page, { materialRows, tableRows });
  await page.goto('/inventory.html');
  const toggle = page.locator('#inStockOnly');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => names(page)).toEqual(['إيتا', 'الفا', 'بيتا']);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => names(page)).toEqual(['إيتا', 'الفا', 'بيتا', 'جاما', 'دلتا']);
  await toggle.click();
  await page.locator('#search').fill('REF-307');
  await expect.poll(() => names(page)).toEqual(['جاما']);
});
