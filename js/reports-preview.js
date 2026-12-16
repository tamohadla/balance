import { formatDateTime, formatNumber, formatTime } from './core/format.js';
import { openReportPreview } from './report-print-preview.js';
import { renderReportCards, renderReportCardDetail } from './report-cards.js';
import { invoiceQuery, saleLabel, saleLink } from './sale-reference.js';
import { requireAccess } from './auth-guard.js';
import { allowed, canAccessPage } from './permissions.js';
import { compareMain, compareSub, loadGroupOrder } from './group-order.js';
// Group lists follow the order set on the item groups page.
await loadGroupOrder();
let partyLabels = new Map();
import { supabase } from './supabase-client.js';
import { escapeHtml as esc, materialLabel } from './core/text-utils.js';
import { thumbnailPath } from './image-variants.js';
import { REPORT_BATCH_SIZE, visibleReportRows, nextReportRows } from './report-visible.js';
import { aggregateReportLines } from './report-aggregates.js';
import { renderReportAggregates } from './report-aggregate-view.js';
import { sortReportInvoiceLines } from './report-line-order.js';
import {
  REPORT_PARTY_UNASSIGNED,
  reportPartyName,
  reportPartyValue,
  isReportDetailOpen,
} from './report-controls.js';
const unitLabel = (unit) => (unit === 'kg' ? 'كغ' : unit === 'm' ? 'متر' : '');
const getThumbnailImageUrl = (path) =>
  path
    ? supabase.storage.from('item-images').getPublicUrl(thumbnailPath(path)).data?.publicUrl || ''
    : '';

const $ = (id) => document.getElementById(id);
const type = document.body.dataset.reportType;
const { member } = await requireAccess();
const reviewPage = type === 'sale' ? 'sales-review.html' : 'purchases-review.html';
const canOpenReview = canAccessPage(member, reviewPage);
const canOpenSale = type === 'sale' && canOpenReview;
const compact = Boolean($('compactSummary'));
const canExport = allowed(member, 'action_export');
let compactReady = false;
let summaryKind = 'net';
let summaryTotals;
const fmt = (n) => formatNumber(n);
const z2 = (n) => String(n).padStart(2, '0');
const localDay = (d) => d.getFullYear() + '-' + z2(d.getMonth() + 1) + '-' + z2(d.getDate());
const safe = (s) => esc(String(s ?? ''));
const sources = {
  manual: 'إدخال يدوي',
  excel: 'Excel',
  import: 'استيراد متقدم',
  legacy: 'بيانات قديمة',
};
let reportReady = false,
  reportVersion = 0,
  reportOptions = null,
  reportTimer;
let groups = [],
  moves = [],
  groupIndex = new Map(),
  orderIndex = new Map(),
  mode = 'groups';
let visibleCount = REPORT_BATCH_SIZE,
  filteredGroups = [],
  filteredMoves = [],
  displayRows = [],
  filteredGroupMoves = new Map();
const expanded = new Set();
const layoutQuery = matchMedia('(max-width: 767px)');
const layoutStorageKey = 'balance:reports-result-layout';
let layoutPreference;
try {
  layoutPreference = localStorage.getItem(layoutStorageKey);
} catch {
  // Reports still work when storage is unavailable.
}
const resultLayout = () =>
  ['cards', 'table'].includes(layoutPreference)
    ? layoutPreference
    : layoutQuery.matches
      ? 'cards'
      : 'table';
let allDetailsOpen = false;

function resetReportView() {
  visibleCount = REPORT_BATCH_SIZE;
  allDetailsOpen = false;
  expanded.clear();
}

const defaultTitle = type === 'sale' ? 'مجموعة مبيعات' : 'مجموعة مشتريات';

