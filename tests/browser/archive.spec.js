import { test, expect } from '@playwright/test';
import { mockBackend } from './fixture.js';
for (const width of [390, 1440])
  test(`archive previews whole documents and executes exactly the reviewed selection at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockBackend(page);
    await page.addInitScript(() => {
      const rows = [
        {
          group_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          kind: 'sale',
          revision: 2,
          party_name: 'طرف تجريبي',
          first_day: '2026-01-01',
          last_day: '2026-02-01',
          line_count: 2,
          kg: 12.345,
          metres: 0,
          rolls: 3,
          eligibility: 'eligible',
        },
        {
          group_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          kind: 'purchase',
          party_name: 'تاريخ يحتاج مراجعة',
          first_day: '0008-02-28',
          last_day: '0008-02-28',
          line_count: 1,
          kg: 38.85,
          metres: 0,
          rolls: 2,
          eligibility: 'invalid_date',
        },
      ];
      window.archiveCalls = [];
      window.mockBalanceRpc = async (name, args) => {
        window.archiveCalls.push({ name, args });
        if (name === 'archive_preview')
          return {
            data: {
              token: 'reviewed-proof',
              summary: { groups: 1, lines: 2, kg: 12.345, metres: 0, rolls: 3 },
              matching: 2,
              rows,
              excluded: { invalid_date: 1 },
            },
          };
        if (name === 'archive_history') return { data: { summary: {}, batches: [], events: [] } };
        if (name === 'archive_apply') return { data: { affected: 1, action: args.p_action } };
        return { data: null };
      };
    });
    await page.goto('/archive.html');
    await expect(page.getByRole('heading', { name: 'إدارة الأرشيف', exact: true })).toBeVisible();
    await expect(page.locator('#archiveRows input:disabled')).toHaveCount(1);
    await page.getByRole('button', { name: 'تحديد جميع المطابق المؤهل', exact: true }).click();
    await page.locator('#archivePrepare [name=label]').fill('دفعة اختبار');
    await page.locator('#archivePrepare [name=reason]').fill('تخفيف قائمة العمل');
    await page.getByRole('button', { name: 'معاينة المحدد قبل التنفيذ', exact: true }).click();
    await expect(page.locator('#proofSummary')).toContainText('1 فاتورة كاملة');
    await expect(page.locator('#proofExclusions')).toContainText('تاريخ غير صالح');
    expect(
      await page.evaluate(
        () => window.archiveCalls.filter((x) => x.name === 'archive_apply').length,
      ),
    ).toBe(0);
    await page.getByRole('button', { name: 'تنفيذ العملية المعروضة', exact: true }).click();
    await expect(page.locator('#archiveStatus')).toContainText('تمت العملية على 1 مستند');
    const calls = await page.evaluate(() =>
      window.archiveCalls.filter((x) => x.name === 'archive_apply'),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].args.p_token).toBe('reviewed-proof');
    expect(calls[0].args.p_filters).toEqual({ before: '2026-10-01' });
    expect(calls[0].args.p_reason).toBe('تخفيف قائمة العمل');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
test('assistant cannot open archive management even with full stock access', async ({ page }) => {
  await mockBackend(page, {
    role: 'assistant',
    permissions: { sales: 'manage', purchases: 'manage' },
  });
  await page.goto('/archive.html');
  await expect(page).not.toHaveURL(/archive\.html/);
});
