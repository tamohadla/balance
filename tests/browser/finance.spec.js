import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { item, mockBackend } from './fixture.js';

const customer = { id: 'account-1', name: 'عميل تجريبي', brand_name: 'مصنع تجريبي' };
const invoice = {
  id: 'abcdef12-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  party_id: customer.id,
  party_name: customer.name,
  status: 'pending',
  quantity_review_state: 'approved',
  issue_date: '2026-11-24',
  revision: 3,
};

test('prices a warehouse invoice and submits a separate accountant reference', async ({ page }) => {
  await mockBackend(page, {
    tableRows: {
      finance_sales_register: [invoice],
      finance_adjustment_types: [
        { id: 'type-stencil', name: 'شبلونة', kind: 'charge', active: true },
        { id: 'type-pipes', name: 'خصم مواسير', kind: 'discount', active: true },
        { id: 'type-old', name: 'نوع متوقف', kind: 'charge', active: false },
      ],
      items: [
        { id: 'item-1', main_category: 'محلي', sub_category: 'أقمشة قطنية' },
        { id: 'item-2', main_category: 'محلي', sub_category: 'أقمشة قطنية' },
        { id: 'item-3', main_category: 'محلي', sub_category: 'ريب' },
      ],
    },
  });
  await page.goto('/finance-invoices.html');
  await expect(page.locator('.finance-invoice-state', { hasText: 'معتمدة الكميات' })).toBeVisible();
  // The inventory reference moved from the list into the opened row.
  await expect(page.getByText('#ABCDEF12')).toHaveCount(0);
  await page.evaluate(async () => {
    const { supabase } = await import('/js/supabase-client.js');
    supabase.rpc = (name, args) => {
      if (name === 'archive_finance_register') return supabase.from('finance_sales_register');
      if (name === 'finance_invoice_quick_view') {
        window.quickViewCalls = (window.quickViewCalls || 0) + 1;
        return Promise.resolve({
          data: [
            {
              id: args.p_ids[0],
              approved: false,
              draft: 'none',
              adjustments: [],
              lines: ['قطن', 'قطن', 'ريب'].map((material, index) => ({
                id: 'line' + (index + 1),
                material,
                quantity: 1,
                rolls: 1,
                unit: 'kg',
                price: null,
                amount: null,
              })),
            },
          ],
          error: null,
        });
      }
      if (name === 'finance_invoice_lines') {
        return {
          data: [
            {
              id: 'line1',
              item_id: 'item-1',
              material: 'قطن',
              quantity: 10.125,
              rolls: 2,
              unit: 'kg',
              suggested_price: 20.22,
            },
            {
              id: 'line2',
              item_id: 'item-2',
              material: 'قطن',
              quantity: 1,
              rolls: 1,
              unit: 'kg',
              suggested_price: 16,
            },
            {
              id: 'line3',
              item_id: 'item-3',
              material: 'ريب',
              quantity: 1,
              rolls: 1,
              unit: 'kg',
              suggested_price: 30,
            },
          ].reverse(),
          error: null,
        };
      }
      window.financeRequest = { name, args };
      return { data: null, error: null };
    };
  });
  await page.getByRole('cell', { name: customer.name }).click();
  const lines = page.locator('.finance-detail-row');
  await expect(page.getByRole('button', { name: 'إخفاء البنود' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(lines.getByText('#ABCDEF12')).toBeVisible();
  await expect(lines.locator('tbody td:first-child')).toHaveCount(3);
  await expect(lines).toContainText('لم تُسعّر بعد');
  expect(await page.evaluate(() => window.quickViewCalls)).toBe(1);
  await page.getByRole('button', { name: 'إخفاء البنود' }).click();
  await expect(lines).toHaveCount(0);
  await page.getByRole('button', { name: 'فتح التسعير' }).click();
  await expect(page.getByRole('button', { name: 'طباعة الفاتورة' })).toHaveCount(0);
  await expect(page.locator('#invoice-dialog tbody td:first-child')).toHaveText([
    'قطن',
    'قطن',
    'ريب',
  ]);
  await page.getByLabel('رقم فاتورة المحاسب').fill('٠٠٢٥b');
  await page
    .getByRole('button', { name: /^آخر سعر/ })
    .first()
    .click();
  await page.getByLabel('سعر المجموعة').fill('20.22');
  await page.getByRole('button', { name: 'تطبيق على المجموعة' }).click();
  await expect(page.getByLabel('سعر البند 2')).toHaveValue('20.22');
  await expect(page.getByLabel('سعر البند 3')).toHaveValue('');
  await page.getByRole('button', { name: 'تعبئة آخر الأسعار للحقول الفارغة' }).click();
  await expect(page.getByLabel('سعر البند 2')).toHaveValue('20.22');
  await expect(page.getByLabel('سعر البند 3')).toHaveValue('30');
  await expect(page.getByRole('link', { name: 'عرض الفاتورة في سجل المبيعات' })).toHaveAttribute(
    'href',
    'sales-review.html?group=' + invoice.id,
  );
  await page.getByLabel('خصم الفاتورة').fill('٤٫٧٣');
  await expect(page.locator('#invoice-gross')).toContainText('254.95');
  await expect(page.locator('#invoice-discount')).toContainText('4.73');
  await expect(page.locator('#invoice-total')).toContainText('250.22');
  // Charges and discounts are named lines with their own amounts.
  await page.getByRole('button', { name: 'إضافة بند' }).click();
  const adjustment = page.locator('[data-adjustment]').last();
  await expect(adjustment.locator('option')).toHaveText([
    'اختر النوع',
    'شبلونة · إضافة',
    'خصم مواسير · خصم',
  ]);
  await adjustment.getByLabel('المبلغ').fill('50');
  await page.getByRole('button', { name: 'اعتماد مالي' }).click();
  await expect(page.locator('#invoice-status')).toContainText('اختر نوع ومبلغ كل بند');
  await adjustment.getByLabel('النوع').selectOption('type-stencil');
  await adjustment.getByLabel('ملاحظة').fill('لونين');
  await page.getByRole('button', { name: 'إضافة بند' }).click();
  const discountLine = page.locator('[data-adjustment]').last();
  await discountLine.getByLabel('النوع').selectOption('type-pipes');
  await discountLine.getByLabel('المبلغ').fill('10.50');
  await expect(page.locator('#invoice-charges')).toContainText('50.00');
  await expect(page.locator('#invoice-discount')).toContainText('15.23');
  await expect(page.locator('#invoice-total')).toContainText('289.72');
  await page.getByRole('button', { name: 'إضافة بند' }).click();
  await page.locator('[data-adjustment]').last().getByRole('button', { name: 'حذف' }).click();
  await expect(page.locator('[data-adjustment]')).toHaveCount(2);
  await page.getByRole('button', { name: 'اعتماد مالي' }).click();
  await expect(page.getByText('تم اعتماد الفاتورة.')).toBeVisible();
  expect(await page.evaluate(() => window.financeRequest)).toEqual({
    name: 'save_finance_sales_invoice',
    args: {
      p_group: invoice.id,
      p_revision: 3,
      p_version: 0,
      p_number: '025B',
      p_prices: { line1: 20.22, line2: 20.22, line3: 30 },
      p_discount: 4.73,
      p_approve: true,
      p_adjustments: [
        { type: 'type-stencil', amount: 50, note: 'لونين' },
        { type: 'type-pipes', amount: 10.5, note: null },
      ],
    },
  });
});

test('allows draft pricing while quantities await review', async ({ page }) => {
  await mockBackend(page, {
    tableRows: { finance_sales_register: [{ ...invoice, quantity_review_state: 'recheck' }] },
  });
  await page.goto('/finance-invoices.html');
  await page.evaluate(async () => {
    const { supabase } = await import('/js/supabase-client.js');
    supabase.rpc = async (name) => ({
      data: name === 'finance_invoice_lines' ? [] : null,
      error: null,
    });
  });
  await page.getByRole('button', { name: 'فتح التسعير' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('بانتظار إعادة تدقيق الكميات')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'حفظ مسودة' })).toBeEnabled();
  await expect(dialog.getByRole('button', { name: 'اعتماد مالي' })).toHaveCount(0);
});

test('prints the sorted approved snapshot without interface controls', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const approvedAt = '2026-11-26T10:00:00Z';
  const baseLine = {
    move_date: '2026-11-24',
    quantity: 2,
    rolls: 1,
    unit: 'kg',
    price: 25,
    amount: 50,
  };
  await mockBackend(page, {
    tableRows: {
      finance_sales_register: [{ ...invoice, status: 'approved', approved_at: approvedAt }],
      finance_sales_invoices: [
        {
          source_revision: 3,
          approved_at: approvedAt,
          accountant_number: '001-A',
          discount: 5,
          total: 95,
          adjustments: [
            { type: 't1', name: 'شبلونة', kind: 'charge', amount: 10, note: 'لونين' },
            { type: 't2', name: 'خصم مواسير', kind: 'discount', amount: 10, note: null },
          ],
          lines: [
            {
              ...baseLine,
              id: 'line-1',
              item_id: 'item-1',
              material: 'اسم سابق',
              image_path: 'fabric.png',
            },
            { ...baseLine, id: 'line-2', item_id: 'item-2', material: 'خامة أ' },
          ],
        },
      ],
      items: [
        { id: 'item-1', item_name: 'خامة ب', main_category: 'محلي', sub_category: 'ريب' },
        { id: 'item-2', main_category: 'محلي', sub_category: 'أقمشة قطنية' },
      ],
    },
  });
  await page.route(/^https:\/\/example\.invalid\/.*fabric/, (route) =>
    route.fulfill({
      contentType: 'image/png',
      headers: { 'access-control-allow-origin': '*' },
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGUlEQVR4nGOMqc9jIAUwkaR6VMOohiGlAQAhOAFp6yEH1wAAAABJRU5ErkJggg==',
        'base64',
      ),
    }),
  );
  await page.goto('/finance-invoices.html');
  await page.getByRole('button', { name: 'عرض الفاتورة' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('tbody td:first-child')).toHaveText(['خامة أ', 'خامة ب']);
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const originalTitle = await page.title();
  await page.evaluate(() => {
    window.print = () => {
      window.printTitle = document.title;
    };
  });
  await dialog.getByRole('button', { name: 'طباعة الفاتورة' }).click();
  await expect
    .poll(() => page.evaluate(() => window.printTitle))
    .toBe(`001-A - ${customer.name} - 2026-11-24`);
  await page.emulateMedia({ media: 'print' });
  const sheet = page.locator('.finance-print-sheet');
  await expect(sheet).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(sheet.locator('tbody td:first-child')).toHaveText(['خامة أ', 'خامة ب']);
  await expect(sheet.getByRole('heading')).toHaveText('فاتورة بيع : 001-A');
  await expect(sheet).not.toContainText('#ABCDEF12');
  await expect(sheet).toContainText('95.00');
  await expect(sheet).toContainText('25.00');
  await expect(sheet).toContainText('50.00');
  await expect(sheet).toContainText('إجمالي الكمية: 4 كغ · 2 توب');
  await expect(sheet.locator('.finance-adjustment-list li')).toHaveText([
    /شبلونة.*لونين.*\+ 10\.00/,
    /خصم مواسير.*− 10\.00/,
  ]);
  await expect(sheet.locator('#invoice-discount, .finance-totals')).toContainText('15.00');
  await expect(sheet.getByRole('columnheader', { name: 'تاريخ الحركة' })).toBeVisible();
  expect(
    await sheet.evaluate(
      (element) => element.querySelector('table').offsetWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await expect(sheet.locator('tbody tr').first()).toContainText('2026-11-24');
  await expect(sheet.locator('img')).toHaveCount(1);
  expect(await sheet.locator('img').evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(sheet.locator('a, button, input')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveTitle(originalTitle);
  await page.emulateMedia({ media: 'screen' });

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'تنزيل PDF' }).click(),
  ]);
  expect(download.suggestedFilename().replaceAll('_', ' ')).toBe(
    `001-A - ${customer.name} - 2026-11-24.pdf`,
  );
  const path = testInfo.outputPath('invoice.pdf');
  await download.saveAs(path);
  const pdf = await readFile(path);
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.includes('127.0.0.1')).toBe(false);
});

