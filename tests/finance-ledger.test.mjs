import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accountBalances,
  accountStatement,
  accountTree,
  cashEntryNumber,
  salesBreakdown,
} from '../js/finance-ledger-model.js';

const accounts = [
  { id: 'e', code: '5', parent_id: null },
  { id: 'g', code: '51', parent_id: 'e' },
  { id: 't', code: '5101', parent_id: 'g' },
  { id: 'r', code: '5102', parent_id: 'g' },
];
const lines = [
  { entry_date: '2026-11-30', account_id: 't', amount: 10, number: '1' },
  { entry_date: '2026-12-02', account_id: 't', amount: 20.5, number: '2' },
  { entry_date: '2026-12-03', account_id: 'r', amount: 100, number: '3' },
  { entry_date: '2026-12-04', account_id: 't', amount: -5, number: '4' },
  { entry_date: '2027-01-01', account_id: 't', amount: 999, number: '5' },
];

test('accounts list in tree order with depth', () => {
  assert.deepEqual(
    accountTree([...accounts].reverse()).map(({ code, depth }) => [code, depth]),
    [
      ['5', 0],
      ['51', 1],
      ['5101', 2],
      ['5102', 2],
    ],
  );
});

test('groups add up their sub-accounts around the period', () => {
  const totals = accountBalances(accounts, lines, '2026-12-01', '2026-12-31');
  assert.deepEqual(totals.get('t'), { opening: 1000n, debit: 2050n, credit: 500n, closing: 2550n });
  assert.deepEqual(totals.get('e'), {
    opening: 1000n,
    debit: 12050n,
    credit: 500n,
    closing: 12550n,
  });
});

test('a statement keeps a running balance from the opening', () => {
  const statement = accountStatement(accounts, lines, 'g', '2026-12-01', '2026-12-31');
  assert.equal(statement.opening, 1000n);
  assert.deepEqual(
    statement.rows.map(({ balance }) => balance),
    [3050n, 13050n, 12550n],
  );
  assert.equal(statement.closing, 12550n);
});

test('cash entries number as payment or journal vouchers', () => {
  assert.equal(cashEntryNumber({ kind: 'expense', number: 7 }), 'PV-00007');
  assert.equal(cashEntryNumber({ kind: 'transfer', number: 12 }), 'JV-00012');
});

test('a customer breakdown separates goods, returns, charges and discounts', () => {
  const chart = [
    { id: 'r', system_key: 'receivables' },
    { id: 'g', system_key: 'sales_goods' },
    { id: 'x', system_key: 'sales_returns' },
    { id: 'c', system_key: 'invoice_charges' },
    { id: 'd', system_key: 'invoice_discounts' },
    { id: 'gd', system_key: 'general_discount', parent_id: 'd', name: 'خصم عام' },
    { id: 'st', parent_id: 'c', name: 'شبلونة' },
    { id: 'pd', parent_id: 'd', name: 'خصم مواسير' },
  ];
  const line = (source, account_id, amount, entry_date = '2026-12-02') => ({
    source,
    account_id,
    amount,
    entry_date,
  });
  const result = salesBreakdown(
    chart,
    [
      line('invoice', 'r', 480),
      line('invoice', 'g', -500),
      line('invoice', 'st', -30),
      line('invoice', 'pd', 40),
      line('invoice', 'gd', 10),
      line('return', 'r', -100),
      line('return', 'x', 100),
      line('receipt', 'r', -300),
      line('invoice', 'g', -999, '2026-11-01'),
    ],
    '2026-12-01',
    '2026-12-31',
  );
  assert.equal(result.goods, 50000n);
  assert.equal(result.returns, 10000n);
  assert.deepEqual([...result.charges], [['شبلونة', 3000n]]);
  assert.deepEqual(
    [...result.discounts],
    [
      ['خصم مواسير', 4000n],
      ['خصم عام', 1000n],
    ],
  );
  assert.equal(result.net, 38000n);
});
