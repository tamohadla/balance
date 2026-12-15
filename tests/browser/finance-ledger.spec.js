import { test, expect } from '@playwright/test';
import { mockBackend } from './fixture.js';

const customer = { id: 'account-1', name: 'عميل تجريبي', brand_name: 'مصنع تجريبي' };
const account = (id, code, name, kind, extra = {}) => ({
  id,
  code,
  name,
  kind,
  parent_id: null,
  cash: false,
  is_group: false,
  system_key: null,
  active: true,
  ...extra,
});
const accounts = [
  account('assets', '1', 'الأصول', 'asset', { is_group: true, system_key: 'assets' }),
  account('boxes', '11', 'الصناديق والبنوك', 'asset', {
    parent_id: 'assets',
    is_group: true,
    cash: true,
  }),
  account('cash', '1101', 'الصندوق الرئيسي', 'asset', {
    parent_id: 'boxes',
    cash: true,
    system_key: 'cash',
  }),
  account('bank', '1102', 'البنك', 'asset', { parent_id: 'boxes', cash: true, system_key: 'bank' }),
  account('receivables', '12', 'ذمم العملاء', 'asset', {
    parent_id: 'assets',
    system_key: 'receivables',
  }),
  account('cheques', '13', 'شيكات تحت التحصيل', 'asset', {
    parent_id: 'assets',
    system_key: 'cheques',
  }),
  account('revenue', '4', 'الإيرادات', 'revenue', { is_group: true, system_key: 'revenue' }),
  account('goods', '41', 'مبيعات البضائع', 'revenue', {
    parent_id: 'revenue',
    system_key: 'sales_goods',
  }),
  account('discounts', '44', 'خصومات مسموح بها', 'revenue', {
    parent_id: 'revenue',
    is_group: true,
    system_key: 'invoice_discounts',
  }),
  account('pipes', '4402', 'خصم مواسير', 'revenue', { parent_id: 'discounts' }),
  account('expenses', '5', 'المصاريف', 'expense', { is_group: true, system_key: 'expenses' }),
  account('general', '51', 'مصاريف عامة', 'expense', { parent_id: 'expenses', is_group: true }),
  account('transport', '5101', 'نقل وشحن', 'expense', { parent_id: 'general' }),
];
const journal = [
  {
    entry_date: '2026-12-01',
    source: 'invoice',
    source_id: 'inv',
    number: '301',
    party_id: customer.id,
    account_id: 'receivables',
    amount: 460,
  },
  {
    entry_date: '2026-12-01',
    source: 'invoice',
    source_id: 'inv',
    number: '301',
    party_id: customer.id,
    account_id: 'goods',
    amount: -500,
  },
  {
    entry_date: '2026-12-01',
    source: 'invoice',
    source_id: 'inv',
    number: '301',
    party_id: customer.id,
    account_id: 'pipes',
    amount: 40,
  },
  {
    entry_date: '2026-12-14',
    source: 'receipt',
    source_id: 'r1',
    number: '7',
    party_id: customer.id,
    account_id: 'cash',
    amount: 300,
  },
  {
    entry_date: '2026-12-14',
    source: 'receipt',
    source_id: 'r1',
    number: '7',
    party_id: customer.id,
    account_id: 'receivables',
    amount: -300,
  },
  {
    entry_date: '2026-12-15',
    source: 'expense',
    source_id: 'e1',
    number: '3',
    account_id: 'transport',
    amount: 75.5,
  },
  {
    entry_date: '2026-12-15',
    source: 'expense',
    source_id: 'e1',
    number: '3',
    account_id: 'cash',
    amount: -75.5,
  },
];
const tables = {
  business_contacts: [customer],
  finance_accounts: accounts,
  finance_journal: journal,
  finance_receipts: [],
  finance_cash_entries: [
    {
      id: 'e1',
      number: 3,
      entry_date: '2026-12-15',
      kind: 'expense',
      cash_account_id: 'cash',
      account_id: 'transport',
      amount: 75.5,
      note: 'شحن طلبية',
      created_at: '2026-12-15T08:00:00Z',
    },
  ],
  finance_season_summary: [
    { id: 'winter', party_id: customer.id, name: 'شتوي 26', starts_on: '2026-10-01', balance: 160 },
  ],
};

