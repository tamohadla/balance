import { canManagePage } from './permissions.js';
import { requireAccess } from './auth-guard.js';
import { compareItems } from './items/model.js';
import { createReconciliationDraft } from './core/reconciliation-draft.js';
import {
  createReconciliationClient,
  mountReconciliationRecovery,
  reconciliationError,
} from './reconciliation-service.js';
import { allRows as readAllRows } from './stock-entries.js';
import { supabase } from './supabase-client.js';
import {
  $,
  escapeHtml,
  setMsg,
  materialLabel,
  getThumbnailImageUrl,
  todayISO,
  unitLabel,
  keysLookUnchanged,
  testSupabaseConnection,
  explainSupabaseError,
} from './shared.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase-client.js';
import { compareMain, compareSub, loadGroupOrder } from './group-order.js';
// Group lists follow the order set on the item groups page.
await loadGroupOrder();

const access = await requireAccess();
const canWrite = canManagePage(access.member, 'reconciliation.html');
let reconBusy = false;
const msg = $('msg');
const reconciliationClient = createReconciliationClient({
  userId: access.user.id,
  scope: 'monthly',
});
const refreshReconciliationRecovery = mountReconciliationRecovery(reconciliationClient, msg, load);
if (keysLookUnchanged(SUPABASE_URL, SUPABASE_ANON_KEY)) {
  setMsg(
    msg,
    'مفاتيح Supabase غير مُعدلة بعد. افتح js/supabase-client.js وضع Project URL و Publishable Key.',
    false,
  );
}

const tbody = $('tbody');
let stateRows = [];
const draftKey = 'balance:reconciliation-draft:' + access.user.id;
const draftStore = createReconciliationDraft({ storage: localStorage, key: draftKey });
let savedDraft = draftStore.read();
function persistDraft() {
  const { count, saved } = draftStore.save($('recon_date').value, stateRows);
  $('draftNote').textContent = saved
    ? count
      ? 'تم حفظ المدخلات تلقائياً على هذا الجهاز (' + count + ' مادة).'
      : ''
    : 'تعذر حفظ المسودة على هذا الجهاز.';
  $('discardReconDraft').hidden = !count;
}
function updateGroups() {
  for (const [id, field, label] of [
    ['reconMain', 'main_category', 'كل المجموعات الأساسية'],
    ['reconSub', 'sub_category', 'كل المجموعات الفرعية'],
  ]) {
    const select = $(id),
      value = select.value;
    const values = [...new Set(stateRows.map((r) => r.item[field]).filter(Boolean))].sort(
      field === 'main_category' ? compareMain : (a, b) => compareSub(a, b),
    );
    select.innerHTML =
      '<option value="">' +
      label +
      '</option>' +
      values
        .map((v) => '<option value="' + escapeHtml(v) + '">' + escapeHtml(v) + '</option>')
        .join('');
    select.value = value;
  }
}

async function fetchItems(scope) {
  return readAllRows(() => {
    const q = supabase.from('items').select('*').order('id');

    return q;
  });
}
async function fetchMoves(itemIds) {
  const all = [];
  for (let i = 0; i < itemIds.length; i += 200) {
    const chunk = itemIds.slice(i, i + 200);
    all.push(
      ...(await readAllRows(() =>
        supabase
          .from('stock_moves')
          .select('id,item_id,qty_main_in,qty_main_out,qty_rolls_in,qty_rolls_out')
          .in('item_id', chunk)
          .order('id'),
      )),
    );
  }
  return all;
}

function computeDiff(r) {
  if (r.actualMain === null || r.actualRolls === null) return null;
  return {
    dMain: r.actualMain - r.balMain,
    dRolls: r.actualRolls - r.balRolls,
  };
}

