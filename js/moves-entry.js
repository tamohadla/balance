import { formatNumber } from './core/format.js';
import { createStockEntryDraft } from './stock-entry/draft.js';
import { canManagePage, explicitPages } from './permissions.js';
import { supabase } from './supabase-client.js';
import { requireAccess } from './auth-guard.js';
import {
  escapeHtml as esc,
  materialLabel,
  unitLabel,
  getThumbnailImageUrl,
  todayISO,
} from './shared.js';
import { allRows, saveEntry, entryError, quantities } from './stock-entries.js';
import { initMovesBulkImport } from './moves-bulk-import.js';
import { bindOriginalPicker } from './stock-entry/original-picker.js';
const params = new URLSearchParams(location.search);
const isReturn = params.get('return') === '1';
const originalId = isReturn ? params.get('original') : null;
let remaining = null;
const $ = (id) => document.getElementById(id),
  type = document.body.dataset.moveType,
  review = type === 'sale' ? 'sales-review.html' : 'purchases-review.html';
const access = await requireAccess(),
  admin = canManagePage(access.member, location.pathname.split('/').pop() + location.search);
const canBulkImport =
  admin &&
  (!explicitPages(access.member) ||
    canManagePage(
      access.member,
      type === 'sale' ? 'sales-import-review.html' : 'purchases-import-review.html',
    ));
