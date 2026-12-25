import { expect, test } from '@playwright/test';
import { mockBackend } from './fixture.js';

test('finance tabs keep their RTL order and mark the current route', async ({ page }) => {
  await mockBackend(page);
  await page.setViewportSize({ width: 360, height: 820 });
  await page.goto('/finance-invoices.html');
  const nav = page.getByRole('navigation', { name: 'صفحات الحسابات' });
  const links = nav.getByRole('link');
  const labels = [
    'ملخص الحسابات',
    'تدقيق الفواتير',
    'الفواتير المالية',
    'حسابات العملاء',
    'اليومية',
    'دليل الحسابات',
    'الشيكات',
  ];
  const navPosition = () =>
    nav.evaluate((element) => ({
      belowTitle: element.previousElementSibling.matches('.stock-heading'),
      aboveContent: element.nextElementSibling.matches('#finance-status, #audit-feedback'),
    }));

  for (const [index, label] of [
    labels[2],
    labels[3],
    labels[1],
    labels[6],
    labels[0],
    labels[2],
  ].entries()) {
    if (index) await nav.getByRole('link', { name: label, exact: true }).click();
    await expect(links).toHaveText(labels);
    await expect(nav.locator('[aria-current=page]')).toHaveText(label);
    expect(await navPosition()).toEqual({ belowTitle: true, aboveContent: true });
    const boxes = await links.evaluateAll((nodes) =>
      nodes.map((node) => ({
        x: node.getBoundingClientRect().x,
        y: node.getBoundingClientRect().y,
      })),
    );
    expect(boxes[0].x).toBeGreaterThan(boxes[1].x);
    expect(boxes[1].x).toBeGreaterThan(boxes[2].x);
    expect(boxes[2].x).toBeGreaterThan(boxes[3].x);
    expect(boxes[3].x).toBeGreaterThan(boxes[4].x);
    expect(new Set(boxes.map(({ y }) => y)).size).toBe(1);
  }
});

test('finance tabs only include pages granted to the assistant', async ({ page }) => {
  await mockBackend(page, {
    role: 'assistant',
    permissions: { page_model: 'manage', page_finance_invoices: 'read', page_audit: 'read' },
  });
  await page.goto('/finance-invoices.html');
  const nav = page.getByRole('navigation', { name: 'صفحات الحسابات' });
  await expect(nav.getByRole('link')).toHaveText([
    'ملخص الحسابات',
    'تدقيق الفواتير',
    'الفواتير المالية',
    'اليومية',
    'دليل الحسابات',
    'الشيكات',
  ]);
  await nav.getByRole('link', { name: 'تدقيق الفواتير' }).click();
  await expect(nav.locator('[aria-current=page]')).toHaveText('تدقيق الفواتير');
});
