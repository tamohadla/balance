/** Approved, redacted data replay. Only connects to a disposable localhost DB.
 * Input/output data files MUST remain outside the repository. No Supabase client,
 * URL, token, credentials, or production connection can be supplied to this runner.
 */
import { createRequire } from 'node:module';
import { readFile, readdir, open, realpath } from 'node:fs/promises';
import { resolve, relative, dirname, basename, sep, isAbsolute } from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
const root = resolve(import.meta.dirname, '../..');
const [dataArg, catalogArg, outputArg] = process.argv.slice(2);
if (!dataArg || !catalogArg || !outputArg)
  throw Error('Usage: archive-rehearsal.mjs DATA_JSON CATALOG_JSON PRIVATE_RESULT_JSON');
function outsideRepository(path) {
  const absolute = resolve(path);
  const remainder = relative(root, absolute);
  if (remainder !== '..' && !remainder.startsWith('..' + sep) && !isAbsolute(remainder))
    throw Error('Rehearsal data must stay outside the repository');
  return absolute;
}
const input = outsideRepository(await realpath(dataArg));
const catalogPath = outsideRepository(await realpath(catalogArg));
const output = outsideRepository(
  resolve(await realpath(dirname(resolve(outputArg))), basename(outputArg)),
);
const data = JSON.parse(await readFile(input, 'utf8'));
const catalog = JSON.parse(await readFile(catalogPath, 'utf8'));
assert.equal(
  catalog.archive_already_present,
  false,
  'This runner rehearses the first archive deployment only',
);
const require = createRequire(
  `${process.env.ARCHIVE_PG_TOOLS || '/tmp/archive-pg-tools'}/package.json`,
);
const { Client } = require('pg');
const config = { host: '127.0.0.1', port: 55432, user: 'archive_test', database: 'postgres' };
const owner = new Client(config);
const database = 'archive_rehearsal_' + randomUUID().replaceAll('-', '');
let db,
  created = false,
  stage = 'connect';