if (!canBulkImport) document.querySelector('.import-panel').hidden = true;
let pendingOrderId = null;
const returnScope = isReturn ? ':return:' + (originalId || 'direct') : '';
if (isReturn) {
  const heading = type === 'sale' ? 'إدخال مرتجع مبيعات' : 'إدخال مرتجع مشتريات';
  document.title = heading + ' | BALANCE';
  document.querySelector('h1').textContent = heading;
  document.querySelector('.stock-heading p').textContent =
    'أدخل الكمية وعدد الأتواب المرتجعة بالموجب.';
  document.querySelector('.import-panel').hidden = true;
  document.querySelectorAll('.stock-tabs a').forEach((a) => {
    if (a.search) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}
const draftKey = `stock-entry-draft:${access.user.id}:${type}${returnScope}`;
let items = [],
  busy = false,
  pending = null,
  prefill = null;
const pendingKey = `stock-entry-pending:${access.user.id}:${type}${returnScope}`,
  prefillKey = 'sales_prefill_from_order';
const fmt = (n) => formatNumber(n);
function message(text, error = false) {
  $('msg').className = 'stock-message';
  $('msg').textContent = text;
  $('msg').classList.toggle('error', error);
}

const draft = createStockEntryDraft({
  $,
  storage: localStorage,
  key: draftKey,
  getState: () => ({ busy, pending, admin, prefill, party: entryParty }),
  restoreParty: (party) => {
    if (!originalId && party) showEntryParty(party);
  },
  document,
  eventTarget: window,
  todayISO,
  clearPrefill,
  setPrefill: (value) => {
    prefill = value;
  },
  prefillKey,
  addRow,
  lock,
});
const persistDraft = () => draft.persist();

function summary() {
  const lines = [...$('rows').children].map((row) => ({
    qty_main: Number(row.querySelector('.qtyMain').value),
    qty_rolls: Number(row.querySelector('.qtyRolls').value),
    unit_type: items.find((i) => i.id === row.dataset.item)?.unit_type,
  }));
  const t = quantities(lines, type);
  $('entrySummary').innerHTML =
    `<div class="summary-line"><span>عدد البنود</span><strong>${lines.length}</strong></div>${Object.entries(
      t.units,
    )
      .map(
        ([u, n]) =>
          `<div class="summary-line"><span>${esc(unitLabel(u))}</span><strong>${fmt(n)}</strong></div>`,
      )
      .join(
        '',
      )}<div class="summary-line"><span>إجمالي الأتواب</span><strong>${fmt(t.rolls)}</strong></div>`;
  persistDraft();
}
function addRow(line = {}) {
  const row = document.createElement('div');
  row.className = 'entry-row';
  row.innerHTML = `<div class="entry-row-top"><div class="entry-image">صورة المادة</div><div class="entry-row-main"><span class="row-number">اختر المادة واللون</span><div class="item-picker"><input class="itemSearch" aria-label="بحث واختيار المادة" placeholder="ابحث عن مادة أو لون…" autocomplete="off" required role="combobox" aria-autocomplete="list" aria-expanded="false"><div class="item-results" role="listbox" hidden></div></div><p class="selected-item helper"></p><button type="button" class="text-btn remove-row">حذف البند</button></div></div><div class="row-fields"><label>الكمية <span class="unit"></span><input class="qtyMain" type="number" inputmode="decimal" min="0.001" max="999999999" step="0.001" required></label><label>عدد الأتواب<input class="qtyRolls" type="number" inputmode="numeric" min="0" max="1000000" step="1" required></label><label>ملاحظة البند<input class="lineNote" maxlength="2000" placeholder="اختياري"></label></div>`;
  const input = row.querySelector('.itemSearch'),
    list = row.querySelector('.item-results');
  function close() {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
  }
  function choose(item) {
    row.dataset.item = item.id;
    row.querySelector('.selected-item').textContent =
      `${item.item_name} · ${item.color_code || ''} ${item.color_name || ''}`;
    input.value = `${materialLabel(item)} · ${item.color_code || ''} ${item.color_name || ''}`;
    input.setCustomValidity('');
    if (remaining?.has(item.id)) {
      const left = remaining.get(item.id);
      row.querySelector('.selected-item').textContent +=
        ' · المتاح للإرجاع: ' +
        fmt(left.qty_main) +
        ' ' +
        unitLabel(item.unit_type) +
        ' · ' +
        fmt(left.qty_rolls) +
        ' توب';
    }
    row.querySelector('.unit').textContent = unitLabel(item.unit_type);
    const img = row.querySelector('.entry-image');
    img.replaceChildren();
    const url = getThumbnailImageUrl(item.image_path);
    if (url) {
      const im = document.createElement('img');
      im.src = url;
      im.alt = item.item_name;
      im.className = 'entry-image';
      im.loading = 'lazy';
      img.append(im);
    } else img.textContent = 'لا توجد صورة';
    close();
    summary();
  }
  function open() {
    const q = input.value.trim().toLowerCase();
    const found = items
      .filter((i) => !remaining || Number(remaining.get(i.id)?.qty_main) > 0)
      .filter((i) =>
        `${materialLabel(i)} ${i.color_code} ${i.color_name}`.toLowerCase().includes(q),
      )
      .slice(0, 60);
    list.innerHTML = found.length
      ? found
          .map(
            (i) =>
              `<button type="button" role="option" data-id="${i.id}">${esc(materialLabel(i))}<small>${esc(i.color_code || '')} · ${esc(i.color_name || '')} · ${esc(unitLabel(i.unit_type))}</small></button>`,
          )
          .join('')
      : '<p class="helper">لا توجد مواد مطابقة</p>';
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }
  input.addEventListener('input', () => {
    delete row.dataset.item;
    row.querySelector('.selected-item').textContent = '';
    input.setCustomValidity('اختر المادة من نتائج البحث');
    row.querySelector('.unit').textContent = '';
    row.querySelector('.entry-image').textContent = 'صورة المادة';
    open();
    summary();
  });
  input.addEventListener('focus', () => {
    if (!row.dataset.item) open();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (list.hidden) open();
      list.querySelector('button')?.focus();
    }
  });
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    if (b) {
      choose(items.find((i) => i.id === b.dataset.id));
      row.querySelector('.qtyMain').focus();
    }
  });
  list.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      close();
      input.focus();
    }
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      (e.key === 'ArrowDown'
        ? e.target.nextElementSibling
        : e.target.previousElementSibling
      )?.focus();
    }
  });
  row.addEventListener('focusout', () =>
    setTimeout(() => {
      if (!row.contains(document.activeElement)) close();
    }, 0),
  );
  row.querySelector('.remove-row').addEventListener('click', () => {
    row.remove();
    if (!$('rows').children.length) addRow();
    summary();
  });
  row.addEventListener('input', summary);
  $('rows').append(row);
  if (line.item_id) {
    const item = items.find((i) => i.id === line.item_id);
    if (item) choose(item);
    else {
      input.value = 'مادة غير متاحة — اختر بديلًا';
      input.setCustomValidity('اختر مادة متاحة');
    }
  }
  if (!line.item_id && line.search) {
    input.value = line.search;
    input.setCustomValidity('اختر المادة من نتائج البحث');
  }
  row.querySelector('.qtyMain').value = line.qty_main ?? '';
  row.querySelector('.qtyRolls').value = line.qty_rolls ?? '';
  if (line.requested_rolls)
    row.querySelector('.qtyRolls').placeholder = `المطلوب: ${line.requested_rolls}`;
  row.querySelector('.lineNote').value = line.note || '';
  summary();
  return row;
}
function clearPrefill() {
  if (!prefill) return;
  try {
    const stored = JSON.parse(localStorage.getItem(prefillKey) || 'null');
    if (stored?.order_id === prefill.order_id) localStorage.removeItem(prefillKey);
  } catch {}
  prefill = null;
  $('orderPrefillNotice').hidden = true;
  const u = new URL(location.href);
  u.searchParams.delete('prefill');
  history.replaceState(null, '', u);
}
function completed(id) {
  message('تم حفظ المجموعة بنجاح. ');
  const a = document.createElement('a');
  a.href = `${review}?group=${encodeURIComponent(id)}`;
  a.textContent = 'عرض المجموعة ومراجعتها ←';
  $('msg').append(a);
}
function lock(value) {
  busy = value;
  $('entryFields').disabled = value;
  $('saveEntry').disabled = value;
  $('btnCancel').disabled = value;
  $('btnBulkImport').disabled = value;
  $('saveEntry').textContent = value ? 'جارٍ حفظ المجموعة…' : 'حفظ المجموعة';
}
let entryParty = null;
const clearOriginalSearch = bindOriginalPicker(
  $('originalPicker'),
  type,
  () => entryParty,
  (id) => {
    const url = new URL(location.href);
    url.searchParams.set('original', id);
    location.assign(url);
  },
);
$('originalPicker').hidden = !isReturn || Boolean(originalId);
let partySearchVersion = 0;
let partySearchTimer;

