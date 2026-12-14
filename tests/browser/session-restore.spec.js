import { test, expect, chromium } from '@playwright/test';

// Keep the real forms, client configuration, storage and permission checks.
// Stub only the external SDK. No requests to the live backend.
const sdk = `
export function createClient(url,key,{auth:{storage,storageKey}}) {
  const session = () => JSON.parse(storage.getItem(storageKey));
  const user = {id:'test-user'};
  function from(){
    const result = new Proxy({}, {get(_,name) {
      if(name==='maybeSingle')return async()=>localStorage.getItem('offline')
        ? {error:{status:503}} : {data:{user_id:user.id,role:'admin',is_active:true}};
      if(name==='then')return resolve=>resolve({data:[],count:0});
      return ()=>result;
    }});
    return result;
  }
  return { from, rpc:from, auth:{
    getSession:async()=>({data:{session:session()}}),
    getUser:async()=>({data:{user:session()?.user}}),
    signInWithPassword:async()=>{storage.setItem(storageKey,JSON.stringify({user}));return {};},
    signOut:async()=>{storage.removeItem(storageKey);return {};},
    onAuthStateChange:()=>({})
  }};
}
`;
async function mock(context) {
  await context.route('https://cdn.jsdelivr.net/npm/@supabase/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: sdk }),
  );
}
async function signIn(page, remember) {
  await page.locator('#email').fill('test@example.invalid');
  await page.locator('#password').fill('test-password');
  await page.locator('#rememberMe').setChecked(remember);
  await page.locator('#loginForm button[type=submit]').click();
}
test('remembered login survives a connection failure and full browser restart', async ({
  baseURL,
}, info) => {
  const profile = info.outputPath('profile');
  const start = async () => {
    const context = await chromium.launchPersistentContext(profile, {
      baseURL,
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    });
    await mock(context);
    return context;
  };
  let context = await start();
  try {
    const page = await context.newPage();
    await page.goto('/login.html');
    await page.evaluate(() => localStorage.setItem('offline', '1'));
    await signIn(page, true);
    await expect(page.locator('#retrySession')).toBeVisible();
    await page.evaluate(() => localStorage.removeItem('offline'));
    await page.locator('#retrySession').click();
    await expect(page.locator('.site-header')).toBeVisible();
    // Do not restore live tabs before mock() can intercept their SDK on restart.
    // Only the persisted site storage is under test here.
    for (const tab of context.pages()) await tab.close();
    await context.close();
    context = await start();
    const a = await context.newPage(),
      b = await context.newPage();
    for (const tab of [a, b]) {
      await tab.goto('/login.html?next=inventory.html');
      await expect(tab).toHaveURL(/inventory\.html$/);
      await expect(tab.locator('.site-header')).toBeVisible();
    }
    await a
      .getByText('تسجيل الخروج', { exact: true })
      .first()
      .evaluate((button) => button.click());
    for (const tab of [a, b]) await expect(tab.locator('#loginForm')).toBeVisible();
  } finally {
    await context.close();
  }
});
test('a temporary session remains in its original tab', async ({ page, context }) => {
  await mock(context);
  await page.goto('/login.html');
  await signIn(page, false);
  await expect(page.locator('.site-header')).toBeVisible();
  await page.goto('/login.html');
  await expect(page.locator('.site-header')).toBeVisible();
  const other = await context.newPage();
  await other.goto('/login.html');
  await expect(other.locator('#loginForm')).toBeVisible();
});

test('cached pre-upgrade modules cannot break the login form', async ({ page, context }) => {
  await mock(context);
  await page.route(/\/js\/(supabase-raw|auth-core|auth-storage)\.js$/, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: 'export {};' }),
  );
  await page.goto('/login.html');
  await expect(page.locator('#loginForm')).toBeVisible();
});
