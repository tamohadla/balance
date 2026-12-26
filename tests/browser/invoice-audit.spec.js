import { test, expect } from '@playwright/test';
import { mockBackend } from './fixture.js';

const first = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const second = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

for (const width of [390, 960, 1440]) {
  test(`review-only accountant can approve quantities and flag the next invoice at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockBackend(page, {
      role: 'assistant',
      permissions: { invoice_quantity_review: 'manage' },
    });
    await page.addInitScript(
      ({ first, second }) => {
        const fixture = { first, second, calls: [] };
        window.invoiceReviewFixture = fixture;
        const examples = [
          { id: fixture.first, name: 'عميل تجريبي', state: 'pending', financial_state: 'approved' },
          { id: fixture.second, name: 'عميل المرتجع', state: 'pending', is_return: true },
        ];
        const lines = [
          {
            id: '1',
            item_name: 'قطن رسمة 17001',
            main_category: 'صيفي',
            color_name: 'زيتي',
            color_code: '1',
            move_date: '2026-12-04',
            unit_type: 'kg',
            quantity: 12,
            rolls: 2,
          },
          {
            id: '2',
            item_name: 'لينن',
            main_category: 'صيفي',
            color_name: 'بيج',
            color_code: '2',
            move_date: '2026-12-04',
            unit_type: 'm',
            quantity: 24,
            rolls: 3,
          },
        ];
        window.mockBalanceRpc = async (name, args) => {
          fixture.calls.push({ name, args });
          if (['quantity_review_list', 'quantity_review_archive_list'].includes(name)) {
            return {
              data: {
                summary: { invoices: 2, lines: 4, rolls: 10 },
                pending: examples.filter(({ state }) => state === 'pending').length,
                approved: examples.filter(({ state }) => state === 'approved').length,
                correction: examples.filter(({ state }) => state === 'correction').length,
                rows: examples
                  .filter(({ state }) => !args.p_state || state === args.p_state)
                  .map((row) => ({
                    ...row,
                    customer: row.name,
                    issue_date: '2026-12-04',
                    lines: 2,
                    rolls: 5,
                    kg: 12,
                    metres: 24,
                  })),
              },
            };
          }
          const invoice = examples.find(({ id }) => id === args.p_group);
          if (name === 'quantity_review_action') {
            invoice.state = args.p_action === 'approve' ? 'approved' : 'correction';
            invoice.number = args.p_number;
            invoice.note = args.p_note;
            return { data: null };
          }
          return {
            data: {
              ...invoice,
              party_name: invoice.name,
              lines,
              token: 'current-version',
              history: invoice.note
                ? [
                    {
                      action: 'discrepancy',
                      note: invoice.note,
                      actor_name: 'المحاسب',
                      created_at: '2026-12-04T12:30:00Z',
                    },
                  ]
                : [],
            },
          };
        };
      },
      { first, second },
    );
    await page.clock.setFixedTime(new Date('2026-12-04T22:15:00Z'));
    await page.goto('/invoice-audit.html');

    await expect(page.getByRole('link', { name: 'الفواتير المالية' })).toHaveCount(0);
    await expect(page.locator('#audit-settings')).toHaveCount(0);
    await expect(page.getByText('معتمدة ماليًا', { exact: true })).toBeVisible();
    await expect(page.locator('#audit-invoices table')).toHaveCount(width >= 960 ? 1 : 0);
    await expect(page.locator('#audit-more')).toHaveCount(0);
    const cards = page.locator('#audit-stats');
    await expect(cards.locator('strong')).toHaveText(['2', '0', '0']);
    await cards.getByRole('button', { name: /معتمد التدقيق/ }).click();
    await expect(page.getByLabel('الحالة')).toHaveValue('approved');
    await cards.getByRole('button', { name: /يحتاج تدقيق/ }).click();
    await expect(page.getByLabel('الحالة')).toHaveValue('pending');
    const today = page.getByRole('button', { name: 'اليوم' });
    await expect(today).toHaveCSS(
      'min-height',
      width <= 768 ? '44px' : width >= 1200 ? '34px' : '40px',
    );
    await today.click();
    await expect(today).toHaveCSS('border-top-color', 'rgb(8, 127, 120)');
    await expect(page.getByLabel('من تاريخ')).toHaveValue('2026-12-05');
    await page.getByRole('button', { name: 'منذ أسبوع' }).click();
    await expect(page.getByLabel('من تاريخ')).toHaveValue('2026-11-29');
    await page.getByRole('button', { name: 'منذ شهر' }).click();
    await expect(page.getByLabel('من تاريخ')).toHaveValue('2026-11-06');
    await page.getByRole('button', { name: 'مسح الفلتر' }).click();
    await expect(page.getByLabel('من تاريخ')).toHaveValue('');
    await page.getByRole('button', { name: 'فتح الفاتورة' }).first().click();
    const detail = page.locator('#audit-detail');
    await expect(detail.getByRole('heading', { name: 'عميل تجريبي' })).toBeVisible();
    await expect(detail.locator('#audit-lines table')).toHaveCount(width >= 960 ? 1 : 0);
    if (width >= 960) {
      await expect(page.locator('#audit-invoices .audit-expanded #audit-detail')).toBeVisible();
      await expect(page.locator('.audit-table-wrap').first()).toHaveCSS('overflow-y', 'visible');
      await page.setViewportSize({ width: 390, height: 850 });
      await expect(detail.locator('article.audit-line')).toHaveCount(2);
      await page.setViewportSize({ width, height: 850 });
      await expect(detail.locator('tr.audit-line')).toHaveCount(2);
    }
    await expect(detail.locator('.audit-line')).toHaveCount(2);
    await expect(detail.getByText('رقم الرسمة')).toBeVisible();
    await expect(detail.getByText('متر', { exact: true }).first()).toBeVisible();
    await expect(detail.getByRole('checkbox')).toHaveCount(0);
    await expect(
      page.locator('body').evaluate((body) => body.scrollWidth),
    ).resolves.toBeLessThanOrEqual(width);
    await page.getByRole('button', { name: 'اعتماد الكميات', exact: true }).click();
    const approval = page.getByRole('dialog');
    const input = approval.getByLabel('رقم الفاتورة المحاسبي / الورقي');
    await expect(input).toHaveCSS('font-size', width <= 768 ? '16px' : '14px');
    await input.fill('١٢٣٤b');
    await approval.getByRole('button', { name: 'تأكيد اعتماد الكميات' }).click();
    await expect(approval.getByRole('alert')).toContainText('ثلاثة أرقام');
    await input.fill('٢۳ bع');
    await expect(input).toHaveValue('23B');
    await input.press('Tab');
    await expect(input).toHaveValue('023B');
    await approval.getByRole('button', { name: 'تأكيد اعتماد الكميات' }).click();
    await expect(detail.getByText('معتمدة الكميات')).toBeVisible();
    await page.getByRole('button', { name: 'الفاتورة التالية' }).click();
    await expect(detail.getByText('مرتجع مبيعات')).toBeVisible();
    await page.getByRole('button', { name: 'يوجد اختلاف في الفاتورة' }).click();
    await approval.getByRole('textbox').fill('عدد الأتواب مختلف');
    await approval.getByRole('button', { name: 'تأكيد', exact: true }).click();
    await expect(detail.getByText('تحتاج تصحيحًا')).toBeVisible();
    await expect(cards.locator('strong')).toHaveText(['0', '1', '1']);
    await expect(detail.getByText('عدد الأتواب مختلف')).toBeVisible();
    const calls = await page.evaluate(() => window.invoiceReviewFixture.calls);
    expect(calls.find((call) => call.args?.p_action === 'approve').args).toMatchObject({
      p_group: first,
      p_number: '023B',
      p_token: 'current-version',
    });
  });
}

test('assistant without review permission is redirected away from the audit page', async ({
  page,
}) => {
  await mockBackend(page, { role: 'assistant', permissions: { sales: 'read' } });
  await page.goto('/invoice-audit.html');
  await expect(page).toHaveURL(/\/sales-review\.html/);
});

test('scroll appends invoices and book sorting includes later pages', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 800 });
  await mockBackend(page, {
    role: 'assistant',
    permissions: { invoice_quantity_review: 'manage' },
  });
  await page.addInitScript(() => {
    const rows = Array.from({ length: 35 }, (_, i) => ({
      id: String(i),
      customer: 'عميل ' + i,
      issue_date: '2026-12-04',
      state: 'pending',
      financial_state: 'pending',
      lines: 1,
      rolls: 3,
      kg: 41,
      number: i === 34 ? '001A' : null,
    }));
    window.mockBalanceRpc = async (name, args) =>
      ['quantity_review_list', 'quantity_review_archive_list'].includes(name)
        ? {
            data: {
              summary: { invoices: 35 },
              pending: 35,
              approved: 0,
              correction: 0,
              rows: [...rows]
                .sort((a, b) => (args.p_book === 'number' ? (a.number ? -1 : b.number ? 1 : 0) : 0))
                .filter((r) => args.p_book !== 'missing' || !r.number)
                .slice(args.p_offset, args.p_offset + 31),
            },
          }
        : null;
  });
  await page.goto('/invoice-audit.html');
  const rows = page.locator('#audit-invoices [data-open]');
  await expect(rows).toHaveCount(30);
  await page.locator('#audit-count').scrollIntoViewIfNeeded();
  await expect(rows).toHaveCount(35);
  await expect(rows.first()).toHaveAttribute('data-open', '0');
  await expect(
    page.locator('body').evaluate((body) => body.scrollWidth),
  ).resolves.toBeLessThanOrEqual(960);
  await page.locator('[name=book]').selectOption('number');
  await page.getByRole('button', { name: 'عرض النتائج' }).click();
  await expect(rows.first()).toHaveAttribute('data-open', '34');
});

test('duplicate number requires explicit confirmation and shows repricing warning', async ({
  page,
}) => {
  await mockBackend(page, {
    role: 'assistant',
    permissions: { invoice_quantity_review: 'manage' },
  });
  await page.addInitScript(
    ({ first, second }) => {
      const line = {
        id: first,
        item_name: 'قطن',
        move_date: '2026-12-05',
        unit_type: 'kg',
        quantity: 12,
        rolls: 1,
      };
      const incoming = {
        id: first,
        customer: 'عميل',
        issue_date: line.move_date,
        lines: [line],
        token: 'one',
        state: 'pending',
        history: [],
      };
      const previous = { ...incoming, id: second, state: 'approved', number: '023B' };
      window.mockBalanceRpc = async (name, args) => {
        if (['quantity_review_list', 'quantity_review_archive_list'].includes(name))
          return {
            data: {
              pending: 1,
              approved: 1,
              correction: 0,
              rows: [{ ...incoming, lines: 1, rolls: 1, kg: 12 }],
            },
          };
        if (name === 'quantity_review_action')
          return { error: { code: '23505', message: 'duplicate' } };
        if (name === 'attach_delivery') {
          if (!args.p_confirmation)
            return {
              data: {
                incoming,
                previous,
                preserve_draft: true,
                approved: true,
                confirmation: 'preview',
              },
            };
          window.joined = args;
          return { data: { id: second } };
        }
        return {
          data:
            args.p_group === first
              ? incoming
              : {
                  ...previous,
                  lines: [line, { ...line, id: second, delivery: first }],
                  financial_state: 'reprice',
                },
        };
      };
    },
    { first, second },
  );
  await page.goto('/invoice-audit.html');
  await page.getByRole('button', { name: 'فتح الفاتورة' }).first().click();
  const dialog = page.getByRole('dialog');
  for (const cancel of [true, false]) {
    await page.getByRole('button', { name: 'اعتماد الكميات', exact: true }).click();
    await dialog.getByLabel('رقم الفاتورة المحاسبي / الورقي').fill('023B');
    await dialog.getByRole('button', { name: 'تأكيد اعتماد الكميات' }).click();
    await expect(dialog).toContainText('تبقى القيمة السابقة');
    await expect(dialog).toContainText('ستبقى أسعار البنود');
    expect(await page.evaluate(() => window.joined)).toBeUndefined();
    await dialog
      .getByRole('button', { name: cancel ? 'إلغاء' : 'تأكيد الضمّ واعتماد الكميات' })
      .click();
  }
  await expect(page.locator('#audit-detail')).toContainText('تحتاج إعادة تسعير واعتماد');
  expect(await page.evaluate(() => window.joined)).toMatchObject({
    p_confirmation: 'preview',
    p_day: '2026-12-05',
  });
});
