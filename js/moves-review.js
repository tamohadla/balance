import { formatDateTime, formatNumber } from './core/format.js';
import { invoiceQuery, saleLabel, orderLink } from './sale-reference.js';
import { sortInventoryRows } from './inventory/model.js';
import { openImageViewer } from './image-viewer.js';
import { canAccessPage, canManagePage, allowed } from './permissions.js';
import { supabase } from './supabase-client.js';
import { requireAccess } from './auth-guard.js';
import { escapeHtml as esc, materialLabel, unitLabel, getThumbnailImageUrl } from './shared.js';
import { downloadBlob } from './ui/image-export.js';
import { allRows, changeEntry, entryError, quantities } from './stock-entries.js';
import { bindOriginalPicker } from './stock-entry/original-picker.js';
import { loadGroupOrder } from './group-order.js';
import { whatsappNumber } from './stock-entry/whatsapp.js';
// Group lists follow the order set on the item groups page.
await loadGroupOrder();
const $ = (id) => document.getElementById(id),
  type = document.body.dataset.moveType,
  { member } = await requireAccess(),
  admin = canManagePage(member, type === 'sale' ? 'sales-review.html' : 'purchases-review.html'),
  canEdit = admin && allowed(member, 'action_invoice_edit'),
  canDelete = admin && allowed(member, 'action_invoice_delete'),
  canReturn = canManagePage(member, (type === 'sale' ? 'sales' : 'purchases') + '.html?return=1'),
  financeAccess = type === 'sale' && canAccessPage(member, 'finance-invoices.html');
let filterTimer;
let requestVersion = 0,
  serverSummary = {},
  groups = [],
  moves = [],
  lineIndex = new Map(),
  source = 'all',
  page = 0,
  active = null,
  activePhone = '',
  sharedPdf = null,
  editing = null,
  busy = false,
  editItems = [];
