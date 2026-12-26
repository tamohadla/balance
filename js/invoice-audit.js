import { DATE_LOCALE, TIME_ZONE, cairoDay, formatNumber } from './core/format.js';
import { canManagePage, allowed } from './permissions.js';
import {
  accountantNumberError,
  normalizeAccountantNumber,
  prepareAccountantNumber,
  readAccountantNumber,
} from './accountant-invoice-number.js';
import { requireAccess } from './auth-guard.js';
import { supabase } from './supabase-client.js';
import { sortInventoryRows } from './inventory/model.js';
import { openImageViewer } from './image-viewer.js';
import { $, escapeHtml as esc, getThumbnailImageUrl, unitLabel } from './shared.js';
import { loadGroupOrder } from './group-order.js';
import { designNumber } from './invoice-catalog.js';
// Group lists follow the order set on the item groups page.
await loadGroupOrder();

const { member } = await requireAccess();
const admin = member.role === 'admin';
const canWrite = canManagePage(member, 'invoice-audit.html');
const canApprove = canWrite && allowed(member, 'action_quantity_approve');
const filters = $('audit-filters');
const feedback = $('audit-feedback');
const dialog = $('audit-confirm');
const decision = $('audit-decision');
const detail = $('audit-detail');
const number = { format: (value) => formatNumber(value, 6) };
const date = new Intl.DateTimeFormat(DATE_LOCALE, {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: TIME_ZONE,
});
const labels = {
  pending: 'بانتظار التدقيق',
  recheck: 'بانتظار إعادة التدقيق',
  approved: 'معتمدة الكميات',
  correction: 'تحتاج تصحيحًا',
};
const financialLabels = {
  reprice: 'تحتاج إعادة تسعير واعتماد',
  pending: 'بانتظار التسعير',
  priced: 'مسعّرة بانتظار الاعتماد المالي',
  approved: 'معتمدة ماليًا',
};
const events = {
  delivery_detached: 'فكّ ضم تسليم',
  created: 'إنشاء الفاتورة',
  approved: 'اعتماد الكميات',
  reapproved: 'إعادة اعتماد الكميات',
  restored: 'استعادة اعتماد الكميات السابق',
  number_registered: 'تسجيل رقم الفاتورة المحاسبي',
  discrepancy: 'الإبلاغ عن اختلاف',
  corrected: 'تصحيح الفاتورة',
  invalidated: 'إلغاء اعتماد الكميات بعد تعديل الفاتورة',
  reopened: 'إعادة فتح التدقيق',
  renumbered: 'تعديل رقم الفاتورة المحاسبي',
};
let attachment;
const errors = {
  DETACH_APPROVED: 'الفاتورة معتمدة ماليًا، وتعذّر فصل التسليم.',
  DETACH_RETURNS: 'يوجد مرتجع يتجاوز الكمية المتبقية بعد الفصل.',
  DELIVERY_PARTY:
    'الضمّ يتطلب نفس العميل المسجّل في جميع التسليمات. لا يكفي تشابه الاسم أو البيع النقدي.',
  DELIVERY_REVIEW: 'اعتمد كميات الفاتورة الأصلية أولًا، ثم أعد محاولة الضمّ.',
  DELIVERY_INELIGIBLE:
    'لا يمكن ضم مرتجع أو تسليم له رقم مستقل أو اعتماد مالي أو ارتباط بفاتورة أخرى.',
  DELIVERY_DRAFT_CHANGED:
    'تغيّرت بيانات التسليم بعد التسعير. راجع مسودة الأسعار واحفظها مجددًا قبل المتابعة.',
  DELIVERY_DRAFT_LIMIT: 'راجع صافي المسودة والخصم وعدد الإضافات. الحد الأقصى 20 إضافة أو خصمًا.',
  DELIVERY_SPLIT_ADJUSTMENTS:
    'تغيّرت خصومات التسليم أو إضافاته بعد الضم. أعدها إلى قيمها الأصلية قبل فك الضم.',
  REVIEW_CHANGED: 'تغيّرت الفاتورة أثناء المراجعة. أعد فتحها وراجع البيانات مرة أخرى.',
  REVIEW_NOT_FOUND: 'الفاتورة غير متاحة للتدقيق.',
  REVIEW_STATE: 'تغيّرت حالة الفاتورة. حدّث البيانات.',
  REVIEW_FORBIDDEN: 'هذا الحساب لا يملك صلاحية هذه العملية.',
  REVIEW_NUMBER_LOCKED: 'رقم المحاسب مثبت لهذه الفاتورة. يقدر المدير تعديله مع تسجيل السبب.',
  REVIEW_NUMBER: accountantNumberError,
  REVIEW_NUMBER_REQUIRED: 'أدخل رقم الفاتورة المحاسبي / الورقي.',
  REVIEW_NOTE: 'اكتب الملاحظة أو سبب التعديل.',
};
const pageSize = 30;
let current;
let loadedDepth = pageSize;
let listRequest = 0;
let opening = false;
let submitting = false;
let confirmed = false;
let nextId;

