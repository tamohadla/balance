import { invoiceQuery, saleLabel, orderLink } from './sale-reference.js';
import { sortInventoryRows } from './inventory/model.js';
import { openImageViewer } from './image-viewer.js';
import { canAccessPage, canManagePage, allowed } from './permissions.js';
import { supabase } from './supabaseClient.js';
import { requireAccess } from './auth-guard.js';
import { escapeHtml as esc, materialLabel, unitLabel, getThumbnailImageUrl } from './shared.js';
import { allRows, changeEntry, entryError, quantities } from './stock-entries.js';
import { bindOriginalPicker } from './stock-entry/original-picker.js';
const $ = (id) => document.getElementById(id),
  type = document.body.dataset.moveType,
  { member } = await requireAccess(),
  admin = canManagePage(member, type === 'sale' ? 'sales-review.html' : 'purchases-review.html'),
  canEdit = admin && allowed(member, 'action_invoice_edit'),
  canDelete = admin && allowed(member, 'action_invoice_delete'),
  canReturn = canManagePage(member, (type === 'sale' ? 'sales' : 'purchases') + '.html?return=1'),
  financeAccess = type === 'sale' && canAccessPage(member, 'finance-invoices.html');
let groups = [],
  moves = [],
  lineIndex = new Map(),
  source = 'all',
  page = 0,
  active = null,
  editing = null,
  busy = false,
  editItems = [];
