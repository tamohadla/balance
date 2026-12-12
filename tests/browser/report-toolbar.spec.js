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
  sale_document: { number: '125B' },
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

async function prepare(page, kind, permissions, extraGroups = 0) {
  await mockBackend(page, permissions);
  await page.clock.setFixedTime(new Date('2026-12-11T12:00:00Z'));
  await page.addInitScript(
    ({ item, metre, group, returned, kind, extraGroups }) => {
      window.reportRequests = [];
      window.printed = 0;
      window.print = () => window.printed++;
      const originalClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (this.target === '_blank' || !this.href.startsWith('blob:'))
          return originalClick.call(this);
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
      for (let index = 0; index < extraGroups; index++) {
        const id = 'extra-' + index;
        rows.push(line(id, item, { ...group, id }, 1, 1, '2026-12-11'));
      }
      window.mockBalanceRpc = (name, args) => {
        if (name === 'archive_report_options')
          return Promise.resolve({
            data: { categories: [item, metre], staff: [group], parties: [group, returned] },
          });
        if (name !== 'archive_report_moves') return Promise.resolve({ data: null });
        window.reportRequests.push(args.p_filters);
        const chain = {
          order: () => chain,
          range: (from, to) =>
            Promise.resolve(
              window.reportOffline
                ? { error: { message: 'offline' } }
                : { data: rows.slice(from, to + 1) },
            ),
        };
        return chain;
      };
    },
    { item: { ...item, image_path: 'report-fabric' }, metre, group, returned, kind, extraGroups },
  );
}

