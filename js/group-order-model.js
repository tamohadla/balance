// Manual order of material groups (table item_group_order).
// Until an order is loaded, or for a group without a stored position,
// groups fall back to Arabic alphabetical order after the ordered ones.
const collator = new Intl.Collator('ar', { numeric: true });
const key = (value) => String(value ?? '').trim();
let mains = new Map();
let subs = new Map();
let anySub = new Map();

export function setGroupOrder(rows = []) {
  mains = new Map();
  subs = new Map();
  anySub = new Map();
  for (const row of rows) {
    const main = key(row.main_category),
      position = Number(row.position);
    if (!Number.isFinite(position)) continue;
    if (row.level === 'main') mains.set(main, position);
    else if (row.level === 'sub') {
      const sub = key(row.sub_category);
      subs.set(main + '\u0000' + sub, position);
      if (!anySub.has(sub) || anySub.get(sub) > position) anySub.set(sub, position);
    }
  }
}

function byRank(a, b, rankA, rankB) {
  if (rankA !== rankB) {
    if (rankA === undefined) return 1;
    if (rankB === undefined) return -1;
    return rankA - rankB;
  }
  return collator.compare(key(a), key(b));
}

export function compareMain(a, b) {
  return byRank(a, b, mains.get(key(a)), mains.get(key(b)));
}

// Subgroups are ordered within their main group. Without one (a list that
// mixes main groups) the subgroup's best position in any main group is used.
export function compareSub(a, b, main) {
  const rank = (sub) =>
    main === undefined ? anySub.get(key(sub)) : subs.get(key(main) + '\u0000' + key(sub));
  return byRank(a, b, rank(a), rank(b));
}

export function compareGroupRows(a, b) {
  return (
    compareMain(a.main_category, b.main_category) ||
    compareSub(a.sub_category, b.sub_category, a.main_category)
  );
}
