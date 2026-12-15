import test from 'node:test';
import assert from 'node:assert/strict';
import {
  agingByCustomer,
  agingTotals,
  chequeSummary,
  openSeasons,
  receiptsSummary,
  salesSummary,
} from '../js/finance-home-model.js';

test('credits settle the oldest invoices first before the rest is aged', () => {
  const aging = agingByCustomer(
    [
      { party_id: 'a', entry_date: '2026-07-01', amount: 100 },
      { party_id: 'a', entry_date: '2026-10-01', amount: 200 },
      { party_id: 'a', entry_date: '2026-12-01', amount: 50.5 },
      { party_id: 'a', entry_date: '2026-12-10', amount: -150 },
      { party_id: 'b', entry_date: '2026-12-01', amount: 30 },
      { party_id: 'b', entry_date: '2026-12-02', amount: -45 },
    ],
    '2026-12-15',
  );
  const a = aging.get('a');
  // 150 pays July (100) and 50 of October, leaving 150 aged 75 days.
  assert.equal(a.older, 0n);
  assert.equal(a.days90, 15000n);
  assert.equal(a.current, 5050n);
  assert.equal(a.total, 20050n);
  assert.deepEqual(
    { total: aging.get('b').total, credit: aging.get('b').credit },
    { total: 0n, credit: 1500n },
  );
  const totals = agingTotals(aging);
  assert.equal(totals.total, 20050n);
  assert.equal(totals.credit, 1500n);
});

test('sales count approved totals in the period and estimate saved drafts', () => {
  const summary = salesSummary(
    [
      { issue_date: '2026-12-02', approved_at: 'x', status: 'approved', total: 1000 },
      {
        issue_date: '2026-12-03',
        approved_at: 'x',
        status: 'approved',
        is_return: true,
        total: -100,
      },
      { issue_date: '2026-11-30', approved_at: 'x', status: 'approved', total: 999 },
      { issue_date: '2026-12-04', status: 'priced', priced_total: 12.345 },
      { issue_date: '2026-12-05', status: 'pending', priced_total: null },
      {
        issue_date: '2026-10-05',
        approved_at: 'x',
        status: 'approved',
        total: 5,
        needs_reprice: true,
      },
    ],
    '2026-12-01',
    '2026-12-31',
  );
  assert.equal(summary.sales, 100000n);
  assert.equal(summary.returns, 10000n);
  assert.equal(summary.estimate, 1235n);
  assert.deepEqual([summary.approvedCount, summary.draftCount], [2, 1]);
  assert.deepEqual([summary.pricing, summary.approving], [2, 1]);
});

test('receipts skip voided ones and cheques are split by due date', () => {
  const receipts = [
    { receipt_date: '2026-12-15', method: 'cash', amount: 10 },
    { receipt_date: '2026-12-10', method: 'cheque', amount: 40, due_date: '2026-12-20' },
    { receipt_date: '2026-12-11', method: 'cheque', amount: 60, due_date: '2027-02-01' },
    { receipt_date: '2026-11-01', method: 'cheque', amount: 70, due_date: '2026-12-01' },
    { receipt_date: '2026-12-12', method: 'cash', amount: 99, voided_at: 'x' },
  ];
  const summary = receiptsSummary(receipts, '2026-12-01', '2026-12-31', '2026-12-15');
  assert.equal(summary.total, 11000n);
  assert.equal(summary.today, 1000n);
  assert.equal(summary.methods.get('cheque'), 10000n);
  const cheques = chequeSummary(receipts, '2026-12-15');
  assert.equal(cheques.upcoming, 10000n);
  assert.deepEqual(
    cheques.dueSoon.map(({ amount }) => amount),
    [40],
  );
  assert.deepEqual(
    cheques.overdue.map(({ amount }) => amount),
    [70],
  );
});

test('the newest season of each customer is selling and older open ones only collect', () => {
  const seasons = openSeasons([
    { id: 1, party_id: 'a', starts_on: '2026-01-01', balance: '50.00' },
    { id: 2, party_id: 'a', starts_on: '2026-06-01', balance: '10.00' },
    { id: 3, party_id: 'b', starts_on: '2026-03-01', balance: '5.00', closed_at: 'x' },
  ]);
  assert.deepEqual(
    seasons.map(({ id, selling }) => [id, selling]),
    [
      [1, false],
      [2, true],
    ],
  );
});
