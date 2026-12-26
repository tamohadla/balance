// Customer account: statement of account, receipt vouchers and opening balance.
// Amounts are compared and added in cents (BigInt) to avoid rounding drift.
import { balanceLabel, decimalAmount, moneyCents } from './finance-customers-view.js';

import { cairoDay } from './core/format.js';
export { balanceLabel };
import { escapeHtml as esc } from './shared.js';

export const receiptMethods = {
  cash: 'نقدًا',
  transfer: 'تحويل بنكي',
  cheque: 'شيك',
  other: 'أخرى',
};

const kindLabels = {
  season_opening: 'رصيد افتتاحي للموسم',
  season_allowance: 'سماح للعميل',
  carry_in: 'رصيد مدوّر من',
  carry_out: 'رصيد مدوّر إلى',
  opening: 'رصيد افتتاحي',
  invoice: 'فاتورة بيع',
  return: 'مرتجع مبيعات',
  receipt: 'سند قبض',
  bounce: 'شيك مرتد',
};
const kindOrder = {
  season_opening: 0,
  carry_in: 0,
  season_allowance: 5,
  carry_out: 6,
  opening: 0,
  invoice: 1,
  return: 2,
  receipt: 3,
  bounce: 4,
};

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
  if (row.kind === 'opening' || row.kind.startsWith('season_') || row.kind.startsWith('carry_'))
    return kindLabels.opening;
  return `${kindLabels[row.kind]} <bdi>${esc(row.number || '—')}</bdi>`;
}