function status(message = '', error = false) {
  $('loadStatus').textContent = message;
  $('loadStatus').classList.toggle('error', error);
}
function dateStamp(s) {
  if (!s) return 'غير مسجل';
  const d = new Date(s);
  return Number.isFinite(d.valueOf())
    ? formatDateTime(d, { dateStyle: 'short', timeStyle: 'short' })
    : 'غير مسجل';
}
function getMain(m) {
  return type === 'sale' ? Number(m.qty_main_out || 0) : Number(m.qty_main_in || 0);
}
function getRolls(m) {
  return type === 'sale' ? Number(m.qty_rolls_out || 0) : Number(m.qty_rolls_in || 0);
}
function itemName(m) {
  return m.items ? materialLabel(m.items) : 'مادة غير متاحة';
}
function title(g) {
  if (!g) return defaultTitle;
  const label = g.is_return
    ? (type === 'sale' ? 'مرتجع مبيعات' : 'مرتجع مشتريات') + ' #' + g.id.slice(0, 8) + ' · '
    : '';
  return (
    (g.sale_document?.number ? g.sale_document.number + ' · ' : label) +
    (g.party_name ||
      g.note ||
      g.source_file_name ||
      defaultTitle + ' #' + g.id.slice(0, 8).toUpperCase())
  );
}
function unit(m) {
  return m.items?.unit_type || 'other';
}
function totals(lines) {
  const u = new Map();
  let rolls = 0;
  for (const m of lines) {
    const k = unit(m);
    u.set(k, (u.get(k) || 0) + getMain(m));
    rolls += getRolls(m);
  }
  return { u, rolls };
}
function unitText(t) {
  return [...t.u].map(([u, n]) => fmt(n) + ' ' + (unitLabel(u) || 'وحدة')).join(' / ') || '0';
}
function showThumb(m) {
  const u = m.items?.image_path ? getThumbnailImageUrl(m.items.image_path) : '';
  return u
    ? '<img class="item-thumb" alt="" loading="lazy" src="' + safe(u) + '">'
    : '<div class="item-fallback">▦</div>';
}
function itemCell(m) {
  return (
    '<div class="item-inline">' +
    showThumb(m) +
    '<div class="item-copy"><span class="primary">' +
    safe(itemName(m)) +
    '</span><span class="muted">' +
    safe(m.items?.color_code || '') +
    ' · ' +
    safe(m.items?.color_name || '') +
    '</span></div></div>'
  );
}
function rollDisplay(lines) {
  return fmt(totals(lines).rolls);
}
function quantityDisplay(lines) {
  return safe(unitText(totals(lines)));
}
function setDisclosure(buttonId, panelId, open) {
  $(panelId).hidden = !open;
  $(buttonId).setAttribute('aria-expanded', String(open));
}

function markPeriod(value) {
  for (const button of $('periods').querySelectorAll('[data-period]'))
    button.setAttribute('aria-pressed', String(button.dataset.period === value));
}

