import { test, expect } from '@playwright/test';
import { mockBackend } from './fixture.js';

test('shared mobile header exposes the agreed quick links and working menus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBackend(page);
  await page.goto('/index.html');
  await expect(page.locator('html')).not.toHaveAttribute('data-auth-pending');

  const shortcuts = page.locator('nav.site-quick-nav a');
  await expect(shortcuts).toHaveText([/الرئيسية/, /المخزون/, /التقارير/, /الطلبات/, /الحسابات/]);
  await expect(shortcuts.nth(2)).toHaveAttribute('href', 'sales-report.html');
  await expect(shortcuts.first()).toHaveAttribute('aria-current', 'page');

  const profile = page.getByRole('button', { name: 'حسابي', exact: true });
  const accountMenu = page.locator('#site-account-menu');
  await profile.click();
  await expect(accountMenu).toBeVisible();
  await expect(accountMenu.getByRole('link', { name: 'حسابي' })).toBeVisible();

  const menuButton = page.getByRole('button', { name: /الأقسام/ });
  await expect(menuButton).toHaveText('');
  const [profileBox, menuBox] = await Promise.all([
    profile.boundingBox(),
    menuButton.boundingBox(),
  ]);
  expect(profileBox.x).toBeLessThan(menuBox.x);
  await menuButton.click();
  await expect(accountMenu).toBeHidden();
  const navigation = page.locator('#site-navigation');
  await expect(navigation).toBeVisible();
  await expect(navigation.locator('summary')).toHaveText([
    'المخزون والمواد',
    'العمليات التجارية',
    'إدارة الحسابات',
    'التقارير والأرشفة',
    'إدارة النظام',
  ]);
  await navigation.getByText('العمليات التجارية', { exact: true }).click();
  await expect(navigation.getByRole('link', { name: 'إدخال مبيعات', exact: true })).toBeVisible();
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

test('desktop sidebar keeps shortcuts in one RTL row above the full menu', async ({ page }) => {
  await mockBackend(page);
  await page.goto('/index.html');
  const nav = page.locator('#site-navigation');
  await expect(nav).toBeVisible();
  for (const width of [1200, 1366, 1440, 1920]) {
    await page.setViewportSize({ width, height: 768 });
    const boxes = await page.locator('.site-quick-nav a').evaluateAll((links) =>
      links.map((a) => ({
        x: a.getBoundingClientRect().x,
        y: a.getBoundingClientRect().y,
        fits:
          a.scrollWidth <= a.clientWidth &&
          a.querySelector('span').getBoundingClientRect().top >=
            a.querySelector('svg').getBoundingClientRect().bottom,
      })),
    );
    expect(boxes).toHaveLength(5);
    expect(
      boxes.every((box, i) => box.fits && box.y === boxes[0].y && (!i || box.x < boxes[i - 1].x)),
    ).toBe(true);
    const main = await page.locator('main').boundingBox();
    const rail = await page.locator('.site-header').boundingBox();
    expect(main.x + main.width).toBeLessThanOrEqual(rail.x + 1);
    expect(rail.x + rail.width).toBeCloseTo(width, 0);
  }
  await nav.getByText('العمليات التجارية', { exact: true }).click();
  await expect(nav.getByText('إدخال مبيعات', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'طي القائمة' }).click();
  await expect(nav).toBeHidden();
  await page.getByRole('button', { name: 'توسيع القائمة' }).click();
  await expect(nav).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(nav).toBeHidden();
});

test('collapsed shortcuts remain stacked across desktop navigation', async ({ page }) => {
  await mockBackend(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/index.html');
  await page.locator('.sidebar-toggle').click();
  const shortcuts = page.locator('.site-quick-nav a');
  await expect(shortcuts).toHaveCount(5);
  await page.evaluate(() => document.fonts.ready);
  expect(
    await shortcuts.evaluateAll((links) =>
      links.every(
        (a, i) =>
          a.scrollWidth <= a.clientWidth &&
          a.offsetHeight > 0 &&
          a.querySelector('span').getBoundingClientRect().top >=
            a.querySelector('svg').getBoundingClientRect().bottom &&
          (!i || a.getBoundingClientRect().top >= links[i - 1].getBoundingClientRect().bottom),
      ),
    ),
  ).toBe(true);
  await shortcuts.nth(1).click();
  await expect(page.locator('.site-header')).toHaveCSS('width', '64px');
  await expect(shortcuts.nth(1)).toHaveAttribute('aria-current', 'page');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.site-menu-toggle')).toBeVisible();
  await expect(shortcuts.first()).toBeVisible();
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.locator('.sidebar-toggle').click();
  await expect(page.locator('.site-header')).toHaveCSS('width', '250px');
});

test('a click in the page keeps desktop sidebar groups open and closes the account menu', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockBackend(page);
  await page.goto('/inventory.html');
  const nav = page.locator('#site-navigation');
  await nav.getByText('العمليات التجارية', { exact: true }).click();
  await page.locator('h1').click();
  await expect(nav.getByText('إدخال مبيعات', { exact: true })).toBeVisible();

  const profile = page.getByRole('button', { name: 'حسابي', exact: true });
  await profile.click();
  await expect(page.locator('#site-account-menu')).toBeVisible();
  await page.locator('h1').click();
  await expect(page.locator('#site-account-menu')).toBeHidden();
  await expect(profile).toHaveAttribute('aria-expanded', 'false');
  await expect(nav.getByText('إدخال مبيعات', { exact: true })).toBeVisible();

  // Escape still closes everything, as on mobile.
  await profile.click();
  await page.keyboard.press('Escape');
  await expect(nav.getByText('إدخال مبيعات', { exact: true })).toBeHidden();
});

test('a click in the page closes the mobile menu and its groups', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBackend(page);
  await page.goto('/inventory.html');
  const menuButton = page.getByRole('button', { name: /الأقسام/ });
  await menuButton.click();
  const nav = page.locator('#site-navigation');
  await nav.getByText('العمليات التجارية', { exact: true }).click();
  await page.locator('h1').dispatchEvent('click');
  await expect(nav).toBeHidden();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await menuButton.click();
  await expect(nav.getByText('إدخال مبيعات', { exact: true })).toBeHidden();
});

for (const width of [390, 1440]) {
  test(`clicks in the page leave a closed header untouched at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockBackend(page);
    await page.goto('/inventory.html');
    await expect(page.locator('html')).not.toHaveAttribute('data-auth-pending');
    const changes = await page.evaluate(async () => {
      let count = 0;
      new MutationObserver((records) => (count += records.length)).observe(
        document.querySelector('.site-header'),
        { subtree: true, childList: true, attributes: true },
      );
      for (let i = 0; i < 20; i++) document.querySelector('h1').click();
      await new Promise((resolve) => setTimeout(resolve, 50));
      return count;
    });
    expect(changes).toBe(0);
  });
}
