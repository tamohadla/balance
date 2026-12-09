import { test, expect } from '@playwright/test';
import { mockBackend } from './fixture.js';

test('account editor matches navigation order and has explicit page and action choices', async ({
  page,
}) => {
  await mockBackend(page);
  await page.goto('/users.html');
  await page.locator('#inviteRole').selectOption('assistant');
  const panel = page.locator('#invitePermissions');
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'فتح جميع الأقسام' }).click();
  await expect(panel.locator('summary')).toHaveText([
    'الإدارة',
    'الرئيسية',
    'التقارير',
    'المواد',
    'المخزون',
    'المشتريات',
    'المبيعات',
    'الحسابات',
    'الطلبات',
    'الزبائن والموردون',
    'التسويات',
    'أدوات واستيراد',
    'العمليات الحساسة',
  ]);
  await expect(panel.getByLabel('إدخال مبيعات', { exact: true }).locator('option')).toHaveText([
    'مغلق',
    'عرض فقط',
    'عرض وإدارة',
  ]);
  await expect(panel.getByLabel('تدقيق الفواتير', { exact: true }).locator('option')).toHaveText([
    'مغلق',
    'عرض فقط',
    'عرض وإدارة',
  ]);
  await expect(panel.getByLabel('اعتماد كميات الفواتير').locator('option')).toHaveText([
    'مغلق',
    'مسموح',
  ]);
  await expect(panel.getByText('حسب القسم', { exact: true })).toHaveCount(0);
});