test('the daily journal shows box balances and records receipts and expenses', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-15T10:00:00Z'));
  await mockBackend(page, { tableRows: tables });
  await page.goto('/finance-journal.html');
  const main = page.locator('.finance-journal-boxes > div').first();
  await expect(main).toContainText('الصندوق الرئيسي');
  // 300 received yesterday is the opening balance; 75.50 left today.
  await expect(main).toContainText('224.50 ج.م');
  await expect(main).toContainText('300.00 ج.م');
  await expect(page.locator('#journal-movements')).toContainText('PV-00003');
  await expect(page.locator('#journal-movements')).toContainText('شحن طلبية');

  await page.evaluate(() => {
    window.calls = [];
    globalThis.mockBalanceRpc = (name, args) => {
      window.calls.push({ name, args });
      return Promise.resolve({ data: 12, error: null });
    };
  });
  const form = page.locator('#journal-entry');
  await form.getByLabel('العميل').fill('عميل تجريبي');
  await expect(form.getByLabel('تُحسب على موسم')).toHaveValue('winter');
  await form.getByLabel('طريقة الدفع').selectOption('cheque');
  await expect(form.getByLabel('يُقبض في')).toHaveValue('cheques');
  await form.getByLabel('المبلغ').fill('١٥٠');
  await form.getByLabel('البنك', { exact: true }).fill('بنك تجريبي');
  await form.getByRole('button', { name: 'حفظ والتالي' }).click();
  await expect(form.locator('#journal-feedback')).toContainText('RV-00012');
  const calls = await page.evaluate(() => window.calls);
  expect(calls[0]).toMatchObject({
    name: 'record_finance_receipt',
    args: {
      p_party: customer.id,
      p_method: 'cheque',
      p_amount: 150,
      p_account: 'cheques',
      p_bank: 'بنك تجريبي',
    },
  });
  expect(calls[1]).toEqual({
    name: 'set_finance_receipt_allocations',
    args: { p_receipt: calls[0].args.p_id, p_allocations: [{ season: 'winter', amount: 150 }] },
  });
  await expect(form.getByLabel('العميل')).toHaveValue('');

  await form.getByLabel('النوع').selectOption('expense');
  await expect(form.getByLabel('حساب المصروف')).toHaveValue('transport');
  await form.getByLabel('المبلغ').fill('40');
  await form.getByLabel('البيان').fill('أجرة نقل');
  await form.getByRole('button', { name: 'حفظ والتالي' }).click();
  await expect(form.locator('#journal-feedback')).toContainText('PV-00012');
  expect((await page.evaluate(() => window.calls))[2]).toMatchObject({
    name: 'create_finance_cash_entry',
    args: { p_kind: 'expense', p_cash_account: 'cash', p_account: 'transport', p_amount: 40 },
  });
});

test('viewers see the journal without the entry form', async ({ page }) => {
  await mockBackend(page, {
    role: 'assistant',
    permissions: { finance_customers: 'read' },
    tableRows: tables,
  });
  await page.goto('/finance-journal.html');
  await expect(page.locator('.finance-journal-boxes')).toBeVisible();
  await expect(page.locator('#journal-entry')).toHaveCount(0);
});

test('the chart of accounts rolls sub-accounts up and lists each discount', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-15T10:00:00Z'));
  await mockBackend(page, { tableRows: tables });
  await page.goto('/finance-accounts.html');
  const row = (name) => page.locator('.finance-accounts-table tbody tr', { hasText: name }).first();
  await expect(row('خصم مواسير')).toContainText('40.00 ج.م مدين');
  await expect(row('خصومات مسموح بها')).toContainText('40.00 ج.م مدين');
  await expect(row('الأصول')).toContainText('384.50 ج.م مدين');
  await expect(page.locator('.finance-accounts-table tfoot')).toContainText('متوازن');
  await page.getByRole('button', { name: 'خصم مواسير' }).click();
  const statement = page.locator('#accounts-statement');
  await expect(statement).toContainText('فاتورة بيع');
  await expect(statement).toContainText('عميل تجريبي');
  await expect(statement.getByRole('link', { name: '301' })).toHaveAttribute(
    'href',
    'finance-invoices.html?invoice=inv',
  );

  await page.evaluate(() => {
    window.calls = [];
    globalThis.mockBalanceRpc = (name, args) => {
      window.calls.push({ name, args });
      return Promise.resolve({ data: 'new', error: null });
    };
  });
  await row('مصاريف عامة').getByRole('button', { name: 'حساب فرعي' }).click();
  await page.locator('#account-edit').getByLabel('اسم الحساب').fill('صيانة');
  await page.locator('#account-edit').getByRole('button', { name: 'حفظ' }).click();
  await expect(page.locator('#account-edit')).not.toBeVisible();
  expect((await page.evaluate(() => window.calls))[0]).toEqual({
    name: 'create_finance_account',
    args: { p_parent: 'general', p_name: 'صيانة' },
  });
});