function setDatePreset(days) {
  const today = cairoDay();
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - days + 1);
  filters.elements.from.value = start.toISOString().slice(0, 10);
  filters.elements.to.value = today;
}
function markPreset(days) {
  for (const button of document.querySelectorAll('[data-days]')) {
    button.setAttribute('aria-pressed', String(button.dataset.days === days));
  }
}
for (const field of [filters.elements.from, filters.elements.to]) {
  field.addEventListener('input', () => markPreset());
}

function message(text, error = false, target = feedback) {
  target.textContent = text;
  target.classList.toggle('error', error);
}

function failure(error, target = feedback) {
  message(
    error?.code === '23505'
      ? 'رقم الفاتورة المحاسبي مستخدم في فاتورة أخرى.'
      : errors[error?.message] || 'تعذرت العملية. حاول مرة أخرى.',
    true,
    target,
  );
}

async function rpc(name, args) {
  const { error, data } = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
}

function metrics({ lines, rolls, kg, metres }) {
  return `<dl class="audit-metrics">${[
    ['البنود', lines],
    ['الأتواب', rolls],
    ['كغ', kg],
    ['متر', metres],
  ]
    .filter(([, value]) => value != null)
    .map(([label, value]) => `<div><dt>${label}</dt><dd>${number.format(value)}</dd></div>`)
    .join('')}</dl>`;
}

function tags(invoice) {
  const financialLabel = financialLabels[invoice.financial_state];
  return `<span class="audit-tag" data-state="${esc(invoice.state)}">${labels[invoice.state]}</span>
    ${financialLabel ? `<span class="audit-tag" data-state="${esc(invoice.financial_state)}">${financialLabel}</span>` : ''}
    ${invoice.is_return ? '<span class="audit-tag audit-return">مرتجع مبيعات</span>' : ''}`;
}
function meta(invoice) {
  return `<div class="audit-meta"><bdi>${esc(invoice.issue_date)}</bdi>
    <bdi>#${esc(invoice.id.slice(0, 8).toUpperCase())}</bdi>
    ${invoice.number ? `<span>رقم المحاسب <bdi>${esc(normalizeAccountantNumber(invoice.number))}</bdi></span>` : ''}
    ${tags(invoice)}</div>`;
}
function customerName(invoice) {
  return (
    invoice.customer || invoice.party_name || (invoice.cash_customer ? 'عميل نقدي' : 'بدون عميل')
  );
}

