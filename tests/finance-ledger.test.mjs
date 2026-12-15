import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accountBalances,
  accountStatement,
  accountTree,
  cashEntryNumber,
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