function showEntryParty(party = null) {
  clearOriginalSearch();
  entryParty = party;
  partySearchVersion++;
  $('entryPartyResults').replaceChildren();
  $('entryPartySearch').value = party?.name || '';
  $('entryPartyStatus').textContent = party ? 'تم اختيار: ' + party.name : '';
  persistDraft();
}

async function searchEntryParties(query, version) {
  const { data, error } = await supabase.rpc('search_stock_entry_parties', {
    p_type: type,
    p_search: query,
  });
  if (version !== partySearchVersion) return;
  const results = $('entryPartyResults');
  if (error || !data?.length) {
    $('entryPartyStatus').textContent = error ? 'تعذر البحث.' : 'لا توجد نتائج.';
    return;
  }
  for (const party of data) {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'secondary';
    option.textContent = [party.name, party.brand_name].filter(Boolean).join(' · ');
    option.addEventListener('click', () => showEntryParty(party));
    results.append(option);
  }
}

$('entryPartySearch').addEventListener('input', () => {
  const query = $('entryPartySearch').value.trim();
  entryParty = null;
  clearOriginalSearch();
  const version = ++partySearchVersion;
  clearTimeout(partySearchTimer);
  $('entryPartyResults').replaceChildren();
  $('entryPartyStatus').textContent = query ? 'جارٍ البحث…' : '';
  if (query) partySearchTimer = setTimeout(() => searchEntryParties(query, version), 220);
});
const cashButton = $('entryCashCustomer');
if (cashButton)
  cashButton.addEventListener('click', () => showEntryParty({ name: 'عميل نقدي', cash: true }));

function lockEntryParty() {
  $('entryPartySearch').disabled = true;
  if (cashButton) cashButton.disabled = true;
}

