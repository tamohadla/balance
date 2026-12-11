function partitionLines(lines, keyFor) {
  const partitions = new Map();
  for (const line of lines) {
    const key = keyFor(line);
    if (!partitions.has(key)) partitions.set(key, []);
    partitions.get(key).push(line);
  }
  return partitions;
}

export function invoiceReportRows(lines, groups) {
  return [...partitionLines(lines, (line) => line.entry_group_id)].sort((a, b) =>
    String(groups.get(b[0])?.created_at || '').localeCompare(
      String(groups.get(a[0])?.created_at || ''),
    ),
  );
}

export function subcategoryReportRows(lines, itemName) {
  return [...partitionLines(lines, (line) => line.item_id || line.id).values()].sort((a, b) =>
    itemName(a[0]).localeCompare(itemName(b[0]), 'ar'),
  );
}

export const lastReportMove = (lines) =>
  lines.reduce((date, line) => (line.move_date > date ? line.move_date : date), '');
