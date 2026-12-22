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
  bounce: 'شيك مرتد',
};
const kindOrder = { opening: 0, invoice: 1, return: 2, receipt: 3, bounce: 4 };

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
  if (row.kind === 'bounce')
    return `${kindLabels.bounce} · سند <bdi>${receiptNumber(row.number)}</bdi>`;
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

export function receiptsTable(receipts, money, canWrite, seasonsInfo = null) {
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
        <td>${receipt.voided_at ? `<span class="pill">ملغى</span><div class="helper">${esc(receipt.void_reason)}</div>` : 'مرحّل'}${seasonsInfo ? `<div class="helper">${esc(allocationText(receipt, seasonsInfo, money))}</div>` : ''}</td>
        ${
          canWrite
            ? `<td>${
                receipt.voided_at
                  ? ''
                  : `<div class="finance-row-actions">${seasonsInfo?.seasons.some((season) => !season.closed_at) && !allocationLocked(receipt, seasonsInfo) ? `<button type="button" class="secondary" data-allocate-receipt="${esc(receipt.id)}">توزيع</button>` : ''}<button type="button" class="secondary" data-void-receipt="${esc(receipt.id)}">إلغاء</button></div>`
              }</td>`
            : ''
        }
      </tr>`;
      })
      .join('')}</tbody></table></div>`;
}

