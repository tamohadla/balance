import { readdirSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { mockBackend } from '../browser/fixture.js';
import { materialRows, tableRows } from './data.js';

// Every public page, so a page added later is covered without editing this list.
const pages = readdirSync(new URL('../../', import.meta.url))
  .filter((name) => name.endsWith('.html'))
  .map((name) => name.slice(0, -'.html'.length))
  .sort();
const viewports = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
];
// 1×1 transparent PNG for every remote image, so thumbnails render identically.
const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

async function settle(page, name) {
  await page.goto(`/${name}.html`);
  if (name !== 'login') {
    await expect(page.locator('html')).not.toHaveAttribute('data-auth-pending', { timeout: 10000 });
  }
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
}

for (const viewport of viewports) {
  test.describe(viewport.name, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });
    for (const name of pages) {
      test(name, async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-12-01T10:00:00+02:00'));
        await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) =>
          route.request().resourceType() === 'image'
            ? route.fulfill({ contentType: 'image/png', body: pixel })
            : route.abort(),
        );
        await mockBackend(page, { signedIn: name !== 'login', materialRows, tableRows });
        await settle(page, name);
        await expect(page).toHaveScreenshot(`${viewport.name}-${name}.png`, { fullPage: true });
      });
    }
  });
}
