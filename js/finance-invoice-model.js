// Pure money helpers of the financial invoice, shared by the pricing dialog and
// the read-only quick view, so both add the same saved amounts the same way.

export const cents = (value) => BigInt(Math.round(Number(value || 0) * 100));

// Quantity × price rounded to cents, exactly like the database (round(q*p, 2)).
export function lineCents(quantity, price) {
  if (price == null) return 0n;
  const [integer, fraction = ''] = String(quantity).split('.');
  const scale = 10n ** BigInt(fraction.length);
  const units = BigInt(integer + fraction);
  const priceCents = BigInt(Math.round(price * 100));
  return (units * priceCents + scale / 2n) / scale;
}

export function adjustmentTotals(adjustments) {
  let charges = 0n;
  let discounts = 0n;
  for (const adjustment of adjustments) {
    if (adjustment.kind === 'charge') charges += cents(adjustment.amount);
    else discounts += cents(adjustment.amount);
  }
  return { charges, discounts };
}

const priced = (line) => line.price != null && line.price !== '';

/**
 * A finance_invoice_quick_view row as lines the report components understand
 * (`line.items` holds the catalogue fields used for sorting, photos and colours).
 */
export function quickViewDetail(row) {
  return {
    approved: Boolean(row.approved),
    draft: row.draft || 'none',
    total: row.total ?? null,
    discount: row.discount ?? null,
    adjustments: Array.isArray(row.adjustments) ? row.adjustments : [],
    lines: (row.lines || []).map((line) => ({
      ...line,
      price: priced(line) ? Number(line.price) : null,
      amount: priced(line) && line.amount != null ? Number(line.amount) : null,
      items: {
        item_name: line.material,
        color_code: line.color_code,
        color_name: line.color_name,
        image_path: line.image_path,
        main_category: line.main_category,
        sub_category: line.sub_category,
        unit_type: line.unit,
      },
    })),
  };
}

/**
 * What the quick view may claim about an invoice. Amounts are the ones the
 * database saved (line amounts, adjustments, discount); the net is the one the
 * register computed. Nothing is priced here, and a missing price is not zero.
 */
export function quickViewSummary(invoice, detail) {
  const lines = detail.lines;
  const pricedLines = lines.filter((line) => line.price != null);
  const quantities = new Map();
  let rolls = 0;
  for (const line of lines) {
    quantities.set(line.unit, (quantities.get(line.unit) || 0) + Number(line.quantity || 0));
    rolls += Number(line.rolls || 0);
  }
  const state = detail.approved
    ? 'approved'
    : detail.draft === 'stale'
      ? 'stale'
      : !pricedLines.length
        ? 'unpriced'
        : pricedLines.length < lines.length
          ? 'partial'
          : 'draft';
  const priceShown = state !== 'unpriced' && state !== 'stale';
  const goods = pricedLines.reduce((sum, line) => sum + cents(line.amount), 0n);
  const { charges, discounts } = adjustmentTotals(detail.adjustments);
  const net = detail.approved ? invoice.total : (invoice.priced_total ?? null);
  return {
    state,
    lineCount: lines.length,
    pricedCount: pricedLines.length,
    missing: lines.length - pricedLines.length,
    rolls,
    quantities,
    priceShown,
    goods: priceShown ? goods : null,
    charges: priceShown ? charges : 0n,
    discounts: priceShown ? discounts : 0n,
    discount: priceShown ? cents(detail.discount) : 0n,
    net: priceShown ? net : null,
  };
}