test('shows customer invoices and approved net sales on a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date('2026-11-26T12:00:00Z'));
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
        {
          ...invoice,
          id: 'return-1',
          issue_date: '2026-11-25',
          status: 'approved',
          approved_at: '2026-11-25',
          total: -40.44,
          is_return: true,
          accountant_number: 'RETURN-1',
        },
      ],
      finance_customer_sales: [{ party_id: customer.id, sales: 200, returns: 40.44, net: 159.56 }],
    },
  });
  await page.goto('/finance-customers.html');
  await page.getByRole('link', { name: customer.name }).click();
  await expect(page.getByRole('heading', { name: customer.name })).toBeVisible();
  await expect(page.locator('.review-stats')).toContainText('159.56');
  await expect(page.locator('#finance-months meter')).toHaveCount(2);
  await expect(page.locator('#finance-last-sale')).toHaveText('2026-11-24');
  await page.getByRole('button', { name: 'الفواتير', exact: true }).click();
  await expect(page.getByText('001-A')).toBeVisible();
  await page.getByLabel('من تاريخ').fill('2026-11-25');
  await page.getByLabel('إلى تاريخ').fill('2026-11-25');
  await expect(page.getByText('001-A')).toBeHidden();
  await expect(page.getByText('RETURN-1', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'نظرة عامة', exact: true }).click();
  await expect(page.locator('[data-period-total="returns"]')).toContainText('40.44');
  await expect(page.locator('[data-period-total="net"]')).toContainText('-40.44');
  const preset = page.locator('[name="period-preset"]');
  await preset.selectOption('current');
  await expect(page.getByLabel('من تاريخ')).toHaveValue('2026-11-01');
  await expect(page.getByLabel('إلى تاريخ')).toHaveValue('2026-11-30');
  await preset.selectOption('all');
  await expect(page.locator('[data-period-total="net"]')).toContainText('159.56');
  await page.getByRole('button', { name: 'الفواتير', exact: true }).click();
  await expect(page.getByText('001-A')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('records receipts and shows the customer statement with a running balance', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-26T12:00:00Z'));
  const approved = { ...invoice, status: 'approved', approved_at: '2026-11-24', total: 200 };
  await mockBackend(page, {
    tableRows: {
      business_contacts: [customer],
      finance_sales_register: [approved],
      finance_customer_ledger: [
        {
          entry_date: '2026-11-26',
          kind: 'receipt',
          source_id: 'receipt-1',
          number: '3',
          amount: -50,
          method: 'cash',
          recorded_at: '2026-11-26T09:00:00Z',
        },
        {
          entry_date: '2026-11-25',
          kind: 'return',
          source_id: 'return-1',
          number: 'RETURN-1',
          amount: -40.44,
          recorded_at: '2026-11-25T09:00:00Z',
        },
        {
          entry_date: '2026-11-24',
          kind: 'invoice',
          source_id: invoice.id,
          number: '001-A',
          amount: 200,
          recorded_at: '2026-11-24T09:00:00Z',
        },
        {
          entry_date: '2026-10-01',
          kind: 'opening',
          source_id: 'opening-1',
          description: 'رصيد مدور',
          amount: 100,
        },
        {
          entry_date: '2026-11-26',
          kind: 'receipt',
          source_id: 'receipt-2',
          number: '4',
          description: 'شيك مرتجع',
          amount: 0,
          method: 'cheque',
          voided_at: '2026-11-26T10:00:00Z',
          recorded_at: '2026-11-26T09:30:00Z',
        },
      ],
      finance_receipts: [
        {
          id: 'receipt-2',
          number: 4,
          receipt_date: '2026-11-26',
          method: 'cheque',
          amount: 75,
          reference: 'CHQ-9',
          due_date: '2026-12-20',
          voided_at: '2026-11-26T10:00:00Z',
          void_reason: 'شيك مرتجع',
        },
        { id: 'receipt-1', number: 3, receipt_date: '2026-11-26', method: 'cash', amount: 50 },
      ],
    },
  });
  await page.goto('/finance-customers.html?customer=' + customer.id);
  await expect(page.locator('#finance-balance')).toHaveText('209.56 ج.م عليه');
  await expect(page.locator('#finance-last-receipt')).toContainText('2026-11-26');

  await page.getByRole('button', { name: 'كشف الحساب' }).click();
  const statement = page.locator('#finance-statement');
  await expect(statement.locator('tbody tr')).toHaveCount(5);
  await expect(statement.locator('tbody tr').first()).toContainText('رصيد افتتاحي');
  await expect(statement.locator('tfoot')).toContainText('209.56 ج.م عليه');
  await expect(statement.locator('.finance-voided')).toContainText('شيك مرتجع');
  // A period start folds earlier entries into the balance brought forward.
  await page.getByLabel('من تاريخ').fill('2026-11-25');
  await expect(statement.locator('.finance-statement-brought')).toContainText('300.00 ج.م عليه');
  await expect(statement.locator('tbody tr')).toHaveCount(4);

  await page.getByRole('button', { name: 'سندات القبض' }).click();
  await expect(page.locator('#finance-receipts tbody tr')).toHaveCount(2);
  await expect(page.locator('#finance-receipts')).toContainText('RV-00004');
  await expect(page.locator('#finance-receipts')).toContainText('استحقاق 2026-12-20');
  await expect(page.locator('[data-void-receipt]')).toHaveCount(1);

  await page.evaluate(() => {
    window.accountRequests = [];
    globalThis.mockBalanceRpc = (name, args) => {
      window.accountRequests.push({ name, args });
      return Promise.resolve({ data: 5, error: null });
    };
  });
  await page.getByRole('button', { name: 'سند قبض', exact: true }).click();
  const form = page.locator('#account-dialog');
  await expect(form.getByLabel('البنك')).toBeHidden();
  await form.getByRole('button', { name: 'حفظ السند' }).click();
  await expect(form.locator('[data-account-feedback]')).toContainText('راجع بيانات السند');
  await form.getByLabel('المبلغ').fill('١٢٠٫٥');
  await form.getByLabel('طريقة الدفع').selectOption('cheque');
  await form.getByLabel('المرجع').fill('CHQ-10');
  await form.getByLabel('البنك').fill('البنك العربي');
  await form.getByLabel('تاريخ الاستحقاق').fill('2027-01-15');
  await form.getByRole('button', { name: 'حفظ السند' }).click();
  await expect(form).toBeHidden();
  const [receipt] = await page.evaluate(() => window.accountRequests);
  expect(receipt.name).toBe('create_finance_receipt');
  expect(receipt.args).toMatchObject({
    p_party: customer.id,
    p_date: '2026-11-26',
    p_method: 'cheque',
    p_amount: 120.5,
    p_reference: 'CHQ-10',
    p_bank: 'البنك العربي',
    p_due_date: '2027-01-15',
    p_note: null,
  });
  expect(receipt.args.p_id).toMatch(/^[0-9a-f-]{36}$/);

  await page.locator('[data-void-receipt]').click();
  await form.getByRole('button', { name: 'تأكيد الإلغاء' }).click();
  await expect(form.locator('[data-account-feedback]')).toHaveText('اكتب سبب الإلغاء.');
  await form.getByLabel('سبب الإلغاء').fill('خطأ إدخال');
  await form.getByRole('button', { name: 'تأكيد الإلغاء' }).click();
  await expect(form).toBeHidden();
  expect((await page.evaluate(() => window.accountRequests))[1]).toEqual({
    name: 'void_finance_receipt',
    args: { p_id: 'receipt-1', p_reason: 'خطأ إدخال' },
  });

  await page.getByRole('button', { name: 'الرصيد الافتتاحي' }).click();
  await expect(form.getByLabel('المبلغ')).toHaveValue('100.00');
  await form.getByLabel('الاتجاه').selectOption('credit');
  await form.getByRole('button', { name: 'حفظ الرصيد' }).click();
  await expect(form).toBeHidden();
  expect((await page.evaluate(() => window.accountRequests))[2]).toEqual({
    name: 'set_finance_opening_balance',
    args: {
      p_party: customer.id,
      p_as_of: '2026-10-01',
      p_amount: -100,
      p_note: 'رصيد مدور',
    },
  });
});

