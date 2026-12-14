import { test, expect } from '@playwright/test';
import { mockBackend, item } from './fixture.js';

const orderId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const tableRows = {
  customer_orders: [{ id: orderId, status: 'draft', customer_name: 'عميل الاختبار', note: null }],
  customer_order_lines: [{ id: 1, item_id: item.id, qty_rolls: 2, order_id: orderId }],
};

test('an order opens in the catalog and saved lines replace its lines', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockBackend(page, { tableRows });
  await page.addInitScript(() => {
    // Kept in sessionStorage: a successful save leaves for the orders page.
    window.mockBalanceRpc = async (name, args) => {
      const calls = JSON.parse(sessionStorage.getItem('rpcCalls') || '[]');
      sessionStorage.setItem('rpcCalls', JSON.stringify([...calls, { name, args }]));
      return { data: null, error: null };
    };
  });
  await page.goto(`/preorders.html?edit=${orderId}`);
  await expect(page.locator('#editOrderBar')).toBeVisible();
  await expect(page.locator('#editOrderName')).toHaveText('عميل الاختبار');
  await expect(page.locator('#cancelEditOrder')).toHaveAttribute(
    'href',
    `./orders.html?id=${orderId}`,
  );
  const qty = page.locator(`#productGrid [data-qty="${item.id}"]`);
  await expect(qty).toHaveValue('2');
  await page.locator(`#productGrid [data-step="1"][data-id="${item.id}"]`).click();
  await expect(qty).toHaveValue('3');
  await page.locator('#reviewOrder').click();
  await expect(page.locator('#customerFields')).toBeHidden();
  await expect(page.locator('#saveOrder')).toHaveText('حفظ التعديلات');
  await page.locator('#saveOrder').click();
  await expect(page).toHaveURL(new RegExp(`orders\\.html\\?id=${orderId}`));
  const calls = await page.evaluate(() => JSON.parse(sessionStorage.getItem('rpcCalls')));
  expect(calls.find((c) => c.name === 'update_order_lines')?.args).toEqual({
    p_order_id: orderId,
    p_expected: [{ item_id: item.id, qty_rolls: 2 }],
    p_lines: [{ item_id: item.id, qty_rolls: 3 }],
  });
  // The user's ordinary new-order cart is not touched by the edit.
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.startsWith('adlatex_order')),
    ),
  ).toEqual([]);
  expect(errors).toEqual([]);
});

test('an order that is no longer editable stays locked', async ({ page }) => {
  await mockBackend(page, {
    tableRows: {
      ...tableRows,
      customer_orders: [{ ...tableRows.customer_orders[0], status: 'executed' }],
    },
  });
  await page.goto(`/preorders.html?edit=${orderId}`);
  await expect(page.locator('#shopMsg')).toContainText('لا يمكن تعديل هذا الطلب');
  await expect(page.locator(`#productGrid [data-add="${item.id}"]`)).toBeDisabled();
});

test('the orders page sends line editing to the catalog', async ({ page }) => {
  await mockBackend(page, { tableRows });
  await page.goto(`/orders.html?id=${orderId}`);
  await expect(page.locator('#btnEditLines')).toBeVisible();
  await page.locator('#btnEditLines').click();
  await expect(page).toHaveURL(new RegExp(`preorders\\.html\\?edit=${orderId}`));
});

test('Enter in a quantity field saves it once without errors', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockBackend(page);
  await page.goto('/preorders.html');
  await page.locator(`[data-add="${item.id}"]`).click();
  const qty = page.locator(`#productGrid [data-qty="${item.id}"]`);
  await qty.fill('4');
  await qty.press('Enter');
  await expect(qty).toHaveValue('4');
  await page.locator('#reviewOrder').click();
  const line = page.locator(`#checkoutLines [data-qty="${item.id}"]`);
  await line.fill('6');
  await line.press('Enter');
  await expect(line).toHaveValue('6');
  await expect(page.locator('#checkoutDialog')).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        JSON.parse(
          localStorage.getItem(
            Object.keys(localStorage).find((k) => k.startsWith('adlatex_order_cart_v2')),
          ),
        ).cart,
    ),
  ).toEqual({ [item.id]: 6 });
  expect(errors).toEqual([]);
});
