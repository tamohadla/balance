import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMigratedDatabase } from './fixtures/migrated-database.mjs';

test('logical archive executes without changing source facts and guards all mutation paths', async () => {
  const { db } = await createMigratedDatabase();
  try {
    await db.exec(`
 insert into auth.users(id,email_confirmed_at) values('11111111-1111-4111-8111-111111111111',now()),('22222222-2222-4222-8222-222222222222',now()) on conflict(id) do nothing;
 select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
 set role authenticated;
 insert into public.items(id,main_category,item_name,color_code,unit_type) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','A','Fabric kg','K','kg'),('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','A','Fabric m','M','m');
 select public.create_stock_entry('cccccccc-cccc-4ccc-8ccc-cccccccccccc','purchase','manual',null,null,'[{"item_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","move_date":"2026-03-01","qty_main":100.123,"qty_rolls":10},{"item_id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","move_date":"2026-04-01","qty_main":60.321,"qty_rolls":6}]');
 select public.create_stock_entry('dddddddd-dddd-4ddd-8ddd-dddddddddddd','sale','manual',null,null,'[{"item_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","move_date":"2026-05-01","qty_main":20.001,"qty_rolls":2}]');
 insert into public.stock_moves(type,item_id,move_date,qty_main_in,qty_rolls_in) values('adjustment','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','2026-01-01',3.77749,1);
 `);
    const snapshot = async () => {
      const result = {};
      for (const table of [
        'items',
        'stock_moves',
        'stock_entry_groups',
        'inventory_balances',
        'recon_sessions',
        'recon_lines',
        'finance_sales_invoices',
        'finance_sales_register',
        'finance_customer_sales',
      ])
        result[table] = (
          await db.query(
            `select to_jsonb(x) as row from public.${table} x order by to_jsonb(x)::text`,
          )
        ).rows;
      return result;
    };
    const before = await snapshot();
    const rpc = async (name, args) =>
      (
        await db.query(
          `select public.${name}(${args.map((_, i) => '$' + (i + 1)).join(',')}) result`,
          args,
        )
      ).rows[0].result;
    await db.exec(`begin;
      reset role;
      insert into app_private.sale_invoice_numbers(group_id,number)
      values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','212B');
      set role authenticated;`);
    const found = await rpc('archive_item_history', [
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'all',
      0,
      '212B',
    ]);
    assert.equal(found.rows.length, 1);
    assert.equal(found.rows[0].running_main, 83.899);
    assert.equal(found.rows[0].running_rolls, 9);
    await db.exec('rollback');
    const reportFilter = {
      kind: 'purchase',
      from: '2026-03-01',
      to: '2026-03-31',
      date_basis: 'movement',
    };
    const reportBefore = (
      await db.query('select * from public.archive_report_moves($1)', [reportFilter])
    ).rows;
    assert.equal(reportBefore.length, 1);
    const dashboardPeriod = () =>
      db.query(
        "select * from public.dashboard_daily_movements('purchase','2026-03-01','2026-03-30')",
      );
    const dashboardBefore = (await dashboardPeriod()).rows;
    assert.equal(dashboardBefore.length, 1);
    assert.equal(Number(dashboardBefore[0].rolls), 10);
    assert.equal(Number(dashboardBefore[0].kg), 100.123);
    assert.equal(Number(dashboardBefore[0].m), 0);
    const filters = { before: '2026-10-01' };
    const proof = await rpc('archive_preview', [filters, 'archive', 0]);
    assert.equal(proof.summary.groups, 2);
    assert.equal(proof.summary.lines, 3);
    assert.equal(proof.summary.kg, 120.124);
    assert.equal(proof.summary.metres, 60.321);
    const request = [
      'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      filters,
      'archive',
      proof.token,
      'Old invoices',
      'Test archive',
    ];
    assert.equal((await rpc('archive_apply', request)).affected, 2);
    assert.deepEqual(await rpc('archive_apply', request), await rpc('archive_apply', request));
    assert.deepEqual((await dashboardPeriod()).rows, dashboardBefore);
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual(
      (await db.query('select * from public.archive_report_moves($1)', [reportFilter])).rows,
      reportBefore,
    );
    await assert.rejects(
      db.query(
        "update public.stock_moves set note='blocked' where entry_group_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'",
      ),
      /ARCHIVED_DOCUMENT/,
    );
    await assert.rejects(
      db.query(
        "delete from public.stock_moves where entry_group_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'",
      ),
      /ARCHIVED_DOCUMENT/,
    );
    await assert.rejects(
      db.query(
        "update public.stock_entry_groups set note='blocked' where id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'",
      ),
      /ARCHIVED_DOCUMENT/,
    );
    await assert.rejects(
      db.query(
        "insert into public.stock_moves(type,item_id,entry_group_id,move_date,qty_main_out) values('sale','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','dddddddd-dddd-4ddd-8ddd-dddddddddddd','2026-12-01',1)",
      ),
      /ARCHIVED_DOCUMENT/,
    );
    await assert.rejects(
      db.query("delete from public.items where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'"),
      /HISTORICAL_ITEM/,
    );
    await assert.rejects(
      db.query(
        "update public.items set unit_type='m' where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'",
      ),
      /ARCHIVED_DOCUMENT/,
    );
    await assert.rejects(
      db.query(
        "update public.items set color_code='changed identity' where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'",
      ),
      /ARCHIVED_DOCUMENT/,
    );
    await db.exec('begin');
    await db.query(
      "update public.items set item_name='Renamed fabric',main_category='Regrouped',sub_category='Reorganized' where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'",
    );
    assert.equal(
      (
        await db.query(
          "select balance_main from public.inventory_balances where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'",
        )
      ).rows[0].balance_main,
      '83.899',
    );
    await db.exec('rollback');
    await db.exec('reset role');
    await assert.rejects(
      db.query(
        "insert into public.finance_sales_invoices(id,source_revision,lines,discount,total) values('dddddddd-dddd-4ddd-8ddd-dddddddddddd',1,'[]',0,0)",
      ),
      /ARCHIVED_DOCUMENT/,
    );
    for (const statement of [
      "delete from public.stock_entry_groups where id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'",
      "insert into app_private.quantity_reviews(group_id,state,snapshot) values('dddddddd-dddd-4ddd-8ddd-dddddddddddd','approved','{}')",
      "insert into app_private.sale_invoice_numbers(group_id,number) values('dddddddd-dddd-4ddd-8ddd-dddddddddddd','123A')",
      "insert into app_private.invoice_deliveries(delivery,invoice,revision,paper_date) values('dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-cccc-4ccc-8ccc-cccccccccccc',1,current_date)",
    ])
      await assert.rejects(db.exec(statement), /ARCHIVED_DOCUMENT/);
    const rollback = await readFile(new URL('../sql/archive-disable.sql', import.meta.url), 'utf8');
    await assert.rejects(db.exec(rollback), /ARCHIVE_RESTORE_REQUIRED/);
    await db.exec('rollback');
    await db.exec('set role authenticated');
    await db.exec('begin');
    await db.exec(
      `select public.save_reconciliation(gen_random_uuid(),current_date,'[{"item_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","book_main":83.899,"book_rolls":9,"actual_main":85,"actual_rolls":9}]');`,
    );
    assert.equal(
      (await db.query('select count(*)::int n from public.recon_sessions')).rows[0].n,
      1,
    );
    await db.exec('rollback');
    const history = await rpc('archive_item_history', [
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'active',
      0,
    ]);
    assert.equal(history.rows.length, 1);
    assert.equal(history.rows[0].type, 'adjustment');
    assert.equal(history.archived_net.main, 80.122);
    assert.equal(history.balance.main, 83.899);
    assert.equal(history.rows[0].running_main, 3.777);
    const item = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const archived = await rpc('archive_item_history', [item, 'archived', 0]);
    assert.deepEqual(
      archived.rows.map((m) => [m.running_main, m.running_rolls]),
      [
        [83.899, 9],
        [103.9, 11],
      ],
    );
    await db.exec('begin');
    await db.exec(`insert into public.stock_moves(type,item_id,move_date,qty_main_in,qty_rolls_in)
      select 'adjustment','${item}',date '2026-06-01',1,1 from generate_series(1,50)`);
    const first = await rpc('archive_item_history', [item, 'all', 0]);
    const second = await rpc('archive_item_history', [item, 'all', 50]);
    assert.equal(first.rows[0].running_main, 133.899);
    assert.equal(first.rows[49].running_rolls, 10);
    assert.equal(second.rows[0].running_main, 83.899);
    assert.equal(second.rows[0].running_rolls, 9);
    await db.exec('rollback');
    assert.equal(
      (await rpc('archive_stock_list', [{ kind: 'sale', scope: 'active' }, 0])).summary.groups,
      0,
    );
    assert.equal(
      (await rpc('archive_stock_list', [{ kind: 'sale', scope: 'archived' }, 0])).summary.groups,
      1,
    );
    const restore = await rpc('archive_preview', [{}, 'restore', 0]);
    await rpc('archive_apply', [
      'ffffffff-ffff-4fff-8fff-ffffffffffff',
      {},
      'restore',
      restore.token,
      'Restore',
      'Test restore',
    ]);
    assert.deepEqual(await snapshot(), before);
    assert.equal((await rpc('archive_stock_list', [{ kind: 'purchase' }, 0])).summary.groups, 1);
    const fresh = await rpc('archive_preview', [filters, 'archive', 0]);
    await db.query(
      "update public.stock_entry_groups set note='new note',revision=revision+1 where id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'",
    );
    await assert.rejects(
      rpc('archive_apply', [
        '99999999-9999-4999-8999-999999999999',
        filters,
        'archive',
        fresh.token,
        'Stale',
        'Stale preview',
      ]),
      /ARCHIVE_PREVIEW_CHANGED/,
    );
    const reproof = await rpc('archive_preview', [filters, 'archive', 0]);
    await rpc('archive_apply', [
      '88888888-8888-4888-8888-888888888888',
      filters,
      'archive',
      reproof.token,
      'Again',
      'Rearchive',
    ]);
    await db.exec(
      `select public.create_stock_return('77777777-7777-4777-8777-777777777777','sale',null,'[{"item_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","move_date":"2026-12-01","qty_main":1,"qty_rolls":0}]','dddddddd-dddd-4ddd-8ddd-dddddddddddd');`,
    );
    const returnDay = async () =>
      (
        await db.query(
          "select * from public.dashboard_daily_movements('sale','2026-12-01','2026-12-01')",
        )
      ).rows;
    const [dailyReturn] = await returnDay();
    assert.equal(Number(dailyReturn.kg), -1);
    assert.equal(Number(dailyReturn.rolls), 0);
    assert.equal(
      (
        await db.query(
          "select * from public.dashboard_daily_movements('sale','2026-01-01','2026-12-01')",
        )
      ).rows.length,
      0,
    );
    assert.equal(
      (
        await db.query(
          "select qty_main from public.stock_return_remaining('dddddddd-dddd-4ddd-8ddd-dddddddddddd')",
        )
      ).rows[0].qty_main,
      '19.001',
    );
    await db.exec(
      "select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false)",
    );
    assert.deepEqual(await returnDay(), []);
    await assert.rejects(rpc('archive_preview', [filters, 'archive', 0]), /ARCHIVE_ACCESS_DENIED/);
    await assert.rejects(rpc('archive_apply', request), /ARCHIVE_ACCESS_DENIED/);
    await assert.rejects(
      db.query('select * from app_private.archive_entries'),
      /permission denied/,
    );
    await db.exec(
      "reset role;select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false)",
    );
    const finalRestore = await rpc('archive_preview', [{}, 'restore', 0]);
    await rpc('archive_apply', [
      '66666666-6666-4666-8666-666666666666',
      {},
      'restore',
      finalRestore.token,
      'Restore before disable',
      'Test code rollback',
    ]);
    await db.exec(rollback);
    assert.equal(
      (await db.query('select count(*)::int n from app_private.archive_entries')).rows[0].n,
      4,
    );
    await db.exec('set role authenticated');
    await assert.rejects(rpc('archive_apply', request), /permission denied/);
  } finally {
    await db.close();
  }
});