const size = 20,
  fmt = (n) => formatNumber(n),
  stamp = (s) =>
    s
      ? formatDateTime(s, {
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      : 'غير مسجل';
const sources = {
  manual: 'إدخال يدوي',
  excel: 'استيراد Excel',
  import: 'استيراد متقدم',
  legacy: 'بيانات قديمة',
};
const linesOf = (id) => lineIndex.get(id) || [];
const totals = (lines) => {
  const t = quantities(lines, type);
  return (
    Object.entries(t.units)
      .map(([u, n]) => `${fmt(n)} ${esc(unitLabel(u))}`)
      .join(' · ') + `<br>${fmt(t.rolls)} توب`
  );
};
function message(s, error = false) {
  $('msg').textContent = s;
  $('msg').classList.toggle('error', error);
}
function render() {
  const list = groups;
  page = Math.min(page, Math.max(0, Math.ceil((serverSummary.groups || 0) / size) - 1));
  $('reviewStats').innerHTML =
    `<div><span class="helper">المجموعات المطابقة</span><strong>${serverSummary.groups || 0}</strong></div><div><span class="helper">البنود</span><strong>${serverSummary.lines || 0}</strong></div><div><span class="helper">الأتواب</span><strong>${fmt(serverSummary.rolls || 0)}</strong></div><div><span class="helper">كغ / متر</span><strong>${fmt(serverSummary.kg || 0)} / ${fmt(serverSummary.metres || 0)}</strong></div>`;
  $('resultCount').textContent = `${serverSummary.groups || 0} مجموعة`;
  $('groups').innerHTML = list.length
    ? list
        .map(
          (g) =>
            `<article class="group-card"><div>${g.sale_document ? '<strong>' + esc(saleLabel(g)) + '</strong><div>تاريخ الفاتورة ' + esc(g.sale_document.day) + '</div>' : g.is_return ? '<strong class="pill return-badge">' + returnLabel + ' #' + g.id.slice(0, 8) + '</strong> ' : ''}<span class="pill">${sources[g.source]}</span><h3>${esc(g.note || g.source_file_name || `مجموعة ${g.id.slice(0, 8).toUpperCase()}`)}</h3><div class="group-meta">${type === 'purchase' ? 'المورد' : 'العميل'}: ${esc(g.party_name || 'غير محدد')}<br>${type === 'sale' ? 'تاريخ الإدخال ' : ''}${esc(stamp(g.created_at))}<br>أدخلها: ${esc(g.created_by_name || 'غير مسجل — بيانات قديمة')}</div></div><div class="group-totals"><strong>${linesOf(g.id).length} بند</strong><br>${totals(linesOf(g.id))}</div><button data-open="${g.id}" class="secondary">عرض التفاصيل ←</button></article>`,
        )
        .join('')
    : '<div class="empty-state">لا توجد مجموعات مطابقة.<br>جرّب تغيير البحث أو الفلاتر.</div>';
  $('pageInfo').textContent =
    `${page + 1} / ${Math.max(1, Math.ceil((serverSummary.groups || 0) / size))}`;
  $('previous').disabled = page === 0;
  $('next').disabled = (page + 1) * size >= (serverSummary.groups || 0);
}
async function load() {
  $('btnReload').disabled = true;
  try {
    const version = ++requestVersion;
    const { data, error } = await supabase.rpc('archive_stock_list', {
      p_filters: {
        kind: type,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        scope: $('archiveScope').value,
        search: type === 'sale' ? invoiceQuery($('search').value).trim() : $('search').value.trim(),
        from: $('from').value,
        to: $('to').value,
        date_basis: $('dateBasis').value,
        source,
        invoice_kind: $('invoiceKind').value,
      },
      p_offset: page * size,
    });
    if (error) throw error;
    if (version !== requestVersion) return false;
    const g = data.groups,
      m = data.moves;
    serverSummary = data.summary;
    groups = g;
    moves = m;
    lineIndex = new Map();
    for (const line of m) {
      if (!lineIndex.has(line.entry_group_id)) lineIndex.set(line.entry_group_id, []);
      lineIndex.get(line.entry_group_id).push(line);
    }
    render();
    return true;
  } catch (e) {
    message(entryError(e), true);
    return false;
  } finally {
    $('btnReload').disabled = false;
  }
}
const returnLabel = type === 'sale' ? 'مرتجع مبيعات' : 'مرتجع مشتريات';
const clearOriginalSearch = bindOriginalPicker(
  $('originalPicker'),
  type,
  () => active && { id: active.party_id, cash: active.cash_customer },
  (id) => mutate('edit_group', null, { original_group_id: id }, $('dialogMsg')),
);
$('invoiceKind').addEventListener('change', () => {
  page = 0;
  load();
});
async function showGroup(id) {
  if (!groups.some((g) => g.id === id)) {
    const { data, error } = await supabase.rpc('archive_stock_list', {
      p_filters: {
        kind: type,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        scope: 'all',
        id,
      },
      p_offset: 0,
    });
    if (error) {
      message(entryError(error), true);
      return;
    }
    groups.push(...data.groups);
    for (const line of data.moves) {
      if (!lineIndex.has(line.entry_group_id)) lineIndex.set(line.entry_group_id, []);
      lineIndex.get(line.entry_group_id).push(line);
    }
  }
  active = groups.find((g) => g.id === id);
  if (!active || !linesOf(id).length) {
    $('groupDialog').close();
    return;
  }
  clearOriginalSearch();
  $('originalPicker').hidden = !canEdit || !active.is_return || Boolean(active.original_group_id);
  $('originalLink').hidden = !active.original_group_id;
  $('originalLink').href = '?group=' + encodeURIComponent(active.original_group_id || '');
  const financeShortcut = $('financeShortcut');
  if (financeShortcut && financeAccess) {
    financeShortcut.href =
      'finance-invoices.html?invoice=' + encodeURIComponent(active.sale_document?.invoice_id || id);
    financeShortcut.hidden = false;
  }
  $('newReturn').hidden = !canReturn || active.is_return;
  $('newReturn').href =
    (type === 'sale' ? 'sales' : 'purchases') +
    '.html?return=1&original=' +
    encodeURIComponent(active.sale_document?.invoice_id || id);
  const groupLines = linesOf(id);
  const lines =
    type === 'sale'
      ? sortInventoryRows(
          groupLines.map((line) => ({ ...line.items, line })),
          'default',
        ).map(({ line }) => line)
      : groupLines;
  loadPartyPhone(active);
  $('dialogTitle').textContent =
    active.party_name ||
    active.note ||
    active.source_file_name ||
    `مجموعة ${id.slice(0, 8).toUpperCase()}`;
  $('dialogMeta').textContent =
    `${active.is_return ? returnLabel + ' #' + id.slice(0, 8) + ' · ' : ''}${sources[active.source]} · ${stamp(active.created_at)} · أدخلها: ${active.created_by_name || 'غير مسجل'}${active.updated_by_name ? ' · آخر تحديث: ' + active.updated_by_name + '، ' + stamp(active.updated_at) : ''}`;
  if (active.sale_document) {
    $('dialogMeta').prepend(
      saleLabel(active) + ' · تاريخ الفاتورة ' + active.sale_document.day + ' · تاريخ الإدخال ',
    );
    const order = active.customer_orders?.[0] || active.customer_orders;
    if (order?.id) $('dialogMeta').append(' · ', orderLink(order.id));
    $('originalLink').textContent = 'فتح البيع الأصلي ' + (active.sale_document.original || '');
  }
  $('dialogPrintMeta').textContent = printMeta(active, lines);
  $('groupLines').innerHTML =
    `<div class="lines-table"><table><thead><tr><th>المادة واللون</th><th>تاريخ الحركة</th><th>الكمية</th><th>الأتواب</th><th>ملاحظة</th>${canEdit || canDelete ? '<th data-screen-only>الإجراءات</th>' : ''}</tr></thead><tbody>${lines.map((l) => `<tr><td>${l.items?.image_path ? `<button type="button" class="review-photo" data-photo="${esc(getThumbnailImageUrl(l.items.image_path))}"><img src="${esc(getThumbnailImageUrl(l.items.image_path))}" width="56" height="56" loading="lazy" alt="صورة المادة"></button>` : ''}${esc(materialLabel(l.items))}<div class="helper">${esc(l.items?.color_code || '')} · ${esc(l.items?.color_name || '')}</div></td><td>${esc(l.move_date || '—')}</td><td>${fmt(type === 'purchase' ? l.qty_main_in : l.qty_main_out)} ${esc(unitLabel(l.items?.unit_type))}</td><td>${fmt(type === 'purchase' ? l.qty_rolls_in : l.qty_rolls_out)}</td><td>${esc(l.note || '—')}</td>${canEdit || canDelete ? `<td data-screen-only>${canEdit ? `<button class="secondary" data-edit="${l.id}">تعديل</button>` : ''}${canDelete ? `<button class="danger" data-delete="${l.id}">حذف</button>` : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div><p class="group-totals">إجمالي المجموعة: ${totals(lines)}</p>`;
  $('editGroup').hidden = !canEdit;
  $('deleteGroup').hidden = !canDelete || active.sale_document?.locked;
  if (active.is_archived) {
    $('editGroup').hidden = true;
    $('deleteGroup').hidden = true;
    $('originalPicker').hidden = true;
    $('dialogMeta').append(' · مؤرشفة — استعد المستند من إدارة الأرشيف قبل تعديله');
    $('groupLines')
      .querySelectorAll('[data-edit],[data-delete]')
      .forEach((b) => (b.hidden = true));
  }
  if (active.sale_document?.locked) {
    $('dialogMeta').append(' · معتمدة ماليًا، تصحيح الكميات بمرتجع مرتبط');
    $('groupLines')
      .querySelectorAll('[data-edit],[data-delete]')
      .forEach((b) => (b.hidden = true));
  }
  if (!$('groupDialog').open) $('groupDialog').showModal();
}
async function mutate(action, line, values, target) {
  if (active?.is_archived) {
    target.textContent = 'استعد المستند من الأرشيف أولًا.';
    return;
  }
  if (busy || (action.startsWith('delete_') ? !canDelete : !canEdit)) return;
  busy = true;
  target.textContent = 'جارٍ حفظ التغيير…';
  document
    .querySelectorAll('#groupDialog button,#editDialog button,#editGroupDialog button')
    .forEach((b) => (b.disabled = true));
  try {
    if (action === 'edit_group') {
      const { data, error } = await supabase
        .from('stock_entry_groups')
        .update({ ...values, revision: Number(active.revision) + 1 })
        .eq('id', active.id)
        .eq('revision', active.revision)
        .is('deleted_at', null)
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('ENTRY_CHANGED');
    } else {
      await changeEntry(active, action, line, values);
    }
    target.textContent = 'تم حفظ التغيير.';
    if (action === 'edit_group') $('dialogMsg').textContent = target.textContent;
    $('editGroupDialog').close();
    $('editDialog').close();
    if (await load()) showGroup(active.id);
    else $('groupDialog').close();
  } catch (e) {
    target.textContent = entryError(e);
  } finally {
    busy = false;
    document
      .querySelectorAll('#groupDialog button,#editDialog button,#editGroupDialog button')
      .forEach((b) => (b.disabled = false));
  }
}
$('groups').addEventListener('click', (e) => {
  const b = e.target.closest('[data-open]');
  if (b) {
    $('dialogMsg').textContent = '';
    showGroup(b.dataset.open);
  }
});
$('closeGroup').addEventListener('click', () => $('groupDialog').close());
$('cancelEdit').addEventListener('click', () => $('editDialog').close());
let editedParty;
let partySearchVersion = 0;
let partySearchTimer;

function showEditedParty(party) {
  editedParty = party;
  partySearchVersion++;
  $('editPartySearch').value = party.name || '';
  $('editPartyResults').replaceChildren();
  $('editPartyStatus').textContent = '';
}

$('editPartySearch').addEventListener('input', () => {
  if (busy) return;
  editedParty = undefined;
  const query = $('editPartySearch').value.trim();
  const version = ++partySearchVersion;
  clearTimeout(partySearchTimer);
  $('editPartyResults').replaceChildren();
  $('editPartyStatus').textContent = query ? 'جارٍ البحث…' : '';
  if (!query) return;
  partySearchTimer = setTimeout(async () => {
    const { data, error } = await supabase.rpc('search_stock_entry_parties', {
      p_type: type,
      p_search: query,
    });
    if (version !== partySearchVersion || !$('editGroupDialog').open || busy) return;
    $('editPartyStatus').textContent = error ? 'تعذر البحث.' : data?.length ? '' : 'لا توجد نتائج.';
    if (error) return;
    for (const party of data || []) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = [party.name, party.brand_name].filter(Boolean).join(' · ');
      button.addEventListener('click', () => showEditedParty(party));
      $('editPartyResults').append(button);
    }
  }, 220);
});

const cashParty = $('editCashParty');
if (cashParty)
  cashParty.addEventListener('click', () => showEditedParty({ name: 'عميل نقدي', cash: true }));

$('editGroup').addEventListener('click', () => {
  if (!canEdit || !active || busy) return;
  showEditedParty({ id: active.party_id, name: active.party_name, cash: active.cash_customer });
  $('editGroupNote').value = active.note || '';
  $('editGroupMsg').textContent = '';
  $('editGroupDialog').showModal();
});
$('cancelGroupEdit').addEventListener('click', () => $('editGroupDialog').close());
$('editGroupForm').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!canEdit || !active) return;
  const note = $('editGroupNote').value.trim() || null;
  if (!editedParty) {
    $('editGroupMsg').textContent = 'اختر الاسم من نتائج البحث.';
    return;
  }
  const partyId = editedParty.id ?? null;
  const cash = Boolean(editedParty.cash);
  const partyChanged =
    partyId !== (active.party_id ?? null) || cash !== Boolean(active.cash_customer);
  if (!partyChanged && note === (active.note || null)) {
    $('editGroupDialog').close();
    return;
  }
  mutate(
    'edit_group',
    null,
    { note, ...(partyChanged ? { party_id: partyId, cash_customer: cash } : {}) },
    $('editGroupMsg'),
  );
});
for (const id of ['groupDialog', 'editDialog', 'editGroupDialog'])
  $(id).addEventListener('cancel', (e) => {
    if (busy) e.preventDefault();
  });
