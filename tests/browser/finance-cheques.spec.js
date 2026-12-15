import { test, expect } from '@playwright/test';
import { mockBackend } from './fixture.js';

const customer = { id: 'customer-1', name: 'عميل الشيكات', kind: 'customers' };
const supplier = { id: 'supplier-1', name: 'مورد الأنابيب', kind: 'suppliers' };
const account = (id, code, name, extra = {}) => ({
  id,
  code,
  name,
  kind: 'asset',
  parent_id: null,
  cash: false,
  is_group: false,
  system_key: null,
  active: true,
  ...extra,
});
const cheque = (id, number, due, amount, status, extra = {}) => ({
  id,
  number,
  party_id: customer.id,
  receipt_date: '2026-12-01',
  amount,
  reference: `CH-${number}`,
  bank: 'بنك تجريبي',
  due_date: due,
  status,
  status_date: status === 'portfolio' ? null : '2026-12-05',
  status_account_id: status === 'deposit' ? 'bank' : null,
  status_party_id: null,
  event_count: status === 'portfolio' ? 0 : 1,
  voided_at: null,
  ...extra,
});
const tables = {
  business_contacts: [customer, supplier],
  finance_accounts: [
    account('cash', '1101', 'الصندوق الرئيسي', { cash: true, system_key: 'cash' }),
    account('bank', '1102', 'البنك', { cash: true, system_key: 'bank' }),
    account('cheques', '13', 'شيكات تحت التحصيل', { system_key: 'cheques' }),
  ],
  finance_cheques: [
    cheque('c1', 11, '2026-12-10', 500, 'portfolio'),
    cheque('c2', 12, '2026-12-18', 250, 'deposit'),
    cheque('c3', 13, '2027-03-01', 100, 'portfolio'),
    cheque('c4', 14, '2026-12-01', 80, 'bounce'),
    cheque('c5', 15, '2026-11-20', 60, 'collect'),
  ],
  finance_cheque_events: [],
};

test('the cheques page tracks open cheques and records their moves', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-15T10:00:00Z'));
  await mockBackend(page, { tableRows: tables });
  await page.goto('/finance-cheques.html');
  const totals = page.locator('.finance-journal-boxes');
  await expect(totals).toContainText('600.00 ج.م');
  await expect(totals).toContainText('250.00 ج.م');
  await expect(totals).toContainText('80.00 ج.م');
  const rows = page.locator('.finance-cheques-table tbody tr');
  // Open cheques only, by due date.
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('RV-00011');
  await expect(rows.first()).toContainText('تجاوز الاستحقاق');
  await expect(rows.nth(1)).toContainText('مودع في البنك · البنك');

  await page.getByLabel('الحالة').selectOption('bounce');
  await expect(rows).toHaveCount(1);
  await expect(rows.first().getByRole('button', { name: 'ردّ للعميل' })).toBeVisible();
  await page.getByLabel('الحالة').selectOption('open');

  await page.evaluate(() => {
    window.calls = [];
    globalThis.mockBalanceRpc = (name, args) => {
      window.calls.push({ name, args });
      return Promise.resolve({ data: null, error: null });
    };
  });
  await rows.first().getByRole('button', { name: 'تظهير لمورد' }).click();
  const dialog = page.locator('#cheque-action');
  await expect(dialog.getByLabel('الحساب')).toBeHidden();
  await dialog.getByRole('button', { name: 'حفظ' }).click();
  await expect(dialog.locator('.stock-message')).toContainText('اختر المورد');
  await dialog.getByLabel('المورد').fill('مورد الأنابيب');
  await dialog.getByRole('button', { name: 'حفظ' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#cheque-feedback')).toContainText('RV-00011');

  await rows.nth(1).getByRole('button', { name: 'تحصيل' }).click();
  await expect(dialog.getByLabel('الحساب')).toHaveValue('bank');
  await dialog.getByLabel('الحساب').selectOption('cash');
  await dialog.getByRole('button', { name: 'حفظ' }).click();
  await expect(dialog).toBeHidden();

  await rows.nth(1).getByRole('button', { name: 'تراجع عن آخر حركة' }).click();
  const calls = await page.evaluate(() => window.calls);
  expect(calls[0]).toMatchObject({
    name: 'record_finance_cheque_event',
    args: { p_receipt: 'c1', p_kind: 'endorse', p_party: supplier.id, p_account: null },
  });
  expect(calls[1]).toMatchObject({
    name: 'record_finance_cheque_event',
    args: { p_receipt: 'c2', p_kind: 'collect', p_account: 'cash', p_date: '2026-12-15' },
  });
  expect(calls[0].args.p_id).not.toEqual(calls[1].args.p_id);
  await expect
    .poll(async () => (await page.evaluate(() => window.calls))[2])
    .toEqual({ name: 'undo_finance_cheque_event', args: { p_receipt: 'c2' } });
});

test('viewers see cheques without actions', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-15T10:00:00Z'));
  await mockBackend(page, {
    role: 'assistant',
    permissions: { finance_customers: 'read' },
    tableRows: tables,
  });
  await page.goto('/finance-cheques.html');
  await expect(page.locator('.finance-cheques-table tbody tr')).toHaveCount(3);
  await expect(page.locator('.finance-cheques-table [data-action]')).toHaveCount(0);
  await expect(page.locator('#finance-section-nav')).toContainText('الشيكات');
});

test('the home page links overdue and bounced cheques to the cheques page', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-15T10:00:00Z'));
  await mockBackend(page, { tableRows: tables });
  await page.goto('/finance-home.html');
  await expect(page.getByRole('link', { name: '1 شيك تجاوز تاريخ استحقاقه' })).toHaveAttribute(
    'href',
    'finance-cheques.html?due=overdue',
  );
  await expect(page.getByRole('link', { name: '1 شيك مرتد لم يُسوَّ' })).toHaveAttribute(
    'href',
    'finance-cheques.html?status=bounce',
  );
});

test('opening cheques enter the cheques page without a receipt', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-15T10:00:00Z'));
  await mockBackend(page, {
    tableRows: {
      ...tables,
      finance_cheques: [cheque('c9', 19, '2026-12-30', 300, 'portfolio', { is_opening: true })],
    },
  });
  await page.goto('/finance-cheques.html');
  await expect(page.locator('.finance-cheques-table tbody tr').first()).toContainText('أول المدة');
  await page.evaluate(() => {
    window.calls = [];
    globalThis.mockBalanceRpc = (name, args) => {
      window.calls.push({ name, args });
      return Promise.resolve({ data: 31, error: null });
    };
  });
  await page.getByRole('button', { name: 'إضافة شيك أول المدة' }).click();
  const dialog = page.locator('#cheque-opening');
  await expect(dialog.getByLabel('تاريخ البدء')).toHaveValue('2026-12-01');
  await dialog.getByLabel('العميل').fill('عميل الشيكات');
  await dialog.getByLabel('المبلغ').fill('750');
  await dialog.getByLabel('تاريخ الاستحقاق').fill('2027-01-10');
  await dialog.getByLabel('رقم الشيك').fill('A-77');
  await dialog.getByRole('button', { name: 'حفظ والتالي' }).click();
  await expect(dialog.locator('.stock-message')).toContainText('RV-00031');
  await expect(dialog.getByLabel('العميل')).toHaveValue('');
  expect((await page.evaluate(() => window.calls))[0]).toMatchObject({
    name: 'create_finance_opening_cheque',
    args: {
      p_party: customer.id,
      p_date: '2026-12-01',
      p_amount: 750,
      p_reference: 'A-77',
      p_due_date: '2027-01-10',
    },
  });
});
