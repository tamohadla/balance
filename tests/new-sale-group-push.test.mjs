import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { makeHandler } from '../supabase/functions/send-push/handler.js';
import { keyBytes, pushEnvironment } from '../js/push-notifications.js';

const admin1 = '11111111-1111-4111-8111-111111111111';
const admin2 = '22222222-2222-4222-8222-222222222222';
const staff = '33333333-3333-4333-8333-333333333333';
const migrations = [
  '20261228170000_new_sale_group_push.sql',
  '20261228190000_sale_group_push_for_assistants.sql',
].map((name) => readFileSync(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8'));
const viewer = '44444444-4444-4444-8444-444444444444';

async function database() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated;
    create schema auth; create schema app_private;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('test.uid', true), '')::uuid$$;
    grant usage on schema public, auth to authenticated;
    insert into auth.users values ('${admin1}'), ('${admin2}'), ('${staff}'), ('${viewer}');
    create table public.app_members(user_id uuid primary key, role text, is_active boolean);
    insert into public.app_members values ('${admin1}','admin',true), ('${admin2}','admin',true),
      ('${staff}','assistant',true), ('${viewer}','viewer',true);
    create table public.stock_entry_groups(id uuid primary key default gen_random_uuid(),
      type text, created_at timestamptz default now(), created_by uuid, deleted_at timestamptz,
      party_name text, cash_customer boolean default false, is_return boolean default false);
    insert into public.stock_entry_groups(type, created_by, party_name)
      values ('sale', '${staff}', 'قبل التفعيل');`);
  for (const sql of migrations) await db.exec(sql);
  return db;
}
async function as(db, uid, sql, params) {
  await db.exec('begin');
  try {
    await db.exec(`set local role authenticated; select set_config('test.uid', '${uid}', true)`);
    const result = await db.query(sql, params);
    await db.exec('commit');
    return result;
  } catch (error) {
    await db.exec('rollback');
    throw error;
  }
}
const claim = async (db) =>
  (await db.query('select app_private.claim_new_sale_group_push() as m')).rows[0].m;
const subscribe = (db, uid, endpoint) =>
  as(db, uid, `select public.save_push_subscription($1, 'p', 'a', 'test')`, [endpoint]);

test('administrators and assistants can register a device, only for themselves', async () => {
  const db = await database();
  await assert.rejects(subscribe(db, viewer, 'https://push.example/v'), /MEMBER_REQUIRED/);
  await subscribe(db, staff, 'https://push.example/staff');
  await as(db, staff, `select public.delete_push_subscription('https://push.example/staff')`);
  await assert.rejects(
    as(db, admin1, 'select * from public.push_subscriptions'),
    /permission denied/,
  );
  await subscribe(db, admin1, 'https://push.example/shared');
  await subscribe(db, admin2, 'https://push.example/shared');
  const owners = await db.query('select user_id from public.push_subscriptions');
  assert.deepEqual(owners.rows, [{ user_id: admin2 }]);
  await as(db, admin1, `select public.delete_push_subscription('https://push.example/shared')`);
  assert.equal((await db.query('select * from public.push_subscriptions')).rows.length, 1);
  await as(db, admin2, `select public.delete_push_subscription('https://push.example/shared')`);
  assert.equal((await db.query('select * from public.push_subscriptions')).rows.length, 0);
});

test('new sales groups are announced once, grouped, and not to whoever saved them', async () => {
  const db = await database();
  await subscribe(db, admin1, 'https://push.example/a1');
  await subscribe(db, admin2, 'https://push.example/a2');
  await subscribe(db, staff, 'https://push.example/staff');
  assert.equal(await claim(db), null, 'groups before the migration are not announced');

  await db.exec(`insert into public.stock_entry_groups(type, created_by, party_name) values
    ('sale', '${admin1}', 'محل النور'), ('purchase', '${staff}', 'مورد')`);
  const one = await claim(db);
  assert.deepEqual(one.map((m) => m.endpoint).sort(), [
    'https://push.example/a2',
    'https://push.example/staff',
  ]);
  assert.equal(one[0].body, 'تم تسجيل مجموعة مبيعات جديدة بانتظار التدقيق: محل النور');
  assert.equal(one[0].url, 'invoice-audit.html?state=pending');
  assert.equal(await claim(db), null, 'a claimed group is never sent twice');

  await db.exec(`insert into public.stock_entry_groups(type, created_by) values
    ('sale', '${staff}'), ('sale', '${staff}'), ('sale', '${staff}');
    insert into public.stock_entry_groups(type, created_by, deleted_at)
    values ('sale', '${staff}', now())`);
  const many = await claim(db);
  assert.deepEqual(many.map((m) => m.endpoint).sort(), [
    'https://push.example/a1',
    'https://push.example/a2',
  ]);
  for (const m of many) assert.equal(m.body, 'تم تسجيل 3 مجموعات مبيعات جديدة بانتظار التدقيق');
});

test('the sender checks the secret, validates messages and drops expired devices', async () => {
  const sent = [];
  const removed = [];
  const handler = makeHandler({
    getConfig: async () => ({ secret: 's3cret', publicKey: 'PUB', send }),
    removeEndpoint: async (endpoint) => removed.push(endpoint),
  });
  async function send(subscription, payload) {
    if (subscription.endpoint.endsWith('gone')) throw Object.assign(Error(), { statusCode: 410 });
    sent.push(JSON.parse(payload));
  }
  const key = await handler(
    new Request('https://f/', { headers: { origin: 'https://app.adlatex.com' } }),
  );
  assert.deepEqual(await key.json(), { publicKey: 'PUB' });
  assert.equal(
    (await handler(new Request('https://f/', { headers: { origin: 'https://evil.example' } })))
      .status,
    403,
  );
  const post = (auth, body) =>
    handler(
      new Request('https://f/', {
        method: 'POST',
        headers: { authorization: auth, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
  assert.equal((await post('Bearer wrong', { messages: [] })).status, 401);
  const broken = makeHandler({
    getConfig: async () => {
      throw new Error('vault unavailable');
    },
    removeEndpoint: async () => {},
  });
  assert.equal((await broken(new Request('https://f/'))).status, 503);
  const message = { endpoint: 'https://push.example/a', p256dh: 'p', auth: 'a', body: 'نص' };
  const result = await post('Bearer s3cret', {
    messages: [
      { ...message, url: 'https://evil.example/' },
      { ...message, endpoint: 'https://push.example/gone' },
      { ...message, endpoint: 'http://insecure' },
    ],
  });
  assert.deepEqual(await result.json(), { sent: 1, removed: 1, failed: 1 });
  assert.equal(sent[0].url, 'index.html', 'links stay inside the site');
  assert.deepEqual(removed, ['https://push.example/gone']);
});

test('the device check asks iPhone users to install the app first', () => {
  const win = (standalone) => ({
    PushManager: 1,
    Notification: { permission: 'default' },
    matchMedia: () => ({ matches: standalone }),
  });
  const iphone = { userAgent: 'iPhone', serviceWorker: {}, maxTouchPoints: 5, platform: 'iPhone' };
  assert.equal(pushEnvironment(iphone, win(false)).needsInstall, true);
  assert.equal(pushEnvironment(iphone, win(true)).needsInstall, false);
  assert.equal(
    pushEnvironment({ userAgent: 'Android', serviceWorker: {} }, win(false)).supported,
    true,
  );
  assert.deepEqual([...keyBytes('AQID_w')], [1, 2, 3, 255]);
});

test('audited invoices are announced once when they turn approved, not to the auditor', async () => {
  const db = await database();
  await db.exec(`
    create table app_private.quantity_reviews(group_id uuid primary key, state text, version bigint);
    create table app_private.sale_invoice_numbers(group_id uuid primary key, number text);
    create table public.operation_events(id bigserial primary key, entity text, record_id text,
      action text, actor_id uuid);`);
  const old = (
    await db.query(`insert into public.stock_entry_groups(type) values ('sale') returning id`)
  ).rows[0].id;
  await db.exec(`insert into app_private.quantity_reviews values ('${old}', 'approved', 1)`);
  await db.exec(
    readFileSync(
      new URL('../supabase/migrations/20261228210000_audited_invoice_push.sql', import.meta.url),
      'utf8',
    ),
  );
  const audited = async () =>
    (await db.query('select app_private.claim_audited_invoice_push() as m')).rows[0].m;
  await subscribe(db, admin1, 'https://push.example/a1');
  await subscribe(db, staff, 'https://push.example/staff');
  assert.equal(await audited(), null, 'invoices audited before the migration are not announced');

  const group = (
    await db.query(`insert into public.stock_entry_groups(type) values ('sale') returning id`)
  ).rows[0].id;
  await db.exec(`insert into app_private.quantity_reviews values ('${group}', 'pending', 1)`);
  assert.equal(await audited(), null, 'a review that is not approved is not announced');
  await db.exec(`update app_private.quantity_reviews set state = 'approved', version = 2
      where group_id = '${group}';
    insert into app_private.sale_invoice_numbers values ('${group}', '288B');
    insert into public.operation_events(entity, record_id, action, actor_id)
      values ('invoice_quantity_review', '${group}', 'approved', '${staff}')`);
  const one = await audited();
  assert.deepEqual(
    one.map((m) => [m.endpoint, m.body, m.url]),
    [['https://push.example/a1', 'تم تدقيق الفاتورة رقم 288B', 'finance-invoices.html']],
  );
  await db.exec(`update app_private.quantity_reviews set version = 3 where group_id = '${group}'`);
  assert.equal(await audited(), null, 'a new version that stays approved is not announced again');

  await db.exec(
    `update app_private.quantity_reviews set state = 'recheck' where group_id = '${group}'`,
  );
  assert.equal(await audited(), null);
  await db.exec(`update app_private.quantity_reviews set state = 'approved' where group_id = '${group}';
    update app_private.quantity_reviews set state = 'recheck' where group_id = '${old}'`);
  await audited();
  await db.exec(`update app_private.quantity_reviews set state = 'approved' where group_id = '${old}';
    insert into app_private.sale_invoice_numbers values ('${old}', '101B')`);
  const direct = await audited();
  assert.deepEqual(
    direct.map((m) => m.body).sort(),
    ['تم تدقيق الفاتورة رقم 101B', 'تم تدقيق الفاتورة رقم 101B'],
    'a review approved directly in the database, with no recorded auditor, reaches everyone',
  );
});