test('import eligibility, duplicate posting and assistant/API restrictions survive archiving', async () => {
  const { db } = await createMigratedDatabase();
  try {
    await db.exec(`select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
  set role authenticated;
  insert into public.items(id,main_category,item_name,color_code,unit_type) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Imports','Imported fabric','I','kg');
  insert into public.import_batches(id,batch_no,batch_type,source_file_name) values('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','TEST-IMPORT','purchase','synthetic.xlsx');
  insert into public.import_batch_lines(batch_id,row_index,matched_item_id,match_status,raw_qty_primary,raw_rolls,raw_date) values('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',1,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','exact_match',7.123,2,'2026-09-01');
  insert into public.import_batch_lines(batch_id,row_index) values('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',2);
  select public.post_stock_import('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');`);
    const rpc = async (name, args) =>
      (
        await db.query(
          `select public.${name}(${args.map((_, i) => '$' + (i + 1)).join(',')}) result`,
          args,
        )
      ).rows[0].result;
    const filters = { before: '2026-10-01' };
    let proof = await rpc('archive_preview', [filters, 'archive', 0]);
    assert.equal(proof.summary.groups, 0);
    assert.equal(proof.excluded.pending_import, 1);
    await db.exec(
      `update public.import_batch_lines set is_included=false where row_index=2;select public.post_stock_import('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');select public.post_stock_import('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');`,
    );
    assert.equal((await db.query('select count(*)::int n from public.stock_moves')).rows[0].n, 1);
    proof = await rpc('archive_preview', [filters, 'archive', 0]);
    assert.equal(proof.summary.groups, 1);
    await rpc('archive_apply', [
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      filters,
      'archive',
      proof.token,
      'Imported archive',
      'Posted import',
    ]);
    await assert.rejects(
      db.exec("select public.post_stock_import('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')"),
      /ARCHIVED_DOCUMENT/,
    );
    await assert.rejects(
      db.exec('update public.import_batch_lines set is_posted=false'),
      /ARCHIVED_DOCUMENT/,
    );
    await assert.rejects(db.exec('delete from public.import_batches'), /ARCHIVED_DOCUMENT/);
    assert.equal((await db.query('select count(*)::int n from public.stock_moves')).rows[0].n, 1);
    const importedGroup = (await db.query('select id from public.stock_entry_groups')).rows[0].id;
    await db.exec(
      "reset role;insert into auth.users(id,email_confirmed_at) values('33333333-3333-4333-8333-333333333333',now());insert into public.app_members(user_id,display_name,role,is_active,permissions) values('33333333-3333-4333-8333-333333333333','Assistant','assistant',true,'{\"sales\":\"manage\",\"purchases\":\"manage\"}');select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',false);set role authenticated;",
    );
    await assert.rejects(rpc('archive_preview', [filters, 'archive', 0]), /ARCHIVE_ACCESS_DENIED/);
    await assert.rejects(rpc('archive_history', [0, null]), /ARCHIVE_ACCESS_DENIED/);
    await db.exec(
      'reset role;update public.app_members set permissions=\'{"sales":"read"}\' where user_id=\'33333333-3333-4333-8333-333333333333\';set role authenticated;',
    );
    assert.equal(
      (
        await db.query(
          "select public.archive_status(jsonb_populate_record(null::public.stock_entry_groups,jsonb_build_object('id',$1::text,'type','sale'))) state",
          [importedGroup],
        )
      ).rows[0].state,
      false,
    );
    await db.exec("reset role;select set_config('request.jwt.claim.sub','',false);set role anon;");
    await assert.rejects(rpc('archive_preview', [filters, 'archive', 0]), /permission denied/);
  } finally {
    await db.close();
  }
});
