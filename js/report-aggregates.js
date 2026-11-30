// Read-only aggregations for sales and purchase report modes.
export function aggregateReportLines(lines, describe) {
  const map = new Map();
  for (const line of lines) {
    const d = describe(line);
    let row = map.get(d.key);
    if (!row) {
      row = {
        key: d.key,
        name: d.name,
        subtitle: d.subtitle || '',
        lines: [],
        groupIds: new Set(),
        itemIds: new Set(),
        normal: new Map(),
        returns: new Map(),
        net: new Map(),
        last: '',
        quantity: 0,
        rolls: 0,
      };
      map.set(d.key, row);
    }
    const qty = Number(d.quantity || 0);
    const rolls = Number(d.rolls || 0);
    const unit = d.unit || 'other';
    const target = d.isReturn ? row.returns : row.normal;
    target.set(unit, (target.get(unit) || 0) + (d.isReturn ? Math.abs(qty) : qty));
    row.net.set(unit, (row.net.get(unit) || 0) + qty);
    row.quantity += qty;
    row.rolls += rolls;
    if (d.date && d.date > row.last) row.last = d.date;
    if (d.groupId) row.groupIds.add(d.groupId);
    if (d.itemId) row.itemIds.add(d.itemId);
    row.lines.push(line);
  }
  return [...map.values()].map((row) => ({
    ...row,
    invoiceCount: row.groupIds.size,
    itemCount: row.itemIds.size,
  }));
}