$('move_date').value = todayISO();
const addRowAndFocus = () => addRow().querySelector('.itemSearch').focus();
$('addRow').addEventListener('click', addRowAndFocus);
$('addRowBottom').addEventListener('click', addRowAndFocus);
$('btnCancel').addEventListener('click', () => {
  if (!confirm('تفريغ بنود الإدخال الحالية؟ لن يحذف هذا أي مجموعة محفوظة.')) return;
  if (pending) {
    message('هناك محاولة حفظ لم تُحسم. أعد محاولة الحفظ أو راجع السجل قبل بدء مجموعة جديدة.', true);
    return;
  }
  if (originalId) {
    $('rows').replaceChildren();
    $('groupNote').value = '';
    localStorage.removeItem(draftKey);
    location.assign(location.pathname + '?return=1');
    return;
  }
  clearPrefill();
  $('rows').replaceChildren();
  $('groupNote').value = '';
  showEntryParty();
  $('entryPartySearch').disabled = false;
  if (cashButton) cashButton.disabled = false;
  addRow();
});
$('moveForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy || !admin) return;
  try {
    const lines = [...$('rows').children].map((row) => {
      if (!row.dataset.item) throw new Error('اختر كل مادة من نتائج البحث.');
      return {
        item_id: row.dataset.item,
        move_date: $('move_date').value,
        qty_main: Number(row.querySelector('.qtyMain').value),
        qty_rolls: Number(row.querySelector('.qtyRolls').value),
        note: row.querySelector('.lineNote').value.trim() || null,
      };
    });
    if (!pendingOrderId && !prefill?.order_id && !entryParty && $('entryPartySearch').value.trim())
      throw new Error('اختر الاسم من نتائج البحث.');
    const request = {
      p_type: type,
      ...(isReturn ? { p_original: originalId } : { p_source: 'manual' }),
      p_note: $('groupNote').value.trim() || null,
      ...(!isReturn ? { p_file: null } : {}),
      p_lines: lines,
      ...(!pendingOrderId && !prefill?.order_id && entryParty
        ? { p_party_id: entryParty.id ?? null, p_cash_customer: Boolean(entryParty.cash) }
        : {}),
    };
    if (pending && JSON.stringify({ ...pending, p_id: undefined }) !== JSON.stringify(request)) {
      message(
        'بيانات هذه المحاولة تغيّرت. أعد تحميل الصفحة لاستعادة المحاولة السابقة ثم احفظها للتحقق من نتيجتها.',
        true,
      );
      return;
    }
    if (!pending) pendingOrderId = prefill?.order_id || null;
    pending = pending || { ...request, p_id: crypto.randomUUID() };
    try {
      localStorage.setItem(
        pendingKey,
        JSON.stringify({
          request: pending,
          order_id: pendingOrderId,
          party_name: entryParty?.name,
        }),
      );
    } catch {
      throw new Error('تعذر حفظ حماية إعادة المحاولة في المتصفح. أتح مساحة تخزين ثم حاول مجددًا.');
    }
    lock(true);
    let id;
    if (pendingOrderId) {
      const result = await supabase.rpc('complete_order_sale', {
        p_order_id: pendingOrderId,
        p_id: pending.p_id,
        p_note: pending.p_note,
        p_lines: pending.p_lines,
      });
      if (result.error) throw result.error;
      id = result.data;
    } else id = await saveEntry(pending);
    localStorage.removeItem(draftKey);
    localStorage.removeItem(pendingKey);
    pending = null;
    if (!prefill || pendingOrderId === prefill.order_id) clearPrefill();
    pendingOrderId = null;
    showEntryParty();
    $('entryPartySearch').disabled = false;
    if (cashButton) cashButton.disabled = false;
    $('rows').replaceChildren();
    $('groupNote').value = '';
    if (prefill?.lines?.length)
      prefill.lines.forEach((l) =>
        addRow({ ...l, note: `من طلب: ${prefill.customer_name || ''}` }),
      );
    else if (!originalId) addRow();
    if (originalId) {
      localStorage.removeItem(draftKey);
      location.assign(review + '?group=' + encodeURIComponent(id));
    } else completed(id);
  } catch (error) {
    if (error?.code && !['57014', '08000', '08006'].includes(error.code)) {
      localStorage.removeItem(pendingKey);
      pending = null;
    }
    message(entryError(error), true);
  } finally {
    lock(false);
    persistDraft();
  }
});
try {
  items = await allRows(() => {
    const query = supabase
      .from('items')
      .select(
        'id,main_category,sub_category,item_name,color_code,color_name,unit_type,image_path,is_active',
      )
      .order('id');
    return isReturn ? query : query.eq('is_active', true);
  });
  if (originalId) {
    const { data: g, error } = await supabase
      .from('stock_entry_groups')
      .select(
        'id,party_id,party_name,cash_customer,note' + (type === 'sale' ? ',sale_document' : ''),
      )
      .eq('id', originalId)
      .eq('type', type)
      .eq('is_return', false)
      .is('deleted_at', null)
      .single();
    if (error) throw error;
    const result = await supabase.rpc('stock_return_remaining', { p_original: originalId });
    if (result.error) throw result.error;
    remaining = new Map(result.data.map((row) => [row.item_id, row]));
    showEntryParty({ id: g.party_id, name: g.party_name || 'غير محدد', cash: g.cash_customer });
    lockEntryParty();
    $('originalInfo').hidden = false;
    $('originalInfo').textContent =
      'الفاتورة الأصلية #' +
      (g.sale_document?.number || g.id.slice(0, 8)) +
      ' · ' +
      (g.note || '') +
      ' — اختر من أصنافها المرتجعة.';
  }
  if (!admin) {
    $('entryFields').disabled = true;
    $('saveEntry').disabled = true;
    $('btnCancel').disabled = true;
    $('btnBulkImport').disabled = true;
    message('حسابك يتيح المراجعة. إدخال حركات المخزون متاح للمستخدم المخوّل فقط.');
  }
  if (
    !isReturn &&
    type === 'sale' &&
    new URL(location.href).searchParams.get('prefill') === 'order'
  ) {
    try {
      prefill = JSON.parse(localStorage.getItem(prefillKey) || 'null');
    } catch {}
    if (prefill?.source !== 'customer_order') prefill = null;
  }
  try {
    const saved = JSON.parse(localStorage.getItem(pendingKey) || 'null');
    pending = saved?.request || saved;
    pendingOrderId = saved?.order_id || null;
    if (pending?.p_party_id || pending?.p_cash_customer)
      showEntryParty({
        id: pending.p_party_id,
        cash: pending.p_cash_customer,
        name: saved.party_name || 'الاسم المختار',
      });
  } catch {}
  if (pending) {
    if (pendingOrderId) {
      showEntryParty({ name: prefill?.customer_name || 'العميل من الطلب' });
      lockEntryParty();
    }
    $('move_date').value = pending.p_lines[0]?.move_date || todayISO();
    $('groupNote').value = pending.p_note || '';
    pending.p_lines.forEach(addRow);
    message('استُعيدت محاولة الحفظ السابقة. اضغط حفظ للتحقق وإكمالها دون تكرار المجموعة.');
  } else if (prefill?.lines?.length) {
    showEntryParty({ name: prefill.customer_name || 'غير محدد' });
    lockEntryParty();
    $('orderPrefillNotice').hidden = false;
    $('orderPrefillNotice').textContent =
      `مبيعات من طلب: ${prefill.customer_name || ''}. أدخل الكميات الفعلية؛ سيبقى الطلب محفوظًا هنا حتى نجاح الحفظ أو تفريغ الإدخال.`;
    prefill.lines.forEach((l, i) =>
      addRow({
        ...l,
        note:
          i === 0 ? `من طلب: ${prefill.customer_name || ''} ${prefill.customer_phone || ''}` : '',
      }),
    );
  } else {
    const item = new URL(location.href).searchParams.get('item');
    addRow(item ? { item_id: item } : {});
  }
  draft.mount();
  if (!isReturn && canBulkImport)
    initMovesBulkImport({
      moveType: type,
      msgEl: $('msg'),
      dateInput: $('move_date'),
      onDone: completed,
      userId: access.user.id,
    });
} catch (e) {
  message(entryError(e), true);
  $('saveEntry').disabled = true;
}
