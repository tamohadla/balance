// Customer account: statement of account, receipt vouchers and opening balance.
// Amounts are compared and added in cents (BigInt) to avoid rounding drift.
import { balanceLabel, decimalAmount, moneyCents } from './finance-customers-view.js';

export { balanceLabel };
import { escapeHtml as esc } from './shared.js';

export const receiptMethods = {
  cash: 'نقدًا',
  transfer: 'تحويل بنكي',
  cheque: 'شيك',
  other: 'أخرى',
};

const kindLabels = {
  opening: 'رصيد افتتاحي',
  invoice: 'فاتورة بيع',
  return: 'مرتجع مبيعات',
  receipt: 'سند قبض',
};
const kindOrder = { opening: 0, invoice: 1, return: 2, receipt: 3 };

export const receiptNumber = (number) => `RV-${String(number).padStart(5, '0')}`;

function compareEntries(a, b) {
  return (
    a.entry_date.localeCompare(b.entry_date) ||
    kindOrder[a.kind] - kindOrder[b.kind] ||
    String(a.recorded_at || '').localeCompare(String(b.recorded_at || ''))
  );
}

/**
 * Builds a statement for [from, to]. Entries before `from` collapse into the
 * balance brought forward, like the opening line of a printed statement.
 */
export function buildStatement(entries, from = '', to = '') {
  let brought = 0n;
  let debit = 0n;
  let credit = 0n;
  const rows = [];
  for (const entry of [...entries].sort(compareEntries)) {
    if (to && entry.entry_date > to) continue;
    const amount = moneyCents(entry.amount);
    if (from && entry.entry_date < from) {
      brought += amount;
      continue;
    }
    if (amount > 0n) debit += amount;
    else credit -= amount;
    rows.push({ ...entry, cents: amount });
  }
  let balance = brought;
  for (const row of rows) {
    balance += row.cents;
    row.balance = balance;
  }
  return { brought, rows, debit, credit, closing: balance, from, to };
}

function entryTitle(row) {
  if (row.kind === 'receipt') {
    const method = receiptMethods[row.method] || '';
    return `${kindLabels.receipt} <bdi>${receiptNumber(row.number)}</bdi>${method ? ` · ${method}` : ''}`;
  }
  if (row.kind === 'opening') return kindLabels.opening;
  return `${kindLabels[row.kind]} <bdi>${esc(row.number || '—')}</bdi>`;
}

export function statementTable(statement, money, { invoiceButtons = true } = {}) {
  const amount = (cents) => (cents ? esc(money(decimalAmount(cents))) : '');
  const rows = statement.rows.map((row) => {
    const voided = Boolean(row.voided_at);
    const title =
      invoiceButtons && (row.kind === 'invoice' || row.kind === 'return')
        ? `<button type="button" class="finance-link-button" data-invoice="${esc(row.source_id)}">${entryTitle(row)}</button>`
        : entryTitle(row);
    return `<tr${voided ? ' class="finance-voided"' : ''}>
      <td><bdi>${esc(row.entry_date)}</bdi></td>
      <td>${title}${voided ? ' <span class="pill">ملغى</span>' : ''}${row.description ? `<div class="helper">${esc(row.description)}</div>` : ''}</td>
      <td class="finance-number">${row.cents > 0n ? amount(row.cents) : ''}</td>
      <td class="finance-number">${row.cents < 0n ? amount(-row.cents) : ''}</td>
      <td class="finance-number">${esc(balanceLabel(row.balance, money))}</td>
    </tr>`;
  });
  const brought = statement.from
    ? `<tr class="finance-statement-brought"><td><bdi>${esc(statement.from)}</bdi></td><td>رصيد سابق</td><td></td><td></td>
      <td class="finance-number">${esc(balanceLabel(statement.brought, money))}</td></tr>`
    : '';
  return `<div class="finance-table finance-statement" tabindex="0"><table>
    <thead><tr><th scope="col">التاريخ</th><th scope="col">البيان</th><th scope="col">مدين</th>
      <th scope="col">دائن</th><th scope="col">الرصيد</th></tr></thead>
    <tbody>${brought}${rows.join('') || '<tr><td colspan="5">لا توجد حركات في الفترة المختارة.</td></tr>'}</tbody>
    <tfoot><tr><th scope="row" colspan="2">الإجمالي</th>
      <td class="finance-number">${esc(money(decimalAmount(statement.debit)))}</td>
      <td class="finance-number">${esc(money(decimalAmount(statement.credit)))}</td>
      <td class="finance-number"><strong>${esc(balanceLabel(statement.closing, money))}</strong></td></tr></tfoot>
  </table></div>`;
}

