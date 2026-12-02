import { sortInventoryRows } from './inventory/model.js';

// Mirror the stock page and sales invoice detail ordering without modifying
// movement records or the array used for calculating report totals.
export function sortReportInvoiceLines(lines) {
  return sortInventoryRows(
    lines.map((line) => ({ ...line.items, line })),
    'default',
  ).map(({ line }) => line);
}
