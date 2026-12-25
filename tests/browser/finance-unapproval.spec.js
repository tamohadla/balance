import { expect, test } from '@playwright/test';
import { mockBackend } from './fixture.js';

const approvedAt = '2026-11-26T10:00:00Z';
const invoice = {
  id: 'abcdef12-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  party_id: 'account-1',
  party_name: 'عميل تجريبي',
  status: 'approved',
  approved_at: approvedAt,
  quantity_review_state: 'approved',
  issue_date: '2026-11-24',
  accountant_number: '001A',
  revision: 3,
  version: 4,
  total: 95,
};
const saved = {
  source_revision: 3,
  version: 4,
  approved_at: approvedAt,
  accountant_number: '001A',
  discount: 0,
  total: 95,
  adjustments: [],
  lines: [
    {
      id: 'line-1',
      item_id: 'item-1',
      material: 'قطن',
      move_date: '2026-11-24',
      quantity: 2,
      rolls: 1,
      unit: 'kg',
      price: 47.5,
      amount: 95,
    },
  ],
};

async function open(page, role, enabled = true) {
  await mockBackend(page, {
    role,
    permissions:
      role === 'assistant' ? { finance_invoices: 'manage', finance_approval: 'manage' } : {},
    tableRows: {
      finance_sales_register: [invoice],
      finance_sales_invoices: [saved],
      finance_settings: [{ key: 'invoice_unapproval', enabled }],
      items: [{ id: 'item-1', main_category: 'محلي', sub_category: 'قطن' }],
    },
  });
  await page.addInitScript(() => {
    window.unapprovals = [];
    window.mockBalanceRpc = (name, args) => {
      if (name === 'unapprove_finance_sales_invoice') {
        window.unapprovals.push(args);
        return Promise.resolve(
          window.unapprovals.length === 1
            ? { data: null, error: { message: 'FINANCE_UNAPPROVE_SEASON_CLOSED' } }
            : { data: 5, error: null },
        );
      }
      if (name === 'finance_invoice_quick_view') return Promise.resolve({ data: [], error: null });
      if (name !== 'archive_finance_register') return Promise.resolve({ data: null, error: null });
      const query = {
        select: () => query,
        order: () => query,
        range: () => Promise.resolve({ data: [window.registerRow], error: null }),
      };
      return query;
    };
  });
  await page.addInitScript((row) => {
    window.registerRow = row;
  }, invoice);
  await page.goto('/finance-invoices.html');
  await page.getByRole('button', { name: 'عرض الفاتورة' }).first().click();
  return page.getByRole('dialog');
}

test('an administrator takes back an approval with a recorded reason', async ({ page }) => {
  const dialog = await open(page, 'admin');
  const button = dialog.getByRole('button', { name: 'فك الاعتماد المالي' });
  await expect(button).toBeVisible();
  await button.click();
  const panel = dialog.locator('#finance-unapprove');
  await expect(panel).toContainText('مسودة تسعير قابلة للتعديل');
  await expect(panel).toContainText('رصيد العميل والموسم');
  await panel.getByRole('button', { name: 'تأكيد فك الاعتماد' }).click();
  await expect(dialog.locator('#invoice-status')).toContainText('اكتب سبب فك الاعتماد');
  expect(await page.evaluate(() => window.unapprovals)).toHaveLength(0);

  await panel.getByLabel('سبب فك الاعتماد').fill('سعر خاطئ للقطن');
  await panel.getByRole('button', { name: 'تأكيد فك الاعتماد' }).click();
  // A refused request explains why and leaves the dialog as it was.
  await expect(dialog.locator('#invoice-status')).toContainText('موسم هذه الفاتورة مقفل');
  await expect(dialog).toBeVisible();

  await panel.getByRole('button', { name: 'تأكيد فك الاعتماد' }).click();
  await expect(page.locator('#finance-status')).toContainText('تم فك الاعتماد المالي');
  expect(await page.evaluate(() => window.unapprovals)).toEqual([
    { p_invoice: invoice.id, p_version: 4, p_reason: 'سعر خاطئ للقطن' },
    { p_invoice: invoice.id, p_version: 4, p_reason: 'سعر خاطئ للقطن' },
  ]);
});

test('assistants and a switched-off setting show no unapproval', async ({ page }) => {
  let dialog = await open(page, 'assistant');
  await expect(dialog.getByRole('button', { name: 'طباعة الفاتورة' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'فك الاعتماد المالي' })).toHaveCount(0);
  dialog = await open(page, 'admin', false);
  await expect(dialog.getByRole('button', { name: 'طباعة الفاتورة' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'فك الاعتماد المالي' })).toHaveCount(0);
});
