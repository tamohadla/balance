import { test, expect } from '@playwright/test';
import { build } from 'esbuild';

// Execute the pinned production SDK (locks, broadcasts and refresh included).
// Only HTTP responses are replaced; no employee accounts or production writes.
const { outputFiles } = await build({
  entryPoints: ['node_modules/@supabase/supabase-js/dist/index.mjs'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  write: false,
});
const key = 'sb-zgcwnshcafxrtucbmdck-auth-token';
function session(id, expired = false) {
  const expires = Math.floor(Date.now() / 1000) + (expired ? -60 : 3600);
  const payload = Buffer.from(
    JSON.stringify({ sub: id, exp: expires, role: 'authenticated' }),
  ).toString('base64url');
  return {
    access_token: `eyJhbGciOiJIUzI1NiJ9.${payload}.test`,
    refresh_token: `test-refresh-${id}`,
    expires_at: expires,
    expires_in: 3600,
    token_type: 'bearer',
    user: { id, email: `${id}@example.invalid`, aud: 'authenticated', role: 'authenticated' },
  };
}
async function backend(context) {
  const state = { refreshStatus: 200, refreshes: 0, refreshGate: null };
  await context.route('https://cdn.jsdelivr.net/npm/@supabase/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: outputFiles[0].text }),
  );
  await context.route('https://*.supabase.co/**', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    let id = 'A';
    const token = request.headers().authorization?.split(' ')[1];
    if (token?.split('.').length === 3) {
      try {
        id = JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).sub || id;
      } catch {}
    }
    let data;
    if (url.pathname === '/auth/v1/token') {
      if (url.searchParams.get('grant_type') === 'refresh_token') {
        state.refreshes++;
        if (state.refreshGate) await state.refreshGate;
        if (state.refreshStatus !== 200)
          return route.fulfill({
            status: state.refreshStatus,
            contentType: 'application/json',
            body: JSON.stringify({
              code: state.refreshStatus === 400 ? 'refresh_token_not_found' : 'temporary',
              message: 'Test response',
            }),
          });
      } else id = request.postDataJSON().email.split('@')[0];
      data = session(id);
    } else if (url.pathname === '/auth/v1/user') data = session(id).user;
    else if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204 });
    else if (url.pathname === '/rest/v1/app_members')
      data = {
        user_id: id,
        display_name: id,
        role: 'admin',
        is_active: true,
        permissions: {},
      };
    else data = [];
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
  });
  return state;
}
async function signIn(page, id, remember) {
  await page.locator('#email').fill(`${id}@example.invalid`);
  await page.locator('#password').fill('test-password');
  await page.locator('#rememberMe').setChecked(remember);
  await page.locator('#loginForm button[type=submit]').click();
  await expect(page.locator('.site-header')).toBeVisible();
}
async function identity(page) {
  return page.evaluate(async () => {
    const { supabase } = await import('/js/supabaseRaw.js');
    return (await supabase.auth.getSession()).data.session?.user.id;
  });
}
test('private logout never adopts another shared identity; explicit remembered login still works', async ({
  page,
  context,
}) => {
  await backend(context);
  await page.goto('/login.html');
  await signIn(page, 'B', false);
  const shared = await context.newPage();
  await shared.goto('/login.html');
  await signIn(shared, 'A', true);
  await page.getByText('تسجيل الخروج', { exact: true }).first().click();
  await expect(page.locator('#loginForm')).toBeVisible();
  for (const url of ['/login.html', '/inventory.html']) {
    await page.goto(url);
    await expect(page.locator('#loginForm')).toBeVisible();
    expect(await identity(shared)).toBe('A');
  }
  await signIn(page, 'C', true);
  expect(await identity(page)).toBe('C');
  await page.goto('/login.html');
  await expect(page.locator('.site-header')).toBeVisible();
  expect(await identity(page)).toBe('C');
});

test('cached old auth modules cannot break direct protected links or login navigation', async ({
  page,
  context,
}) => {
  await backend(context);
  await page.addInitScript(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), {
    key,
    value: session('A'),
  });
  const staleRequests = [];
  await context.route(
    /\/js\/(auth-core|auth-guard|auth-storage|supabaseRaw|supabaseClient|session-ui|check-limiter)\.js(?:\?v=code-quality-1)?$/,
    (route) => {
      staleRequests.push(route.request().url());
      return route.fulfill({ contentType: 'text/javascript', body: 'export {};' });
    },
  );
  for (const url of ['/inventory.html', '/login.html']) {
    await page.goto(url);
    await expect(page.locator('.site-header')).toBeVisible();
  }
  expect(staleRequests).toEqual([]);
});

for (const status of [408, 429, 500, 503])
  test(`refresh ${status} preserves the saved token and recovers`, async ({ page, context }) => {
    const state = await backend(context);
    state.refreshStatus = status;
    await page.addInitScript(
      ({ key, value }) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value));
      },
      { key, value: session('A', true) },
    );
    await page.goto('/login.html');
    await expect.poll(() => state.refreshes).toBeGreaterThan(0);
    expect(await page.evaluate((key) => localStorage.getItem(key) !== null, key)).toBe(true);
    state.refreshStatus = 200;
    await expect(page.locator('.site-header')).toBeVisible({ timeout: 15000 });
    expect(await identity(page)).toBe('A');
  });

test('a rejected refresh removes the revoked session and requires sign-in', async ({
  page,
  context,
}) => {
  const state = await backend(context);
  state.refreshStatus = 400;
  await page.goto('/login.html');
  await page.evaluate(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), {
    key,
    value: session('A', true),
  });
  await page.reload();
  await expect(page.locator('#loginForm')).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBeNull();
});

test('shared tabs use the SDK lock to refresh an expired session once', async ({
  page,
  context,
}) => {
  const state = await backend(context);
  let release;
  state.refreshGate = new Promise((resolve) => {
    release = resolve;
  });
  await page.addInitScript(
    ({ key, value }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value));
    },
    { key, value: session('A', true) },
  );
  const other = await context.newPage();
  // Seed once in the first page; both clients then share localStorage and locks.
  const first = page.goto('/inventory.html');
  await expect.poll(() => state.refreshes).toBe(1);
  const second = other.goto('/inventory.html');
  release();
  await Promise.all([first, second]);
  for (const tab of [page, other]) await expect(tab.locator('.site-header')).toBeVisible();
  expect(state.refreshes).toBe(1);
});