const quote = (value) => '"' + value.replaceAll('"', '""') + '"';
const sql = (path) => readFile(resolve(root, path), 'utf8');
const admin = '11111111-1111-4111-8111-111111111111';
const allowed = {
  items: ['id', 'unit_type', 'is_active', 'created_at'],
  stock_entry_groups: [
    'id',
    'type',
    'source',
    'created_at',
    'revision',
    'updated_at',
    'deleted_at',
    'is_return',
    'original_group_id',
    'cash_customer',
    'import_batch_id',
    'fingerprint',
  ],
  stock_moves: [
    'id',
    'item_id',
    'move_date',
    'type',
    'qty_main_in',
    'qty_main_out',
    'qty_rolls_in',
    'qty_rolls_out',
    'session_id',
    'created_at',
    'import_batch_id',
    'import_batch_line_id',
    'entry_group_id',
  ],
  recon_sessions: ['id', 'recon_date', 'created_at'],
  recon_lines: [
    'id',
    'session_id',
    'item_id',
    'recon_date',
    'book_qty_main',
    'book_qty_rolls',
    'actual_qty_main',
    'actual_qty_rolls',
    'diff_qty_main',
    'diff_qty_rolls',
    'created_at',
  ],
  import_batches: ['id', 'batch_type', 'status', 'created_at', 'approved_at'],
  dependency_finance: ['id'],
  dependency_reviews: ['group_id'],
  dependency_numbers: ['group_id', 'reviewed'],
  dependency_orders: ['id', 'sales_group_id'],
  dependency_deliveries: ['delivery', 'invoice', 'revision', 'paper_date'],
  expected_balances: ['id', 'unit_type', 'main', 'rolls'],
  import_batch_lines: [
    'id',
    'batch_id',
    'row_index',
    'raw_qty_primary',
    'raw_rolls',
    'raw_date',
    'matched_item_id',
    'suggested_item_id',
    'match_status',
    'suggested_approved',
    'duplicate_approved',
    'is_included',
    'is_posted',
    'posted_at',
    'created_at',
  ],
};
for (const [table, keys] of Object.entries(allowed)) {
  assert.ok(Array.isArray(data[table]), `Missing ${table}`);
  for (const row of data[table])
    for (const key of Object.keys(row))
      assert.ok(keys.includes(key), `Unapproved column ${table}.${key}`);
}
try {
  await owner.connect();
  assert.equal(
    (await owner.query('show data_directory')).rows[0].data_directory,
    '/tmp/archive-pg-native',
    'Only the dedicated local rehearsal cluster may be used',
  );
  await owner.query(`create database ${database}`);
  created = true;
  db = new Client({ ...config, database });
  await db.connect();
  stage = 'bootstrap prior application schema';
  let baseline = await sql('tests/fixtures/application-baseline.sql');
  baseline = baseline.replace(
    /create role (\w+)([^;]*);/g,
    (_, role, rest) =>
      `do $$ begin create role ${role}${rest}; exception when duplicate_object then null; end $$;`,
  );
  await db.query(baseline);
  await db.query(await sql('sql/2026-04-12-import-batches.sql'));
  const migration = '20261209093709_central_logical_archive.sql';
  const migrations = (await readdir(resolve(root, 'supabase/migrations')))
    .filter((f) => f.endsWith('.sql'))
    .sort();
  assert.ok(migrations.includes(migration));
  for (const file of migrations.filter((f) => f < migration)) {
    await db.query(await sql('supabase/migrations/' + file));
    if (file.endsWith('_app_access_foundation.sql'))
      await db.query(
        `insert into public.app_members(user_id,display_name,role,is_active) values($1,'Rehearsal administrator','admin',true)`,
        [admin],
      );
  }
  stage = 'audit current live column shape';
  const localColumns = (
    await db.query(
      `select table_schema,table_name,column_name,udt_name,is_nullable from information_schema.columns where table_schema in ('public','app_private')`,
    )
  ).rows;
  const columnKey = (c) => `${c.table_schema}.${c.table_name}.${c.column_name}`;
  const localMap = new Map(localColumns.map((c) => [columnKey(c), c]));
  const columnDifferences = catalog.columns.flatMap((c) => {
    const local = localMap.get(columnKey(c));
    return !local || local.udt_name !== c.udt_name || local.is_nullable !== c.is_nullable
      ? [
          {
            column: columnKey(c),
            expected: c.udt_name,
            actual: local?.udt_name,
            expected_nullable: c.is_nullable,
            actual_nullable: local?.is_nullable,
          },
        ]
      : [];
  });
  assert.deepEqual(columnDifferences, [], 'Live schema shape differs from local bootstrap');
  // Recreate actual source constraints, views, functions, triggers and RLS in this
  // disposable database. No data/privilege change is made to the hosted project.
  stage = 'align actual source constraints';
  const oldConstraints = (
    await db.query(
      `select n.nspname,c.relname,k.conname from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private')`,
    )
  ).rows;
  for (const c of oldConstraints)
    await db.query(
      `alter table ${quote(c.nspname)}.${quote(c.relname)} drop constraint if exists ${quote(c.conname)} cascade`,
    );
  const relationName = (relation) =>
    relation.includes('.') ? relation.split('.').map(quote).join('.') : 'public.' + quote(relation);
  const priority = (definition) =>
    definition.startsWith('PRIMARY KEY') || definition.startsWith('UNIQUE')
      ? 0
      : definition.startsWith('FOREIGN KEY')
        ? 2
        : 1;
  for (const c of [...catalog.constraints].sort(
    (a, b) => priority(a.definition) - priority(b.definition),
  )) {
    await db.query(
      `alter table ${relationName(c.relation)} add constraint ${quote(c.conname)} ${c.definition}`,
    );
  }
  stage = 'align actual functions and views';
  // Existing historical functions provide the dependencies for current functions.
  for (const f of catalog.functions) await db.query(f.definition);
  let views = [...catalog.views];
  for (let pass = 0; views.length && pass < views.length + 3; pass++) {
    const failed = [];
    for (const v of views)
      try {
        await db.query(
          `create or replace view ${quote(v.schemaname)}.${quote(v.viewname)} as ${v.definition}`,
        );
      } catch (e) {
        failed.push({ ...v, error: e.message });
      }
    if (failed.length === views.length)
      throw Error(
        'Cannot rebuild views: ' + failed.map((v) => v.viewname + ': ' + v.error).join('; '),
      );
    views = failed;
  }
  assert.equal(views.length, 0);
  for (const f of catalog.functions) await db.query(f.definition);
  const oldTriggers = (
    await db.query(
      `select n.nspname,c.relname,t.tgname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in ('public','app_private')`,
    )
  ).rows;
  for (const t of oldTriggers)
    await db.query(`drop trigger ${quote(t.tgname)} on ${quote(t.nspname)}.${quote(t.relname)}`);
  for (const t of catalog.triggers) await db.query(t.definition);
  const oldPolicies = (
    await db.query(
      `select schemaname,tablename,policyname from pg_policies where schemaname in ('public','app_private')`,
    )
  ).rows;
  for (const p of oldPolicies)
    await db.query(
      `drop policy ${quote(p.policyname)} on ${quote(p.schemaname)}.${quote(p.tablename)}`,
    );
  for (const p of catalog.policies) {
    await db.query(
      `create policy ${quote(p.policyname)} on ${quote(p.schemaname)}.${quote(p.tablename)} as ${p.permissive} for ${p.cmd} to ${p.roles.map(quote).join(',')}${p.qual ? ' using (' + p.qual + ')' : ''}${p.with_check ? ' with check (' + p.with_check + ')' : ''}`,
    );
  }
  for (const v of catalog.view_options || [])
    if (v.options?.length)
      await db.query(`alter view ${quote(v.schema)}.${quote(v.view)} set (${v.options.join(',')})`);
  for (const g of catalog.view_grants || [])
    await db.query(
      `grant ${g.privilege} on ${quote(g.schema)}.${quote(g.view)} to ${g.role.toLowerCase() === 'public' ? 'public' : quote(g.role)}`,
    );
  for (const t of catalog.rls || []) {
    await db.query(
      `alter table ${quote(t.schema)}.${quote(t.table)} ${t.enabled ? 'enable' : 'disable'} row level security`,
    );
    await db.query(
      `alter table ${quote(t.schema)}.${quote(t.table)} ${t.forced ? 'force' : 'no force'} row level security`,
    );
  }
  stage = 'load approved redacted snapshot';
  await db.query('begin;set local session_replication_role=replica');
  async function insert(table, rows) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]).map(quote).join(',');
    await db.query(
      `insert into ${table}(${columns}) select ${columns} from jsonb_populate_recordset(null::${table},$1::jsonb)`,
      [JSON.stringify(rows)],
    );
  }
  await insert(
    'public.items',
    data.items.map((x) => ({ ...x, main_category: 'REDACTED', item_name: x.id, color_code: x.id })),
  );
  await insert(
    'public.import_batches',
    data.import_batches.map((x) => ({ ...x, batch_no: x.id, source_file_name: 'REDACTED' })),
  );
  await insert('public.import_batch_lines', data.import_batch_lines);
  await insert(
    'public.stock_entry_groups',
    data.stock_entry_groups.map((x) => ({
      ...x,
      note: 'REDACTED',
      source_file_name: 'REDACTED',
      created_by: admin,
      created_by_name: 'REDACTED',
      updated_by_name: 'REDACTED',
    })),
  );
  await insert('public.recon_sessions', data.recon_sessions);
  await insert('public.recon_lines', data.recon_lines);
  await insert(
    'public.stock_moves',
    data.stock_moves.map((x) => ({ ...x, note: 'REDACTED' })),
  );
  // These are dependency markers only. No actual contact data, financial prices,
  // accountant numbers, review snapshots or order contents were exported.
  await insert(
    'public.customer_orders',
    data.dependency_orders.map((x) => ({
      ...x,
      customer_name: 'REDACTED',
      customer_phone: 'REDACTED',
      status: 'executed',
    })),
  );
  await insert(
    'public.finance_sales_invoices',
    data.dependency_finance.map((x) => ({
      ...x,
      source_revision: data.stock_entry_groups.find((g) => g.id === x.id).revision,
      issue_date: data.stock_entry_groups.find((g) => g.id === x.id).created_at.slice(0, 10),
      cash_customer: data.stock_entry_groups.find((g) => g.id === x.id).cash_customer,
      is_return: data.stock_entry_groups.find((g) => g.id === x.id).is_return,
      lines: [],
      discount: '0',
      total: '0',
    })),
  );
  await insert(
    'app_private.quantity_reviews',
    data.dependency_reviews.map((x) => ({ ...x, state: 'approved', snapshot: {} })),
  );
  await insert(
    'app_private.sale_invoice_numbers',
    data.dependency_numbers.map((x, i) => ({
      ...x,
      number:
        String((i % 999) + 1).padStart(3, '0') + String.fromCharCode(65 + Math.floor(i / 999)),
    })),
  );
  await insert('app_private.invoice_deliveries', data.dependency_deliveries);
  await db.query('commit');
  stage = 'verify references and exact production balances';
  const references = [
    ['stock_moves', 'item_id', 'items'],
    ['stock_moves', 'entry_group_id', 'stock_entry_groups'],
    ['stock_moves', 'session_id', 'recon_sessions'],
    ['stock_moves', 'import_batch_id', 'import_batches'],
    ['stock_moves', 'import_batch_line_id', 'import_batch_lines'],
    ['stock_entry_groups', 'original_group_id', 'stock_entry_groups'],
    ['stock_entry_groups', 'import_batch_id', 'import_batches'],
    ['recon_lines', 'item_id', 'items'],
    ['recon_lines', 'session_id', 'recon_sessions'],
    ['import_batch_lines', 'batch_id', 'import_batches'],
    ['import_batch_lines', 'matched_item_id', 'items'],
    ['import_batch_lines', 'suggested_item_id', 'items'],
  ];
  for (const [table, col, target] of references)
    assert.equal(
      (
        await db.query(
          `select count(*)::int n from public.${table} s where s.${col} is not null and not exists(select from public.${target} t where t.id=s.${col})`,
        )
      ).rows[0].n,
      0,
      `${table}.${col} dangling reference`,
    );
  await db.query(
    'create temp table expected_balances(id uuid,unit_type text,main numeric,rolls bigint)',
  );
  await db.query(
    'insert into expected_balances select * from jsonb_to_recordset($1::jsonb) as x(id uuid,unit_type text,main numeric,rolls bigint)',
    [JSON.stringify(data.expected_balances)],
  );
  const productionBalanceDifferences = (
    await db.query(
      `select count(*)::int n from ((select id,unit_type,balance_main,balance_rolls from public.inventory_balances except all select * from expected_balances) union all(select * from expected_balances except all select id,unit_type,balance_main,balance_rolls from public.inventory_balances)) d`,
    )
  ).rows[0].n;
  assert.equal(
    productionBalanceDifferences,
    0,
    'Redacted replay must reproduce EVERY production item balance before testing',
  );
  stage = 'apply actual archive migration locally';
  await db.query(await sql('supabase/migrations/' + migration));
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [admin]);
  const tables = [
    'stock_moves',
    'stock_entry_groups',
    'items',
    'inventory_balances',
    'recon_sessions',
    'recon_lines',
    'import_batches',
    'import_batch_lines',
    'finance_sales_invoices',
    'finance_sales_register',
    'finance_customer_sales',
    'customer_orders',
    'app_private.quantity_reviews',
    'app_private.sale_invoice_numbers',
    'app_private.invoice_deliveries',
  ];
  for (const table of tables)
    await db.query(
      `create temp table ${quote('before_' + table.replaceAll('.', '_'))} as select * from ${table.includes('.') ? table : 'public.' + table}`,
    );
  const differences = async () => {
    const result = {};
    for (const table of tables) {
      const source = table.includes('.') ? table : 'public.' + table,
        baseline = quote('before_' + table.replaceAll('.', '_'));
      result[table] = (
        await db.query(
          `select count(*)::int n from ((select * from ${source} except all select * from ${baseline}) union all(select * from ${baseline} except all select * from ${source}))d`,
        )
      ).rows[0].n;
      assert.equal(result[table], 0, table + ' changed');
    }
    return result;
  };
  const balances = async () =>
    (
      await db.query(
        'select id,unit_type,balance_main::text as main,balance_rolls::text as rolls from public.inventory_balances order by id',
      )
    ).rows;
  const before = await balances();
  const filters = { before: '2026-10-01' };
  const preview = (
    await db.query("select public.archive_preview($1,'archive',0) result", [filters])
  ).rows[0].result;
  assert.ok(preview.summary.groups > 0);
  const candidates = (
    await db.query('select * from app_private.archive_candidates($1) order by group_id', [filters])
  ).rows;
  const eligible = candidates.filter((x) => x.eligibility === 'eligible');
  const apply = async (action, token, f = filters) => {
    await db.query('set role authenticated');
    try {
      return (
        await db.query('select public.archive_apply($1,$2,$3,$4,$5,$6) result', [
          randomUUID(),
          f,
          action,
          token,
          'Approved local rehearsal',
          'Local verification; production unchanged',
        ])
      ).rows[0].result;
    } finally {
      await db.query('reset role');
    }
  };
  stage = 'archive actual document selection locally';
  const archived = await apply('archive', preview.token);
  assert.equal(archived.affected, eligible.length);
  const afterArchive = await balances(),
    archiveDifferences = await differences();
  assert.equal(
    (
      await db.query(
        'select count(*)::int n from app_private.archive_entries where restored_at is null',
      )
    ).rows[0].n,
    eligible.length,
  );
  const adjustmentCount = (
    await db.query("select count(*)::int n from public.stock_moves where type='adjustment'")
  ).rows[0].n;
  console.log(
    JSON.stringify({
      history_diagnostic: (
        await db.query(`with expected as (
      select m.item_id,sum(m.qty_main_in-m.qty_main_out) main,sum(m.qty_rolls_in-m.qty_rolls_out) rolls
      from public.stock_moves m join app_private.archive_entries a on a.group_id=m.entry_group_id and a.restored_at is null
      where m.type<>'adjustment' group by m.item_id
    ), history as materialized (
      select i.id,public.archive_item_history(i.id,'active',0) h from public.items i
    ) select jsonb_build_object(
      'balance_main',count(*) filter(where (h.h->'balance'->>'main')::numeric is distinct from b.balance_main),
      'balance_rolls',count(*) filter(where (h.h->'balance'->>'rolls')::bigint is distinct from b.balance_rolls),
      'archived_main',count(*) filter(where (h.h->'archived_net'->>'main')::numeric is distinct from coalesce(e.main,0)),
      'archived_rolls',count(*) filter(where (h.h->'archived_net'->>'rolls')::bigint is distinct from coalesce(e.rolls,0))) diagnostic
    from history h join public.inventory_balances b on b.id=h.id left join expected e on e.item_id=h.id
`)
      ).rows[0].diagnostic,
    }),
  );
  const historySummaryDifferences = (
    await db.query(`
    with expected as (
      select m.item_id,sum(m.qty_main_in-m.qty_main_out) main,sum(m.qty_rolls_in-m.qty_rolls_out) rolls
      from public.stock_moves m join app_private.archive_entries a on a.group_id=m.entry_group_id and a.restored_at is null
      where m.type<>'adjustment' group by m.item_id
    ), history as materialized (
      select i.id,public.archive_item_history(i.id,'active',0) h from public.items i
    ) select count(*)::int n from history h join public.inventory_balances b on b.id=h.id left join expected e on e.item_id=h.id
    where (h.h->'balance'->>'main')::numeric is distinct from b.balance_main
       or (h.h->'balance'->>'rolls')::bigint is distinct from b.balance_rolls
       or (h.h->'archived_net'->>'main')::numeric is distinct from coalesce(e.main,0)
       or (h.h->'archived_net'->>'rolls')::bigint is distinct from coalesce(e.rolls,0)
  `)
  ).rows[0].n;
  assert.equal(
    historySummaryDifferences,
    0,
    'Item history must count all balances and exclude adjustments from archived net',
  );
  stage = 'verify writes, returns and new reconciliation while archived';
  await db.query('set role authenticated');
  await assert.rejects(
    db.query("update public.stock_moves set note='must be rejected' where entry_group_id=$1", [
      eligible[0].group_id,
    ]),
    /ARCHIVED_DOCUMENT/,
  );
  const original = eligible.find((g) => g.kind === 'sale');
  const remaining = (
    await db.query(
      'select * from public.stock_return_remaining($1) where qty_main>=0.001 limit 1',
      [original.group_id],
    )
  ).rows[0];
  assert.ok(remaining, 'Archived original must retain return availability');
  await db.query('begin');
  await db.query(
    "update public.items set item_name='REDACTED DISPLAY UPDATE',main_category='REDACTED REGROUP',sub_category='REDACTED SUBGROUP' where id=$1",
    [remaining.item_id],
  );
  await db.query('rollback');
  await assert.rejects(
    db.query("update public.items set color_code='REDACTED IDENTITY CHANGE' where id=$1", [
      remaining.item_id,
    ]),
    /ARCHIVED_DOCUMENT/,
  );

  await db.query('begin');
  const returnId = randomUUID(),
    originalRow = data.stock_entry_groups.find((g) => g.id === original.group_id);
  await db.query("select public.create_stock_return($1,'sale',null,$2,$3,null,$4)", [
    returnId,
    JSON.stringify([
      { item_id: remaining.item_id, move_date: '2026-12-09', qty_main: '0.001', qty_rolls: 0 },
    ]),
    original.group_id,
    originalRow.cash_customer,
  ]);
  assert.equal(
    (
      await db.query('select count(*)::int n from public.stock_entry_groups where id=$1', [
        returnId,
      ])
    ).rows[0].n,
    1,
  );
  await db.query('rollback');
  const reconItem = (
    await db.query(
      'select id,balance_main,balance_rolls,balance_main+0.001 actual_main from public.inventory_balances where balance_main>0 and balance_rolls>=0 limit 1',
    )
  ).rows[0];
  assert.ok(reconItem);
  await db.query('begin');
  const reconId = randomUUID();
  await db.query("select public.save_reconciliation($1,'2026-12-09',$2)", [
    reconId,
    JSON.stringify([
      {
        item_id: reconItem.id,
        book_main: reconItem.balance_main,
        book_rolls: reconItem.balance_rolls,
        actual_main: reconItem.actual_main,
        actual_rolls: reconItem.balance_rolls,
      },
    ]),
  ]);
  assert.equal(
    (await db.query('select count(*)::int n from public.recon_sessions where id=$1', [reconId]))
      .rows[0].n,
    1,
  );
  await db.query('rollback;reset role');
  await differences();
  stage = 'restore actual document selection locally';
  const restorePreview = (await db.query("select public.archive_preview('{}','restore',0) result"))
    .rows[0].result;
  const restored = await apply('restore', restorePreview.token, {});
  assert.equal(restored.affected, eligible.length);
  const afterRestore = await balances(),
    restoreDifferences = await differences();
  const result = {
    captured_at: data.captured_at,
    completed_at: new Date().toISOString(),
    production_modified: false,
    redactions: {
      names_contacts_notes: 'excluded',
      financial_amounts_numbers_reviews_orders:
        'synthetic dependency markers; not actual financial totals',
    },
    schema: {
      current_source_functions: catalog.functions.length,
      column_differences: columnDifferences.length,
      constraints: catalog.constraints.length,
      triggers: catalog.triggers.length,
      policies: catalog.policies.length,
    },
    source_counts: Object.fromEntries(
      [
        'items',
        'stock_entry_groups',
        'stock_moves',
        'recon_sessions',
        'recon_lines',
        'import_batches',
        'import_batch_lines',
      ].map((t) => [t, data[t].length]),
    ),
    affected_item_count: new Set(
      data.stock_moves
        .filter((m) => eligible.some((g) => g.group_id === m.entry_group_id))
        .map((m) => m.item_id),
    ).size,
    initial_balance_differences_from_production: productionBalanceDifferences,
    preview: { summary: preview.summary, excluded: preview.excluded },
    archived,
    restored,
    adjustment_count: adjustmentCount,
    history_summary_differences: historySummaryDifferences,
    ordinary_catalogue_edit_allowed: true,
    archived_identity_edit_blocked: true,
    archived_edit_blocked: true,
    archived_return_created_and_rolled_back: true,
    reconciliation_created_and_rolled_back: true,
    archive_differences: archiveDifferences,
    restore_differences: restoreDifferences,
    per_item: before.map((x, i) => ({
      id: x.id,
      unit_type: x.unit_type,
      before: { main: x.main, rolls: x.rolls },
      after_archive: { main: afterArchive[i].main, rolls: afterArchive[i].rolls },
      after_restore: { main: afterRestore[i].main, rolls: afterRestore[i].rolls },
    })),
    candidate_documents: candidates,
    production_fingerprints: data.production_fingerprints,
  };
  const resultFile = await open(
    output,
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    await resultFile.writeFile(JSON.stringify(result, null, 2));
  } finally {
    await resultFile.close();
  }
  console.log(
    JSON.stringify({
      ok: true,
      items: before.length,
      source_counts: result.source_counts,
      preview: result.preview,
      archived: archived.affected,
      restored: restored.affected,
      initial_balance_differences_from_production: 0,
      source_differences_after_archive: 0,
      source_differences_after_restore: 0,
      private_report: output,
    }),
  );
} catch (error) {
  console.error(
    JSON.stringify({
      ok: false,
      stage,
      message: error.message,
      code: error.code,
      detail: error.detail,
    }),
  );
  process.exitCode = 1;
} finally {
  if (db) {
    await db.query('rollback').catch(() => {});
    await db.end();
  }
  if (created) await owner.query(`drop database ${database}`);
  await owner.end();
}
