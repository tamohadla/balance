// Isolated native PostgreSQL only. Never accepts a production connection URL.
// See docs/archive-rollout.md for local binary/tool setup.
import { createRequire } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
const require = createRequire(
  `${process.env.ARCHIVE_PG_TOOLS || '/tmp/archive-pg-tools'}/package.json`,
);
const { Client } = require('pg');
const config = { host: '127.0.0.1', port: 55432, user: 'archive_test', database: 'postgres' };
const owner = new Client(config);
await owner.connect();
const database = 'archive_test_' + Date.now();
await owner.query(`create database ${database}`);
const a = new Client({ ...config, database }),
  b = new Client({ ...config, database });
await a.connect();
await b.connect();
const root = new URL('../../', import.meta.url);
const sql = async (path) => readFile(new URL(path, root), 'utf8');
try {
  let baseline = await sql('tests/fixtures/application-baseline.sql');
  baseline = baseline.replace(
    /create role (\w+)([^;]*);/g,
    (_, role, rest) =>
      `do $$ begin create role ${role}${rest}; exception when duplicate_object then null; end $$;`,
  );
  await a.query(baseline);
  await a.query(await sql('sql/2026-04-12-import-batches.sql'));
  for (const file of (await readdir(new URL('supabase/migrations/', root)))
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    await a.query(await sql('supabase/migrations/' + file));
    if (file.endsWith('_app_access_foundation.sql'))
      await a.query(
        `insert into public.app_members(user_id,display_name,role,is_active) values('11111111-1111-4111-8111-111111111111','Synthetic admin','admin',true),('22222222-2222-4222-8222-222222222222','Synthetic viewer','viewer',true)`,
      );
  }
  for (const file of [
    'atomic-workflows.sql',
    'workspace-improvements.sql',
    'stock-returns.sql',
    'finance-invoices.sql',
    'explicit-page-permissions.sql',
    'page-operation-restrictions.sql',
    'invoice-quantity-review.sql',
  ])
    await a.query(await sql('tests/' + file));
  for (const client of [a, b])
    await client.query(
      `select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);set statement_timeout='15s';`,
    );
  await a.query(`
 insert into public.items(id,main_category,item_name,color_code,unit_type)
 select md5('item'||i)::uuid,'Synthetic','Item '||i,i::text,case when i%2=0 then 'kg' else 'm' end from generate_series(1,532)i;
 insert into public.stock_entry_groups(id,type,source)
 select md5('group'||i)::uuid,case when i<=723 then 'sale' else 'purchase' end,'legacy' from generate_series(1,1011)i;
 insert into public.stock_moves(entry_group_id,item_id,type,move_date,qty_main_in,qty_main_out,qty_rolls_in,qty_rolls_out)
 select md5('group'||i)::uuid,md5('item'||(i%532+1))::uuid,case when i<=723 then 'sale' else 'purchase' end,'2026-09-01',case when i>723 then i::numeric/1000 else 0 end,case when i<=723 then i::numeric/1000 else 0 end,case when i>723 then 3 else 0 end,case when i<=723 then 2 else 0 end from generate_series(1,1011)i;
 insert into public.stock_moves(entry_group_id,item_id,type,move_date,qty_main_in,qty_rolls_in)
 select md5('group'||i)::uuid,md5('item'||i%532+1)::uuid,'purchase','2026-08-01',1.123,1 from generate_series(724,730)i;
 insert into public.stock_entry_groups(id,type,source) values('a4b5017c-1cb8-4f39-840d-dd8b515ae816','purchase','legacy');
 insert into public.stock_moves(entry_group_id,item_id,type,move_date,qty_main_in,qty_rolls_in) values('a4b5017c-1cb8-4f39-840d-dd8b515ae816',md5('item1')::uuid,'purchase','0008-02-28',38.85,2);
 insert into public.stock_moves(item_id,type,move_date,qty_main_in,qty_rolls_in) select id,'adjustment','2026-01-01',0.001,1 from public.items;
 update public.stock_moves set qty_main_in=0.531,qty_rolls_in=2 where type='adjustment' and item_id=md5('item532')::uuid;
 update public.stock_moves set qty_main_in=0.530,qty_rolls_in=2 where type='adjustment' and item_id=md5('item531')::uuid;
 insert into public.recon_sessions(id,recon_date,note) select md5('recon'||i)::uuid,'2026-01-01','Synthetic' from generate_series(1,40)i;
 insert into public.recon_lines(session_id,recon_date,item_id,book_qty_main,book_qty_rolls,actual_qty_main,actual_qty_rolls,diff_qty_main,diff_qty_rolls)
 select md5('recon'||(i%40+1))::uuid,'2026-01-01',md5('item'||i)::uuid,0,0,0.001,1,0.001,1 from generate_series(1,473)i;

 `);
  assert.equal(
    (
      await a.query(
        'select count(*)::int n from public.inventory_balances where balance_main=0 and balance_rolls=0',
      )
    ).rows[0].n,
    2,
  );
  assert.ok(
    (await a.query('select count(*)::int n from public.inventory_balances where balance_main<0'))
      .rows[0].n > 0,
  );
  const tables = [
    'stock_moves',
    'stock_entry_groups',
    'inventory_balances',
    'recon_sessions',
    'recon_lines',
    'finance_sales_invoices',
    'finance_sales_register',
    'finance_customer_sales',
  ];
  for (const table of tables)
    await a.query(`create temp table before_${table} as select * from public.${table}`);
  async function unchanged() {
    for (const table of tables) {
      const { rows } = await a.query(
        `select count(*)::int n from ((select * from public.${table} except all select * from before_${table}) union all (select * from before_${table} except all select * from public.${table}))x`,
      );
      assert.equal(rows[0].n, 0, table + ' changed');
    }
  }
  const filters = { before: '2026-10-01' };
  const preview = async (client, action = 'archive', f = filters) =>
    (await client.query('select public.archive_preview($1,$2,0) result', [f, action])).rows[0]
      .result;
  const execute = async (client, proof, id, action = 'archive', f = filters) =>
    client.query('select public.archive_apply($1,$2,$3,$4,$5,$6) result', [
      id,
      f,
      action,
      proof.token,
      'Synthetic batch',
      'Concurrency verification',
    ]);
  const listed = (await a.query('select public.archive_stock_list(\'{"kind":"sale"}\',0) result'))
    .rows[0].result;
  assert.equal(listed.groups.length, 20);
  assert.equal(listed.summary.groups, 723);
  const proof = await preview(a);
  assert.equal(proof.summary.groups, 1011);
  assert.equal(proof.summary.lines, 1018);
  assert.equal(proof.excluded.invalid_date, 1);
  await a.query('begin');
  await execute(a, proof, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
  const blocked = b
    .query(`update public.stock_moves set note='blocked' where entry_group_id=md5('group1')::uuid`)
    .then(
      () => ({ ok: true }),
      (e) => ({ error: e.message }),
    );
  // Observe the competing connection waiting on the actual transaction gate.
  let waiting = false;
  for (let n = 0; n < 30 && !waiting; n++) {
    const result = await a.query('select wait_event from pg_stat_activity where pid=$1', [
      b.processID,
    ]);
    waiting = result.rows[0]?.wait_event === 'advisory';
    if (!waiting) await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(waiting, true, 'competing edit must wait on the archive transaction');
  await a.query('commit');
  assert.match((await blocked).error, /ARCHIVED_DOCUMENT/);
  await unchanged();
  const again = await execute(a, proof, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
  assert.equal(again.rows[0].result.affected, 1011);
  await unchanged();
  const restore = await preview(a, 'restore', {});
  await execute(a, restore, 'ffffffff-ffff-4fff-8fff-ffffffffffff', 'restore', {});
  await unchanged();
  // Edit wins first; the archive waits, then rejects the stale proof. Include a
  // direct API-style note change without manually incrementing revision.
  const stale = await preview(a);
  await b.query('begin');
  await b.query(
    `update public.stock_entry_groups set note='concurrent edit' where id=md5('group1')::uuid`,
  );
  const pending = execute(a, stale, '99999999-9999-4999-8999-999999999999').then(
    () => ({ ok: true }),
    (e) => ({ error: e.message }),
  );
  await new Promise((r) => setTimeout(r, 50));
  await b.query('commit');
  assert.match((await pending).error, /ARCHIVE_PREVIEW_CHANGED/);
  // Non-default snapshots fail closed rather than inspecting stale archive state.
  await b.query('begin isolation level repeatable read');
  await assert.rejects(
    b.query(
      `update public.stock_moves set note='stale snapshot' where entry_group_id=md5('group1')::uuid`,
    ),
    /ARCHIVE_REQUIRES_READ_COMMITTED/,
  );
  await b.query('rollback');
  console.log(
    JSON.stringify({
      postgres: (await a.query('show server_version')).rows[0].server_version,
      items: 532,
      candidates: 1011,
      lines: 1018,
      invalid_date: 1,
      source_differences_after_archive: 0,
      source_differences_after_restore: 0,
      concurrency: 'archive wins: edit rejected; edit wins: preview rejected',
      regression_scripts: 7,
    }),
  );
} finally {
  await a.end();
  await b.end();
  await owner.query(`drop database ${database}`);
  await owner.end();
}