test('customer account viewers see the statement without recording actions', async ({ page }) => {
  await mockBackend(page, {
    role: 'assistant',
    permissions: { finance_customers: 'read' },
    tableRows: {
      business_contacts: [customer],
      finance_customer_ledger: [
        { entry_date: '2026-11-26', kind: 'receipt', source_id: 'r', number: '1', amount: -20 },
      ],
      finance_receipts: [
        { id: 'r', number: 1, receipt_date: '2026-11-26', method: 'transfer', amount: 20 },
      ],
      finance_accounts: [
        { id: 'ar', name: 'ذمم العملاء', system_key: 'receivables' },
        { id: 'goods', name: 'مبيعات البضائع', system_key: 'sales_goods' },
        { id: 'disc', name: 'خصومات', system_key: 'invoice_discounts' },
        { id: 'pipes', name: 'خصم مواسير', parent_id: 'disc' },
      ],
      finance_journal: [
        { entry_date: '2026-11-20', source: 'invoice', account_id: 'ar', amount: 460 },
        { entry_date: '2026-11-20', source: 'invoice', account_id: 'goods', amount: -500 },
        { entry_date: '2026-11-20', source: 'invoice', account_id: 'pipes', amount: 40 },
      ],
    },
  });
  await page.goto('/finance-customers.html?customer=' + customer.id);
  await expect(page.locator('#finance-balance')).toHaveText('20.00 ج.م له');
  const breakdown = page.locator('#finance-breakdown');
  await expect(breakdown).toContainText('صافي ثمن البضائع');
  await expect(breakdown.locator('tr', { hasText: 'خصم مواسير' })).toContainText('− 40.00 ج.م');
  await expect(breakdown.locator('tr', { hasText: 'صافي الفواتير' })).toContainText('460.00 ج.م');
  await expect(page.getByRole('button', { name: 'سند قبض', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'سندات القبض' }).click();
  await expect(page.locator('#finance-receipts')).toContainText('تحويل بنكي');
  await expect(page.locator('[data-void-receipt]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'طلبات قيد التنفيذ' })).toHaveCount(0);
});

test('estimates the customer orders that are not executed yet', async ({ page }) => {
  const line = (quantity, rolls, price) => ({
    id: `line-${price}`,
    item_id: item.id,
    quantity,
    rolls,
    price,
    amount: quantity * price,
  });
  const fresh = { ...item, id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', item_name: 'خامة جديدة' };
  await mockBackend(page, {
    materialRows: [item, fresh],
    tableRows: {
      business_contacts: [customer],
      customer_orders: [
        {
          id: 'order-aaaa-1',
          created_at: '2026-12-10T09:00:00Z',
          status: 'confirmed',
          note: 'تسليم الأسبوع القادم',
          customer_order_lines: [{ item_id: item.id, qty_rolls: 4 }],
        },
        {
          id: 'order-bbbb-2',
          created_at: '2026-12-12T09:00:00Z',
          status: null,
          customer_order_lines: [{ item_id: fresh.id, qty_rolls: 1 }],
        },
        {
          id: 'order-done-3',
          created_at: '2026-12-01T09:00:00Z',
          status: 'executed',
          customer_order_lines: [{ item_id: item.id, qty_rolls: 50 }],
        },
      ],
      finance_sales_invoices: [
        { id: 'inv-1', approved_at: '2026-11-01', is_return: false, lines: [line(40, 2, 10)] },
        { id: 'inv-2', approved_at: '2026-11-05', is_return: false, lines: [line(60, 2, 15)] },
        { id: 'ret-1', approved_at: '2026-11-06', is_return: true, lines: [line(5, 1, 1)] },
      ],
    },
  });
  await page.goto('/finance-customers.html?customer=' + customer.id);
  // Average price (400 + 900) / 100 = 13 per kg, 25 kg per roll: 5 rolls ≈ 1,625.
  await expect(page.locator('#finance-open-orders-stat')).toHaveText('1,625.00 ج.م · 2 طلب');
  await page.getByRole('button', { name: 'عرض الطلبات' }).click();
  const panel = page.locator('#finance-orders-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('[data-open-order]')).toHaveCount(2);
  await expect(panel.locator('[data-open-orders-total]')).toHaveText('1,625.00 ج.م');
  const confirmed = panel.locator('[data-open-order="order-aaaa-1"]');
  await expect(confirmed).toContainText('مؤكد');
  await expect(confirmed).toContainText('13.00 ج.م / كغ');
  await expect(confirmed).toContainText('1,300.00 ج.م');
  // The new item was never sold: it takes the cotton sub-group average.
  const draft = panel.locator('[data-open-order="order-bbbb-2"]');
  await expect(draft).toContainText('مسودة');
  await expect(draft).toContainText('وسط المجموعة الفرعية (قطن)');
  await expect(draft).toContainText('325.00 ج.م');
  await expect(panel).not.toContainText('ORDER-DO');
  await expect(confirmed.getByRole('link')).toHaveAttribute('href', 'orders.html?id=order-aaaa-1');
});

test('splits the customer account into seasons', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-26T12:00:00Z'));
  const season = (id, name, startsOn, extra = {}) => ({
    id,
    party_id: customer.id,
    name,
    starts_on: startsOn,
    sales: 0,
    returns: 0,
    paid: 0,
    carried_in: 0,
    balance: 0,
    invoice_count: 0,
    ...extra,
  });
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
        {
          ...invoice,
          id: 'draft-1',
          issue_date: '2026-11-25',
          status: 'priced',
          priced_total: 45,
          accountant_number: 'D-1',
        },
      ],
      finance_customer_ledger: [
        { entry_date: '2026-10-01', kind: 'opening', source_id: 'o', amount: 70 },
        { entry_date: '2026-10-02', kind: 'invoice', source_id: 'summer-sale', amount: 500 },
        {
          entry_date: '2026-10-03',
          kind: 'receipt',
          source_id: 'summer-payment',
          number: '2',
          amount: -470,
        },
        {
          entry_date: '2026-11-24',
          kind: 'invoice',
          source_id: invoice.id,
          number: '001-A',
          amount: 200,
        },
        { entry_date: '2026-11-25', kind: 'receipt', source_id: 'r1', number: '1', amount: -120 },
      ],
      finance_receipts: [
        { id: 'r1', number: 1, receipt_date: '2026-11-25', method: 'cash', amount: 120 },
      ],
      finance_season_summary: [
        season('summer', 'صيف 2026', '2026-05-01', {
          closed_at: '2026-10-30T10:00:00Z',
          closing_balance: 30,
          carried_to: 'winter',
          sales: 500,
          paid: 470,
          invoice_count: 3,
        }),
        season('winter', 'شتاء 2026', '2026-11-01', {
          sales: 200,
          paid: 100,
          carried_in: 30,
          balance: 130,
          invoice_count: 1,
          draft_count: 1,
          estimate: 45,
        }),
      ],
      finance_invoice_season_map: [
        { invoice_id: 'summer-sale', season_id: 'summer', manual: true },
        { invoice_id: invoice.id, season_id: 'winter', manual: false },
        { invoice_id: 'draft-1', season_id: 'winter', manual: false },
      ],
      finance_receipt_allocations: [
        { id: 'a2', receipt_id: 'summer-payment', season_id: 'summer', amount: 470 },
        { id: 'a1', receipt_id: 'r1', season_id: 'winter', amount: 100 },
      ],
    },
  });
  await page.goto('/finance-customers.html?customer=' + customer.id);
  await expect(page.locator('#finance-balance')).toHaveText('180.00 ج.م عليه');
  await page.getByRole('button', { name: 'المواسم' }).click();
  const panel = page.locator('#finance-seasons');
  // 180 total, 130 held by the open winter season: 50 stays general.
  await expect(panel.locator('.finance-season-general')).toContainText('50.00 ج.م عليه');
  await expect(panel.locator('.finance-season').first()).toContainText('شتاء 2026');
  await expect(panel.locator('.finance-season').first()).toContainText('مرحّل إليه');
  await expect(panel.locator('.finance-season-closed')).toContainText('رُحّل الباقي إلى شتاء 2026');
  await expect(panel.locator('[data-close-season]')).toHaveCount(1);
  await expect(panel.locator('.finance-season').first()).toContainText('مبيعات جارية');
  await expect(panel.locator('.finance-season').first()).toContainText('1 غير معتمدة');
  await expect(panel.locator('.finance-season-estimate')).toContainText('45.00');
  await expect(panel.locator('.finance-season-closed')).toContainText('مقفل نهائيًا');

  await panel.locator('[data-season-statement="winter"]').click();
  await expect(page.locator('#finance-statement tfoot')).toContainText('130.00 ج.م عليه');
  await page.locator('#statement-scope').selectOption('general');
  await expect(page.locator('#finance-statement tfoot')).toContainText('50.00 ج.م عليه');
  await page.getByRole('button', { name: 'سندات القبض' }).click();
  await expect(page.locator('#finance-receipts')).toContainText('شتاء 2026: 100.00 ج.م');
  await expect(page.locator('#finance-receipts')).toContainText('الباقي رصيد عام: 20.00 ج.م');

  await page.getByRole('button', { name: 'الفواتير', exact: true }).click();
  // Unapproved invoices take part in seasons too.
  await expect(page.getByLabel('موسم الفاتورة D-1')).toBeVisible();
  const select = page.getByLabel('موسم الفاتورة 001-A');
  await expect(select.locator('option')).toHaveText(['تلقائي (شتاء 2026)', 'شتاء 2026']);

  await page.evaluate(() => {
    window.accountRequests = [];
    globalThis.mockBalanceRpc = (name, args) => {
      window.accountRequests.push({ name, args });
      return Promise.resolve({ data: null, error: null });
    };
  });
  await select.selectOption('winter');
  await expect
    .poll(() => page.evaluate(() => window.accountRequests[0]))
    .toEqual({
      name: 'set_finance_invoice_season',
      args: { p_invoice: invoice.id, p_season: 'winter' },
    });

  // Arabic-Indic digits turn into 0-9 as they are typed.
  await page.getByRole('button', { name: 'سند قبض', exact: true }).click();
  const form = page.locator('#account-dialog');
  await form.getByLabel('المبلغ').fill('٧٥٫٢٥');
  await expect(form.getByLabel('المبلغ')).toHaveValue('75.25');
  await expect(form.getByLabel('تُحسب على موسم')).toHaveValue('auto');
  await form.getByRole('button', { name: 'حفظ السند' }).click();
  await expect(form).toBeHidden();
  const requests = await page.evaluate(() => window.accountRequests);
  expect(requests[1].name).toBe('create_finance_receipt');
  expect(requests[2]).toEqual({
    name: 'set_finance_receipt_allocations',
    args: {
      p_receipt: requests[1].args.p_id,
      p_allocations: [{ season: 'winter', amount: 75.25 }],
    },
  });

  await page.getByRole('button', { name: 'سندات القبض' }).click();
  await page.locator('[data-allocate-receipt="r1"]').click();
  await expect(form.getByLabel('شتاء 2026')).toHaveValue('100.00');
  await expect(form.locator('[data-allocation-rest]')).toHaveText('20.00 ج.م');
  await form.getByLabel('شتاء 2026').fill('130');
  await expect(form.locator('[data-allocation-rest]')).toHaveText('المجموع أكبر من مبلغ السند');
  await form.getByRole('button', { name: 'حفظ التوزيع' }).click();
  await expect(form.locator('[data-account-feedback]')).toHaveText(
    'مجموع التوزيع أكبر من مبلغ السند.',
  );
  await form.getByLabel('شتاء 2026').fill('120');
  await form.getByRole('button', { name: 'حفظ التوزيع' }).click();
  await expect(form).toBeHidden();
  expect((await page.evaluate(() => window.accountRequests))[3]).toEqual({
    name: 'set_finance_receipt_allocations',
    args: { p_receipt: 'r1', p_allocations: [{ season: 'winter', amount: 120 }] },
  });

  await page.getByRole('button', { name: 'المواسم' }).click();
  await page.getByRole('button', { name: 'بدء موسم جديد' }).click();
  await expect(form).toContainText('2026-11-01');
  await form.getByLabel('اسم الموسم').fill('ربيع 2027');
  await form.getByRole('button', { name: 'بدء الموسم' }).click();
  await expect(form).toBeHidden();
  expect((await page.evaluate(() => window.accountRequests))[4]).toEqual({
    name: 'start_customer_season',
    args: {
      p_opening: 0,
      p_transfer: false,
      p_locked: false,
      p_as_of: null,
      p_party: customer.id,
      p_name: 'ربيع 2027',
      p_starts_on: '2026-11-26',
      p_note: null,
    },
  });

  await page.getByRole('button', { name: 'بدء موسم جديد' }).click();
  await form.getByLabel('اسم الموسم').fill('صيف 2027');
  await form.getByLabel('قفل مبيعات الموسم').check();
  await form.locator('[name="amount"]').fill('25.50');
  await form.locator('[name="source"]').selectOption('transfer');
  await form.getByRole('button', { name: 'بدء الموسم' }).click();
  await expect(form).toBeHidden();
  expect((await page.evaluate(() => window.accountRequests))[5]).toMatchObject({
    name: 'start_customer_season',
    args: { p_opening: 25.5, p_transfer: true, p_as_of: '2026-10-01', p_locked: true },
  });
  await panel.locator('[data-lock-sales="winter"]').click();
  await form.getByRole('button', { name: 'تأكيد' }).click();
  await expect(form).toBeHidden();
  expect((await page.evaluate(() => window.accountRequests))[6]).toEqual({
    name: 'set_season_sales_lock',
    args: { p_season: 'winter', p_locked: true },
  });

  await panel.locator('[data-season-opening="winter"]').click();
  await expect(form).toContainText('تعديل الرصيد الافتتاحي · شتاء 2026');
  await expect(form).toContainText('حاليًا 70.00 ج.م عليه');
  await form.getByLabel('المبلغ').fill('40');
  await form.getByLabel('الاتجاه').selectOption('credit');
  await form.getByLabel('انقل الفرق من الرصيد الافتتاحي العام').check();
  await form.getByRole('button', { name: 'حفظ الرصيد' }).click();
  await expect(form).toBeHidden();
  expect((await page.evaluate(() => window.accountRequests))[7]).toEqual({
    name: 'set_season_opening',
    args: { p_season: 'winter', p_opening: -40, p_as_of: '2026-11-26', p_general: true },
  });

  await page.locator('[data-close-season="winter"]').click();
  await expect(form.locator('.finance-warning')).toContainText('1 فاتورة غير معتمدة');
  await expect(form).toContainText('130.00 ج.م عليه');
  await form.getByRole('button', { name: 'السماح بكامل الرصيد' }).click();
  await form.getByRole('button', { name: 'تأكيد الإقفال النهائي' }).click();
  await expect(form).toBeHidden();
  expect((await page.evaluate(() => window.accountRequests))[8]).toEqual({
    name: 'settle_customer_season',
    args: { p_season: 'winter', p_carry_to: null, p_allowance: 130, p_expected: 130 },
  });
});

