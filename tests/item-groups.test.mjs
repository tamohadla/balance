import test from 'node:test';
import assert from 'node:assert/strict';
import { materialGroups, groupCounts, groupQuery } from '../js/item-groups-model.js';
test('group membership preserves exact parent and child names, including blank categories', () => {
  const rows = [
    { main_category: 'صيف', sub_category: 'قطن', is_active: true },
    { main_category: 'شتاء', sub_category: 'قطن', is_active: false },
    { main_category: 'صيف', sub_category: 'قطن', is_active: false },
    { main_category: null, sub_category: null, is_active: true },
    { main_category: '', sub_category: '', is_active: true },
  ];
  const groups = materialGroups(rows);
  assert.equal(groups.length, 4);
  const summer = groups.find((g) => g.main === 'صيف');
  assert.equal(summer.subs.length, 1);
  assert.deepEqual(groupCounts(summer.items), {
    total: 2,
    active: 1,
    inactive: 1,
  });
});
test('subgroup updates always scope by parent; whole group updates do not scope by child', () => {
  const calls = [];
  const q = {
    eq: (...a) => {
      calls.push(['eq', ...a]);
      return q;
    },
    is: (...a) => {
      calls.push(['is', ...a]);
      return q;
    },
  };
  groupQuery(q, { main: 'صيف', sub: 'قطن', level: 'sub' });
  assert.deepEqual(calls, [
    ['eq', 'main_category', 'صيف'],
    ['eq', 'sub_category', 'قطن'],
  ]);
  calls.length = 0;
  groupQuery(q, { main: 'صيف', sub: 'قطن', level: 'main' });
  assert.deepEqual(calls, [['eq', 'main_category', 'صيف']]);
  calls.length = 0;
  groupQuery(q, { main: null, sub: '', level: 'sub' });
  assert.deepEqual(calls, [
    ['is', 'main_category', null],
    ['eq', 'sub_category', ''],
  ]);
});
test('stored group order wins over alphabetical order, new groups go last', async () => {
  const { setGroupOrder, compareMain, compareGroupRows } =
    await import('../js/group-order-model.js');
  setGroupOrder([
    { level: 'main', main_category: 'صيفي محلي', position: 1 },
    { level: 'main', main_category: 'مستورد صيفي', position: 2 },
    { level: 'main', main_category: 'شتوي محلي', position: 3 },
    { level: 'sub', main_category: 'صيفي محلي', sub_category: 'قطن', position: 1 },
    { level: 'sub', main_category: 'صيفي محلي', sub_category: 'بوليستر', position: 2 },
    { level: 'sub', main_category: 'صيفي محلي', sub_category: '', position: 3 },
  ]);
  try {
    assert.deepEqual(['شتوي محلي', 'جديد', 'مستورد صيفي', 'صيفي محلي'].sort(compareMain), [
      'صيفي محلي',
      'مستورد صيفي',
      'شتوي محلي',
      'جديد',
    ]);
    const rows = [
      { main_category: 'صيفي محلي', sub_category: null, is_active: true },
      { main_category: 'شتوي محلي', sub_category: 'صوف', is_active: true },
      { main_category: 'صيفي محلي', sub_category: 'بوليستر', is_active: true },
      { main_category: 'صيفي محلي', sub_category: 'قطن', is_active: true },
    ];
    const groups = materialGroups(rows);
    assert.deepEqual(
      groups.map((g) => g.main),
      ['صيفي محلي', 'شتوي محلي'],
    );
    assert.deepEqual(
      groups[0].subs.map((s) => s.sub),
      ['قطن', 'بوليستر', null],
    );
    assert.deepEqual(
      [...rows].sort(compareGroupRows).map((r) => r.sub_category),
      ['قطن', 'بوليستر', null, 'صوف'],
    );
  } finally {
    setGroupOrder([]);
  }
});
