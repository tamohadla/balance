import { expect, test } from '@playwright/test';
import { item, mockBackend } from './fixture.js';

const metre = {
  ...item,
  id: 'metre',
  unit_type: 'm',
  item_name: 'قماش بالمتر',
  sub_category: 'لينن',
};
const group = {
  id: 'group-ordinary',
  party_name: 'عميل اختبار',
  source: 'manual',
  created_at: '2026-12-11T11:00:00Z',
  created_by_name: 'موظف الاختبار',
};
const returned = {
  ...group,
  id: 'group-return',
  party_name: 'عميل مرتجع',
  source: 'excel',
  is_return: true,
};

async function prepare(page, kind, permissions) {
  await mockBackend(page, permissions);
  await page.clock.setFixedTime(new Date('2026-12-11T12:00:00Z'));
  await page.addInitScript(
    ({ item, metre, group, returned, kind }) => {
      window.reportRequests = [];
      window.printed = 0;
      window.print = () => window.printed++;
      const originalClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (!this.href.startsWith('blob:')) return originalClick.call(this);
        window.reportCsv = fetch(this.href).then((response) => response.text());
      };
      const side = kind === 'sale' ? 'out' : 'in';
      const line = (id, items, group_data, qty, rolls, day) => ({
        id,
        items,
        item_id: items.id,
        group_data,
        entry_group_id: group_data.id,
        move_date: day,
        ['qty_main_' + side]: qty,
        ['qty_rolls_' + side]: rolls,
      });
      const rows = [
        line('kg', item, group, 37.512, 4, '2026-12-05'),
        line('m', metre, group, 72.25, 7, '2026-12-11'),
        line('return', item, returned, -2.125, -1, '2026-12-11'),
      ];
      window.mockBalanceRpc = (name, args) => {
        if (name === 'archive_report_options')
          return Promise.resolve({
            data: { categories: [item, metre], staff: [group], parties: [group, returned] },
          });
        if (name !== 'archive_report_moves') return Promise.resolve({ data: null });
        window.reportRequests.push(args.p_filters);
        const chain = {
          order: () => chain,
          range: () =>
            Promise.resolve(
              window.reportOffline ? { error: { message: 'offline' } } : { data: rows },
            ),
        };
        return chain;
      };
    },
    { item, metre, group, returned, kind },
  );
}