function setPeriod(value) {
  const now = new Date(),
    a = new Date(now),
    b = new Date(now);
  if (value === 'today') {
    a.setDate(now.getDate());
  } else if (value === 'yesterday') {
    a.setDate(a.getDate() - 1);
    b.setDate(b.getDate() - 1);
  } else if (value === 'month') {
    a.setDate(1);
  } else if (value === 'last-month') {
    a.setDate(1);
    a.setMonth(a.getMonth() - 1);
    b.setDate(0);
  } else if (['7', '10', '30', '90'].includes(value)) {
    a.setDate(a.getDate() - Number(value) + 1);
  } else if (value === 'custom') {
    markPeriod(value);
    $('fromDate').focus();
    return;
  }
  $('fromDate').value = localDay(a);
  $('toDate').value = localDay(b);
  markPeriod(value);
  if (compact) setDisclosure('customPeriod', 'customDates', false);
  resetReportView();
  if (reportReady) load();
}
async function allRows(build) {
  const out = [];
  for (let from = 0; from < 1000000; from += 500) {
    const { data, error } = await build().range(from, from + 499);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 500) return out;
  }
  throw new Error('عدد الحركات تجاوز الحد الآمن للتحميل.');
}
async function load() {
  clearTimeout(reportTimer);
  const version = ++reportVersion;
  if (compact) invalidateCompactReport();
  $('refresh').disabled = true;
  status('تحميل بيانات ' + (type === 'sale' ? 'المبيعات' : 'المشتريات') + '…');
  try {
    const p_filters = {
      kind: type,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      from: $('fromDate').value,
      to: $('toDate').value,
      date_basis: $('dateBasis').value,
      main: $('mainCategory').value,
      sub: $('subCategory').value,
      employee: $('employee').value,
      party: $('partyFilter').value,
      source: $('source').value,
      invoice_kind: $('invoiceKind').value,
      search: (type === 'sale' ? invoiceQuery($('search').value) : $('search').value).trim(),
    };
    if (
      compact &&
      (!validDay(p_filters.from) || !validDay(p_filters.to) || p_filters.from > p_filters.to)
    ) {
      status(
        p_filters.from && p_filters.to && p_filters.from > p_filters.to
          ? 'تاريخ البداية بعد تاريخ النهاية؛ عدّل الفترة.'
          : 'حدّد تاريخ البداية والنهاية.',
        true,
      );
      $('reportResult').innerHTML = '<div class="empty-state">عدّل الفترة لعرض التقرير.</div>';
      return;
    }
    if (!reportOptions) {
      const { data, error } = await supabase.rpc('archive_report_options', { p_kind: type });
      if (error) throw error;
      reportOptions = data;
    }
    if (version !== reportVersion) return;
    const m = await allRows(() =>
      supabase
        .rpc('archive_report_moves', { p_filters })
        .order('move_date', { ascending: false })
        .order('id'),
    );
    if (version !== reportVersion) return;
    const g = [...new Map(m.map((line) => [line.entry_group_id, line.group_data])).values()];
    groups = g;
    moves = m;
    groupIndex = new Map(groups.map((x) => [x.id, x]));
    orderIndex = new Map();
    for (const m of moves) {
      if (!m.entry_group_id || !groupIndex.has(m.entry_group_id)) continue;
      if (!orderIndex.has(m.entry_group_id)) orderIndex.set(m.entry_group_id, []);
      orderIndex.get(m.entry_group_id).push(m);
    }
    fillOptions();
    resetReportView();
    compactReady = true;
    render();
    status('آخر تحديث: ' + formatTime(new Date(), { hour: '2-digit', minute: '2-digit' }));
  } catch (e) {
    if (version !== reportVersion) return;
    if (compact) invalidateCompactReport();
    status('تعذر قراءة البيانات: ' + (e.message || String(e)), true);
    $('reportResult').innerHTML =
      '<div class="empty-state"><strong>تعذّر تحميل التقرير</strong>تحقق من الاتصال وصلاحية حسابك ثم أعد المحاولة.</div>';
    $('stats').replaceChildren();
  } finally {
    if (version === reportVersion) $('refresh').disabled = false;
  }
}
function fillOptions() {
  const main = $('mainCategory').value,
    sub = $('subCategory').value,
    emp = $('employee').value,
    selectedParty = $('partyFilter').value;
  const categories = [
    ...new Set(reportOptions.categories.map((m) => m.main_category).filter(Boolean)),
  ].sort(compareMain);
  $('mainCategory').innerHTML =
    '<option value="">كل المجموعات</option>' +
    categories.map((x) => '<option value="' + safe(x) + '">' + safe(x) + '</option>').join('');
  $('mainCategory').value = categories.includes(main) ? main : '';
  fillSubs(sub);
  const staff = [
    ...new Set(reportOptions.staff.map((g) => g.created_by_name).filter(Boolean)),
  ].sort((a, b) => a.localeCompare(b, 'ar'));
  $('employee').innerHTML =
    '<option value="">جميع الموظفين</option>' +
    staff.map((x) => '<option value="' + safe(x) + '">' + safe(x) + '</option>').join('');
  $('employee').value = staff.includes(emp) ? emp : '';
  const usedGroups = reportOptions.parties;
  const parties = [
    ...new Map(
      usedGroups
        .filter(reportPartyName)
        .map((group) => [reportPartyValue(group), reportPartyName(group)]),
    ).entries(),
  ].sort((a, b) => a[1].localeCompare(b[1], 'ar') || a[0].localeCompare(b[0]));
  const counts = new Map();
  for (const [, name] of parties) counts.set(name, (counts.get(name) || 0) + 1);
  partyLabels = new Map(
    parties.map(([key, name], i) => [
      key,
      counts.get(name) > 1 ? name + ' (' + (i + 1) + ')' : name,
    ]),
  );
  const partyValues = [...partyLabels.keys()];
  const partyNames = [...partyLabels.values()];
  const missingLabel = type === 'sale' ? 'بدون عميل (فواتير قديمة)' : 'بدون مورد (فواتير قديمة)';
  const everyLabel = type === 'sale' ? 'جميع العملاء' : 'جميع الموردين';
  const hasMissingParty = usedGroups.some((g) => !reportPartyName(g));
  $('partyFilter').innerHTML =
    '<option value="">' +
    everyLabel +
    '</option>' +
    partyNames
      .map((name, i) => '<option value="' + safe(partyValues[i]) + '">' + safe(name) + '</option>')
      .join('') +
    (hasMissingParty
      ? '<option value="' + REPORT_PARTY_UNASSIGNED + '">' + missingLabel + '</option>'
      : '');
  $('partyFilter').value =
    selectedParty === REPORT_PARTY_UNASSIGNED
      ? hasMissingParty
        ? selectedParty
        : ''
      : partyValues.includes(selectedParty)
        ? selectedParty
        : '';
}
function fillSubs(wanted = '') {
  const cat = $('mainCategory').value;
  const subs = [
    ...new Set(
      reportOptions.categories
        .filter((m) => !cat || m.main_category === cat)
        .map((m) => m.sub_category)
        .filter(Boolean),
    ),
  ].sort((a, b) => compareSub(a, b, cat || undefined));
  $('subCategory').innerHTML =
    '<option value="">كل الفروع</option>' +
    subs.map((x) => '<option value="' + safe(x) + '">' + safe(x) + '</option>').join('');
  $('subCategory').value = subs.includes(wanted) ? wanted : '';
}
function within(d, from, to) {
  return !!d && (!from || d >= from) && (!to || d <= to);
}
function applyFilters() {
  const from = $('fromDate').value,
    to = $('toDate').value;
  const basis = $('dateBasis').value;
  const query = (type === 'sale' ? invoiceQuery($('search').value) : $('search').value)
    .trim()
    .toLocaleLowerCase();
  const cat = $('mainCategory').value,
    sub = $('subCategory').value,
    employee = $('employee').value,
    party = $('partyFilter').value,
    source = $('source').value;
  if (from && to && from > to) {
    status('تاريخ البداية بعد تاريخ النهاية؛ عدّل الفترة.', true);
    return false;
  }
  filteredMoves = moves.filter((m) => {
    const g = groupIndex.get(m.entry_group_id);
    if (
      !g ||
      ($('invoiceKind').value && Boolean(g.is_return) !== ($('invoiceKind').value === 'return'))
    )
      return false;
    if (source && g.source !== source) return false;
    if (employee && g.created_by_name !== employee) return false;
    if (party && reportPartyValue(g) !== party) return false;
    if (cat && m.items?.main_category !== cat) return false;
    if (sub && m.items?.sub_category !== sub) return false;
    const date =
      basis === 'entry' ? localDay(new Date(g.created_at)) : g.sale_document?.day || m.move_date;
    if (!within(date, from, to)) return false;
    if (!query) return true;
    const hay = [
      itemName(m),
      m.items?.color_code,
      m.items?.color_name,
      m.items?.main_category,
      m.items?.sub_category,
      m.note,
      g.note,
      saleLabel(g),
      g.party_name,
      g.source_file_name,
      g.created_by_name,
      g.id,
    ]
      .join(' ')
      .toLocaleLowerCase();
    return hay.includes(query);
  });
  filteredGroupMoves = new Map();
  for (const move of filteredMoves) {
    if (!filteredGroupMoves.has(move.entry_group_id)) {
      filteredGroupMoves.set(move.entry_group_id, []);
    }
    filteredGroupMoves.get(move.entry_group_id).push(move);
  }
  filteredGroups = [...new Set(filteredMoves.map((m) => m.entry_group_id))]
    .map((id) => groupIndex.get(id))
    .filter(Boolean);
  return true;
}
function renderCompactTotals() {
  const selected = summaryTotals?.[summaryKind];
  $('compactSummary').classList.toggle('show-returns', summaryKind === 'returns');
  $('summaryRolls').textContent = selected ? fmt(selected.rolls) : '—';
  $('summaryKg').textContent = selected ? fmt(selected.u.get('kg')) : '—';
  $('summaryMetres').textContent = selected ? fmt(selected.u.get('m')) : '—';
}

