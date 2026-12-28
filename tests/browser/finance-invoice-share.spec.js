import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { mockBackend } from './fixture.js';

const day = '2026-12-24';
const base = { issue_date: day, quantity_review_state: 'approved', revision: 1, party_id: 'p1' };
const draft = {
  ...base,
  id: 'a1000000-0000-4000-8000-000000000001',
  party_name: 'عمرو لطفي',
  accountant_number: '282B',
  status: 'priced',
  priced_total: 5000,
  total: 5000,
};
const approved = {
  ...base,
  id: 'b2000000-0000-4000-8000-000000000002',
  party_name: 'مصنع الهدى',
  accountant_number: '283/B',
  status: 'approved',
  approved_at: day,
  total: 410,
};
const repriced = {
  ...approved,
  id: 'c3000000-0000-4000-8000-000000000003',
  accountant_number: '284B',
  paper_date: day,
  needs_reprice: true,
};
const items = [
  {
    id: 'item-1',
    main_category: 'صيفي محلي',
    sub_category: 'مخلوط مطبوع',
    item_name: 'مخلوط فل ليكرا مطبوع رسمة 17355',
    color_code: '1',
    color_name: 'كشميري',
    image_path: 'fabric.png',
    unit_type: 'kg',
  },
  {
    id: 'item-2',
    main_category: 'صيفي محلي',
    sub_category: 'لينن',
    item_name: 'لينن سادة',
    color_code: '2',
    color_name: 'بني',
    unit_type: 'm',
  },
];
const lines = [
  { id: 'l1', item_id: 'item-1', move_date: day, quantity: 707.05, rolls: 34, unit: 'kg' },
  { id: 'l2', item_id: 'item-2', move_date: day, quantity: 20, rolls: 1, unit: 'm' },
].map((line, index) => ({
  ...line,
  material: items[index].item_name,
  color_code: items[index].color_code,
  color_name: items[index].color_name,
  image_path: items[index].image_path,
}));

async function prepare(page, invoice, { role, permissions, share = 'ok' } = {}) {
  await mockBackend(page, {
    role,
    permissions,
    tableRows: {
      finance_sales_register: [invoice],
      finance_sales_invoices: [
        {
          source_revision: 1,
          version: 2,
          accountant_number: invoice.accountant_number,
          approved_at: invoice.approved_at ?? null,
          discount: 0,
          total: invoice.total,
          adjustments: [],
          lines: lines.map((line) => ({ ...line, price: 77, amount: 205 })),
        },
      ],
      items,
      stock_moves: [{ id: 'l1', note: 'ملاحظة أولى' }],
    },
  });
  await page.route(/^https:\/\/example\.invalid\/.*fabric/, (route) =>
    route.fulfill({
      path: 'favicon-192.png',
      contentType: 'image/png',
      headers: { 'access-control-allow-origin': '*' },
    }),
  );
  await page.addInitScript(
    ({ invoice, lines, share }) => {
      window.mockBalanceRpc = (name) => {
        if (name === 'finance_invoice_lines') return Promise.resolve({ data: lines, error: null });
        if (name !== 'archive_finance_register')
          return Promise.resolve({ data: null, error: null });
        const query = {
          select: () => query,
          order: () => query,
          range: () => ({ data: [invoice], error: null }),
        };
        return query;
      };
      window.shared = [];
      let calls = 0;
      Object.defineProperty(navigator, 'canShare', {
        value: ({ files }) => share !== 'unsupported' && files.length === 1,
      });
      Object.defineProperty(navigator, 'share', {
        value: async ({ files }) => {
          calls += 1;
          if (share === 'blocked' && calls === 1) throw new DOMException('', 'NotAllowedError');
          const bytes = new Uint8Array(await files[0].arrayBuffer());
          window.shared.push({ name: files[0].name, type: files[0].type, bytes: [...bytes] });
        },
      });
      window.opened = [];
      window.open = (url) => window.opened.push(url);
      // Keep the text of every rendered page.
      window.pages = [];
      Object.defineProperty(window, 'html2canvas', {
        configurable: true,
        set(render) {
          Object.defineProperty(window, 'html2canvas', {
            value: (element, options) => {
              window.pages.push({
                text: element.innerText,
                visible: element.getBoundingClientRect().top < innerHeight,
                links: element.querySelectorAll('a, button, .finance-invoice-state').length,
              });
              return render(element, options);
            },
          });
        },
      });
    },
    { invoice, lines, share },
  );
  await page.goto('/finance-invoices.html');
}

