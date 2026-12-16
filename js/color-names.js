import { supabase } from './supabase-client.js';
import {
  $,
  setMsg,
  escapeHtml,
  materialLabel,
  getThumbnailImageUrl,
  explainSupabaseError,
} from './shared.js';
import { compareMain, loadGroupOrder } from './group-order.js';
// Group lists follow the order set on the item groups page.
await loadGroupOrder();

const msg = $('msg');
const tbody = $('tbody');
const mainGroupSel = $('mainGroup');
const showAllChk = $('showAll');
const qInput = $('q');

const reviewBack = $('reviewBack');
const reviewBody = $('reviewBody');
const reviewSummary = $('reviewSummary');
const applyMsg = $('applyMsg');

let allRows = []; // loaded from DB for selected main group
let filteredRows = []; // after search/showAll filtering
let pendingNames = new Map(); // itemId -> newColorName (string)

function norm(s) {
  return String(s ?? '').trim();
}

function missingColor(r) {
  const v = norm(r.color_name);
  return !v;
}

function render() {
  const q = norm(qInput.value).toLowerCase();
  const showAll = showAllChk.checked;

  filteredRows = allRows.filter((r) => {
    if (!showAll && !missingColor(r)) return false;
    if (!q) return true;
    const hay = [r.item_name, r.color_code, r.color_name, r.main_category, r.sub_category]
      .map((x) => String(x ?? '').toLowerCase())
      .join(' | ');
    return hay.includes(q);
  });

  tbody.innerHTML = filteredRows
    .map((r) => {
      const imgUrl = getThumbnailImageUrl(r.image_path);
      const oldName = norm(r.color_name);
      const pending = pendingNames.get(r.id);
      const newVal = pending !== undefined ? pending : '';
      return `
      <tr data-id="${r.id}">
        <td>${imgUrl ? `<img class="thumb" src="${imgUrl}" alt="img" />` : `<div class="thumb placeholder"></div>`}</td>
        <td>${escapeHtml(materialLabel(r))}</td>
        <td>${escapeHtml(r.color_code ?? '')}</td>
        <td>${oldName ? escapeHtml(oldName) : `<span class="muted">—</span>`}</td>
        <td>
          <input class="newColor" type="text" placeholder="ادخل اسم اللون" value="${escapeHtml(newVal)}" />
        </td>
      </tr>
    `;
    })
    .join('');

  setMsg(msg, `تم تحميل ${allRows.length} مادة. المعروض الآن: ${filteredRows.length}.`, true);
}

function collectChanges() {
  const changes = [];
  for (const r of allRows) {
    const pending = pendingNames.get(r.id);
    if (pending === undefined) continue;
    const newName = norm(pending);
    if (!newName) continue; // An empty field keeps the current name.
    const oldName = norm(r.color_name);
    if (newName === oldName) continue;
    changes.push({ id: r.id, item: r, oldName, newName });
  }
  return changes;
}

function openReview(changes) {
  reviewBody.innerHTML = changes
    .map(
      (c) => `
    <tr>
      <td>${escapeHtml(materialLabel(c.item))}</td>
      <td>${escapeHtml(c.item.color_code ?? '')}</td>
      <td>${c.oldName ? escapeHtml(c.oldName) : `<span class="muted">—</span>`}</td>
      <td><b>${escapeHtml(c.newName)}</b></td>
    </tr>
  `,
    )
    .join('');

  reviewSummary.textContent = `عدد المواد التي سيتم تحديث اسم اللون لها: ${changes.length}`;
  applyMsg.textContent = '';
  reviewBack.style.display = 'flex';
}

function closeReview() {
  reviewBack.style.display = 'none';
  applyMsg.textContent = '';
}