function render(scope) {
  const scopedRows = stateRows.filter(
    (r) =>
      (scope !== 'active' || r.item.is_active) &&
      (!$('reconMain').value || r.item.main_category === $('reconMain').value) &&
      (!$('reconSub').value || r.item.sub_category === $('reconSub').value) &&
      [
        r.item.main_category,
        r.item.sub_category,
        r.item.item_name,
        r.item.color_code,
        r.item.color_name,
      ]
        .join(' ')
        .toLocaleLowerCase()
        .includes($('reconSearch').value.trim().toLocaleLowerCase()),
  );
  const rows =
    scope === 'diff'
      ? scopedRows.filter((r) => {
          const d = computeDiff(r);
          return d ? d.dMain !== 0 || d.dRolls !== 0 : false;
        })
      : scopedRows;

  tbody.innerHTML = rows
    .map((r) => {
      const item = r.item;
      const imgUrl = getThumbnailImageUrl(item.image_path);
      const imgCell = imgUrl
        ? `<img class="thumb" src="${imgUrl}" alt="img" />`
        : `<div class="thumb-placeholder"></div>`;
      const d = computeDiff(r);
      const diffMain = d ? d.dMain : null;
      const diffRolls = d ? d.dRolls : null;

      return `
      <tr data-id="${item.id}">
        <td>${imgCell}</td>
        <td>${escapeHtml(materialLabel(item))}</td>
        <td>${escapeHtml(item.color_code)} / ${escapeHtml(item.color_name)}</td>
        <td>${r.balMain.toFixed(3)} ${escapeHtml(unitLabel(item.unit_type))}</td>
        <td>${r.balRolls}</td>
        <td><input class="aMain" type="number" step="0.001" min="0" value="${r.actualMain ?? ''}" placeholder="ادخل الفعلي"/></td>
        <td><input class="aRolls" type="number" step="1" min="0" value="${r.actualRolls ?? ''}" placeholder="ادخل الفعلي"/></td>
        <td>${diffMain === null ? '-' : diffMain.toFixed(3)}</td>
        <td>${diffRolls === null ? '-' : diffRolls}</td>
      </tr>
    `;
    })
    .join('');
}

async function load() {
  setMsg(msg, 'تحميل...', true);
  const scope = $('scope').value;

  try {
    const items = (await fetchItems(scope)).sort(compareItems);
    const moves = await fetchMoves(items.map((i) => i.id));

    const agg = new Map();
    for (const it of items) {
      agg.set(it.id, {
        item: it,
        balMain: 0,
        balRolls: 0,
        actualMain: null,
        actualRolls: null,
      });
    }
    for (const m of moves) {
      const r = agg.get(m.item_id);
      if (!r) continue;
      r.balMain += (m.qty_main_in || 0) - (m.qty_main_out || 0);
      r.balRolls += (m.qty_rolls_in || 0) - (m.qty_rolls_out || 0);
    }

    const prev = new Map(
      stateRows.map((r) => [r.item.id, { actualMain: r.actualMain, actualRolls: r.actualRolls }]),
    );
    stateRows = [...agg.values()].map((r) => {
      const p = prev.get(r.item.id);
      if (p) {
        r.actualMain = p.actualMain;
        r.actualRolls = p.actualRolls;
      }
      return r;
    });

    if (savedDraft) {
      const map = new Map((savedDraft.rows || []).map((r) => [r.id, r]));
      for (const r of stateRows) {
        const d = map.get(r.item.id);
        if (d) {
          r.actualMain = d.actualMain;
          r.actualRolls = d.actualRolls;
        }
      }
      if (savedDraft.date) $('recon_date').value = savedDraft.date;
      savedDraft = null;
    }
    updateGroups();
    persistDraft();
    render(scope);
    setMsg(msg, `تم التحميل: ${stateRows.length} مادة. أدخل الفعلي ثم اعتماد التسوية.`, true);
  } catch (ex) {
    setMsg(msg, explainSupabaseError(ex), false);
  }
}