const shareButton = (page) => page.locator('[data-share-invoice]');
const sharedFiles = (page) => page.evaluate(() => window.shared);

async function sharedPage(page, testInfo) {
  await expect.poll(async () => (await sharedFiles(page)).length, { timeout: 15000 }).toBe(1);
  const [file] = await sharedFiles(page);
  expect(file.type).toBe('application/pdf');
  await writeFile(testInfo.outputPath('shared.pdf'), Buffer.from(file.bytes));
  const [sheet] = await page.evaluate(() => window.pages);
  expect(sheet.links).toBe(0);
  // The page being rendered never shows behind the invoice list.
  expect(sheet.visible).toBe(false);
  return { file, text: sheet.text };
}

test('an unapproved invoice is shared from its card with quantities only', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepare(page, draft);
  await expect(shareButton(page)).toHaveText('واتساب');
  await shareButton(page).click();
  const { file, text } = await sharedPage(page, testInfo);
  expect(file.name).toBe('282B.pdf');
  expect(text).toContain('فاتورة بيع رقم 282B');
  expect(text).toContain('24-12-2026');
  expect(text).toContain('اسم الزبون: عمرو لطفي');
  expect(text).toContain('707.05 كغ');
  // The notes stay in the system; the customer's copy has no notes column.
  expect(text).not.toContain('ملاحظة');
  expect(text).toContain('إجمالي عدد الأتواب 35 توب');
  expect(text).not.toMatch(/ج\.م|77|205|5,?000|سعر|مسودة|معتمد/);
  // Neither the pricing dialog nor the quick view opened.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.report-card-details:not([hidden])')).toHaveCount(0);
  await expect(shareButton(page)).toHaveText('واتساب');
  await expect(page.locator('.sales-pdf-stage')).toHaveCount(0);
});

test('an approved invoice is shared from the table with its prices and no states', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await prepare(page, approved);
  await shareButton(page).click();
  const { file, text } = await sharedPage(page, testInfo);
  expect(file.name).toBe('283-B.pdf');
  expect(text).toContain('283/B');
  expect(text).toContain('مصنع الهدى');
  expect(text).toContain('410.00');
  expect(text).not.toMatch(/معتمدة|تدقيق|تغيّرت/);
});

test('an approved invoice waiting for repricing is shared with quantities only', async ({
  page,
}, testInfo) => {
  await prepare(page, repriced);
  await shareButton(page).click();
  const { text } = await sharedPage(page, testInfo);
  expect(text).toContain('707.05 كغ');
  expect(text).not.toMatch(/ج\.م|410|سعر/);
});

test('a second tap sends the prepared file when the browser asks for one', async ({ page }) => {
  await prepare(page, draft, { share: 'blocked' });
  await shareButton(page).click();
  await expect(shareButton(page)).toHaveText('إرسال الملف', { timeout: 15000 });
  expect(await sharedFiles(page)).toHaveLength(0);
  await shareButton(page).click();
  await expect.poll(async () => (await sharedFiles(page)).length).toBe(1);
  // Prepared once, not again.
  expect(await page.evaluate(() => window.pages.length)).toBe(1);
  await expect(shareButton(page)).toHaveText('واتساب');
});

test('without file sharing the PDF is downloaded, then WhatsApp opens', async ({ page }) => {
  await prepare(page, draft, { share: 'unsupported' });
  const download = page.waitForEvent('download');
  await shareButton(page).click();
  expect((await download).suggestedFilename()).toBe('282B.pdf');
  await expect(shareButton(page)).toHaveText('فتح واتساب');
  await shareButton(page).click();
  expect(await page.evaluate(() => window.opened)).toEqual(['https://wa.me/']);
});

test('sharing needs the export permission', async ({ page }) => {
  await prepare(page, draft, {
    role: 'assistant',
    permissions: { page_model: 'manage', page_finance_invoices: 'read' },
  });
  await expect(page.locator('[data-invoice]')).toHaveCount(1);
  await expect(shareButton(page)).toHaveCount(0);
});
