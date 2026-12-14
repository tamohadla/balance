import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cairoDay,
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
} from '../js/core/format.js';

test('numbers use Latin digits, grouping and up to three decimals', () => {
  assert.equal(formatNumber(1234.5), '1,234.5');
  assert.equal(formatNumber(2.123456), '2.123');
  assert.equal(formatNumber(2.123456, 6), '2.123456');
  assert.equal(formatNumber(null), '0');
  assert.equal(formatNumber('12.50'), '12.5');
});

test('money keeps two decimals and shows a missing amount as a dash', () => {
  assert.equal(formatMoney(1234.5), '1,234.50 ج.م');
  assert.equal(formatMoney('-10'), '-10.00 ج.م');
  assert.equal(formatMoney(null), '—');
  assert.equal(formatMoney(undefined), '—');
});

test('dates keep Arabic words with Latin digits', () => {
  const value = '2026-12-01T10:00:00Z';
  for (const text of [formatDate(value, { dateStyle: 'long' }), formatDateTime(value)]) {
    assert.match(text, /2026/);
    assert.doesNotMatch(text, /[٠-٩]/);
  }
  assert.match(formatDate(value, { dateStyle: 'long' }), /ديسمبر/);
});

test('the calendar day follows Cairo, not UTC', () => {
  // 23:30 UTC on 30 November is already 1 December in Cairo.
  assert.equal(cairoDay(new Date('2026-11-30T23:30:00Z')), '2026-12-01');
  assert.equal(cairoDay(new Date('2026-12-01T10:00:00Z')), '2026-12-01');
});
