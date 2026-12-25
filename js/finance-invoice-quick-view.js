// Read-only quick view of a financial invoice inside the invoice list. Lines use
// the sales report components (photos, colours, ordering, card and table rows);
// only the saved financial values are added. No inputs and no actions here:
// pricing, approval and unapproval stay in the invoice dialog.
import { designNumber } from './invoice-catalog.js';
import { quickViewSummary } from './finance-invoice-model.js';
import {
  reportCardAmount,
  reportCardColor,
  reportCardLine,
  reportCardMeasures,
  reportCardPhoto,
} from './report-cards.js';
import { reportItemCell } from './report-item-cell.js';
import { sortReportInvoiceLines } from './report-line-order.js';

const stateLabels = {
  approved: 'معتمدة ماليًا',
  draft: 'مسودة تسعير — غير معتمدة',
  partial: 'مسودة تسعير جزئية — غير معتمدة',
  unpriced: 'لم تُسعّر بعد',
  stale: 'مسودة تسعير لا تطابق الجرد الحالي',
};
const netLabels = {
  approved: 'صافي الفاتورة المعتمد',
  draft: 'صافي المسودة (غير معتمد)',
  partial: 'صافي جزئي للبنود المسعّرة فقط',
};

function notices(invoice, summary, view) {
  const list = [];
  if (summary.state === 'approved' && invoice.needs_reprice)
    list.push('أُضيف تسليم بعد الاعتماد وينتظر إعادة التسعير. تُعرض النسخة المعتمدة السابقة.');
  else if (summary.state === 'approved' && invoice.source_changed)
    list.push(
      'تغيّرت بيانات الجرد بعد الاعتماد. تُعرض النسخة المعتمدة وقد لا تطابق المصدر الحالي.',
    );
  if (summary.state === 'stale')
    list.push(
      'تغيّرت بيانات الجرد بعد حفظ المسودة، فلا تُعرض أسعارها. افتح التسعير لمراجعة البنود.',
    );
  if (summary.state === 'partial')
    list.push(
      `${view.fmt(summary.missing)} من ${view.fmt(summary.lineCount)} بنود بلا سعر. الإجماليات جزئية وليست نهائية.`,
    );
  return list;
}

function design(line, view, wrap) {
  const number = designNumber(line.items?.item_name);
  return number ? wrap(`رقم الرسمة <bdi>${view.safe(number)}</bdi>`) : '';
}

const missingPrice = '<span class="finance-missing-price">بلا سعر</span>';

function cardLine(line, summary, view) {
  const money = summary.priceShown
    ? `<span class="finance-quick-price">${
        line.price == null
          ? missingPrice
          : `سعر الوحدة <bdi>${view.safe(view.money(line.price))}</bdi> · القيمة <strong><bdi>${view.safe(view.money(line.amount))}</bdi></strong>`
      }</span>`
    : '';
  return reportCardLine(`${reportCardPhoto(line, view)}<div>
    <strong>${view.safe(view.itemName(line))}</strong>${design(line, view, (text) => `<span class="report-card-muted">${text}</span>`)}${reportCardColor(line, view)}
    ${reportCardAmount(line, view)}
    ${money}
  </div>`);
}

function tableLines(lines, summary, view) {
  const head = [
    'الصنف واللون',
    'الأتواب',
    'الكمية',
    ...(summary.priceShown ? ['سعر الوحدة', 'قيمة البند'] : []),
  ];
  return `<table class="mini-table finance-quick-table"><thead><tr>${head
    .map((label) => `<th>${label}</th>`)
    .join('')}</tr></thead><tbody>${lines
    .map((line) => {
      const cells = [
        reportItemCell(
          line,
          view,
          design(line, view, (text) => `<span class="muted">${text}</span>`),
        ),
        view.fmt(line.rolls),
        `${view.fmt(line.quantity)} ${view.safe(view.unitLabel(line.unit) || 'وحدة')}`,
      ];
      if (summary.priceShown)
        cells.push(
          line.price == null ? missingPrice : view.safe(view.money(line.price)),
          line.price == null ? '—' : view.safe(view.money(line.amount)),
        );
      return `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`;
    })
    .join('')}</tbody></table>`;
}

function moneyLine(label, value, view, sign = '') {
  return `<li><span>${label}</span><strong><bdi>${sign}${view.safe(view.money(value))}</bdi></strong></li>`;
}

function totals(summary, detail, view) {
  const measures = reportCardMeasures({ u: summary.quantities, rolls: summary.rolls }, view, [
    'بند',
    summary.lineCount,
  ]);
  if (!summary.priceShown) return `<div class="finance-quick-totals">${measures}</div>`;
  const amount = (value) => Number(value) / 100;
  const rows = [
    moneyLine(
      summary.state === 'partial' ? 'قيمة البضاعة المسعّرة (جزئية)' : 'قيمة البضاعة',
      amount(summary.goods),
      view,
    ),
    ...detail.adjustments.map(
      (adjustment) =>
        `<li><span>${view.safe(adjustment.name)}${adjustment.note ? ` <span class="helper">${view.safe(adjustment.note)}</span>` : ''}</span><strong><bdi>${adjustment.kind === 'charge' ? '+' : '−'} ${view.safe(view.money(adjustment.amount))}</bdi></strong></li>`,
    ),
    ...(summary.discount ? [moneyLine('خصم الفاتورة', amount(summary.discount), view, '− ')] : []),
  ];
  return `<div class="finance-quick-totals">${measures}
    <ul class="finance-adjustment-list">${rows.join('')}
      <li class="finance-quick-net"><span>${netLabels[summary.state]}</span><strong><bdi>${view.safe(view.money(summary.net))}</bdi></strong></li>
    </ul></div>`;
}

/** The opened invoice; `layout` is 'cards' or 'table'. */
export function renderQuickView(invoice, detail, layout, view) {
  if (!detail) return '<p class="helper finance-quick-status" role="status">جارٍ تحميل البنود…</p>';
  if (detail.error)
    return `<p class="stock-message error finance-quick-status" role="status">${view.safe(detail.error)}</p>`;
  const summary = quickViewSummary(invoice, detail);
  const lines = sortReportInvoiceLines(detail.lines);
  const body = !lines.length
    ? '<p class="helper">لا توجد بنود في هذه الفاتورة.</p>'
    : layout === 'cards'
      ? lines.map((line) => cardLine(line, summary, view)).join('')
      : tableLines(lines, summary, view);
  return `<div class="finance-quick-view" data-quick-state="${summary.state}">
    <div class="finance-quick-head"><span class="finance-invoice-state" data-state="${summary.state === 'approved' ? 'approved' : 'pending'}">${stateLabels[summary.state]}</span>
      ${layout === 'table' ? `<span class="helper">مرجع الجرد <bdi>${view.safe(view.serial(invoice.id))}</bdi></span>` : ''}</div>
    ${notices(invoice, summary, view)
      .map((text) => `<p class="finance-warning">${text}</p>`)
      .join('')}
    ${body}
    ${totals(summary, detail, view)}
  </div>`;
}