export function receiptsTable(receipts, money, canWrite) {
  if (!receipts.length) return '<p class="entry-panel">لا توجد سندات قبض لهذا العميل.</p>';
  return `<div class="finance-table" tabindex="0"><table>
    <thead><tr><th scope="col">رقم السند</th><th scope="col">التاريخ</th><th scope="col">طريقة الدفع</th>
      <th scope="col">المرجع</th><th scope="col">المبلغ</th><th scope="col">الحالة</th>${canWrite ? '<th scope="col"></th>' : ''}</tr></thead>
    <tbody>${receipts
      .map((receipt) => {
        const details = [
          receipt.reference,
          receipt.bank,
          receipt.due_date && `استحقاق ${receipt.due_date}`,
        ]
          .filter(Boolean)
          .map((part) => `<bdi>${esc(part)}</bdi>`)
          .join(' · ');
        return `<tr${receipt.voided_at ? ' class="finance-voided"' : ''}>
        <td><bdi>${esc(receiptNumber(receipt.number))}</bdi></td>
        <td><bdi>${esc(receipt.receipt_date)}</bdi></td>
        <td>${esc(receiptMethods[receipt.method] || receipt.method)}</td>
        <td>${details || '—'}${receipt.note ? `<div class="helper">${esc(receipt.note)}</div>` : ''}</td>
        <td class="finance-number">${esc(money(receipt.amount))}</td>
        <td>${receipt.voided_at ? `<span class="pill">ملغى</span><div class="helper">${esc(receipt.void_reason)}</div>` : 'مرحّل'}</td>
        ${canWrite ? `<td>${receipt.voided_at ? '' : `<button type="button" class="secondary" data-void-receipt="${esc(receipt.id)}">إلغاء</button>`}</td>` : ''}
      </tr>`;
      })
      .join('')}</tbody></table></div>`;
}

export function receiptForm(today) {
  return `<form method="dialog" class="finance-account-form" data-account-form="receipt" novalidate>
    <h2 id="account-dialog-title">سند قبض جديد</h2>
    <div class="finance-form-grid">
      <label>التاريخ<input type="date" name="date" value="${esc(today)}" max="${esc(today)}" required></label>
      <label>المبلغ<input type="text" name="amount" inputmode="decimal" autocomplete="off" required></label>
      <label>طريقة الدفع<select name="method">${Object.entries(receiptMethods)
        .map(([value, label]) => `<option value="${value}">${label}</option>`)
        .join('')}</select></label>
      <label>المرجع<input type="text" name="reference" maxlength="80" placeholder="رقم الشيك أو التحويل"></label>
      <label data-cheque-only hidden>البنك<input type="text" name="bank" maxlength="80"></label>
      <label data-cheque-only hidden>تاريخ الاستحقاق<input type="date" name="due"></label>
      <label class="finance-form-wide">ملاحظة<input type="text" name="note" maxlength="300"></label>
    </div>
    <p class="stock-message" data-account-feedback role="status"></p>
    <div class="finance-actions">
      <button type="submit">حفظ السند</button>
      <button type="button" class="secondary" data-close-account>إلغاء</button>
    </div>
  </form>`;
}

export function openingForm(current, today) {
  const amount = current ? moneyCents(current.amount) : 0n;
  const absolute = amount < 0n ? -amount : amount;
  return `<form method="dialog" class="finance-account-form" data-account-form="opening" novalidate>
    <h2 id="account-dialog-title">الرصيد الافتتاحي</h2>
    <p class="helper">رصيد العميل قبل بدء التسجيل في النظام. اترك المبلغ صفرًا لحذفه.</p>
    <div class="finance-form-grid">
      <label>بتاريخ<input type="date" name="date" value="${esc(current?.entry_date || today)}" required></label>
      <label>المبلغ<input type="text" name="amount" inputmode="decimal" autocomplete="off" value="${current ? esc(decimalAmount(absolute)) : ''}"></label>
      <label>الاتجاه<select name="side">
        <option value="debit"${amount >= 0n ? ' selected' : ''}>عليه (مدين لنا)</option>
        <option value="credit"${amount < 0n ? ' selected' : ''}>له (دائن)</option>
      </select></label>
      <label class="finance-form-wide">ملاحظة<input type="text" name="note" maxlength="300" value="${esc(current?.description || '')}"></label>
    </div>
    <p class="stock-message" data-account-feedback role="status"></p>
    <div class="finance-actions">
      <button type="submit">حفظ الرصيد</button>
      <button type="button" class="secondary" data-close-account>إلغاء</button>
    </div>
  </form>`;
}

export function voidForm(receipt, money) {
  return `<form method="dialog" class="finance-account-form" data-account-form="void" data-receipt="${esc(receipt.id)}" novalidate>
    <h2 id="account-dialog-title">إلغاء ${esc(receiptNumber(receipt.number))}</h2>
    <p>يبقى السند في الكشف بقيمة صفر مع سبب الإلغاء، ويعود مبلغه ${esc(money(receipt.amount))} على رصيد العميل.</p>
    <label>سبب الإلغاء<input type="text" name="reason" maxlength="200" required placeholder="مثل: شيك مرتجع أو خطأ إدخال"></label>
    <p class="stock-message" data-account-feedback role="status"></p>
    <div class="finance-actions">
      <button type="submit" class="danger">تأكيد الإلغاء</button>
      <button type="button" class="secondary" data-close-account>رجوع</button>
    </div>
  </form>`;
}