const desktopAudit = matchMedia('(min-width: 960px)');
let visibleInvoices;
function auditTable(label, headings, body) {
  return `<div class="audit-table-wrap" role="region" aria-label="${label}">
 <table class="audit-table" aria-label="${label}"><thead><tr>${headings.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
}
function quantityCell(value) {
  return `<td class="audit-value">${value == null ? '—' : number.format(value)}</td>`;
}
function renderInvoices(rows) {
  if (desktopAudit.matches && rows.length) {
    $('audit-invoices').innerHTML = auditTable(
      'الفواتير',
      [
        'العميل',
        'رقم المحاسب',
        'تاريخ الفاتورة',
        'البنود',
        'الأتواب',
        'كغ',
        'متر',
        'الحالة',
        'التفاصيل',
      ],
      rows
        .map(
          (invoice) => `<tr>
 <th scope="row">${esc(customerName(invoice))}</th>
 <td><strong><bdi>${invoice.number ? esc(normalizeAccountantNumber(invoice.number)) : '—'}</bdi></strong></td>
 <td class="audit-value"><bdi>${esc(invoice.issue_date)}</bdi></td>
 ${[invoice.lines, invoice.rolls, invoice.kg, invoice.metres].map(quantityCell).join('')}
 <td><div class="audit-badges">${tags(invoice)}</div></td>
 <td><button class="secondary" type="button" aria-expanded="false" aria-label="فتح الفاتورة" data-open="${esc(invoice.id)}">التفاصيل</button></td></tr>`,
        )
        .join(''),
    );
    return;
  }
  $('audit-invoices').innerHTML = rows.length
    ? rows
        .map(
          (invoice) => `<article class="audit-card">
      <h2>${esc(customerName(invoice))}</h2>${meta(invoice)}${metrics(invoice)}
      <button type="button" class="secondary" data-open="${esc(invoice.id)}">فتح الفاتورة</button></article>`,
        )
        .join('')
    : '<p>لا توجد فواتير مطابقة.</p>';
}
function deliveries(invoice) {
  const groups = new Map();
  for (const line of invoice.lines) {
    const id = line.delivery || invoice.id;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(line);
  }
  return [...groups.values()]
    .map((lines) => ({
      lines,
      days: [...new Set(lines.map((line) => line.move_date))].sort().join('، '),
    }))
    .sort((a, b) => a.days.localeCompare(b.days));
}
function renderLines(lines) {
  if (!lines.some((line) => line.delivery)) return renderSingle(lines);
  return deliveries({ id: current.id, lines })
    .map(
      (group, i) =>
        `<section style="grid-column:1/-1"><h3>التسليم ${number.format(i + 1)} · ${esc(group.days)}</h3>${metrics(totals(group))}${group.lines[0].delivery && canApprove && !['approved', 'reprice'].includes(current.financial_state) ? `<button type="button" class="secondary" data-detach="${esc(group.lines[0].delivery)}">فكّ الضمّ</button>` : ''}<div class="audit-grid" style="${desktopAudit.matches ? 'display:block' : ''}">${renderSingle(group.lines)}</div></section>`,
    )
    .join('');
}
function renderSingle(lines) {
  const body = lines.map(lineCard).join('');
  return desktopAudit.matches
    ? auditTable(
        'بنود الفاتورة',
        ['م', 'الصورة', 'الصنف', 'رقم الرسمة', 'اللون', 'كود اللون', 'الأتواب', 'الكمية', 'الوحدة'],
        body,
      )
    : body;
}
desktopAudit.addEventListener('change', () => {
  if (visibleInvoices) paintList();
  const container = $('audit-lines');
  if (container && current)
    container.innerHTML = renderLines(sortInventoryRows(current.lines, 'default'));
});

const list = $('audit-list');
const marker = $('audit-count');
let position = 0,
  more = false,
  busyList = false,
  localRows = null,
  totalRows = 0,
  query;
function dockDetail() {
  list.after(detail);
  document.querySelector('.audit-expanded')?.remove();
  const previous = list.querySelector('[aria-expanded="true"][data-open]');
  if (previous) {
    previous.setAttribute('aria-expanded', 'false');
    previous.setAttribute('aria-label', 'فتح الفاتورة');
    previous.textContent = 'التفاصيل';
  }
  list.hidden = !!current && !desktopAudit.matches;
  if (!current || !desktopAudit.matches) return;
  const body = $('audit-invoices').querySelector('tbody');
  if (!body) return;
  const buttons = [...body.querySelectorAll('[data-open]')];
  const index = buttons.findIndex((button) => button.dataset.open === current.id);
  if (index >= 0) {
    position = index;
    buttons[index].setAttribute('aria-expanded', 'true');
    buttons[index].setAttribute('aria-label', 'إغلاق التفاصيل');
    buttons[index].textContent = 'إغلاق';
  }
  const row = body.insertRow(index >= 0 ? index + 1 : Math.min(position, buttons.length));
  row.className = 'audit-expanded';
  const cell = row.insertCell();
  cell.colSpan = 9;
  cell.append(detail);
}
function paintList() {
  list.after(detail);
  renderInvoices(visibleInvoices);
  dockDetail();
  marker.textContent =
    number.format(visibleInvoices.length) + ' من ' + number.format(totalRows) + ' فاتورة';
}
const observer = new IntersectionObserver(
  (entries) => {
    if (entries.some((e) => e.isIntersecting) && more && !busyList && !list.hidden)
      loadList(true).catch((error) => {
        marker.textContent = 'تعذر التحميل. أعد تطبيق الفلتر.';
        failure(error);
      });
  },
  { rootMargin: '300px' },
);
function headerOffset() {
  const header = document.querySelector('body > header');
  const height =
    header && ['fixed', 'sticky'].includes(getComputedStyle(header).position)
      ? header.offsetHeight
      : 0;
  document.documentElement.style.setProperty('--audit-top', height + 'px');
}
window.addEventListener('resize', headerOffset);

async function loadList(append = false, preserve = false) {
  const request = ++listRequest;
  observer.disconnect();
  busyList = true;
  marker.textContent = 'جارٍ تحميل الفواتير…';
  if (!append && !preserve) {
    showList();
    loadedDepth = pageSize;
    query = {
      p_scope: filters.elements.archive_scope.value,
      p_book: filters.elements.book.value || null,
      p_state: filters.elements.state.value || null,
      p_search: filters.elements.search.value.trim(),
      p_from: filters.elements.from.value || null,
      p_to: filters.elements.to.value || null,
    };
  }
  const params = query;
  const depth = append ? loadedDepth + pageSize : loadedDepth;
  try {
    let rows = append ? [...visibleInvoices] : [];
    let data;
    if (!(append && localRows)) {
      let cursor = append ? loadedDepth : 0;
      do {
        data = await rpc('quantity_review_archive_list', { ...params, p_offset: cursor });
        if (request !== listRequest) return;
        rows.push(...data.rows.slice(0, pageSize));
        cursor += pageSize;
        more = data.rows.length > pageSize;
      } while (more && cursor < depth);
      rows = [...new Map(rows.map((row) => [row.id, row])).values()];
      localRows = null;
      totalRows = localRows?.length ?? data.summary?.invoices ?? rows.length;
      $('audit-stats').innerHTML = [
        ['pending', 'يحتاج تدقيق'],
        ['approved', 'معتمد التدقيق'],
        ['correction', 'تحتاج إصلاح'],
      ]
        .map(
          ([state, label]) => `<button type="button" class="secondary" data-status="${state}"
    aria-pressed="${String(filters.elements.state.value === state)}">
    <span>${label}</span><strong>${number.format(data[state])}</strong>
  </button>`,
        )
        .join('');
    }
    if (localRows) {
      rows = localRows.slice(0, depth);
      more = depth < localRows.length;
    }
    loadedDepth = depth;
    visibleInvoices = rows;
    headerOffset();
    paintList();
    if (more) observer.observe(marker);
    return rows;
  } finally {
    if (request === listRequest) busyList = false;
  }
}

function totals(invoice) {
  const sum = { rolls: 0, kg: null, metres: null };
  for (const line of invoice.lines) {
    sum.rolls += Number(line.rolls);
    const key = line.unit_type === 'm' ? 'metres' : 'kg';
    sum[key] = (sum[key] ?? 0) + Number(line.quantity);
  }
  return { ...sum, lines: invoice.lines.length };
}

function lineCard(line, index) {
  const picture = getThumbnailImageUrl(line.image_path);
  const design = designNumber(line.item_name);
  const photo = picture
    ? `<button class="audit-photo" type="button" data-photo="${esc(picture)}" aria-label="تكبير صورة ${esc(line.item_name)}">
      <img src="${esc(picture)}" alt="" loading="lazy" width="76" height="76"></button>`
    : '';
  if (desktopAudit.matches)
    return `<tr class="audit-line">
 ${quantityCell(index + 1)}<td>${photo || '—'}</td><th scope="row">${esc(line.item_name)}</th>
 <td><bdi>${esc(design || '—')}</bdi></td><td>${esc(line.color_name || '—')}</td>
 <td><bdi>${esc(line.color_code || '—')}</bdi></td>
 ${quantityCell(line.rolls)}${quantityCell(line.quantity)}<td>${esc(unitLabel(line.unit_type))}</td></tr>`;
  return `<article class="audit-line">
    ${photo}
    <div><h3>${esc(line.item_name)}</h3>
    ${design ? `<div class="helper">رقم الرسمة <bdi>${esc(design)}</bdi></div>` : ''}
    <div class="helper">${esc(line.color_name || '—')} · <bdi>${esc(line.color_code || '—')}</bdi></div>
    <dl class="audit-metrics"><div><dt>الأتواب</dt><dd>${number.format(line.rolls)}</dd></div>
    <div><dt>${esc(unitLabel(line.unit_type))}</dt><dd>${number.format(line.quantity)}</dd></div></dl></div>
    </article>`;
}

function renderDetail() {
  const audit = current;
  const pending = ['pending', 'recheck'].includes(audit.state);
  const lines = sortInventoryRows(audit.lines, 'default');
  const history = audit.history
    .map(
      (event) => `<li><strong>${events[event.action] || esc(event.action)}</strong>
    · ${esc(event.actor_name || '—')} · ${esc(date.format(new Date(event.created_at)))}
    ${event.number ? `<span> · <bdi>${esc(normalizeAccountantNumber(event.number))}</bdi></span>` : ''}
    ${event.action === 'renumbered' && event.previous_number ? `<span> · الرقم السابق <bdi>${esc(normalizeAccountantNumber(event.previous_number))}</bdi></span>` : ''}
    ${event.note ? `<div>${esc(event.note)}</div>` : ''}
    ${
      event.previous && event.current
        ? `<details><summary>الكميات قبل وبعد التعديل</summary>
      <div>قبل · ${esc(customerName(event.previous))}${metrics(totals(event.previous))}</div>
      <div>بعد · ${esc(customerName(event.current))}${metrics(totals(event.current))}</div>
    </details>`
        : ''
    }</li>`,
    )
    .join('');
  detail.innerHTML = `<button type="button" class="secondary" data-back>قائمة الفواتير</button>
    <div class="audit-title"><h2 tabindex="-1" id="audit-customer">${esc(customerName(audit))}</h2></div>
    ${meta(audit)}<div class="audit-total"><strong>إجمالي الفاتورة</strong>${metrics(totals(audit))}</div>
    <div id="audit-lines" class="audit-grid">${renderLines(lines)}</div>
    <details class="entry-panel audit-history" ${audit.state === 'correction' ? 'open' : ''}>
      <summary>سجل التدقيق والاعتماد</summary><ol>${history}</ol></details>
    <div class="audit-actions audit-bar">
     ${pending && canApprove ? '<button type="button" data-decision="approve">اعتماد الكميات</button>' : ''}
     ${pending && canWrite ? '<button type="button" class="secondary" data-decision="discrepancy">يوجد اختلاف في الفاتورة</button>' : ''}
     ${confirmed && nextId ? '<button type="button" data-next-invoice>الفاتورة التالية</button>' : ''}
     ${admin && !pending ? '<button type="button" class="secondary" data-decision="reopen">إعادة فتح التدقيق</button>' : ''}
     ${admin && audit.number && audit.state !== 'pending' ? '<button type="button" class="secondary" data-decision="renumber">تعديل رقم المحاسب</button>' : ''}
     ${admin ? `<a href="sales-review.html?group=${encodeURIComponent(audit.id)}">فتح الفاتورة في سجل المبيعات</a>` : ''}
    </div>`;
  if (audit.is_archived) {
    detail.querySelectorAll('[data-decision]').forEach((b) => (b.hidden = true));
    const notice = document.createElement('p');
    notice.textContent = 'فاتورة مؤرشفة — استعدها من إدارة الأرشيف قبل تغيير التدقيق.';
    detail.prepend(notice);
  }
}

async function openInvoice(id, focus = true) {
  if (opening) return;
  opening = true;
  try {
    const invoice = await rpc('quantity_review_detail', { p_group: id });
    invoice.issue_date ??= invoice.lines.reduce(
      (min, line) => (line.move_date < min ? line.move_date : min),
      invoice.lines[0].move_date,
    );
    const match = visibleInvoices?.findIndex((row) => row.id === id);
    if (match >= 0) position = match;
    current = invoice;
    confirmed = false;
    nextId = null;
    dockDetail();
    detail.hidden = false;
    renderDetail();
    if (focus) $('audit-customer').focus();
  } finally {
    opening = false;
  }
}

function showList() {
  current = null;
  confirmed = false;
  nextId = null;
  detail.hidden = true;
  dockDetail();
}

const prompts = {
  approve: 'تأكيد اعتماد الكميات',
  discrepancy: 'يوجد اختلاف في الفاتورة',
  reopen: 'إعادة فتح التدقيق',
  renumber: 'تعديل رقم الفاتورة المحاسبي',
};
function openDecision(action) {
  if (!canWrite || (action === 'approve' && !canApprove)) return;
  attachment = null;
  decision.dataset.action = action;
  const askNumber = ['approve', 'renumber'].includes(action);
  const readonly = action === 'approve' && current.number;
  decision.innerHTML = `<h2 id="audit-confirm-title">${prompts[action]}</h2>
    ${
      askNumber
        ? `<label>رقم الفاتورة المحاسبي / الورقي <input name="number" type="text" dir="ltr" autocomplete="off" spellcheck="false" autocapitalize="characters"
        value="${esc(current.number || '')}" ${readonly ? 'readonly' : ''}></label>`
        : ''
    }
    ${
      action === 'approve'
        ? '<p>أقر بأنني قمت بمطابقة الأصناف والألوان والكميات وعدد الأتواب مع الفاتورة الورقية.</p>'
        : '<label>الملاحظة / السبب <textarea name="note" required maxlength="2000" rows="4"></textarea></label>'
    }
    <p id="decision-feedback" class="stock-message" role="alert"></p>
    <div class="audit-actions"><button type="submit">${action === 'approve' ? prompts[action] : 'تأكيد'}</button>
    <button type="button" class="secondary" data-cancel>إلغاء</button></div>`;
  prepareAccountantNumber(decision.elements.number);
  dialog.showModal();
}

async function afterDecision(invoice, action) {
  await openInvoice(invoice.id, false);
  await loadList(false, true);
  if (desktopAudit.matches) detail.scrollIntoView({ block: 'start' });
  if (action !== 'approve') return;
  const queue = await rpc('quantity_review_list', {
    p_state: 'pending',
    p_search: '',
    p_from: null,
    p_to: null,
    p_offset: 0,
  });
  nextId = queue.rows[0]?.id;
  confirmed = true;
  renderDetail();
}

decision.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!canWrite || submitting || !current || current.is_archived) return;
  if (decision.dataset.action === 'approve' && !canApprove) return;
  submitting = true;
  const button = event.submitter;
  button.disabled = true;
  let invoice = current;
  const action = decision.dataset.action;
  try {
    if (attachment) {
      const result = await rpc('attach_delivery', {
        ...attachment,
        p_day: decision.elements.paperDay.value,
      });
      invoice = { id: result.id };
    } else
      await rpc('quantity_review_action', {
        p_group: invoice.id,
        p_token: invoice.token,
        p_action: action,
        p_number: readAccountantNumber(
          decision.elements.number,
          ['approve', 'renumber'].includes(action),
        ),
        p_note: decision.elements.note?.value.trim() || null,
        p_start: null,
      });
  } catch (error) {
    if (!attachment && action === 'approve' && error?.code === '23505' && !invoice.number) {
      try {
        const args = {
          p_group: invoice.id,
          p_token: invoice.token,
          p_number: readAccountantNumber(decision.elements.number, true),
        };
        const preview = await rpc('attach_delivery', args);
        const prev = preview.previous,
          incoming = preview.incoming;
        const sections = (doc) =>
          deliveries(doc)
            .map((group) => `<div><bdi>${esc(group.days)}</bdi>${metrics(totals(group))}</div>`)
            .join('');
        const day = prev.issue_date || prev.lines.map((l) => l.move_date).sort()[0];
        decision.innerHTML = `<h2 id="audit-confirm-title">ضمّ تسليم إلى ${esc(args.p_number)}</h2>
         <strong>${esc(customerName(prev))}</strong>
         <p>تطابق العميل المسجّل. راجع التسليمات والإجمالي مع الورقة قبل التأكيد.</p>
         <h3>التسليمات السابقة</h3>${sections(prev)}
         <h3>التسليم الجديد</h3>${sections(incoming)}
         <h3>الإجمالي بعد الضمّ</h3>${metrics(totals({ lines: [...prev.lines, ...incoming.lines] }))}
         <label>تاريخ الفاتورة الورقية<input type="date" name="paperDay" required value="${esc(day)}"></label>
         ${preview.preserve_draft ? '<p>ستبقى أسعار البنود المحفوظة في المسودة مع الخصومات والإضافات. راجعها قبل الاعتماد المالي.</p>' : ''}
         ${preview.approved ? '<p class="stock-message error">تحتاج الفاتورة كاملة إلى إعادة تسعير واعتماد. تبقى القيمة السابقة في حساب العميل حتى الاعتماد الجديد.</p>' : ''}
         <p id="decision-feedback" role="alert"></p>
         <div class="audit-actions"><button type="submit">تأكيد الضمّ واعتماد الكميات</button>
         <button type="button" class="secondary" data-cancel>إلغاء</button></div>`;
        attachment = { ...args, p_confirmation: preview.confirmation };
        dialog.scrollTop = 0;
        decision.querySelector('[data-cancel]').focus({ preventScroll: true });
      } catch (problem) {
        failure(problem, $('decision-feedback'));
      }
      return;
    }
    failure(error, $('decision-feedback'));
    if (['REVIEW_CHANGED', 'REVIEW_STATE'].includes(error?.message)) {
      button.hidden = true;
    }
    return;
  } finally {
    button.disabled = false;
    submitting = false;
  }
  dialog.close();
  message(action === 'approve' ? 'تم اعتماد كميات الفاتورة.' : 'تم تسجيل العملية.');
  try {
    await afterDecision(invoice, action);
  } catch {
    showList();
    message('تم الحفظ. حدّث قائمة الفواتير لإظهار الحالة الجديدة.', true);
  }
});
decision.addEventListener('click', (event) => {
  if (event.target.matches('[data-cancel]') && !submitting) dialog.close();
});
dialog.addEventListener('cancel', (event) => {
  if (submitting) event.preventDefault();
});

$('audit-list').addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  try {
    if (button.dataset.open) {
      if (current?.id === button.dataset.open) showList();
      else await openInvoice(button.dataset.open);
      message('');
    } else if (button.dataset.status) {
      filters.elements.state.value = button.dataset.status;

      await loadList();
    } else if (button.dataset.days || button.id === 'audit-clear') {
      if (button.dataset.days) setDatePreset(Number(button.dataset.days));
      else {
        filters.reset();
        filters.elements.state.value = '';
      }
      markPreset(button.dataset.days);

      await loadList();
    }
  } catch (error) {
    failure(error);
  }
});

detail.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  try {
    if (button.hasAttribute('data-back')) {
      showList();
      list.querySelectorAll('[data-open]')[position]?.focus();
    } else if (button.hasAttribute('data-next-invoice')) {
      await openInvoice(nextId);
      message('');
    } else if (button.dataset.detach) {
      const group = deliveries(current).find(
        (group) => group.lines[0].delivery === button.dataset.detach,
      );
      if (
        !group ||
        !confirm(
          `فصل تسليم ${group.days} (${number.format(totals(group).rolls)} توب) عن الفاتورة ${current.number}؟ سيعود للتدقيق منفصلًا وتبقى كمياته مسجّلة كمبيعات.`,
        )
      )
        return;
      const id = current.id;
      button.disabled = true;
      try {
        await rpc('detach_delivery', {
          p_invoice: id,
          p_delivery: button.dataset.detach,
          p_token: current.token,
        });
      } finally {
        button.disabled = false;
      }
      await openInvoice(id, false);
      await loadList(false, true);
      message('تم فكّ الضمّ. يمكنك حذف المجموعة المنفصلة من سجل المبيعات إذا أردت إلغاء البيع.');
    } else if (button.dataset.photo) {
      openImageViewer(button.dataset.photo);
    } else if (button.dataset.decision) {
      openDecision(button.dataset.decision);
    }
  } catch (error) {
    failure(error);
  }
});

filters.addEventListener('submit', async (event) => {
  event.preventDefault();

  try {
    await loadList();
    message('');
  } catch (error) {
    failure(error);
  }
});
const initialState = new URLSearchParams(location.search).get('state');
if (['pending', 'correction'].includes(initialState)) filters.elements.state.value = initialState;
try {
  await loadList();
} catch (error) {
  failure(error);
}
