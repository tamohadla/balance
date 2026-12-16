import { comparePurchases } from './purchase-sort.js';
import { normalizeSearch } from './orders-model.js';
import { compareGroupRows } from './group-order-model.js';
export function quantity(value) {
  const text = normalizeSearch(value);
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  return Number.isSafeInteger(n) && n >= 0 && n <= 100000 ? n : null;
}
export function cleanCart(cart) {
  const result = {};
  if (!cart || typeof cart !== 'object' || Array.isArray(cart)) return result;
  for (const [id, value] of Object.entries(cart)) {
    const n = quantity(value);
    if (n > 0 && /^[\da-f-]{36}$/i.test(id)) result[id] = n;
  }
  return result;
}
export function cartTotals(cart) {
  return {
    items: Object.keys(cart).length,
    rolls: Object.values(cart).reduce((sum, v) => sum + v, 0),
  };
}
export function filterCatalog(rows, filters, cart) {
  const words = normalizeSearch(filters.search).split(/\s+/).filter(Boolean);
  return rows
    .filter(
      (r) =>
        r.is_active &&
        (!filters.main || r.main_category === filters.main) &&
        (!filters.sub || r.sub_category === filters.sub) &&
        // A search always reaches out-of-stock materials; only browsing hides them.
        (!filters.available || r.balance_rolls > 0 || words.length > 0) &&
        (!filters.selected || cart[r.id] > 0) &&
        (!filters.pending || r.pending_rolls > 0) &&
        words.every((word) =>
          normalizeSearch(
            [r.main_category, r.sub_category, r.item_name, r.color_code, r.color_name].join(' '),
          ).includes(word),
        ),
    )
    .sort((a, b) => {
      if (['purchase_newest', 'purchase_oldest'].includes(filters.sort))
        return comparePurchases(a, b, filters.sort);
      if (filters.sort === 'stock')
        return b.balance_rolls - a.balance_rolls || String(a.id).localeCompare(String(b.id));
      if (filters.sort !== 'name') {
        const groups = compareGroupRows(a, b);
        if (groups) return groups;
      }
      const fields = ['item_name', 'color_code', 'id'];
      for (const key of fields) {
        const c = String(a[key] || '').localeCompare(String(b[key] || ''), 'ar', { numeric: true });
        if (c) return c;
      }
      return 0;
    });
}
export function stockIssues(cart, items) {
  return Object.entries(cart)
    .map(([id, qty]) => ({ id, qty, item: items.get(id) }))
    .filter((l) => !l.item?.is_active || l.qty > l.item.balance_rolls - l.item.pending_rolls);
}
/** Order lines as a cart ({ item_id: rolls }); invalid lines are dropped. */
export function cartFromLines(lines = []) {
  return cleanCart(Object.fromEntries(lines.map((l) => [l.item_id, l.qty_rolls])));
}
/** Cart as order lines, sorted by item id so two carts compare reliably. */
export function linesFromCart(cart) {
  return Object.entries(cart)
    .map(([item_id, qty_rolls]) => ({ item_id, qty_rolls }))
    .sort((a, b) => a.item_id.localeCompare(b.item_id));
}
/** True when both lists hold the same items with the same quantities, in any order. */
export function sameLines(a = [], b = []) {
  const x = linesFromCart(cartFromLines(a)),
    y = linesFromCart(cartFromLines(b));
  return (
    x.length === y.length &&
    x.every((l, i) => l.item_id === y[i].item_id && l.qty_rolls === y[i].qty_rolls)
  );
}
/**
 * While an order is being edited its own lines are still saved, so they are counted in
 * pending_rolls. Remove them, so availability reflects the other orders only.
 */
export function releaseOwnLines(items, ownLines = []) {
  for (const line of ownLines) {
    const item = items.get(line.item_id);
    if (item) item.pending_rolls = Math.max(0, item.pending_rolls - Number(line.qty_rolls || 0));
  }
  return items;
}