for (const [pageName, kind] of [
  ['sales-report', 'sale'],
  ['purchases-report', 'purchase'],
]) {
  test(`compact ${pageName} preserves signed totals, filters, views and exports`, async ({
    page,
  }) => {
    await prepare(page, kind);
    await page.setViewportSize({ width: 360, height: 820 });
    await page.goto('/' + pageName + '.html');
    await expect(page.locator('#fromDate')).toHaveValue('2026-12-05');
    await expect(page.locator('#toDate')).toHaveValue('2026-12-11');
    await expect(page.locator('#customDates')).toBeHidden();
    await expect(page.locator('#advancedReportFilters')).toBeHidden();
    await expect(page.locator('#summaryGroups')).toHaveText('2');
    await expect(page.locator('#summaryLines')).toHaveText('3');
    const totals = page.locator('.compact-summary-units dd');
    await expect(totals).toHaveText(['10', '35.387', '72.25']);
    const result = page.locator('#reportResult');
    const tableBefore = await result.innerHTML();
    const heightBefore = (await page.locator('#compactSummary').boundingBox()).height;
    const requestCount = await page.evaluate(() => window.reportRequests.length);
    await page.locator('[data-summary="ordinary"]').click();
    await expect(totals).toHaveText(['11', '37.512', '72.25']);
    await page.locator('[data-summary="returns"]').click();
    await expect(totals).toHaveText(['-1', '-2.125', '0']);
    expect(await result.innerHTML()).toBe(tableBefore);
    expect((await page.locator('#compactSummary').boundingBox()).height).toBe(heightBefore);
    expect(await page.evaluate(() => window.reportRequests.length)).toBe(requestCount);
    await page.locator('[data-summary="net"]').click();
    const periodButtons = page.locator('#periods button');
    await expect(periodButtons).toHaveCount(4);
    const periods = await periodButtons.evaluateAll((buttons) =>
      buttons.map((button) => button.getBoundingClientRect().top),
    );
    expect(new Set(periods).size).toBe(1);
    for (const [key, start] of [
      ['today', '2026-12-11'],
      ['7', '2026-12-05'],
      ['30', '2026-11-12'],
      ['90', '2026-09-13'],
    ]) {
      await page.locator(`[data-period="${key}"]`).click();
      await expect.poll(() => page.evaluate(() => window.reportRequests.at(-1)?.from)).toBe(start);
      await expect(page.locator('#loadStatus')).toContainText('آخر تحديث');
    }
    await page.locator('#customPeriod').click();
    for (const id of ['fromDate', 'toDate']) {
      const dims = await page.locator('#' + id).evaluate((input) => {
        const field = input.getBoundingClientRect();
        const column = input.parentElement.getBoundingClientRect();
        return {
          height: field.height,
          fits: field.left >= column.left && field.right <= column.right,
        };
      });
      expect(dims).toEqual({ height: 38, fits: true });
    }

    await page.locator('#fromDate').fill('2026-12-11');
    await page.locator('#applyDate').click();
    await expect(page.locator('#summaryLines')).toHaveText('2');
    await page.locator('#fromDate').fill('2026-12-12');
    await page.locator('#applyDate').click();
    await expect(page.locator('#loadStatus')).toContainText('تاريخ البداية');
    await expect(totals).toHaveText(['—', '—', '—']);
    await page.locator('[data-period="7"]').click();
    await expect(page.locator('#summaryLines')).toHaveText('3');

    await page.locator('#advancedReportToggle').click();
    for (const [id, value, matches] of [
      ['partyFilter', 'name:عميل مرتجع', '1'],
      ['employee', 'موظف الاختبار', '3'],
      ['invoiceKind', 'return', '1'],
      ['source', 'excel', '1'],
      ['dateBasis', 'entry', '3'],
    ]) {
      await page.locator('#' + id).selectOption(value);
      await expect(page.locator('#advancedReportStatus')).toBeVisible();
      await expect(page.locator('#summaryLines')).toHaveText(matches);
      await page.locator('#clearReportFilters').click();
      await expect(page.locator('#summaryLines')).toHaveText('3');
    }
    await page.locator('#source').selectOption('excel');
    await page.locator('#advancedReportToggle').click();
    await expect(page.locator('#advancedReportStatus')).toBeVisible();
    await page.locator('#clearReportFilters').click();
    await expect(page.locator('#advancedReportStatus')).toBeHidden();
    await page.locator('#mainCategory').selectOption('أقمشة');
    await expect(page.locator('#subCategory option')).toHaveCount(3);
    await page.locator('#subCategory').selectOption('لينن');
    await expect(totals).toHaveText(['7', '0', '72.25']);
    await page.locator('#clearReportFilters').click();
    await page.locator('#search').fill('غير موجود');
    await expect(result).toContainText('لا توجد حركات مطابقة');
    await expect(totals).toHaveText(['0', '0', '0']);
    await page.locator('#clearReportFilters').click();
    await expect(page.locator('#summaryLines')).toHaveText('3');
    for (const mode of ['groups', 'items', 'parties', 'subcategories']) {
      await page.locator('#reportMode').selectOption(mode);
      await expect(result.locator('table')).toBeVisible();
      await page.locator('#downloadCsv').click();
      const csv = await page.evaluate(() => window.reportCsv);
      expect(csv).toContain(
        mode === 'groups' ? 'رقم المجموعة' : mode === 'items' ? 'إجمالي الأثواب' : 'صافي الأثواب',
      );
    }
    await page.locator('#print').click();
    expect(await page.evaluate(() => window.printed)).toBe(1);
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#stats')).toBeVisible();
    await expect(page.locator('#compactSummary')).toBeHidden();
    await page.emulateMedia({ media: 'screen' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.setViewportSize({ width: 1366, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.evaluate(() => {
      window.reportOffline = true;
    });
    await page.locator('#refresh').click();
    await expect(result).toContainText('تعذّر تحميل التقرير');
    await expect(totals).toHaveText(['—', '—', '—']);
    await expect(page.locator('#print')).toBeDisabled();
    await expect(page.locator('#downloadCsv')).toBeDisabled();
  });
}

test('report date links work and restricted export actions stay unavailable', async ({ page }) => {
  await prepare(page, 'sale', {
    role: 'assistant',
    permissions: { page_model: 'manage', page_sale_report: 'read', action_export: 'off' },
  });
  await page.goto('/sales-report.html?from=2026-12-11&to=2026-12-11');
  await expect(page.locator('#customDates')).toBeVisible();
  await expect(page.locator('#summaryLines')).toHaveText('2');
  await expect(page.locator('#downloadCsv')).toBeHidden();
  await expect(page.locator('#print')).toBeHidden();
  await page.goto('/purchases-report.html');
  await expect(page).toHaveURL(/\/sales-report\.html/);
  await expect(page.locator('#loadStatus')).toContainText('آخر تحديث');
  expect(
    await page.evaluate(() => window.reportRequests.every(({ kind }) => kind === 'sale')),
  ).toBe(true);
});