export function statementTable(statement, money, { invoiceButtons = true } = {}) {
  const amount = (cents) => (cents ? esc(money(decimalAmount(cents))) : '');
  const rows = statement.rows.map((row) => {
    const voided = Boolean(row.voided_at);
    let title =
      invoiceButtons && (row.kind === 'invoice' || row.kind === 'return')
        ? `<button type="button" class="finance-link-button" data-invoice="${esc(row.source_id)}">${entryTitle(row)}</button>`
        : entryTitle(row);
    if (invoiceButtons && (row.kind === 'receipt' || row.kind === 'bounce'))
      title = `<button type="button" class="finance-link-button" data-view-receipt="${esc(row.source_id)}">${title}</button>`;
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
        return `<tr data-receipt-row="${esc(receipt.id)}" tabindex="-1"${receipt.voided_at ? ' class="finance-voided"' : ''}>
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

// Internal transfers appear only in the corresponding sub-statements.
export function scopedLedger(entries, scope, seasons, invoices, allocations) {
  if (!scope) return entries;
  const rows = [];
  const general = scope === 'general';
  const byId = new Map(seasons.map((s) => [s.id, s]));
  for (const entry of entries) {
    if (entry.kind === 'receipt' || entry.kind === 'bounce') {
      const parts = (allocations.get(entry.source_id) || []).filter((line) => {
        const closed = byId.get(line.season_id)?.closed_at;
        return (
          entry.kind !== 'bounce' || !closed || Date.parse(entry.recorded_at) < Date.parse(closed)
        );
      });
      const sign = entry.kind === 'receipt' ? -1n : 1n;
      let amount = general ? moneyCents(entry.amount) : 0n;
      for (const part of parts) {
        if (general) amount -= sign * moneyCents(part.amount);
        else if (part.season_id === scope) amount += sign * moneyCents(part.amount);
      }
      if (entry.voided_at) amount = 0n;
      if (
        amount ||
        (entry.voided_at && (general ? !parts.length : parts.some((p) => p.season_id === scope)))
      )
        rows.push({ ...entry, amount: decimalAmount(amount) });
      continue;
    }
    const id = entry.kind.startsWith('season_')
      ? entry.source_id
      : invoices.get(entry.source_id)?.season_id;
    if ((id || 'general') === scope) rows.push(entry);
  }
  for (const season of seasons) {
    if (!season.closed_at || !moneyCents(season.closing_balance)) continue;
    const destination = season.carried_to || 'general';
    if (scope !== destination && scope !== season.id) continue;
    const incoming = scope === destination;
    rows.push({
      kind: incoming ? 'carry_in' : 'carry_out',
      entry_date: cairoDay(new Date(season.closed_at)),
      recorded_at: season.closed_at,
      description: incoming ? season.name : byId.get(destination)?.name || 'الرصيد العام',
      amount: decimalAmount(moneyCents(season.closing_balance) * (incoming ? 1n : -1n)),
    });
  }
  return rows;
}

export function receiptSeasonOptions(seasons) {
  return (
    '<option value="auto" selected>توزيع على الأقدم أولًا</option>' + seasonOptions(seasons, null)
  );
}

export function suggestAllocations(seasons, amount) {
  let left = moneyCents(amount);
  const lines = [];
  for (const season of [...seasons].sort((a, b) => a.starts_on.localeCompare(b.starts_on))) {
    if (season.closed_at || seasonCents(season) <= 0n || left <= 0n) continue;
    const share = left < seasonCents(season) ? left : seasonCents(season);
    lines.push({ season: season.id, amount: Number(decimalAmount(share)) });
    left -= share;
  }
  return lines;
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
      ${seasonOptions ? `<label>تُحسب على موسم<select name="season">${seasonOptions}</select></label><p class="helper finance-form-wide" data-split-preview hidden></p>` : ''}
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
  const cards = sortSeasons(seasons).map((season) => {
    const closed = Boolean(season.closed_at);
    const state = closed ? 'مقفل نهائيًا' : season.sales_locked ? 'المبيعات مقفلة' : 'مبيعات جارية';
    const carried = moneyCents(season.carried_in);
    return `<article class="finance-season${closed ? ' finance-season-closed' : ''}">
      <header><h3><button type="button" class="finance-link-button" data-season-statement="${esc(season.id)}" title="كشف الحساب">${esc(season.name)}</button></h3><span class="pill">${state}</span></header>
      <p class="helper">بدأ <bdi>${esc(season.starts_on)}</bdi> · ${esc(season.invoice_count)} فاتورة معتمدة${Number(season.draft_count) ? ` · ${esc(season.draft_count)} غير معتمدة` : ''}${season.note ? ` · ${esc(season.note)}` : ''}</p>
      <dl>
        <div><dt>الرصيد الافتتاحي</dt><dd>${esc(balanceLabel(moneyCents(season.opening_amount || 0), money))}</dd></div>
        ${Number(season.allowance) ? `<div><dt>السماح</dt><dd>${value(season.allowance)}</dd></div>` : ''}
        ${carried ? `<div><dt>مرحّل إليه</dt><dd>${value(season.carried_in)}</dd></div>` : ''}
        <div><dt>المبيعات</dt><dd>${value(season.sales)}</dd></div>
        <div><dt>المرتجعات</dt><dd>${value(-Number(season.returns) || 0)}</dd></div>
        <div><dt>المدفوع</dt><dd>${value(season.paid)}</dd></div>
        ${Number(season.draft_count) ? `<div class="finance-season-estimate"><dt>تقديري من المسودات</dt><dd>${value(season.estimate)}</dd></div>` : ''}
        <div class="finance-season-balance"><dt>${closed ? 'الرصيد عند الإقفال' : 'الرصيد'}</dt>
          <dd>${esc(balanceLabel(moneyCents(closed ? season.closing_balance : season.balance), money))}</dd></div>
      </dl>
      ${closed && Number(season.closing_balance) ? `<p class="helper">رُحّل الباقي إلى ${esc(season.carried_to ? names.get(season.carried_to) || 'موسم آخر' : 'الرصيد العام')}</p>` : ''}
      ${
        !closed && canWrite && isAdmin
          ? `<div class="finance-actions">
       <button type="button" class="secondary" data-close-season="${esc(season.id)}">إقفال الموسم</button>
       <button type="button" class="secondary" data-lock-sales="${esc(season.id)}">${season.sales_locked ? 'فتح مبيعات الموسم' : 'إقفال مبيعات الموسم'}</button>
       <button type="button" class="secondary" data-season-opening="${esc(season.id)}">تعديل الرصيد الافتتاحي</button>
       <button type="button" class="secondary" data-rename-season="${esc(season.id)}">تعديل اسم الموسم</button>
       <button type="button" class="danger" data-delete-season="${esc(season.id)}">حذف الموسم</button>
      </div>`
          : ''
      }
    </article>`;
  });
  return `<div class="finance-season-general">
      <span>الرصيد العام (خارج المواسم المفتوحة)</span><strong>${esc(balanceLabel(general, money))}</strong>
      <span class="helper">الرصيد الافتتاحي، والدفعات غير الموزعة، والفواتير قبل أول موسم، وما رُحّل من المواسم المقفلة.</span>
    </div>
    ${cards.length ? `<div class="finance-season-grid">${cards.join('')}</div>` : '<p class="entry-panel">لا توجد مواسم لهذا العميل بعد.</p>'}`;
}

export function seasonForm(today, latestStart, admin, opening, money) {
  return `<form method="dialog" class="finance-account-form" data-account-form="season" novalidate>
    <h2 id="account-dialog-title">بدء موسم جديد</h2>
    <p class="helper">يُضاف البيع الجديد تلقائيًا إلى أحدث موسم مفتوح للمبيعات حسب تاريخ الفاتورة. لا تُنقل فواتير سابقة.${latestStart ? ` آخر بداية مسجلة ${esc(latestStart)}.` : ''}</p>
    <div class="finance-form-grid">
      <label>اسم الموسم<input type="text" name="name" maxlength="60" required placeholder="مثل: شتاء 2027"></label>
      <label>تاريخ البداية<input type="date" name="date" value="${esc(today)}" required></label>
      ${
        admin
          ? `
        <label class="finance-form-wide"><span><input style="width:auto;min-height:auto" type="checkbox" name="locked"> قفل مبيعات الموسم مع السماح بالدفعات</span></label>
        ${
          opening
            ? `<label class="finance-form-wide">مصدر الرصيد<select name="source" required>
          <option value="">اختر عند إدخال مبلغ</option>
          <option value="transfer">تخصيص من الافتتاحي العام (${esc(balanceLabel(moneyCents(opening.amount), money))})</option>
          <option value="new">إضافة رصيد جديد إلى حساب العميل</option></select></label>`
            : ''
        }
        <label>الرصيد الافتتاحي<input name="amount" inputmode="decimal" placeholder="0.00"></label>
        <label>الاتجاه<select name="side"><option value="debit">لنا</option><option value="credit">علينا</option></select></label>
        <label>تاريخ الرصيد<input type="date" name="asOf" value="${esc(today)}" max="${esc(today)}"></label>
      `
          : ''
      }
      <label class="finance-form-wide">ملاحظة<input type="text" name="note" maxlength="300"></label>
    </div>
    <p class="stock-message" data-account-feedback role="status"></p>
    <div class="finance-actions">
      <button type="submit">بدء الموسم</button>
      <button type="button" class="secondary" data-close-account>إلغاء</button>
    </div>
  </form>`;
}

export function renameSeasonForm(season) {
  return `<form method="dialog" class="finance-account-form" data-account-form="rename-season" data-season="${esc(season.id)}" data-expected="${esc(season.name)}">
    <h2 id="account-dialog-title">تعديل اسم الموسم</h2>
    <label>اسم الموسم<input name="name" value="${esc(season.name)}" maxlength="60" required autofocus></label>
    <p class="helper">سيبقى تاريخ البداية والرصيد والفواتير والدفعات كما هي.</p>
    <p class="stock-message" data-account-feedback role="status"></p>
    <div class="finance-actions">
      <button type="submit">حفظ الاسم</button>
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

/** Admin correction of an open season's opening balance. */
export function seasonOpeningForm(season, general, today, money) {
  const amount = moneyCents(season.opening_amount || 0);
  const absolute = amount < 0n ? -amount : amount;
  const generalAmount = moneyCents(general?.amount || 0);
  return `<form method="dialog" class="finance-account-form" data-account-form="season-opening" data-season="${esc(season.id)}" novalidate>
    <h2 id="account-dialog-title">تعديل الرصيد الافتتاحي · ${esc(season.name)}</h2>
    <p class="helper">الرصيد الحالي: ${esc(balanceLabel(amount, money))}. اكتب الرصيد الصحيح، أو صفرًا لإزالته.</p>
    <div class="finance-form-grid">
      <label>المبلغ<input type="text" name="amount" inputmode="decimal" autocomplete="off" value="${amount ? esc(decimalAmount(absolute)) : ''}" placeholder="0.00"></label>
      <label>الاتجاه<select name="side">
        <option value="debit"${amount >= 0n ? ' selected' : ''}>لنا</option>
        <option value="credit"${amount < 0n ? ' selected' : ''}>علينا</option>
      </select></label>
      <label>تاريخ الرصيد<input type="date" name="asOf" value="${esc(season.opening_date || today)}" max="${esc(today)}"></label>
      <label class="finance-form-wide"><span><input style="width:auto;min-height:auto" type="checkbox" name="general"> انقل الفرق من الرصيد الافتتاحي العام أو إليه (حاليًا ${esc(balanceLabel(generalAmount, money))})</span></label>
    </div>
    <p class="helper">مع هذا الخيار يبقى إجمالي رصيد العميل كما هو، وهو المناسب إذا سُجّل الرصيد على موسم خطأ. بدونه يتغير رصيد العميل بمقدار الفرق.</p>
    <p class="stock-message" data-account-feedback role="status"></p>
    <div class="finance-actions">
      <button type="submit">حفظ الرصيد</button>
      <button type="button" class="secondary" data-close-account>إلغاء</button>
    </div>
  </form>`;
}

export function salesLockForm(season) {
  const title = season.sales_locked ? 'فتح مبيعات الموسم' : 'إقفال مبيعات الموسم';
  return `<form method="dialog" class="finance-account-form" data-account-form="lock-sales" data-season="${esc(season.id)}" data-locked="${!season.sales_locked}">
    <h2 id="account-dialog-title">${title} · ${esc(season.name)}</h2>
    <p>${season.sales_locked ? 'يستقبل الموسم الفواتير الجديدة من الآن، وتبقى الفواتير السابقة في مكانها.' : 'تبقى الفواتير الحالية والدفعات متاحة. يتوقف إسناد فواتير جديدة إلى الموسم حتى تعيد فتح المبيعات.'}</p>
    <p class="stock-message" data-account-feedback role="status"></p>
    <div class="finance-actions"><button type="submit">تأكيد</button><button type="button" class="secondary" data-close-account>إلغاء</button></div>
  </form>`;
}

export function closeSeasonForm(season, seasons, money) {
  const others = seasons.filter((other) => other.id !== season.id);
  return `<form method="dialog" class="finance-account-form" data-account-form="close-season" data-expected="${esc(season.balance)}" data-season="${esc(season.id)}" novalidate>
    <h2 id="account-dialog-title">إقفال نهائي: ${esc(season.name)}</h2>
    <p>الإقفال هو الخطوة الأخيرة بعد انتهاء تحصيل الموسم. لإيقاف الفواتير الجديدة مع استمرار الدفعات، استخدم «إقفال مبيعات الموسم».</p>
    <p>الرصيد الحالي للموسم: <strong>${esc(balanceLabel(moneyCents(season.balance), money))}</strong>.
      بعد الإقفال تبقى فواتيره فيه، ولا تُوزَّع عليه دفعات جديدة، ويظهر التدوير في كشفَي الموسمين.</p>
    ${Number(season.draft_count) ? `<p class="finance-warning">في هذا الموسم ${esc(season.draft_count)} فاتورة غير معتمدة. اعتمدها أو انقلها لموسم آخر قبل الإقفال.</p>` : ''}
    ${
      Number(season.balance) > 0
        ? `<label>السماح للعميل<input name="allowance" inputmode="decimal" value="0"></label>
    <button type="button" class="secondary" data-waive-all>السماح بكامل الرصيد</button>`
        : ''
    }
    ${
      Number(season.balance)
        ? `<label>تدوير المتبقي إلى<select name="carry">${seasonOptions(others, '', 'اختر موسمًا مفتوحًا')}</select></label>
      <p data-settlement></p>${!others.length ? '<p class="helper">لتدوير الرصيد، أنشئ موسمًا آخر أولًا.</p>' : ''}`
        : ''
    }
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