function invalidateCompactReport() {
  compactReady = false;
  summaryTotals = null;
  renderCompactTotals();
  $('summaryGroups').textContent = '—';
  $('summaryLines').textContent = '—';
  $('stats').replaceChildren();
  $('reportResult').replaceChildren();
  $('resultCount').textContent = '';
  $('visibleCount').textContent = '';
  $('toggleAllDetails').disabled = true;
  for (const id of ['showMore', 'showAll', 'showLess']) $(id).hidden = true;
  $('print').disabled = true;
  $('downloadCsv').disabled = true;
}

function renderStats() {
  const summary = {
    net: totals(filteredMoves),
    ordinary: totals(filteredMoves.filter((m) => !groupIndex.get(m.entry_group_id).is_return)),
    returns: totals(filteredMoves.filter((m) => groupIndex.get(m.entry_group_id).is_return)),
  };
  if (compact) {
    summaryTotals = summary;
    $('summaryGroups').textContent = fmt(filteredGroups.length);
    $('summaryLines').textContent = fmt(filteredMoves.length);
    renderCompactTotals();
  }
  const stat = [
    ['المجموعات', fmt(filteredGroups.length), ''],
    ['بنود الحركة', fmt(filteredMoves.length), ''],
    ...[
      ['الإجمالي قبل المرتجعات', summary.ordinary],
      ['المرتجعات', summary.returns],
      ['الصافي', summary.net],
    ].map(([label, amount]) => [label, unitText(amount) + ' · ' + fmt(amount.rolls), 'توب']),
  ];
  $('stats').innerHTML = stat
    .map(
      ([name, val, unit]) =>
        '<article class="stat"><small>' +
        name +
        '</small><strong>' +
        val +
        ' <span class="unit">' +
        unit +
        '</span></strong></article>',
    )
    .join('');
}
function buildItems() {
  const map = new Map();
  for (const m of filteredMoves) {
    const k = m.item_id || m.id;
    let r = map.get(k);
    if (!r) {
      r = { key: k, m, lines: [], last: '' };
      map.set(k, r);
    }
    r.lines.push(m);
    if (m.move_date > r.last) r.last = m.move_date;
  }
  return [...map.values()];
}
function sorted(arr, getInfo) {
  const sort = $('sort').value;
  return arr.sort((a, b) => {
    const x = getInfo(a),
      y = getInfo(b);
    if (sort === 'rolls') return y.rolls - x.rolls || y.date.localeCompare(x.date);
    if (sort === 'qty') return y.quantity - x.quantity || y.date.localeCompare(x.date);
    if (sort === 'name') return x.name.localeCompare(y.name, 'ar');
    return y.date.localeCompare(x.date) || x.name.localeCompare(y.name, 'ar');
  });
}
function buildRows() {
  if (mode === 'groups') {
    displayRows = sorted(filteredGroups.slice(), (g) => {
      const lines = filteredGroupMoves.get(g.id) || [];
      return {
        date:
          $('dateBasis').value === 'entry'
            ? g.created_at || ''
            : g.sale_document?.day ||
              lines.reduce((z, m) => (m.move_date > z ? m.move_date : z), ''),
        quantity: lines.reduce((z, m) => z + getMain(m), 0),
        rolls: lines.reduce((z, m) => z + getRolls(m), 0),
        name: title(g),
      };
    });
  } else if (mode === 'items') {
    displayRows = sorted(buildItems(), (r) => ({
      date: r.last,
      quantity: r.lines.reduce((z, m) => z + getMain(m), 0),
      rolls: r.lines.reduce((z, m) => z + getRolls(m), 0),
      name: itemName(r.m),
    }));
  } else {
    const byParty = mode === 'parties';
    const entryDates = $('dateBasis').value === 'entry';
    displayRows = sorted(
      aggregateReportLines(filteredMoves, (m) => {
        const group = groupIndex.get(m.entry_group_id);
        const party = partyLabels.get(reportPartyValue(group)) || reportPartyName(group);
        const main = m.items?.main_category || 'غير محددة';
        const sub = m.items?.sub_category || 'غير محددة';
        return {
          key: byParty ? reportPartyValue(group) : JSON.stringify([main, sub]),
          name: byParty ? party || (type === 'sale' ? 'بدون عميل' : 'بدون مورد') : sub,
          subtitle: byParty ? '' : main,
          quantity: getMain(m),
          rolls: getRolls(m),
          unit: unit(m),
          isReturn: Boolean(group.is_return),
          date: entryDates ? group.created_at : group.sale_document?.day || m.move_date,
          groupId: group.id,
          itemId: m.item_id,
        };
      }),
      (r) => ({ date: r.last, quantity: r.quantity, rolls: r.rolls, name: r.name }),
    );
  }
}
function groupDetail(lines) {
  return (
    '<table class="mini-table"><thead><tr><th>الصنف واللون</th><th>تاريخ الحركة</th><th>الكمية</th><th>الأتواب</th><th>ملاحظة</th></tr></thead><tbody>' +
    sortReportInvoiceLines(lines)
      .map(
        (m) =>
          '<tr><td>' +
          itemCell(m) +
          '</td><td>' +
          safe(m.move_date || '—') +
          '</td><td>' +
          fmt(getMain(m)) +
          ' ' +
          safe(unitLabel(unit(m)) || 'وحدة') +
          '</td><td>' +
          fmt(getRolls(m)) +
          '</td><td>' +
          safe(m.note || '—') +
          '</td></tr>',
      )
      .join('') +
    '</tbody></table>'
  );
}
const itemReportLines = (lines) =>
  lines.slice().sort((a, b) => b.move_date.localeCompare(a.move_date));

