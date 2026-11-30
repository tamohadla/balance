import { test, expect } from '@playwright/test';
import { mockBackend } from './fixture.js';

const customer = { id: 'account-1', name: 'زبون تجريبي', brand_name: 'مصنع تجريبي' };
const invoice = {
  id: 'abcdef12-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  party_id: customer.id,
  party_name: customer.name,
  status: 'pending',
  issue_date: '2026-11-24',
  revision: 3,
};

test('prices a warehouse invoice and submits a separate accountant reference', async ({ page }) => {
  await mockBackend(page, { tableRows: { finance_sales_register: [invoice] } });
  await page.goto('/finance-invoices.html');
  await expect(page.getByText('#ABCDEF12')).toBeVisible();
  await page.evaluate(async () => {
    const { supabase } = await import('/js/supabaseClient.js');
    supabase.rpc = async (name, args) => {
      if (name === 'finance_invoice_lines') {
        return {
          data: [
            {
              id: 'line1',
              material: 'قطن',
              quantity: 10.125,
              rolls: 2,
              unit: 'kg',
              suggested_price: 20.22,
            },
          ],
          error: null,
        };
      }
      window.financeRequest = { name, args };
      return { data: null, error: null };
    };
  });
  await page.getByRole('button', { name: 'فتح التسعير' }).click();
  await page.getByLabel('رقم فاتورة المحاسب').fill('001-A');
  await page.getByRole('button', { name: 'آخر سعر', exact: false }).click();
  await page.getByLabel('خصم الفاتورة').fill('٤٫٧٣');
  await expect(page.locator('#invoice-total')).toContainText('٢٠٠٫٠٠');
  await page.getByRole('button', { name: 'اعتماد مالي' }).click();
  await expect(page.getByText('تم اعتماد الفاتورة.')).toBeVisible();
  expect(await page.evaluate(() => window.financeRequest)).toEqual({
    name: 'save_finance_sales_invoice',
    args: {
      p_group: invoice.id,
      p_revision: 3,
      p_version: 0,
      p_number: '001-A',
      p_prices: { line1: 20.22 },
      p_discount: 4.73,
      p_approve: true,
    },
  });
});

test('shows customer invoices and approved net sales on a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBackend(page, {
    tableRows: {
      business_contacts: [customer],
      finance_sales_register: [
        {
          ...invoice,
          status: 'approved',
          approved_at: '2026-11-24',
          total: 200,
          accountant_number: '001-A',
        },
      ],
      finance_customer_sales: [{ party_id: customer.id, sales: 200, returns: 40.44, net: 159.56 }],
    },
  });
  await page.goto('/finance-customers.html');
  await page.getByRole('link', { name: customer.name }).click();
  await expect(page.getByRole('heading', { name: customer.name })).toBeVisible();
  await expect(page.getByText('001-A')).toBeVisible();
  await expect(page.locator('.review-stats')).toContainText('١٥٩٫٥٦');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
