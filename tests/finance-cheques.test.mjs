import assert from 'node:assert/strict';
import test from 'node:test';
import { chequeTotals, dueState, filterCheques, nextActions } from '../js/finance-cheques-model.js';
import { chequeSummary } from '../js/finance-home-model.js';

const cheques = [
  { id: 'a', number: 1, amount: 100, due_date: '2026-12-10', status: 'portfolio' },
  { id: 'b', number: 2, amount: 50.25, due_date: '2026-12-18', status: 'deposit' },
  { id: 'c', number: 3, amount: 70, due_date: '2027-02-01', status: 'portfolio' },
  { id: 'd', number: 4, amount: 30, due_date: '2026-12-01', status: 'collect' },
  { id: 'e', number: 5, amount: 20, due_date: '2026-12-01', status: 'bounce' },
  { id: 'f', number: 6, amount: 999, due_date: '2026-12-01', status: 'portfolio', voided_at: 'x' },
];

test('each status allows only the moves the database accepts', () => {
  assert.deepEqual(nextActions('portfolio'), ['deposit', 'collect', 'endorse', 'bounce']);
  assert.deepEqual(nextActions('deposit'), ['collect', 'bounce']);
  assert.deepEqual(nextActions('endorse'), ['bounce']);
  assert.deepEqual(nextActions('bounce'), ['returned']);
  assert.deepEqual(nextActions('collect'), []);
});

test('only open cheques are due, overdue or soon', () => {
  assert.equal(dueState(cheques[0], '2026-12-15'), 'overdue');
  assert.equal(dueState(cheques[1], '2026-12-15'), 'soon');
  assert.equal(dueState(cheques[2], '2026-12-15'), 'later');
  assert.equal(dueState(cheques[3], '2026-12-15'), 'none');
});

test('filters and totals skip voided cheques', () => {
  const totals = chequeTotals(cheques);
  assert.deepEqual(totals.portfolio, { count: 2, amount: 17000n });
  assert.deepEqual(totals.deposit, { count: 1, amount: 5025n });
  assert.deepEqual(
    filterCheques(cheques, { today: '2026-12-15' }).map(({ id }) => id),
    ['a', 'b', 'c'],
  );
  assert.deepEqual(
    filterCheques(cheques, { due: 'soon', today: '2026-12-15' }).map(({ id }) => id),
    ['a', 'b'],
  );
  assert.deepEqual(
    filterCheques(cheques, { status: 'all', due: 'overdue', today: '2026-12-15' }).map(
      ({ id }) => id,
    ),
    ['a'],
  );
});

test('the home page follows cheque statuses', () => {
  const summary = chequeSummary(cheques, '2026-12-15');
  assert.deepEqual(
    summary.overdue.map(({ id }) => id),
    ['a'],
  );
  assert.deepEqual(
    summary.dueSoon.map(({ id }) => id),
    ['b'],
  );
  assert.equal(summary.upcoming, 12025n);
  assert.deepEqual(
    summary.bounced.map(({ id }) => id),
    ['e'],
  );
});