function itemDetail(lines) {
  return (
    '<table class="mini-table"><thead><tr><th>تاريخ الحركة</th><th>المجموعة / المرجع</th><th>الموظف</th><th>الكمية</th><th>الأتواب</th></tr></thead><tbody>' +
    itemReportLines(lines)
      .map((m) => {
        const g = groupIndex.get(m.entry_group_id);
        return (
          '<tr><td>' +
          safe(m.move_date) +
          '</td><td>' +
          safe(title(g)) +
          '</td><td>' +
          safe(g?.created_by_name || 'غير مسجل') +
          '</td><td>' +
          fmt(getMain(m)) +
          ' ' +
          safe(unitLabel(unit(m)) || 'وحدة') +
          '</td><td>' +
          fmt(getRolls(m)) +
          '</td></tr>'
        );
      })
      .join('') +
    '</tbody></table>'
  );
}
function groupReportDate(g, lines) {
  const dates = [...new Set(lines.map((x) => x.move_date))].sort();
  return $('dateBasis').value === 'entry'
    ? dateStamp(g.created_at)
    : g.sale_document?.day ||
        (dates.length === 1 ? dates[0] : dates[0] + ' ← ' + dates[dates.length - 1]) ||
        '—';
}

function groupSource(g) {
  if (!g.is_return) return sources[g.source] || g.source || '—';
  return type === 'sale' ? 'مرتجع مبيعات' : 'مرتجع مشتريات';
}

