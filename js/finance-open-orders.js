import { STATUS, statusOf } from './orders-model.js';
import { escapeHtml as esc } from './core/text-utils.js';

const unitLabel = (unit) => (unit === 'kg' ? 'كغ' : unit === 'm' ? 'متر' : '');

/** Orders still waiting to be delivered: anything the sales team has not executed yet. */
export const OPEN_ORDER_STATES = Object.freeze(['draft', 'confirmed', 'pending_sale']);

export function isOpenOrder(order) {
  return OPEN_ORDER_STATES.includes(statusOf(order));
}

/**
 * Sale invoices with saved prices for the item, approved or not yet approved. `lines` is
 * jsonb, so the filter must be a JSON string: an array would be sent as a Postgres array
 * literal and rejected.
 */
export function approvedSalesWithItem(supabase, itemId) {
  return supabase
    .from('finance_sales_invoices')
    .select('id,approved_at,is_return,lines')
    .eq('is_return', false)
    .contains('lines', JSON.stringify([{ item_id: String(itemId) }]))
    .order('id');
}

/**
 * Average selling price of each item from saved sale invoice prices, approved or still
 * awaiting approval, like the invoice totals elsewhere (returns excluded).
 * The price is weighted by quantity; the roll size comes only from lines that counted rolls.
 */
export function averageSalePrices(invoices) {
  const totals = new Map();
  for (const invoice of invoices) {
    if (invoice.is_return) continue;
    for (const line of invoice.lines || []) {
      const quantity = Number(line.quantity);
      const price = line.price == null ? NaN : Number(line.price);
      if (!line.item_id || !(quantity > 0) || !Number.isFinite(price)) continue;
      const amount = line.amount == null ? quantity * price : Number(line.amount);
      const entry = totals.get(line.item_id) || {
        quantity: 0,
        amount: 0,
        rollQuantity: 0,
        rolls: 0,
        invoices: new Set(),
      };
      entry.quantity += quantity;
      entry.amount += amount;
      entry.invoices.add(invoice.id);
      const rolls = Number(line.rolls);
      if (rolls > 0) {
        entry.rolls += rolls;
        entry.rollQuantity += quantity;
      }
      totals.set(line.item_id, entry);
    }
  }
  return new Map(
    [...totals].map(([id, entry]) => [
      id,
      {
        price: entry.amount / entry.quantity,
        perRoll: entry.rolls ? entry.rollQuantity / entry.rolls : null,
        invoiceCount: entry.invoices.size,
      },
    ]),
  );
}

/** Estimate each open order: rolls × usual quantity per roll × average price. */
export function estimateOpenOrders(orders, averages, items = new Map()) {
  const estimated = orders.filter(isOpenOrder).map((order) => {
    const lines = (order.customer_order_lines || []).map((line) => {
      const rolls = Number(line.qty_rolls) || 0;
      const average = averages.get(line.item_id);
      const quantity = average?.perRoll == null ? null : rolls * average.perRoll;
      return {
        ...line,
        item: items.get(String(line.item_id)) || null,
        rolls,
        price: average?.price ?? null,
        perRoll: average?.perRoll ?? null,
        quantity,
        estimate: quantity == null ? null : quantity * average.price,
      };
    });
    const priced = lines.filter((line) => line.estimate != null);
    return {
      ...order,
      state: statusOf(order),
      lines,
      rolls: lines.reduce((sum, line) => sum + line.rolls, 0),
      estimate: priced.reduce((sum, line) => sum + line.estimate, 0),
      unpriced: lines.length - priced.length,
    };
  });
  return {
    orders: estimated,
    rolls: estimated.reduce((sum, order) => sum + order.rolls, 0),
    estimate: estimated.reduce((sum, order) => sum + order.estimate, 0),
    unpriced: estimated.reduce((sum, order) => sum + order.unpriced, 0),
  };
}

function itemLabel(line) {
  const item = line.item;
  if (!item) return 'صنف غير متاح';
  return [item.item_name, item.color_code, item.color_name].filter(Boolean).join(' · ');
}

/** Order cards with each line's average price and the order's estimated amount. */
export function openOrdersPanel(summary, { money, number, formatDate, orderLink }) {
  if (!summary.orders.length) return '<p class="helper">لا توجد طلبات قيد التنفيذ لهذا العميل.</p>';
  const totals = `<div class="review-stats finance-open-order-stats">
      <div><span class="helper">عدد الطلبات</span><strong>${esc(number(summary.orders.length))}</strong></div>
      <div><span class="helper">عدد الأتواب</span><strong>${esc(number(summary.rolls))}</strong></div>
      <div><span class="helper">المبلغ التقديري</span><strong data-open-orders-total>${esc(money(summary.estimate))}</strong>
        ${summary.unpriced ? `<span class="helper">دون ${esc(number(summary.unpriced))} سطر بلا سعر بيع سابق</span>` : ''}</div>
    </div>`;
  const cards = summary.orders
    .map((order) => {
      const rows = order.lines
        .map((line) => {
          const unit = unitLabel(line.item?.unit_type);
          const per = unit ? ` / ${unit}` : '';
          return `<tr>
          <td>${esc(itemLabel(line))}</td>
          <td>${esc(number(line.rolls))}</td>
          <td>${line.price == null ? '<span class="helper">لا يوجد سعر بيع سابق</span>' : `${esc(money(line.price))}${esc(per)}`}</td>
          <td>${line.quantity == null ? '—' : `${esc(number(line.quantity))} ${esc(unit)}`}</td>
          <td>${line.estimate == null ? '—' : esc(money(line.estimate))}</td>
        </tr>`;
        })
        .join('');
      return `<article class="finance-open-order" data-open-order="${esc(order.id)}">
      <div class="finance-panel-heading">
        <h3><a href="${esc(orderLink(order.id))}">طلب #${esc(String(order.id).slice(0, 8).toUpperCase())}</a></h3>
        <span class="finance-invoice-state" data-state="${esc(order.state)}">${esc(STATUS[order.state] || order.state)}</span>
      </div>
      <p class="helper"><bdi>${esc(order.created_at ? formatDate(order.created_at) : '—')}</bdi>${order.note ? ` · ${esc(order.note)}` : ''}</p>
      <div class="scroll"><table>
        <thead><tr><th scope="col">الصنف</th><th scope="col">الأتواب</th><th scope="col">وسط سعر البيع</th><th scope="col">الكمية التقديرية</th><th scope="col">المبلغ التقديري</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5" class="helper">لا توجد أصناف في الطلب.</td></tr>'}</tbody>
        <tfoot><tr><th scope="row">الإجمالي</th><td>${esc(number(order.rolls))}</td><td></td><td></td><td><strong>${esc(money(order.estimate))}</strong></td></tr></tfoot>
      </table></div>
    </article>`;
    })
    .join('');
  return `${totals}<p class="helper">وسط سعر البيع من الأسعار المحفوظة في فواتير البيع لكل العملاء، المعتمدة وغير المعتمدة. الكمية التقديرية = الأتواب × متوسط كمية التوب في المبيعات السابقة.</p>${cards}`;
}
