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
  const state = {
    refreshStatus: 200,
    refreshes: 0,
    refreshGate: null,
    membershipStatus: 200,
    active: true,
    role: 'admin',
  };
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
        if (typeof state.refreshStatus === 'string') return route.abort(state.refreshStatus);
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
    else if (url.pathname === '/rest/v1/app_members') {
      if (state.membershipStatus !== 200)
        return route.fulfill({
          status: state.membershipStatus,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Test unavailable' }),
        });
      data = {
        user_id: id,
        display_name: id,
        role: state.role,
        is_active: state.active,
        permissions: {},
      };
    } else data = [];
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
    const { supabase } = await import('/js/supabase-raw.js');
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
  await page.getByRole('button', { name: 'حسابي', exact: true }).click();
  await page.getByRole('button', { name: 'تسجيل الخروج', exact: true }).click();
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
    /\/js\/(auth-core|auth-guard|auth-storage|supabase-raw|supabase-client|session-ui|check-limiter)\.js(?:\?v=code-quality-1)?$/,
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

for (const status of [408, 429, 500, 503, 'internetdisconnected', 'timedout'])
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

test('membership connection failure gates access without deleting the session', async ({
  page,
  context,
}) => {
  const state = await backend(context);
  await page.goto('/login.html');
  await signIn(page, 'A', true);
  state.membershipStatus = 503;
  // A new tab has no verified membership yet, so it must wait for the full check.
  await page.evaluate(() => sessionStorage.removeItem('balance.auth.member'));
  await page.goto('/inventory.html');
  // Allow the SDK's bounded PostgREST retries to finish.
  await expect(page.locator('#authGate')).toContainText('لم تُحذف جلسة دخولك', { timeout: 15000 });
  expect(await page.evaluate((key) => localStorage.getItem(key) !== null, key)).toBe(true);
  state.membershipStatus = 200;
  await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click();
  await expect(page.locator('.site-header')).toBeVisible();
});

test('moving between pages shows each page at once and verifies membership in the background', async ({
  page,
  context,
}) => {
  const state = await backend(context);
  await page.goto('/login.html');
  await signIn(page, 'A', true);
  // Hold every membership query: pages must not wait behind the sign-in gate for it.
  const held = [];
  const membership = 'https://*.supabase.co/rest/v1/app_members**';
  await context.route(membership, (route) => held.push(route));
  for (const name of ['inventory', 'items']) {
    await page.goto(`/${name}.html`);
    await expect(page.locator('.site-header')).toBeVisible();
    await expect.poll(() => held.length).toBeGreaterThan(0);
  }
  // The background check of the open page still applies a deactivation.
  state.active = false;
  await context.unroute(membership);
  for (const route of held) await route.fallback().catch(() => {});
  await expect(page.locator('#loginForm')).toBeVisible();
  await expect(page.locator('#authMessage')).toContainText('الحساب غير مفعّل');
});

test('deactivating a member gates the active session on recheck', async ({ page, context }) => {
  const state = await backend(context);
  await page.clock.install();
  await page.goto('/login.html');
  await signIn(page, 'A', true);
  state.active = false;
  await page.clock.fastForward(31000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('#loginForm')).toBeVisible();
  await expect(page.locator('#authMessage')).toContainText('الحساب غير مفعّل');
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBeNull();
});

test('removing administrator access redirects an open administration page', async ({
  page,
  context,
}) => {
  const state = await backend(context);
  await page.clock.install();
  await page.goto('/login.html?next=users.html');
  await signIn(page, 'A', true);
  await expect(page).toHaveURL(/users\.html$/);
  state.role = 'viewer';
  await page.clock.fastForward(31000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page).not.toHaveURL(/users\.html$/);
  await expect(page.locator('.site-header')).toBeVisible();
  // The redirect may still be settling; retry instead of racing the navigation.
  await expect.poll(() => identity(page).catch(() => null)).toBe('A');
});

test('password recovery is isolated from another remembered account', async ({ page, context }) => {
  await backend(context);
  await page.goto('/login.html');
  await signIn(page, 'A', true);
  const recovery = session('B');
  const fragment = new URLSearchParams({
    access_token: recovery.access_token,
    refresh_token: recovery.refresh_token,
    expires_in: '3600',
    token_type: 'bearer',
    type: 'recovery',
  });
  await page.goto('/login.html?mode=password#' + fragment);
  await page.locator('#newPassword').fill('test-password-recovery');
  await page.locator('#confirmPassword').fill('test-password-recovery');
  await page.locator('#passwordForm button').click();
  await expect(page.locator('#loginForm')).toBeVisible();
  await expect(page.locator('#authMessage')).toContainText('تم حفظ كلمة المرور');
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).user.id, key)).toBe(
    'A',
  );
  expect(await page.evaluate((key) => sessionStorage.getItem(key + '-recovery'), key)).toBeNull();
});