function renderGroups(rows) {
  return (
    '<div class="report-table-wrap"><table class="report-table"><thead><tr><th>المجموعة / المرجع</th><th>تاريخ العملية</th><th>الموظف</th><th>المصدر</th><th class="num">الأصناف</th><th class="num">الكميات</th><th class="num">الأتواب</th><th></th></tr></thead><tbody>' +
    rows
      .map((g) => {
        const lines = filteredGroupMoves.get(g.id) || [];
        const key = 'g' + g.id;
        const open = isReportDetailOpen(key, allDetailsOpen, expanded);
        return (
          '<tr><td><span class="primary">' +
          safe(title(g)) +
          '</span><span class="muted">' +
          (saleLink(g, canOpenSale, safe) || '#' + safe(g.id.slice(0, 8).toUpperCase())) +
          '</span></td><td class="slim">' +
          safe(groupReportDate(g, lines)) +
          '</td><td>' +
          safe(g.created_by_name || 'غير مسجل') +
          '</td><td><span class="source-pill">' +
          safe(groupSource(g)) +
          '</span></td><td class="num">' +
          fmt(lines.length) +
          '</td><td class="num">' +
          quantityDisplay(lines) +
          '</td><td class="num">' +
          rollDisplay(lines) +
          '</td><td><button type="button" class="detail-btn" data-expand="' +
          safe(key) +
          '" aria-expanded="' +
          open +
          '">' +
          (open ? 'إخفاء' : 'التفاصيل') +
          '</button></td></tr>' +
          (open
            ? '<tr class="report-detail-row"><td colspan="8">' + groupDetail(lines) + '</td></tr>'
            : '')
        );
      })
      .join('') +
    '</tbody></table></div>'
  );
}
function renderItems(rows) {
  return (
    '<div class="report-table-wrap"><table class="report-table"><thead><tr><th>المادة واللون</th><th>المجموعة</th><th>آخر حركة</th><th class="num">الحركات</th><th class="num">الكمية</th><th class="num">الأتواب</th><th></th></tr></thead><tbody>' +
    rows
      .map((r) => {
        const m = r.m,
          key = 'i' + r.key,
          open = isReportDetailOpen(key, allDetailsOpen, expanded);
        return (
          '<tr><td>' +
          itemCell(m) +
          '</td><td>' +
          safe(m.items?.main_category || '—') +
          '<span class="muted">' +
          safe(m.items?.sub_category || '') +
          '</span></td><td>' +
          safe(r.last || '—') +
          '</td><td class="num">' +
          fmt(r.lines.length) +
          '</td><td class="num">' +
          quantityDisplay(r.lines) +
          '</td><td class="num">' +
          rollDisplay(r.lines) +
          '</td><td><button type="button" class="detail-btn" data-expand="' +
          safe(key) +
          '" aria-expanded="' +
          open +
          '">' +
          (open ? 'إخفاء' : 'التفاصيل') +
          '</button></td></tr>' +
          (open
            ? '<tr class="report-detail-row"><td colspan="7">' + itemDetail(r.lines) + '</td></tr>'
            : '')
        );
      })
      .join('') +
    '</tbody></table></div>'
  );
}
function render() {
  if ((compact && !compactReady) || !applyFilters()) return;
  renderStats();
  buildRows();
  if (compact) {
    $('print').disabled = !canExport || !displayRows.length;
    $('downloadCsv').disabled = !canExport || !displayRows.length;
  }
  paintResults();
}

function renderTable(rows) {
  if (mode === 'groups') return renderGroups(rows);
  if (mode === 'items') return renderItems(rows);
  return renderReportAggregates(rows, {
    mode,
    type,
    expanded,
    allDetailsOpen,
    groupIndex,
    isReportDetailOpen,
    fmt,
    safe,
    title,
    dateStamp,
    itemCell,
    itemName,
    quantityDisplay,
    rollDisplay,
    unitText,
  });
}

const cardView = () => ({
  mode,
  type,
  groupIndex,
  filteredGroupMoves,
  reviewPage,
  canOpenReview,
  canOpenSale,
  fmt,
  safe,
  title,
  dateStamp,
  itemName,
  unitLabel,
  unit,
  totals,
  getMain,
  getRolls,
  getThumbnailImageUrl,
  groupReportDate,
  groupSource,
  itemReportLines,
  isOpen: (key) => isReportDetailOpen(key, allDetailsOpen, expanded),
});