const salesTables = {
  stock_entry_groups: [{ id: invoice.id, created_at: '2026-11-24T18:00:00Z', source: 'manual' }],
  stock_moves: [
    {
      id: 'line-1',
      entry_group_id: invoice.id,
      items: item,
      move_date: '2026-11-24',
      qty_main_out: 10,
      qty_rolls_out: 1,
    },
  ],
};

test('sales review opens the chosen financial invoice directly for an administrator', async ({
  page,
}) => {
  await mockBackend(page, {
    tableRows: {
      ...salesTables,
      finance_sales_register: [
        { ...invoice, status: 'approved', approved_at: '2026-11-24', total: 200 },
      ],
      finance_sales_invoices: [
        { approved_at: '2026-11-24', total: 200, accountant_number: '001-A', lines: [] },
      ],
    },
  });
  await page.goto('/sales-review.html?group=' + invoice.id);
  await page.getByRole('link', { name: 'التسعير المالي' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('001-A');
  await expect(page.getByRole('dialog')).toContainText('#ABCDEF12');
});

test('sales access alone does not reveal the financial shortcut', async ({ page }) => {
  await mockBackend(page, {
    role: 'assistant',
    permissions: { sales: 'manage' },
    tableRows: salesTables,
  });
  await page.goto('/sales-review.html?group=' + invoice.id);
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('link', { name: 'التسعير المالي' })).toHaveCount(0);
});

test('switches between cards and table and sorts customer accounts', async ({ page }) => {
  const other = { id: 'account-2', name: 'اسم آخر', brand_name: 'مصنع النور' };
  await mockBackend(page, {
    tableRows: {
      business_contacts: [customer, other],
      finance_sales_register: [
        { ...invoice, approved_at: '2026-11-24', total: 100, quantity_m: 40, rolls: 2 },
        {
          ...invoice,
          id: 'other-sale',
          party_id: other.id,
          issue_date: '2026-11-27',
          priced_total: 12,
          line_count: 2,
          priced_lines: 1,
        },
      ],
    },
  });
  await page.goto('/finance-customers.html');
  await expect(page.locator('.finance-customer-card')).toHaveCount(2);
  await expect(
    page.locator('.finance-customer-card').filter({ hasText: customer.name }),
  ).toContainText('40 م · 2 توب');
  // A draft's priced lines count toward the customer's total before approval.
  await expect(
    page.locator('.finance-customer-card').filter({ hasText: other.name }),
  ).toContainText('12.00');
  await page.getByLabel('ترتيب العملاء').selectOption('net');
  await expect(page.locator('.finance-customer-card').first()).toContainText(customer.name);
  await page.getByLabel('ترتيب العملاء').selectOption('recent');
  await expect(page.locator('.finance-customer-card').first()).toContainText(other.name);
  await page.getByRole('button', { name: 'جدول', exact: true }).click();
  await expect(page.getByRole('table')).toBeVisible();
  await page.getByRole('searchbox', { name: 'بحث' }).fill('مصنع النور');
  await expect(page.getByRole('link', { name: customer.name })).toHaveCount(0);
  await expect(page.getByRole('link', { name: other.name })).toBeVisible();
});

test('repricing opens all deliveries with old prices and one discount', async ({ page }) => {
  const row = {
    ...invoice,
    status: 'approved',
    needs_reprice: true,
    paper_date: '2026-11-25',
    accountant_number: '023B',
    approved_at: '2026-11-24',
    version: 1,
    total: 95,
  };
  const line = {
    id: 'old',
    item_id: 'item-1',
    material: 'قطن',
    quantity: 10,
    rolls: 1,
    unit: 'kg',
    price: 10,
    amount: 100,
  };
  await mockBackend(page, {
    tableRows: {
      finance_sales_register: [row],
      finance_sales_invoices: [{ ...row, lines: [line], source_revision: 2, discount: 5 }],
      items: [{ id: 'item-1', item_name: 'قطن' }],
    },
  });
  await page.goto('/finance-invoices.html');
  await page.evaluate(async (line) => {
    const { supabase } = await import('/js/supabase-client.js');
    supabase.rpc = async (name) =>
      name === 'pending_delivery_prices'
        ? { data: { lines: [{ id: 'new', price: 13 }], discount: 7, adjustments: [] } }
        : { data: [line, { ...line, id: 'new', price: null, amount: null }] };
  }, line);
  await page.getByRole('button', { name: 'إعادة التسعير' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[data-price]')).toHaveCount(2);
  await expect(dialog.locator('[data-id=old][data-price]')).toHaveValue('10');
  await expect(dialog.locator('[data-id=new][data-price]')).toHaveValue('13');
  await expect(dialog.locator('[name=discount]')).toHaveValue('7');
  await expect(dialog.getByRole('button', { name: 'اعتماد مالي' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'حفظ مسودة' })).toHaveCount(0);
});

test('the finance home summarises sales, receipts, debt aging, seasons and cheques', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-15T10:00:00Z'));
  await mockBackend(page, {
    role: 'assistant',
    permissions: { finance_customers: 'read' },
    tableRows: {
      business_contacts: [customer],
      finance_sales_register: [
        { ...invoice, status: 'approved', approved_at: 'x', total: 1000, issue_date: '2026-12-02' },
        {
          ...invoice,
          id: 'old',
          status: 'approved',
          approved_at: 'x',
          total: 400,
          issue_date: '2026-08-01',
        },
        { ...invoice, id: 'draft', status: 'priced', priced_total: 250, issue_date: '2026-12-05' },
      ],
      finance_receipts: [
        {
          id: 'r1',
          party_id: customer.id,
          number: 1,
          receipt_date: '2026-12-15',
          method: 'cash',
          amount: 300,
        },
        {
          id: 'r2',
          party_id: customer.id,
          number: 2,
          receipt_date: '2026-12-10',
          method: 'cheque',
          amount: 200,
          bank: 'بنك تجريبي',
          due_date: '2026-12-18',
        },
      ],
      finance_customer_balances: [
        { party_id: customer.id, balance: 900, last_receipt: '2026-12-15' },
      ],
      finance_customer_ledger: [
        { party_id: customer.id, entry_date: '2026-08-01', amount: 400 },
        { party_id: customer.id, entry_date: '2026-12-02', amount: 1000 },
        { party_id: customer.id, entry_date: '2026-12-10', amount: -200 },
        { party_id: customer.id, entry_date: '2026-12-15', amount: -300 },
      ],
      finance_season_summary: [
        {
          id: 's1',
          party_id: customer.id,
          name: 'شتوي 26',
          starts_on: '2026-09-01',
          sales: 1000,
          paid: 500,
          balance: 500,
          draft_count: 1,
          estimate: 250,
        },
      ],
    },
  });
  await page.goto('/finance-home.html');
  await expect(page.getByRole('heading', { name: 'ملخص الحسابات', level: 1 })).toBeVisible();
  const stats = page.locator('.finance-home-stats');
  await expect(stats).toContainText('1,000.00 ج.م');
  await expect(stats).toContainText('500.00 ج.م');
  await expect(stats).toContainText('900.00 ج.م');
  // 500 paid settles the August invoice and 100 of December's.
  await expect(page.locator('[data-bucket="current"]')).toContainText('900.00 ج.م');
  await expect(page.locator('[data-bucket="older"]')).toContainText('0.00 ج.م');
  await expect(page.locator('.finance-home-alerts')).toContainText(
    '1 فاتورة مسعّرة بانتظار الاعتماد',
  );
  await expect(page.locator('#home-seasons-title + .finance-table')).toContainText('مبيعات جارية');
  await expect(page.locator('#home-cheques')).toContainText('بنك تجريبي');
  await expect(page.getByRole('link', { name: 'تسجيل دفعة من صفحة العميل' })).toHaveCount(0);
  await page.getByLabel('الفترة').selectOption('last-month');
  await expect(stats).toContainText('0 سند');
  await expect(page.locator('#finance-section-nav [aria-current="page"]')).toHaveText(
    'ملخص الحسابات',
  );
});