tbody.addEventListener('input', (e) => {
  const tr = e.target.closest('tr[data-id]');
  if (!tr) return;

  const id = tr.dataset.id;
  const row = stateRows.find((x) => x.item.id === id);
  if (!row) return;

  const aMain = tr.querySelector('input.aMain');
  const aRolls = tr.querySelector('input.aRolls');

  row.actualMain = aMain.value === '' ? null : Number(aMain.value);
  row.actualRolls = aRolls.value === '' ? null : Number(aRolls.value);
  const d = computeDiff(row);
  tr.cells[7].textContent = d ? d.dMain.toFixed(3) : '-';
  tr.cells[8].textContent = d ? d.dRolls : '-';
  persistDraft();
});

$('btnLoad').addEventListener('click', load);
$('scope').addEventListener('change', () => render($('scope').value));

$('btnSave').addEventListener('click', async () => {
  if (!canWrite || reconBusy) return;
  const reconDate = $('recon_date').value;
  if (!reconDate) return setMsg(msg, 'اختر تاريخ التسوية', false);

  const lines = [];
  for (const r of stateRows) {
    const hasAny = r.actualMain !== null || r.actualRolls !== null;
    if (!hasAny) continue;
    if (r.actualMain === null || r.actualRolls === null)
      return setMsg(msg, 'يجب إدخال الفعلي (رئيسية + أتواب) معاً لأي مادة', false);
    if (!Number.isFinite(r.actualMain) || r.actualMain < 0 || r.actualRolls < 0)
      return setMsg(msg, 'أدخل كميات فعلية صحيحة وغير سالبة', false);
    if (!Number.isInteger(r.actualRolls))
      return setMsg(msg, 'الأتواب الفعلية يجب أن تكون عدد صحيح', false);

    const diffMain = r.actualMain - r.balMain;
    const diffRolls = r.actualRolls - r.balRolls;

    if (diffMain === 0 && diffRolls === 0) continue;
    lines.push({
      item_id: r.item.id,
      diffMain,
      diffRolls,
      balMain: r.balMain,
      balRolls: r.balRolls,
      actualMain: r.actualMain,
      actualRolls: r.actualRolls,
    });
  }

  if (lines.length === 0) return setMsg(msg, 'لا يوجد فروقات للحفظ (أو لم يتم إدخال فعلي).', false);

  reconBusy = true;
  $('btnSave').disabled = true;
  $('btnLoad').disabled = true;
  setMsg(msg, 'جارٍ اعتماد التسوية...', true);

  try {
    await reconciliationClient.save(
      reconDate,
      lines.map((l) => ({
        item_id: l.item_id,
        book_main: l.balMain,
        book_rolls: l.balRolls,
        actual_main: l.actualMain,
        actual_rolls: l.actualRolls,
      })),
    );
    for (const r of stateRows) {
      r.actualMain = null;
      r.actualRolls = null;
    }
    persistDraft();
    setMsg(msg, `تم اعتماد التسوية. عدد المواد التي عليها فرق: ${lines.length}`, true);
    await (async () => {
      const ok = await testSupabaseConnection(msg);
      if (ok) await load();
    })();
  } catch (ex) {
    setMsg(msg, reconciliationError(ex), false);
  } finally {
    reconBusy = false;
    $('btnSave').disabled = false;
    $('btnLoad').disabled = false;
    refreshReconciliationRecovery();
  }
});

(async () => {
  const ok = await testSupabaseConnection(msg);
  if (!ok) return;

  $('recon_date').value = todayISO();
  await (async () => {
    const ok = await testSupabaseConnection(msg);
    if (ok) await load();
  })();
})();

for (const id of ['reconSearch', 'reconMain', 'reconSub'])
  $(id).addEventListener('input', () => render($('scope').value));
$('recon_date').addEventListener('change', persistDraft);
$('clearReconFilters').addEventListener('click', () => {
  for (const id of ['reconSearch', 'reconMain', 'reconSub']) $(id).value = '';
  render($('scope').value);
});
$('discardReconDraft').addEventListener('click', () => {
  if (reconBusy || !confirm('مسح جميع الكميات الفعلية المدخلة؟')) return;
  for (const r of stateRows) {
    r.actualMain = null;
    r.actualRolls = null;
  }
  persistDraft();
  render($('scope').value);
});
