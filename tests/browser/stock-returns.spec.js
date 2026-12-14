import { test, expect } from '@playwright/test';
import { mockBackend, item } from './fixture.js';

for (const section of ['sales', 'purchases']) {
  test(section + ' submits a standalone return through the return form', async ({ page }) => {
    await mockBackend(page);
    await page.goto('/' + section + '.html');
    await page.locator('.stock-tabs a[href*="return=1"]').click();
    await expect(page.locator('h1')).toContainText('مرتجع');
    await expect(page.locator('.import-panel')).toBeHidden();
    await page.evaluate(async () => {
      const { supabase } = await import('/js/supabase-client.js');
      supabase.rpc = async (name, args) => {
        window.returnRequest = { name, args };
        return { data: args.p_id, error: null };
      };
    });
    await page.locator('.itemSearch').fill(item.item_name);
    await page.locator('.item-results button').first().click();
    await page.locator('.qtyMain').fill('18.75');
    await page.locator('.qtyRolls').fill('1');
    await page.locator('#saveEntry').click();
    await expect(page.locator('#msg')).toContainText('تم حفظ');
    const { name, args } = await page.evaluate(() => window.returnRequest);
    expect(name).toBe('create_stock_return');
    expect(args.p_original).toBeNull();
    expect(args.p_lines[0].qty_main).toBe(18.75);
    expect(args.p_type).toBe(section === 'sales' ? 'sale' : 'purchase');
  });
}
