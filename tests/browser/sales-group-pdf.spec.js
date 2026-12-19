import { expect, test } from '@playwright/test';
import { item, mockBackend } from './fixture.js';

test('exports the sales group as fixed A4 pages with a print-only table and quantity totals', async ({
  page,
}, testInfo) => {
  const group = {
    id: 'sales-print-test',
    party_name: 'عميل تجريبي',
    source: 'manual',
    created_at: '2026-12-16T18:13:00Z',
    created_by_name: 'موظف الإدخال',
    sale_document: { number: '265B', day: '2026-12-17' },
  };
  const moves = Array.from({ length: 12 }, (_, index) => ({
    id: `line-${index}`,
    entry_group_id: group.id,
    items: index === 0 ? { ...item, unit_type: 'm', image_path: 'material.png' } : item,
    move_date: '2026-12-17',
    qty_main_out: 2.5,
    qty_rolls_out: 2,
    note: index === 0 ? 'الملاحظة المطبوعة' : null,
  }));
  await mockBackend(page, {
    tableRows: { stock_entry_groups: [group], stock_moves: moves },
  });
  await page.route('https://example.invalid/**', (route) =>
    route.fulfill({
      path: 'favicon-192.png',
      contentType: 'image/png',
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  );
  await page.addInitScript(() => {
    window.open = () => null;
    const captures = [];
    Object.defineProperty(window, 'html2canvas', {
      configurable: true,
      set(render) {
        Object.defineProperty(window, 'html2canvas', {
          value: (element, options) => {
            const rows = [...element.querySelectorAll('tbody tr')];
            const sheet = element.getBoundingClientRect();
            const table = element.querySelector('table').getBoundingClientRect();
            captures.push({
              tableFits: table.left > sheet.left && table.right < sheet.right,
              text: element.textContent,
              columns: rows.map((row) => row.cells.length),
              photo: Boolean(element.querySelector('img')?.naturalWidth),
            });
            return render(element, options);
          },
        });
      },
    });

    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      if (blob.type === 'application/pdf') {
        window.salesPrintResult = blob.arrayBuffer().then(async (data) => {
          const pdf = await window.PDFLib.PDFDocument.load(data);
          return { captures, sizes: pdf.getPages().map((page) => page.getSize()) };
        });
      }
      return createObjectURL(blob);
    };
  });

  await page.goto('/sales-review.html?group=' + group.id);
  await expect(page.locator('#groupLines tbody tr')).toHaveCount(moves.length);
  await expect(page.getByRole('link', { name: 'التسعير المالي' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'الإجراءات' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.locator('#printGroup').click();
  const pdf = await download;
  expect(pdf.suggestedFilename()).toContain('265B');
  await pdf.saveAs(testInfo.outputPath('sales-group.pdf'));

  const { captures, sizes } = await page.evaluate(() => window.salesPrintResult);
  expect(sizes).toEqual([
    { width: 595.28, height: 841.89 },
    { width: 595.28, height: 841.89 },
  ]);
  expect(captures.every(({ tableFits }) => tableFits)).toBe(true);
  expect(captures.flatMap(({ columns }) => columns)).toEqual(Array(12).fill(5));
  expect(captures.some(({ photo }) => photo)).toBe(true);
  expect(captures[0].text).toContain('265B');
  expect(captures[0].text).toContain('17-12-2026');
  const printText = captures.map(({ text }) => text).join(' ');
  expect(printText).toContain('الملاحظة المطبوعة');
  expect(printText).toContain('27.5 كغ');
  expect(printText).toMatch(/2\.5 (م|متر)/);
  expect(printText).toContain('إجمالي عدد الأتواب 24 توب');
  expect(printText).not.toMatch(/الإجراءات|التسعير المالي|إنشاء مرتجع|موظف الإدخال|تاريخ الإدخال/);
  await expect(page.getByRole('columnheader', { name: 'الإجراءات' })).toBeVisible();
  await expect(page.locator('.sales-pdf-stage')).toHaveCount(0);
});