test('the journal table records movements row after row with Enter', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-15T10:00:00Z'));
  await mockBackend(page, { tableRows: tables });
  await page.goto('/finance-journal.html');
  await page.getByRole('button', { name: 'جدول لعدة حركات' }).click();
  await expect(page.locator('#journal-entry')).toBeHidden();
  await page.evaluate(() => {
    window.calls = [];
    globalThis.mockBalanceRpc = (name, args) => {
      window.calls.push({ name, args });
      return Promise.resolve({ data: 21, error: null });
    };
  });
  const row = page.locator('#journal-row');
  await row.getByLabel('العميل').fill('عميل تجريبي');
  await row.getByLabel('المبلغ').fill('٢٠٠');
  await row.getByLabel('المبلغ').press('Enter');
  await expect(page.locator('#journal-row-feedback')).toContainText('RV-00021');
  const calls = await page.evaluate(() => window.calls);
  expect(calls[0]).toMatchObject({
    name: 'record_finance_receipt',
    args: { p_party: customer.id, p_method: 'cash', p_amount: 200, p_account: 'cash' },
  });
  expect(calls[1].args.p_allocations).toEqual([{ season: 'winter', amount: 200 }]);
  await expect(row.getByLabel('العميل')).toBeFocused();
  await expect(row.getByLabel('العميل')).toHaveValue('');

  await row.getByLabel('النوع').selectOption('expense');
  await expect(row.getByLabel('الحساب')).toHaveValue('transport');
  await row.getByLabel('المبلغ').fill('35');
  await row.getByLabel('البيان').fill('أجرة');
  await row.getByLabel('البيان').press('Enter');
  await expect(page.locator('#journal-row-feedback')).toContainText('PV-00021');
  expect((await page.evaluate(() => window.calls))[2]).toMatchObject({
    name: 'create_finance_cash_entry',
    args: {
      p_kind: 'expense',
      p_cash_account: 'cash',
      p_account: 'transport',
      p_amount: 35,
      p_note: 'أجرة',
    },
  });
  await expect(row.getByLabel('النوع')).toHaveValue('expense');

  await page.reload();
  await expect(page.locator('#journal-row')).toBeVisible();
});

test('cheque collections appear in the journal and come into the receiving bank', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-15T10:00:00Z'));
  await mockBackend(page, {
    tableRows: {
      ...tables,
      finance_cheque_events: [
        {
          id: 'ev1',
          seq: 1,
          event_date: '2026-12-15',
          kind: 'collect',
          debit_account_id: 'bank',
          credit_account_id: 'cheques',
          party_id: null,
          note: null,
          created_at: '2026-12-15T09:00:00Z',
          finance_receipts: { number: 9, party_id: customer.id, amount: 120, reference: 'CH-9' },
        },
      ],
    },
  });
  await page.goto('/finance-journal.html');
  const row = page.locator('#journal-movements tbody tr', { hasText: 'تحصيل شيك' });
  await expect(row).toContainText('RV-00009');
  await expect(row).toContainText('إلى البنك');
  await expect(row.getByRole('link', { name: 'الشيكات' })).toBeVisible();
  await expect(row.locator('[data-review]')).toHaveCount(0);
  await page.locator('[name="filter-box"]').selectOption('bank');
  await expect(row.locator('td').nth(5)).toContainText('120.00 ج.م');
});

test('opening balances post each account against opening balances', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-15T10:00:00Z'));
  await mockBackend(page, {
    tableRows: {
      ...tables,
      finance_account_openings: [
        { id: 'o1', account_id: 'bank', as_of: '2026-01-01', amount: 2500 },
      ],
    },
  });
  await page.goto('/finance-accounts.html');
  await page.getByRole('button', { name: 'أرصدة أول المدة' }).click();
  const section = page.locator('#accounts-openings');
  await expect(section.getByLabel('تاريخ البدء')).toHaveValue('2026-01-01');
  await expect(section.getByLabel('مدين البنك')).toHaveValue('2500.00');
  // Customers and cheques have their own screens.
  await expect(section.locator('tr', { hasText: 'ذمم العملاء' })).toHaveCount(0);
  await expect(section.locator('tr', { hasText: 'شيكات تحت التحصيل' })).toHaveCount(0);
  await section.getByLabel('مدين الصندوق الرئيسي').fill('1000');
  await section.getByLabel('دائن نقل وشحن').fill('100.5');
  await expect(section.locator('[data-opening-difference]')).toContainText('3,399.50');

  await page.evaluate(() => {
    window.calls = [];
    globalThis.mockBalanceRpc = (name, args) => {
      window.calls.push({ name, args });
      return Promise.resolve({ data: null, error: null });
    };
  });
  await section.getByRole('button', { name: 'حفظ أرصدة أول المدة' }).click();
  await expect
    .poll(async () => (await page.evaluate(() => window.calls))[0])
    .toEqual({
      name: 'set_finance_account_openings',
      args: {
        p_as_of: '2026-01-01',
        p_rows: [
          { account: 'cash', amount: 1000 },
          { account: 'bank', amount: 2500 },
          { account: 'transport', amount: -100.5 },
        ],
      },
    });
});