for (const [pageName, kind] of [
  ['sales-report', 'sale'],
  ['purchases-report', 'purchase'],
]) {
  test(`${pageName} places the summary beside desktop filters only`, async ({ page }) => {
    await prepare(page, kind);
    await page.goto('/' + pageName + '.html');
    await expect(page.locator('#summaryGroups')).toHaveText('2');
    const filters = page.locator('.compact-filters');
    const summary = page.locator('#compactSummary');
    for (const width of [390, 1199, 1200, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      const left = await summary.boundingBox();
      const right = await filters.boundingBox();
      if (width < 1200) {
        expect(left.y).toBeGreaterThanOrEqual(right.y + right.height);
      } else {
        expect(left.y).toBeCloseTo(right.y);
        expect(left.x + left.width).toBeLessThan(right.x);
        expect(left.height).toBeCloseTo(right.height);
        const search = await page.getByRole('searchbox', { name: 'بحث سريع' }).boundingBox();
        for (const id of ['mainCategory', 'subCategory']) {
          const group = await page.locator('#' + id).boundingBox();
          expect(group.y + group.height).toBeCloseTo(search.y + search.height, 0);
          expect(group.x + group.width).toBeLessThan(search.x);
        }
        const bar = page.locator('.compact-result-controls');
        const count = await page.locator('#resultCount').boundingBox();
        expect(count.x).toBeCloseTo((await bar.boundingBox()).x, 0);
        for (const control of await bar.locator('button, select').all()) {
          const box = await control.boundingBox();
          expect(box.y + box.height / 2).toBeCloseTo(count.y + count.height / 2, 0);
        }
        expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      }
    }
    await page.setViewportSize({ width: 1200, height: 850 });
    await page.locator('#customPeriod').click();
    await page.locator('#advancedReportToggle').click();
    await expect(page.locator('#advancedReportFilters')).toBeVisible();
    for (const panel of [filters, summary]) {
      expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    const controls = await page.locator('.compact-result-controls').boundingBox();
    const expanded = await filters.boundingBox();
    expect(controls.y).toBeGreaterThanOrEqual(expanded.y + expanded.height);
  });

  test(`compact ${pageName} preserves signed totals, filters, views and exports`, async ({
    page,
  }) => {
    await prepare(page, kind);
    await page.setViewportSize({ width: 360, height: 820 });
    await page.goto('/' + pageName + '.html');
    await expect(page.locator('[data-layout=cards]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-layout=table]').click();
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
      const tab = page.context().waitForEvent('page');
      await page.locator('#print').click();
      const preview = await tab;
      await expect(preview.locator('h1')).toHaveText(
        kind === 'sale' ? 'تقرير المبيعات' : 'تقرير المشتريات',
      );
      await expect(preview.locator('section')).toContainText('35.387');
      await expect(preview.locator('p').first()).toContainText('2026-12-05');
      await expect(preview.locator('.report-table > tbody > tr')).toHaveCount(
        await result.locator('.report-table > tbody > tr').count(),
      );
      await preview.evaluate(() => {
        window.print = () => {
          window.called = true;
        };
      });
      await preview.locator('#print').click();
      expect(await preview.evaluate(() => window.called)).toBe(true);
      await preview.close();
      await expect(page.locator('#reportMode')).toHaveValue(mode);
    }
    expect(await page.evaluate(() => window.printed)).toBe(0);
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
  await page.locator('#toggleAllDetails').click();
  await expect(page.locator('#reportResult a[href*="sales-review"]')).toHaveCount(0);
  await page.goto('/purchases-report.html');
  await expect(page).toHaveURL(/\/sales-report\.html/);
  await expect(page.locator('#loadStatus')).toContainText('آخر تحديث');
  expect(
    await page.evaluate(() => window.reportRequests.every(({ kind }) => kind === 'sale')),
  ).toBe(true);
});

for (const [type, pageName] of [
  ['sale', 'sales-report'],
  ['purchase', 'purchases-report'],
]) {
  test(`card and table ${type} totals, details, export and saved preference match`, async ({
    page,
    browserName,
  }) => {
    await prepare(page, type);
    await page.route('**/report-fabric*', (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="224" height="224"><rect width="224" height="224" fill="#72566a"/></svg>',
      }),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/' + pageName + '.html');
    const layout = page.locator('#resultLayout');
    const grouping = page.locator('#reportMode');
    const result = page.locator('#reportResult');
    const cards = result.locator('.report-result-card');
    const toggles = result.locator('.report-card-toggle');
    const details = result.locator('.report-card-details:visible');
    await expect(layout.locator('[data-layout=cards]')).toHaveAttribute('aria-pressed', 'true');
    const controls = await page.locator('.compact-result-controls').evaluate((root) => {
      const box = (selector) => root.querySelector(selector).getBoundingClientRect();
      const mode = box('#reportMode'),
        layout = box('#resultLayout');
      const sort = box('#sort'),
        expand = box('#toggleAllDetails');
      return {
        firstRow: mode.top === layout.top,
        secondRow: sort.top === expand.top && sort.top > mode.top,
        countBelow: box('#resultCount').top >= sort.bottom,
      };
    });
    expect(controls).toEqual({ firstRow: true, secondRow: true, countBelow: true });
    await expect(cards).toHaveCount(2);
    await expect(result.locator('img')).toHaveCount(0);
    await expect(details).toHaveCount(0);
    await toggles.first().click();
    await toggles.last().click();
    await expect(details).toHaveCount(2);
    await expect(result.locator('img').first()).toHaveAttribute('loading', 'lazy');
    await expect(result.locator('img').first()).toHaveAttribute('src', /thumb-224\.jpg$/);
    await expect(result.getByText('بدون صورة')).toBeVisible();
    await toggles.last().click();
    await expect(details).toHaveCount(1);
    await page.locator('#toggleAllDetails').click();
    await expect(details).toHaveCount(2);
    await page.locator('#toggleAllDetails').click();
    await expect(details).toHaveCount(0);

    const requests = await page.evaluate(() => window.reportRequests.length);
    const summary = await page.locator('.compact-summary-units').innerText();
    for (const mode of ['groups', 'items', 'parties', 'subcategories']) {
      await grouping.selectOption(mode);
      const count = await cards.count();
      const cardAmounts = await cards.locator('header dd bdi').allTextContents();
      const expected = {
        groups: ['2', '11', '37.512', '72.25', '1', '-1', '-2.125'],
        items: ['1', '7', '72.25', '2', '3', '35.387'],
        parties: ['11', '37.512', '72.25', '-1', '-2.125', '0'],
        subcategories: ['3', '35.387', '0', '7', '0', '72.25'],
      };
      expect(cardAmounts.sort()).toEqual(expected[mode].sort());
      await page.locator('#downloadCsv').click();
      const csv = await page.evaluate(() => window.reportCsv);
      await layout.locator('[data-layout=table]').click();
      await expect(result.locator('.report-table > tbody > tr')).toHaveCount(count);
      await expect(result.locator('.report-table')).toContainText('72.25');
      await page.locator('#downloadCsv').click();
      expect(await page.evaluate(() => window.reportCsv)).toBe(csv);
      await layout.locator('[data-layout=cards]').click();
      await expect(cards).toHaveCount(count);
      expect(await page.locator('.compact-summary-units').innerText()).toBe(summary);
      expect(await page.evaluate(() => window.reportRequests.length)).toBe(requests);
    }

    await grouping.selectOption('items');
    await expect(cards.locator('header img')).toHaveCount(1);
    await cards.locator('header img').click();
    await expect(page.locator('#site-image-viewer dialog')).toBeVisible();
    await expect(details).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('#site-image-viewer dialog')).toBeHidden();
    await page.locator('#toggleAllDetails').click();
    await expect(details).toHaveCount(2);
    await expect(details.locator('img')).toHaveCount(0);
    await expect(details.locator('a').first()).toHaveAttribute(
      'href',
      new RegExp(pageName.replace('-report', '-review') + '\\.html\\?group='),
    );

    await grouping.selectOption('parties');
    await toggles.first().click();
    await expect(details.locator('.report-card-returns')).toHaveCount(1);
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await page.emulateMedia({ media: 'print' });
    await expect(result).toBeHidden();
    await expect(page.locator('#printReportResult .report-table')).toBeVisible();
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(result).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    if (browserName === 'chromium') {
      const pdf = await page.pdf();
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    }

    await page.setViewportSize({ width: 1366, height: 900 });
    await page.reload();
    await expect(layout.locator('[data-layout=cards]')).toHaveAttribute('aria-pressed', 'true');
    await page.evaluate(() => localStorage.removeItem('balance:reports-result-layout'));
    await page.reload();
    await expect(layout.locator('[data-layout=table]')).toHaveAttribute('aria-pressed', 'true');
  });
}

test('hundreds of groups paginate and switch layout without new reads or closed detail markup', async ({
  page,
}) => {
  await prepare(page, 'sale', undefined, 602);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sales-report.html');
  const cards = page.locator('.report-result-card');
  await expect(cards).toHaveCount(20);
  await page.locator('#showMore').click();
  await expect(cards).toHaveCount(40);
  await page.locator('#showAll').click();
  await expect(cards).toHaveCount(604);
  await expect(cards.locator('.report-card-details > *')).toHaveCount(0);
  const requestCount = await page.evaluate(() => window.reportRequests.length);
  await page.locator('[data-layout=table]').click();
  await expect(page.locator('#reportResult .report-table > tbody > tr')).toHaveCount(604);
  await page.locator('[data-layout=cards]').click();
  await page.locator('#showLess').click();
  await expect(cards).toHaveCount(20);
  expect(await page.evaluate(() => window.reportRequests.length)).toBe(requestCount);
});
