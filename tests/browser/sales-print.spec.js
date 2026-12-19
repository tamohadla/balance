import { test, expect } from '@playwright/test';
import { item, mockBackend } from './fixture.js';

const group = {
  id: 'abcdef12-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  type: 'sale',
  created_at: '2026-12-17T08:30:00Z',
  source: 'manual',
  party_id: 'c1',
  party_name: 'شركة النسيج',
  created_by_name: 'أحمد',
  sale_document: { number: '018A', day: '2026-12-17', invoice_id: 'inv1' },
  revision: 1,
};
const tables = (phone) => ({
  stock_entry_groups: [group],
  stock_moves: [
    {
      id: 'line-1',
      entry_group_id: group.id,
      items: item,
      move_date: '2026-12-17',
      qty_main_out: 10,
      qty_rolls_out: 1,
    },
  ],
  business_contacts: [{ id: 'c1', name: 'شركة النسيج', phone, kind: 'customers' }],
});

test('the printed sale shows the invoice, not how it was entered', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => {
      window.printed = document.querySelector('.finance-print-sheet')?.innerText;
    };
  });
  await mockBackend(page, { tableRows: tables('') });
  await page.goto('/sales-review.html?group=' + group.id);
  await expect(page.locator('#groupDialog')).toContainText('أدخلها');
  await expect(page.locator('#shareGroup')).toBeHidden();
  await page.locator('#printGroup').click();
  await expect.poll(() => page.evaluate(() => window.printed)).toContain('فاتورة بيع 018A');
  const printed = await page.evaluate(() => window.printed);
  expect(printed).toContain('شركة النسيج');
  expect(printed).toContain('2026-12-17');
  for (const hidden of ['أدخلها', 'تاريخ الإدخال', 'التسعير المالي', 'إنشاء مرتجع', 'الإجراءات']) {
    expect(printed).not.toContain(hidden);
  }
});

test('a customer with a mobile number gets the invoice PDF for WhatsApp', async ({ page }) => {
  await page.addInitScript(() => {
    window.open = (url) => {
      window.opened = url;
    };
  });
  await mockBackend(page, { tableRows: tables('٠١٠٠١٢٣٤٥٦٧') });
  await page.goto('/sales-review.html?group=' + group.id);
  const share = page.locator('#shareGroup');
  await expect(share).toBeVisible();
  // Desktop browsers cannot share files: the PDF downloads and the chat opens.
  const [download] = await Promise.all([page.waitForEvent('download'), share.click()]);
  expect(download).toBeTruthy();
  await expect.poll(() => page.evaluate(() => window.opened)).toBe('https://wa.me/201001234567');
});
