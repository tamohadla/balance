import { defineConfig } from '@playwright/test';

// Visual baseline for CSS refactoring. Run locally only: screenshots depend on
// the Chromium build and system fonts, so CI runners would report false diffs.
export default defineConfig({
  testDir: './tests/visual',
  snapshotPathTemplate: '{testDir}/__screenshots__/{arg}{ext}',
  fullyParallel: true,
  workers: 3,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report/visual' }]],
  expect: {
    toHaveScreenshot: {
      // Zero colour tolerance; a few pixels allow for anti-aliasing at rounded corners.
      maxDiffPixels: 30,
      threshold: 0,
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
    },
  },
  use: {
    baseURL: 'http://127.0.0.1:4173',
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {},
  },
  webServer: {
    command: 'node scripts/serve.mjs',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: true,
  },
});