$('deleteGroup').addEventListener('click', () => {
  if (
    confirm(
      `حذف المجموعة كاملة (${linesOf(active.id).length} بند)؟ سيُعاد حساب المخزون ولا يمكن التراجع من هذه الصفحة.`,
    )
  )
    mutate('delete_group', null, null, $('dialogMsg'));
});
$('groupLines').addEventListener('click', (e) => {
  const photo = e.target.closest('[data-photo]');
  if (photo) {
    openImageViewer(photo.dataset.photo);
    return;
  }
  const edit = e.target.closest('[data-edit]'),
    del = e.target.closest('[data-delete]');
  if (canDelete && del && confirm('حذف هذا البند من المجموعة والمخزون؟'))
    mutate('delete_line', del.dataset.delete, null, $('dialogMsg'));
  if (canEdit && edit) {
    editing = moves.find((l) => l.id === edit.dataset.edit);
    $('editItem').textContent =
      `${materialLabel(editing.items)} · ${editing.items?.color_code || ''}`;
    $('editDate').value = editing.move_date;
    $('editQty').value = Math.abs(type === 'purchase' ? editing.qty_main_in : editing.qty_main_out);
    $('editRolls').value = Math.abs(
      type === 'purchase' ? editing.qty_rolls_in : editing.qty_rolls_out,
    );
    $('editNote').value = editing.note || '';
    $('editMaterial').innerHTML = editItems
      .concat(editItems.some((i) => i.id === editing.item_id) ? [] : [editing.items])
      .filter(Boolean)
      .map(
        (i) =>
          `<option value="${i.id}">${esc(materialLabel(i))} · ${esc(i.color_code || '')} · ${esc(i.color_name || '')}</option>`,
      )
      .join('');
    $('editMaterial').value = editing.item_id;
    $('editMsg').textContent = '';
    $('editDialog').showModal();
  }
});
$('editForm').addEventListener('submit', (e) => {
  e.preventDefault();
  mutate(
    'edit_line',
    editing.id,
    {
      item_id: $('editMaterial').value,
      move_date: $('editDate').value,
      qty_main: Number($('editQty').value),
      qty_rolls: Number($('editRolls').value),
      note: $('editNote').value.trim() || null,
    },
    $('editMsg'),
  );
});
for (const id of ['search', 'from', 'to', 'dateBasis', 'archiveScope'])
  $(id).addEventListener('input', () => {
    page = 0;
    clearTimeout(filterTimer);
    filterTimer = setTimeout(load, 250);
  });
