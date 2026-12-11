import { test, expect } from '@playwright/test';
import { mockBackend } from './fixture.js';

test('shared mobile header exposes the agreed quick links and working menus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBackend(page);
  await page.goto('/index.html');
  await expect(page.locator('html')).not.toHaveAttribute('data-auth-pending');

  const shortcuts = page.locator('nav.site-quick-nav a');
  await expect(shortcuts).toHaveText([
    /الرئيسية/,
    /المخزون/,
    /التقارير/,
    /الطلبات/,
    /الحسابات/,
  ]);
  await expect(shortcuts.nth(2)).toHaveAttribute('href', 'sales-report.html');
  await expect(shortcuts.first()).toHaveAttribute('aria-current', 'page');

  const profile = page.getByRole('button', { name: 'حسابي', exact: true });
  const accountMenu = page.locator('#site-account-menu');
  await profile.click();
  await expect(accountMenu).toBeVisible();
  await expect(accountMenu.getByRole('link', { name: 'حسابي' })).toBeVisible();

  const menuButton = page.getByRole('button', { name: /الأقسام/ });
  await menuButton.click();
  await expect(accountMenu).toBeHidden();
  await expect(page.locator('#site-navigation')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#site-navigation')).toBeHidden();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
});

test('quick navigation hides restricted destinations for viewer roles', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await mockBackend(page, { role: 'viewer' });
  await page.goto('/inventory.html');
  await expect(page.locator('html')).not.toHaveAttribute('data-auth-pending');

  const shortcuts = page.locator('nav.site-quick-nav a');
  await expect(shortcuts).toHaveText([/المخزون/, /الطلبات/]);
  await expect(page.locator('#site-navigation')).toBeHidden();
});