function paintResults() {
  if (compact && !compactReady) return;
  const count = visibleReportRows(visibleCount, displayRows.length);
  const rows = displayRows.slice(0, count);
  const cards = compact && resultLayout() === 'cards';
  if (compact) markResultLayout(cards ? 'cards' : 'table');
  $('reportResult').innerHTML = displayRows.length
    ? cards
      ? renderReportCards(rows, cardView())
      : renderTable(rows)
    : '<div class="empty-state"><strong>لا توجد حركات مطابقة</strong>يمكنك تغيير الفترة أو إزالة بعض الفلاتر.</div>';
  const bulkButton = $('toggleAllDetails');
  bulkButton.textContent = allDetailsOpen ? 'إغلاق كل التفاصيل' : 'فتح كل التفاصيل';
  bulkButton.setAttribute('aria-pressed', String(allDetailsOpen));
  bulkButton.disabled = count === 0;
  const canExpand = count < displayRows.length;
  $('showMore').hidden = !canExpand;
  $('showAll').hidden = !canExpand;
  $('showLess').hidden = count <= REPORT_BATCH_SIZE;
  $('visibleCount').textContent = 'عرض ' + fmt(count) + ' من ' + fmt(displayRows.length);
  $('resultCount').textContent =
    fmt(displayRows.length) +
    ' ' +
    {
      groups: 'مجموعة',
      items: 'صنف',
      parties: type === 'sale' ? 'عميل' : 'مورد',
      subcategories: 'مجموعة فرعية',
    }[mode] +
    ' · ' +
    fmt(filteredMoves.length) +
    ' بند';
}
function csvEscape(value) {
  let t = String(value ?? '');
  // Prevent spreadsheet formula injection from notes or material names.
  if (/^[=+@\-\t\r]/.test(t)) t = "'" + t;
  return '"' + t.replaceAll('"', '""') + '"';
}
function downloadCsv() {
  if (!displayRows.length) return;
  let data;
  if (mode === 'groups') {
    data = [
      [
        'رقم المجموعة',
        'المرجع',
        'تاريخ الإدخال',
        'الموظف',
        'المصدر',
        'تاريخ الحركة',
        'الصنف',
        'كود اللون',
        'اسم اللون',
        'الوحدة',
        'الكمية',
        'الأتواب',
        'ملاحظة البند',
      ],
    ];
    for (const g of displayRows)
      for (const m of sortReportInvoiceLines(filteredGroupMoves.get(g.id) || [])) {
        data.push([
          g.id,
          title(g),
          g.created_at,
          g.created_by_name || '',
          sources[g.source] || g.source,
          m.move_date,
          itemName(m),
          m.items?.color_code,
          m.items?.color_name,
          unitLabel(unit(m)),
          getMain(m),
          getRolls(m),
          m.note || '',
        ]);
      }
  } else if (mode === 'items') {
    data = [
      [
        'الصنف',
        'كود اللون',
        'اسم اللون',
        'المجموعة الرئيسية',
        'المجموعة الفرعية',
        'الوحدة',
        'إجمالي الكمية',
        'إجمالي الأتواب',
        'عدد الحركات',
        'آخر حركة',
      ],
    ];
    for (const r of displayRows)
      data.push([
        itemName(r.m),
        r.m.items?.color_code,
        r.m.items?.color_name,
        r.m.items?.main_category,
        r.m.items?.sub_category,
        unitLabel(unit(r.m)),
        r.lines.reduce((x, m) => x + getMain(m), 0),
        r.lines.reduce((x, m) => x + getRolls(m), 0),
        r.lines.length,
        r.last,
      ]);
  } else {
    const byParty = mode === 'parties';
    data = [
      [
        byParty ? (type === 'sale' ? 'العميل' : 'المورد') : 'المجموعة الفرعية',
        'المجموعة الرئيسية',
        'عدد الفواتير',
        'عدد الأصناف',
        'الإجمالي قبل المرتجعات',
        'المرتجعات',
        'الصافي',
        'صافي الأتواب',
        'آخر حركة',
      ],
    ];
    for (const r of displayRows)
      data.push([
        r.name,
        r.subtitle,
        r.invoiceCount,
        r.itemCount,
        unitText({ u: r.normal }),
        unitText({ u: r.returns }),
        unitText({ u: r.net }),
        r.rolls,
        r.last,
      ]);
  }
  const blob = new Blob(['\uFEFF' + data.map((r) => r.map(csvEscape).join(',')).join('\r\n')], {
    type: 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download =
    (type === 'sale' ? 'sales' : 'purchases') + '-report-' + localDay(new Date()) + '.csv';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function scheduleReportLoad() {
  clearTimeout(reportTimer);
  if (compact) {
    ++reportVersion;
    invalidateCompactReport();
    status('جارٍ تحديث التقرير…');
  }
  reportTimer = setTimeout(load, 250);
}
function bind() {
  $('refresh').addEventListener('click', load);
  $('print').addEventListener('click', () => {
    if (!compact) return window.print();
    if (!canExport || !compactReady || !displayRows.length) return;
    openReportPreview({
      title: document.querySelector('.print-title').textContent,
      period: [$('fromDate').value, $('toDate').value].join(' — '),
      basis: $('dateBasis').selectedOptions[0].textContent,
      mode: $('reportMode').selectedOptions[0].textContent,
      stats: $('stats'),
      table: renderTable(displayRows),
    });
  });
  $('downloadCsv').addEventListener('click', () => {
    if (!compact || (canExport && compactReady)) downloadCsv();
  });
  if (compact) bindCompactControls();
  $('toggleAllDetails').addEventListener('click', () => {
    allDetailsOpen = !allDetailsOpen;
    expanded.clear();
    paintResults();
  });
  $('showMore').addEventListener('click', () => {
    visibleCount = nextReportRows(visibleCount, displayRows.length);
    paintResults();
  });
  $('showAll').addEventListener('click', () => {
    visibleCount = displayRows.length;
    paintResults();
  });
  $('showLess').addEventListener('click', () => {
    visibleCount = REPORT_BATCH_SIZE;
    paintResults();
    $('reportResult').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('periods').addEventListener('click', (e) => {
    const b = e.target.closest('[data-period]');
    if (b) setPeriod(b.dataset.period);
  });
  $('applyDate').addEventListener('click', () => {
    markPeriod('custom');
    resetReportView();
    load();
  });
  $('reportResult').addEventListener(
    'error',
    (event) => {
      if (!event.target.matches?.('.report-card-photo img')) return;
      const placeholder = document.createElement('span');
      placeholder.className = 'report-photo-placeholder';
      placeholder.textContent = 'بدون صورة';
      event.target.replaceWith(placeholder);
    },
    true,
  );
  $('reportResult').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-expand]');
    if (!button) return;
    const key = button.dataset.expand;
    expanded.has(key) ? expanded.delete(key) : expanded.add(key);
    if (!button.hasAttribute('data-card-index')) {
      paintResults();
      return;
    }
    const open = isReportDetailOpen(key, allDetailsOpen, expanded);
    const detail = $(button.getAttribute('aria-controls'));
    button.setAttribute('aria-expanded', String(open));
    detail.hidden = !open;
    detail.innerHTML = open
      ? renderReportCardDetail(displayRows[Number(button.dataset.cardIndex)], cardView())
      : '';
  });
  document.querySelectorAll('[data-mode]').forEach((b) =>
    b.addEventListener('click', () => {
      mode = b.dataset.mode;
      resetReportView();
      document
        .querySelectorAll('[data-mode]')
        .forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      render();
    }),
  );
  for (const id of [
    'search',
    'subCategory',
    'employee',
    'partyFilter',
    'source',
    'invoiceKind',
    'dateBasis',
    'sort',
  ])
    $(id).addEventListener(id === 'search' ? 'input' : 'change', () => {
      resetReportView();
      scheduleReportLoad();
    });
  $('mainCategory').addEventListener('change', () => {
    if (reportOptions) fillSubs();
    resetReportView();
    scheduleReportLoad();
  });
  for (const id of ['fromDate', 'toDate'])
    $(id).addEventListener('change', () => {
      markPeriod('custom');
      resetReportView();
      scheduleReportLoad();
    });
}

function markResultLayout(layout) {
  for (const button of $('resultLayout').querySelectorAll('button'))
    button.setAttribute('aria-pressed', String(button.dataset.layout === layout));
}

function bindCompactControls() {
  $('compactExports').hidden = !canExport;
  markResultLayout(resultLayout());
  $('resultLayout').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-layout]');
    if (!button || button.dataset.layout === resultLayout()) return;
    layoutPreference = button.dataset.layout;
    try {
      localStorage.setItem(layoutStorageKey, layoutPreference);
    } catch {
      // Keep the selection for this visit.
    }
    paintResults();
  });
  layoutQuery.addEventListener('change', () => paintResults());
  window.addEventListener('beforeprint', () => {
    if (canExport && compactReady && resultLayout() === 'cards' && displayRows.length) {
      const printResult = $('printReportResult');
      printResult.innerHTML = renderTable(
        displayRows.slice(0, visibleReportRows(visibleCount, displayRows.length)),
      );
      document.body.classList.add('printing-report-table');
    }
  });
  window.addEventListener('afterprint', () => {
    $('printReportResult').replaceChildren();
    document.body.classList.remove('printing-report-table');
  });
  $('customPeriod').addEventListener('click', () => {
    const open = $('customDates').hidden;
    setDisclosure('customPeriod', 'customDates', open);
    if (open) $('fromDate').focus();
  });
  $('advancedReportToggle').addEventListener('click', () =>
    setDisclosure(
      'advancedReportToggle',
      'advancedReportFilters',
      $('advancedReportFilters').hidden,
    ),
  );
  const advancedFields = ['partyFilter', 'employee', 'invoiceKind', 'source', 'dateBasis'];
  const updateAdvancedStatus = () => {
    $('advancedReportStatus').hidden = !advancedFields.some((id) =>
      id === 'dateBasis' ? $(id).value !== 'movement' : Boolean($(id).value),
    );
  };
  for (const id of advancedFields) $(id).addEventListener('change', updateAdvancedStatus);
  $('clearReportFilters').addEventListener('click', () => {
    for (const id of ['search', 'mainCategory', 'subCategory', ...advancedFields]) $(id).value = '';
    $('dateBasis').value = 'movement';
    if (reportOptions) fillSubs();
    updateAdvancedStatus();
    resetReportView();
    load();
  });
  $('reportMode').addEventListener('change', () => {
    mode = $('reportMode').value;
    resetReportView();
    render();
  });
  $('summaryKinds').addEventListener('click', (event) => {
    const button = event.target.closest('[data-summary]');
    if (!button) return;
    summaryKind = button.dataset.summary;
    for (const option of $('summaryKinds').querySelectorAll('button'))
      option.setAttribute('aria-pressed', String(option === button));
    renderCompactTotals();
  });
}

// supabase-client.js checks the shared access guard before this module runs.
// session-ui renders the shared header and manages sign-out and session changes.
bind();
setPeriod(compact ? '7' : '30');
const dashboardPeriod = new URLSearchParams(location.search);
function validDay(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? '') || day.startsWith('0000')) return false;
  const date = new Date(day + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}
const fromDay = dashboardPeriod.get('from');
const toDay = dashboardPeriod.get('to');
if (validDay(fromDay) && validDay(toDay) && fromDay <= toDay) {
  $('fromDate').value = fromDay;
  $('toDate').value = toDay;
  $('dateBasis').value = 'movement';
  markPeriod('custom');
  if (compact) setDisclosure('customPeriod', 'customDates', true);
}
reportReady = true;
await load();