$('sourceFilters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-source]');
  if (b) {
    source = b.dataset.source;
    page = 0;
    document
      .querySelectorAll('[data-source]')
      .forEach((n) => n.setAttribute('aria-pressed', String(n === b)));
    load();
  }
});
$('previous').addEventListener('click', () => {
  page--;
  load();
});
$('next').addEventListener('click', () => {
  page++;
  load();
});
$('btnReload').addEventListener('click', () => load());
if (canEdit) {
  try {
    editItems = await allRows(() =>
      supabase
        .from('items')
        .select('id,main_category,sub_category,item_name,color_code,color_name')
        .eq('is_active', true)
        .order('id'),
    );
  } catch (e) {
    message(entryError(e), true);
  }
}
const initialParams = new URL(location.href).searchParams;
for (const key of ['from', 'to']) {
  const value = initialParams.get(key);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value || '')) $(key).value = value;
}
message('جارٍ تحميل سجل المجموعات…');
if (await load()) {
  message('');
  const id = new URL(location.href).searchParams.get('group');
  if (id) showGroup(id);
}

function localDay(date) {
  return (
    date.getFullYear() +
    '-' +
    String(date.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(date.getDate()).padStart(2, '0')
  );
}
for (const button of document.querySelectorAll('[data-period]'))
  button.addEventListener('click', () => {
    const now = new Date(),
      start = new Date(now);
    if (button.dataset.period === 'yesterday') {
      start.setDate(start.getDate() - 1);
      now.setDate(now.getDate() - 1);
    }
    if (button.dataset.period === 'month') start.setDate(1);
    $('from').value = localDay(start);
    $('to').value = localDay(now);
    page = 0;
    load();
  });
$('resetReview').addEventListener('click', () => {
  for (const id of ['search', 'from', 'to']) $(id).value = '';
  $('dateBasis').value = type === 'sale' ? 'movement' : 'entry';
  source = 'all';
  $('invoiceKind').value = '';
  page = 0;
  document
    .querySelectorAll('[data-source]')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.source === 'all')));
  load();
});
// The paper copy names the document and its date only; who entered it and when
// stays on screen.
function printMeta(group, lines) {
  if (type !== 'sale') return $('dialogMeta').textContent;
  const date =
    group.sale_document?.day ||
    lines
      .map((l) => l.move_date)
      .filter(Boolean)
      .sort()[0];
  return [
    saleLabel(group) || sources[group.source],
    date && 'تاريخ الفاتورة \u2066' + date + '\u2069',
  ]
    .filter(Boolean)
    .join(' · ');
}