const size = 20,
  fmt = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 3 }),
  stamp = (s) =>
    s
      ? new Date(s).toLocaleString('ar-EG', {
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
      .join(' · ') + `<br>${fmt(t.rolls)} ثوب`
  );
};
function message(s, error = false) {
  $('msg').textContent = s;
  $('msg').classList.toggle('error', error);
}
function filtered() {
  const q = (type === 'sale' ? invoiceQuery($('search').value) : $('search').value)
      .trim()
      .toLowerCase(),
    from = $('from').value,
    to = $('to').value;
  return groups.filter((g) => {
    const date = new Date(g.created_at),
      day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    return (
      (!$('invoiceKind').value || Boolean(g.is_return) === ($('invoiceKind').value === 'return')) &&
      !g.deleted_at &&
      linesOf(g.id).length &&
      (source === 'all' || g.source === source || (source === 'excel' && g.source === 'import')) &&
      ($('dateBasis').value === 'movement'
        ? g.sale_document?.day
          ? (!from || g.sale_document.day >= from) && (!to || g.sale_document.day <= to)
          : linesOf(g.id).some((l) => (!from || l.move_date >= from) && (!to || l.move_date <= to))
        : (!from || day >= from) && (!to || day <= to)) &&
      (!q ||
        `${saleLabel(g)} ${g.id} ${g.party_name || ''} ${g.note || ''} ${g.source_file_name || ''} ${g.created_by_name || ''} ${linesOf(
          g.id,
        )
          .map((l) => `${materialLabel(l.items)} ${l.items?.color_code || ''} ${l.note || ''}`)
          .join(' ')}`
          .toLowerCase()
          .includes(q))
    );
  });
}
function render() {
  const list = filtered();
  page = Math.min(page, Math.max(0, Math.ceil(list.length / size) - 1));
  const ids = new Set(list.map((g) => g.id)),
    visibleMoves = moves.filter((m) => ids.has(m.entry_group_id));
  $('reviewStats').innerHTML =
    `<div><span class="helper">المجموعات المطابقة</span><strong>${list.length}</strong></div><div><span class="helper">البنود</span><strong>${visibleMoves.length}</strong></div><div><span class="helper">إجمالي الأثواب</span><strong>${fmt(quantities(visibleMoves, type).rolls)}</strong></div>`;
  $('resultCount').textContent = `${list.length} مجموعة`;
  $('groups').innerHTML = list.length
    ? list
        .slice(page * size, (page + 1) * size)
        .map(
          (g) =>
            `<article class="group-card"><div>${g.sale_document ? '<strong>' + esc(saleLabel(g)) + '</strong><div>تاريخ الفاتورة ' + esc(g.sale_document.day) + '</div>' : g.is_return ? '<strong class="pill return-badge">' + returnLabel + ' #' + g.id.slice(0, 8) + '</strong> ' : ''}<span class="pill">${sources[g.source]}</span><h3>${esc(g.note || g.source_file_name || `مجموعة ${g.id.slice(0, 8).toUpperCase()}`)}</h3><div class="group-meta">${type === 'purchase' ? 'المورد' : 'الزبون'}: ${esc(g.party_name || 'غير محدد')}<br>${type === 'sale' ? 'تاريخ الإدخال ' : ''}${esc(stamp(g.created_at))}<br>أدخلها: ${esc(g.created_by_name || 'غير مسجل — بيانات قديمة')}</div></div><div class="group-totals"><strong>${linesOf(g.id).length} بند</strong><br>${totals(linesOf(g.id))}</div><button data-open="${g.id}" class="secondary">عرض التفاصيل ←</button></article>`,
        )
        .join('')
    : '<div class="empty-state">لا توجد مجموعات مطابقة.<br>جرّب تغيير البحث أو الفلاتر.</div>';
  $('pageInfo').textContent = `${page + 1} / ${Math.max(1, Math.ceil(list.length / size))}`;
  $('previous').disabled = page === 0;
  $('next').disabled = (page + 1) * size >= list.length;
}
async function load() {
  $('btnReload').disabled = true;
  try {
    const [g, m] = await Promise.all([
      allRows(() =>
        supabase
          .from('stock_entry_groups')
          .select(
            type === 'sale'
              ? '*,sale_document' +
                  (canAccessPage(member, 'orders.html')
                    ? ',customer_orders!sales_group_id(id)'
                    : '')
              : '*',
          )
          .eq('type', type)
          .is('deleted_at', null)
          .order('created_at', { ascending: false })
          .order('id'),
      ),
      allRows(() =>
        supabase
          .from('stock_moves')
          .select(
            'id,entry_group_id,item_id,move_date,note,qty_main_in,qty_main_out,qty_rolls_in,qty_rolls_out,items(id,main_category,sub_category,item_name,color_code,color_name,unit_type,image_path)',
          )
          .eq('type', type)
          .order('id'),
      ),
    ]);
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
$('invoiceKind').onchange = () => {
  page = 0;
  render();
};
function showGroup(id) {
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
  $('groupLines').innerHTML =
    `<div class="lines-table"><table><thead><tr><th>المادة واللون</th><th>تاريخ الحركة</th><th>الكمية</th><th>الأثواب</th><th>ملاحظة</th>${canEdit || canDelete ? '<th>الإجراءات</th>' : ''}</tr></thead><tbody>${lines.map((l) => `<tr><td>${l.items?.image_path ? `<button type="button" class="review-photo" data-photo="${esc(getThumbnailImageUrl(l.items.image_path))}"><img src="${esc(getThumbnailImageUrl(l.items.image_path))}" width="56" height="56" loading="lazy" alt="صورة المادة"></button>` : ''}${esc(materialLabel(l.items))}<div class="helper">${esc(l.items?.color_code || '')} · ${esc(l.items?.color_name || '')}</div></td><td>${esc(l.move_date || '—')}</td><td>${fmt(type === 'purchase' ? l.qty_main_in : l.qty_main_out)} ${esc(unitLabel(l.items?.unit_type))}</td><td>${fmt(type === 'purchase' ? l.qty_rolls_in : l.qty_rolls_out)}</td><td>${esc(l.note || '—')}</td>${canEdit || canDelete ? `<td>${canEdit ? `<button class="secondary" data-edit="${l.id}">تعديل</button>` : ''}${canDelete ? `<button class="danger" data-delete="${l.id}">حذف</button>` : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div><p class="group-totals">إجمالي المجموعة: ${totals(lines)}</p>`;
  $('editGroup').hidden = !canEdit;
  $('deleteGroup').hidden = !canDelete || active.sale_document?.locked;
  if (active.sale_document?.locked) {
    $('dialogMeta').append(' · معتمدة ماليًا، تصحيح الكميات بمرتجع مرتبط');
    $('groupLines')
      .querySelectorAll('[data-edit],[data-delete]')
      .forEach((b) => (b.hidden = true));
  }
  if (!$('groupDialog').open) $('groupDialog').showModal();
}
async function mutate(action, line, values, target) {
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
$('groups').onclick = (e) => {
  const b = e.target.closest('[data-open]');
  if (b) {
    $('dialogMsg').textContent = '';
    showGroup(b.dataset.open);
  }
};
$('closeGroup').onclick = () => $('groupDialog').close();
$('cancelEdit').onclick = () => $('editDialog').close();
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

$('editPartySearch').oninput = () => {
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
      button.onclick = () => showEditedParty(party);
      $('editPartyResults').append(button);
    }
  }, 220);
};

const cashParty = $('editCashParty');
if (cashParty) cashParty.onclick = () => showEditedParty({ name: 'زبون نقدي', cash: true });

$('editGroup').onclick = () => {
  if (!canEdit || !active || busy) return;
  showEditedParty({ id: active.party_id, name: active.party_name, cash: active.cash_customer });
  $('editGroupNote').value = active.note || '';
  $('editGroupMsg').textContent = '';
  $('editGroupDialog').showModal();
};
$('cancelGroupEdit').onclick = () => $('editGroupDialog').close();
$('editGroupForm').onsubmit = (e) => {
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
};
for (const id of ['groupDialog', 'editDialog', 'editGroupDialog'])
  $(id).addEventListener('cancel', (e) => {
    if (busy) e.preventDefault();
  });
$('deleteGroup').onclick = () => {
  if (
    confirm(
      `حذف المجموعة كاملة (${linesOf(active.id).length} بند)؟ سيُعاد حساب المخزون ولا يمكن التراجع من هذه الصفحة.`,
    )
  )
    mutate('delete_group', null, null, $('dialogMsg'));
};
$('groupLines').onclick = (e) => {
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
};
$('editForm').onsubmit = (e) => {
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
};
for (const id of ['search', 'from', 'to', 'dateBasis'])
  $(id).addEventListener('input', () => {
    page = 0;
    render();
  });
$('sourceFilters').onclick = (e) => {
  const b = e.target.closest('[data-source]');
  if (b) {
    source = b.dataset.source;
    page = 0;
    document
      .querySelectorAll('[data-source]')
      .forEach((n) => n.setAttribute('aria-pressed', String(n === b)));
    render();
  }
};
$('previous').onclick = () => {
  page--;
  render();
};
$('next').onclick = () => {
  page++;
  render();
};
$('btnReload').onclick = () => load();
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
  button.onclick = () => {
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
    render();
  };
$('resetReview').onclick = () => {
  for (const id of ['search', 'from', 'to']) $(id).value = '';
  $('dateBasis').value = type === 'sale' ? 'movement' : 'entry';
  source = 'all';
  $('invoiceKind').value = '';
  page = 0;
  document
    .querySelectorAll('[data-source]')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.source === 'all')));
  render();
};
$('printGroup').onclick = () => {
  if (!active) return;
  document.body.append($('groupDialog'));
  document.body.classList.add('printing-entry');
  window.print();
};
window.addEventListener('afterprint', () => document.body.classList.remove('printing-entry'));