export function receiptForm(today, seasonOptions = '') {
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
      ${seasonOptions ? `<label>تُحسب على موسم<select name="season">${seasonOptions}</select></label>` : ''}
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

// Seasons ---------------------------------------------------------------

const seasonCents = (season) => moneyCents(season.balance);

/** Open seasons first (newest first), then closed ones. */
export function sortSeasons(seasons) {
  return [...seasons].sort(
    (a, b) =>
      Number(Boolean(a.closed_at)) - Number(Boolean(b.closed_at)) ||
      b.starts_on.localeCompare(a.starts_on),
  );
}

/** Oldest open season that still has a balance, else the newest open one. */
export function defaultReceiptSeason(seasons) {
  const open = seasons.filter((season) => !season.closed_at);
  const owing = open
    .filter((season) => seasonCents(season) > 0n)
    .sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  return (owing[0] || open.sort((a, b) => b.starts_on.localeCompare(a.starts_on))[0])?.id || '';
}

export function seasonOptions(seasons, selected, generalLabel = 'الرصيد العام (بدون موسم)') {
  return [
    `<option value="">${esc(generalLabel)}</option>`,
    ...sortSeasons(seasons)
      .filter((season) => !season.closed_at)
      .map(
        (season) =>
          `<option value="${esc(season.id)}"${season.id === selected ? ' selected' : ''}>${esc(season.name)}</option>`,
      ),
  ].join('');
}

/** What the open seasons do not hold stays on the general account. */
export function generalBalance(total, seasons) {
  return seasons
    .filter((season) => !season.closed_at)
    .reduce((rest, season) => rest - seasonCents(season), total);
}

function allocationLocked({ id }, { seasons, allocations }) {
  const closed = new Set(seasons.filter((season) => season.closed_at).map((season) => season.id));
  return (allocations.get(id) || []).some((line) => closed.has(line.season_id));
}

function allocationText({ id, amount }, { seasons, allocations }, money) {
  const lines = allocations.get(id) || [];
  const names = new Map(seasons.map((season) => [season.id, season.name]));
  let rest = moneyCents(amount);
  const parts = lines.map((line) => {
    rest -= moneyCents(line.amount);
    return `${names.get(line.season_id) || 'موسم'}: ${money(line.amount)}`;
  });
  if (rest > 0n)
    parts.push(
      `${lines.length ? 'الباقي ' : ''}رصيد عام${lines.length ? `: ${money(decimalAmount(rest))}` : ''}`,
    );
  return parts.join(' · ');
}

export function seasonsPanel(seasons, general, money, canWrite, isAdmin = false) {
  const value = (amount) => esc(money(decimalAmount(moneyCents(amount))));
  const names = new Map(seasons.map((season) => [season.id, season.name]));
  // The newest season takes new invoices; older open ones only collect payments.
  const current = seasons.reduce(
    (latest, season) => (!latest || season.starts_on > latest.starts_on ? season : latest),
    null,
  );
  const cards = sortSeasons(seasons).map((season) => {
    const closed = Boolean(season.closed_at);
    const state = closed ? 'مقفل نهائيًا' : season === current ? 'مبيعات جارية' : 'تحصيل فقط';
    const carried = moneyCents(season.carried_in);
    return `<article class="finance-season${closed ? ' finance-season-closed' : ''}">
      <header><h3>${esc(season.name)}</h3><span class="pill">${state}</span></header>
      <p class="helper">بدأ <bdi>${esc(season.starts_on)}</bdi> · ${esc(season.invoice_count)} فاتورة معتمدة${Number(season.draft_count) ? ` · ${esc(season.draft_count)} غير معتمدة` : ''}${season.note ? ` · ${esc(season.note)}` : ''}</p>
      <dl>
        ${carried ? `<div><dt>مرحّل إليه</dt><dd>${value(season.carried_in)}</dd></div>` : ''}
        <div><dt>المبيعات</dt><dd>${value(season.sales)}</dd></div>
        <div><dt>المرتجعات</dt><dd>${value(-Number(season.returns) || 0)}</dd></div>
        <div><dt>المدفوع</dt><dd>${value(season.paid)}</dd></div>
        ${Number(season.draft_count) ? `<div class="finance-season-estimate"><dt>تقديري من المسودات</dt><dd>${value(season.estimate)}</dd></div>` : ''}
        <div class="finance-season-balance"><dt>${closed ? 'الرصيد عند الإقفال' : 'الرصيد'}</dt>
          <dd>${esc(balanceLabel(moneyCents(closed ? season.closing_balance : season.balance), money))}</dd></div>
      </dl>
      ${closed ? `<p class="helper">رُحّل الباقي إلى ${esc(season.carried_to ? names.get(season.carried_to) || 'موسم آخر' : 'الرصيد العام')}</p>` : ''}
      ${!closed && canWrite ? `<button type="button" class="secondary" data-close-season="${esc(season.id)}">إقفال نهائي</button>` : ''}
      ${!closed && isAdmin ? `<button type="button" class="danger" data-delete-season="${esc(season.id)}">حذف الموسم</button>` : ''}
    </article>`;
  });
  return `<div class="finance-season-general">
      <span>الرصيد العام (خارج المواسم المفتوحة)</span><strong>${esc(balanceLabel(general, money))}</strong>
      <span class="helper">الرصيد الافتتاحي، والدفعات غير الموزعة، والفواتير قبل أول موسم، وما رُحّل من المواسم المقفلة.</span>
    </div>
    ${cards.length ? `<div class="finance-season-grid">${cards.join('')}</div>` : '<p class="entry-panel">لا توجد مواسم لهذا العميل بعد.</p>'}`;
}

export function seasonForm(today, latestStart) {
  return `<form method="dialog" class="finance-account-form" data-account-form="season" novalidate>
    <h2 id="account-dialog-title">بدء موسم جديد</h2>
    <p class="helper">تدخل الفواتير المعتمدة من تاريخ البداية في هذا الموسم تلقائيًا، ويمكن نقل أي فاتورة يدويًا.${latestStart ? ` يجب أن يبدأ بعد <bdi>${esc(latestStart)}</bdi>.` : ''}</p>
    <div class="finance-form-grid">
      <label>اسم الموسم<input type="text" name="name" maxlength="60" required placeholder="مثل: شتاء 2027"></label>
      <label>تاريخ البداية<input type="date" name="date" value="${esc(today)}" required></label>
      <label class="finance-form-wide">ملاحظة<input type="text" name="note" maxlength="300"></label>
    </div>
    <p class="stock-message" data-account-feedback role="status"></p>
    <div class="finance-actions">
      <button type="submit">بدء الموسم</button>
      <button type="button" class="secondary" data-close-account>إلغاء</button>
    </div>
  </form>`;
}

export function deleteSeasonForm(season) {
  return `<form method="dialog" class="finance-account-form" data-account-form="delete-season" data-season="${esc(season.id)}">
    <h2 id="account-dialog-title">حذف الموسم</h2>
    <p>هل تريد حذف موسم «<strong>${esc(season.name)}</strong>» الذي بدأ في <bdi>${esc(season.starts_on)}</bdi> نهائيًا؟</p>
    <p class="helper">يمكن حذف الموسم الفارغ فقط. لا يمكن التراجع عن الحذف.</p>
    <p class="stock-message" data-account-feedback role="status"></p>
    <div class="finance-actions">
      <button type="button" class="secondary" data-close-account autofocus>إلغاء</button>
      <button type="submit" class="danger">تأكيد حذف الموسم</button>
    </div>
  </form>`;
}

export function closeSeasonForm(season, seasons, money) {
  const others = seasons.filter((other) => other.id !== season.id);
  return `<form method="dialog" class="finance-account-form" data-account-form="close-season" data-season="${esc(season.id)}" novalidate>
    <h2 id="account-dialog-title">إقفال نهائي: ${esc(season.name)}</h2>
    <p>الإقفال هو الخطوة الأخيرة بعد انتهاء تحصيل الموسم. لإيقاف فواتيره الجديدة يكفي «بدء موسم جديد»، ويبقى هذا الموسم مفتوحًا لتحصيل دفعاته.</p>
    <p>الرصيد الحالي للموسم: <strong>${esc(balanceLabel(moneyCents(season.balance), money))}</strong>.
      بعد الإقفال تبقى فواتيره فيه، ولا تُوزَّع عليه دفعات جديدة، ويُرحَّل الباقي إلى ما تختاره هنا.</p>
    ${Number(season.draft_count) ? `<p class="finance-warning">في هذا الموسم ${esc(season.draft_count)} فاتورة غير معتمدة. اعتمدها أو انقلها لموسم آخر قبل الإقفال.</p>` : ''}
    <label>ترحيل الرصيد الباقي إلى<select name="carry">${seasonOptions(others, '', 'الرصيد العام')}</select></label>
    <p class="stock-message" data-account-feedback role="status"></p>
    <div class="finance-actions">
      <button type="submit">تأكيد الإقفال النهائي</button>
      <button type="button" class="secondary" data-close-account>رجوع</button>
    </div>
  </form>`;
}

export function allocationForm(receipt, seasons, lines, money) {
  const amounts = new Map(lines.map((line) => [line.season_id, line.amount]));
  const open = sortSeasons(seasons).filter((season) => !season.closed_at);
  return `<form method="dialog" class="finance-account-form" data-account-form="allocate" data-receipt="${esc(receipt.id)}" data-amount="${esc(receipt.amount)}" novalidate>
    <h2 id="account-dialog-title">توزيع ${esc(receiptNumber(receipt.number))} على المواسم</h2>
    <p>مبلغ السند ${esc(money(receipt.amount))}. ما لا يُوزَّع يبقى في الرصيد العام.</p>
    <div class="finance-form-grid">${open
      .map(
        (season) =>
          `<label>${esc(season.name)}<input type="text" inputmode="decimal" autocomplete="off" data-allocation="${esc(season.id)}" value="${amounts.has(season.id) ? esc(decimalAmount(moneyCents(amounts.get(season.id)))) : ''}"></label>`,
      )
      .join('')}</div>
    <p class="helper">الرصيد العام: <strong data-allocation-rest></strong></p>
    <p class="stock-message" data-account-feedback role="status"></p>
    <div class="finance-actions">
      <button type="submit">حفظ التوزيع</button>
      <button type="button" class="secondary" data-close-account>إلغاء</button>
    </div>
  </form>`;
}