function fileName(group) {
  return (
    [group.sale_document?.number, group.party_name, group.sale_document?.day]
      .filter(Boolean)
      .map((part) =>
        String(part)
          .replace(/[<>:"/\\|?*]/g, '-')
          .trim(),
      )
      .join(' - ') || 'مستند'
  );
}

// The page margin is zeroed only while printing this dialog, so the browser has
// no room for its own header and footer (the page address and title).
const pageMargin = document.createElement('style');
pageMargin.media = 'print';
pageMargin.textContent = '@page { margin: 0; }';

$('printGroup').addEventListener('click', () => {
  if (!active) return;
  document.body.append($('groupDialog'));
  document.body.classList.add('printing-entry');
  document.head.append(pageMargin);
  window.print();
});
window.addEventListener('afterprint', () => {
  document.body.classList.remove('printing-entry');
  pageMargin.remove();
});

/** The dialog as printed, for drawing onto PDF pages. */
function printedCopy() {
  const sheet = document.createElement('div');
  for (const part of [
    $('groupDialog').querySelector('header'),
    $('dialogPrintMeta'),
    $('groupLines'),
  ]) {
    sheet.append(part.cloneNode(true));
  }
  sheet
    .querySelectorAll('[data-screen-only], button:not(.review-photo)')
    .forEach((node) => node.remove());
  sheet.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  sheet.querySelectorAll('[hidden]').forEach((node) => node.removeAttribute('hidden'));
  return sheet;
}

// The WhatsApp button appears only for a customer with a mobile number on file.
async function loadPartyPhone(group) {
  const button = $('shareGroup');
  activePhone = '';
  sharedPdf = null;
  if (!button) return;
  button.hidden = true;
  button.textContent = 'إرسال PDF واتساب';
  if (type !== 'sale' || !group.party_id || group.cash_customer) return;
  const { data } = await supabase
    .from('business_contacts')
    .select('phone')
    .eq('id', group.party_id)
    .maybeSingle();
  const phone = whatsappNumber(data?.phone);
  if (group !== active || !phone) return;
  activePhone = phone;
  button.hidden = false;
}

async function sharePdf(pdf) {
  const file = new File([pdf.blob], `${pdf.filename}.pdf`, { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: pdf.filename });
    return;
  }
  // No file sharing on this device (most desktops): save the PDF and open the
  // customer's chat so it can be attached there.
  downloadBlob(pdf.blob, file.name);
  window.open(`https://wa.me/${pdf.phone}`, '_blank', 'noopener');
}

$('shareGroup')?.addEventListener('click', async () => {
  if (!active || !activePhone) return;
  const button = $('shareGroup');
  button.disabled = true;
  try {
    if (!sharedPdf || sharedPdf.group !== active) {
      $('dialogMsg').textContent = 'جارٍ تجهيز ملف PDF…';
      const group = active;
      const filename = fileName(group);
      const { exportInvoicePdf } = await import('./finance-invoice-pdf.js');
      const blob = await exportInvoicePdf(printedCopy(), filename, {
        table: '.lines-table',
        totals: '.group-totals',
        page: 'entry-dialog finance-pdf-page',
      });
      if (group !== active) return;
      sharedPdf = { group, blob, filename, phone: activePhone };
    }
    $('dialogMsg').textContent = '';
    await sharePdf(sharedPdf);
  } catch (error) {
    if (error?.name === 'AbortError') return;
    if (error?.name === 'NotAllowedError' && sharedPdf) {
      // Safari allows sharing only straight after a tap; the file is ready now.
      button.textContent = 'الملف جاهز، اضغط للإرسال';
      return;
    }
    $('dialogMsg').textContent = 'تعذّر تجهيز ملف PDF. حاول مرة أخرى.';
  } finally {
    button.disabled = false;
  }
});