async function loadMainGroups() {
  setMsg(msg, 'جارٍ تحميل المجموعات الأساسية...', true);

  const { data, error } = await supabase
    .from('items')
    .select('main_category')
    .not('main_category', 'is', null)
    .limit(5000);

  if (error) {
    setMsg(msg, explainSupabaseError(error), false);
    return;
  }

  const groups = Array.from(
    new Set((data || []).map((r) => norm(r.main_category)).filter(Boolean)),
  );
  groups.sort(compareMain);

  mainGroupSel.innerHTML = groups
    .map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`)
    .join('');
  if (groups.length === 0) {
    mainGroupSel.innerHTML = `<option value="">(لا يوجد)</option>`;
  }
  setMsg(msg, 'اختر مجموعة ثم اضغط (تحديث القائمة).', true);
}

async function loadItems() {
  const g = norm(mainGroupSel.value);
  if (!g) return setMsg(msg, 'اختر المجموعة الأساسية أولاً.', false);

  setMsg(msg, 'جارٍ تحميل المواد...', true);
  pendingNames = new Map();
  tbody.innerHTML = '';

  // Load the whole group once, then filter locally (faster).
  const { data, error } = await supabase
    .from('items')
    .select(
      'id, main_category, sub_category, item_name, color_code, color_name, unit_type, image_path, is_active',
    )
    .eq('main_category', g)
    .order('sub_category', { ascending: true, nullsFirst: true })
    .order('item_name', { ascending: true })
    .order('color_code', { ascending: true });

  if (error) {
    setMsg(msg, explainSupabaseError(error), false);
    allRows = [];
    return;
  }

  allRows = data || [];
  render();
}

tbody.addEventListener('input', (e) => {
  const inp = e.target.closest('input.newColor');
  if (!inp) return;
  const tr = e.target.closest('tr');
  const id = tr?.dataset?.id;
  if (!id) return;
  pendingNames.set(id, inp.value);
});

qInput.addEventListener('input', () => render());
showAllChk.addEventListener('change', () => render());

$('btnLoad').addEventListener('click', () => loadItems());

$('btnReview').addEventListener('click', () => {
  if (allRows.length === 0) return setMsg(msg, 'لا يوجد مواد محملة بعد.', false);

  const changes = collectChanges();
  if (changes.length === 0)
    return setMsg(msg, 'لا يوجد أي تعديل للحفظ. اكتب اسم اللون في الحقول ثم راجع.', false);

  openReview(changes);
});

$('btnCloseReview').addEventListener('click', closeReview);
$('btnCancel').addEventListener('click', closeReview);

$('btnApply').addEventListener('click', async () => {
  const changes = collectChanges();
  if (changes.length === 0) {
    applyMsg.textContent = 'لا يوجد تعديلات.';
    return;
  }

  $('btnApply').disabled = true;
  $('btnCancel').disabled = true;
  applyMsg.textContent = 'جارٍ الحفظ...';

  try {
    // Plain update, not upsert, so no row is created by mistake.
    const results = await Promise.allSettled(
      changes.map((c) => supabase.from('items').update({ color_name: c.newName }).eq('id', c.id)),
    );

    // Check for errors.
    const failed = [];
    results.forEach((r, i) => {
      if (r.status === 'rejected') failed.push({ ...changes[i], error: r.reason });
      else if (r.value?.error) failed.push({ ...changes[i], error: r.value.error });
    });
    if (failed.length) {
      const first = failed[0].error;
      throw first;
    }

    // Reflect the changes in the page.
    for (const c of changes) {
      const row = allRows.find((r) => r.id === c.id);
      if (row) row.color_name = c.newName;
      pendingNames.delete(c.id);
    }

    applyMsg.textContent = `تم حفظ ${changes.length} تعديل بنجاح.`;
    setMsg(msg, `تم حفظ ${changes.length} تعديل بنجاح.`, true);
    render();

    // Close after a short moment.
    setTimeout(closeReview, 600);
  } catch (err) {
    console.error(err);
    applyMsg.textContent = 'فشل الحفظ: ' + (err?.message || 'خطأ غير معروف');
  } finally {
    $('btnApply').disabled = false;
    $('btnCancel').disabled = false;
  }
});

// init
loadMainGroups();
