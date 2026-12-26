import { formatTime } from './core/format.js';
import { createActionMenu } from './ui/action-menu.js';
import { selectInventoryRows, categoryOptions, buildPreordersState } from './inventory/model.js';
import { createInventoryView } from './inventory/view.js';
import {
  restoreInventoryView,
  persistInventoryView,
  inventoryViewUrl,
} from './inventory/view-state.js';
import { createInventoryHistory } from './inventory/history-dialogs.js';
import { inventoryCsv } from './inventory/export.js';
import { inventoryPreviewHtml } from './inventory/stock-preview.js';
import {
  createReconciliationClient,
  mountReconciliationRecovery,
  reconciliationError,
} from './reconciliation-service.js';
import { canManage, canManagePage, canAccessPage, allowed, explicitPages } from './permissions.js';
import { openImageViewer } from './image-viewer.js';
import { readStock, readItemMoves } from './inventory-data.js';
import { STOCK_FILTERS, stockFilterNeedsEmpty } from './inventory-model.js';
import { requireAccess } from './auth-guard.js';
import { loadGroupOrder } from './group-order.js';
// Group lists follow the order set on the item groups page.
await loadGroupOrder();
const access = await requireAccess();
const canWrite = explicitPages(access.member)
  ? canManagePage(access.member, 'inventory.html')
  : canManage(access.member, 'inventory') || canManage(access.member, 'adjustments');
const isAdmin = !!access.member?.is_active && access.member.role === 'admin';
let itemStatusBusy = false;
const viewKey = 'inventory-view:' + access.user.id;
let viewStorage;
try {
  viewStorage = sessionStorage;
} catch {
  /* Storage is optional. */
}
const restoredView = restoreInventoryView(location.href, viewStorage, viewKey);
const initialUrl = restoredView.url;
if (initialUrl.search !== location.search) history.replaceState(null, '', initialUrl);
const initialParams = initialUrl.searchParams;
let restoreScroll = restoredView.scroll;
function saveView() {
  persistInventoryView(viewStorage, viewKey, location.search, window.scrollY);
}
window.addEventListener('pagehide', saveView);
let snapshot = null,
  visibleRows = [],
  loading = false,
  adjustBusy = false;
import { supabase } from './supabase-client.js';
import {
  $,
  escapeHtml,
  setMsg,
  materialLabel,
  getPublicImageUrl,
  getThumbnailImageUrl,
  unitLabel,
  todayISO,
  keysLookUnchanged,
  explainSupabaseError,
} from './shared.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase-client.js';

let lowStockThreshold = Number(initialParams.get('threshold')) || 10;
lowStockThreshold = Math.min(100000, Math.max(1, lowStockThreshold));

const msg = $('msg');
const reconciliationClient = createReconciliationClient({
  userId: access.user.id,
  scope: 'single',
});
const refreshReconciliationRecovery = mountReconciliationRecovery(
  reconciliationClient,
  msg,
  loadData,
);
if (keysLookUnchanged(SUPABASE_URL, SUPABASE_ANON_KEY)) {
  setMsg(
    msg,
    'مفاتيح Supabase غير مُعدلة بعد. افتح js/supabase-client.js وضع Project URL و Publishable Key.',
    false,
  );
}

const tbody = $('tbody');
const stockSummary = isAdmin ? document.createElement('section') : null;
if (stockSummary) {
  stockSummary.id = 'inventoryMetrics';
  stockSummary.className = 'inventory-metrics';
  stockSummary.setAttribute('aria-label', 'إجمالي المخزون المعروض');
  $('inventoryEmpty').before(stockSummary);
}
const rowActions = createActionMenu({ root: tbody, onSelect: handleItemAction });
let allRows = [];
const stockFilter = $('stockFilter');
const initialFilter = initialParams.get('filter');
stockFilter.value = STOCK_FILTERS.includes(initialFilter) ? initialFilter : 'all';
// Out-of-stock materials stay hidden by default; the toggle shows them again.
const inStockOnly = $('inStockOnly');
function setInStockOnly(on) {
  inStockOnly.setAttribute('aria-pressed', String(on));
}
setInStockOnly(initialParams.get('instock') !== '0' && !stockFilterNeedsEmpty(stockFilter.value));
let preordersByItem = new Map();
let preorderDetailsByItem = new Map();

const view = createInventoryView({
  canOpenSale: canAccessPage(access.member, 'sales-review.html'),
  escapeHtml,
  materialLabel,
  unitLabel,
  getPublicImageUrl,
  getThumbnailImageUrl,
});
const historyDialogs = createInventoryHistory({
  getRows: () => allRows,
  getOrderDetails: () => preorderDetailsByItem,
  readItemMoves,
  $,
  view,
  materialLabel,
  onError: (error) => setMsg(msg, explainSupabaseError(error), false),
});

const mainGroups = $('filterMain');
const subGroups = $('filterSub');
let selectedMain = '';
let selectedSub = '';

function showSelectedGroup(groups, value) {
  for (const button of groups.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.stockGroup === value));
  }
  const selected = groups.querySelector('[aria-pressed="true"]');
  if (!selected) return;
  const strip = groups.getBoundingClientRect();
  const choice = selected.getBoundingClientRect();
  if (choice.left < strip.left) groups.scrollLeft += choice.left - strip.left;
  else if (choice.right > strip.right) groups.scrollLeft += choice.right - strip.right;
}

function buildGroupStrip(groups, names, allLabel, selected) {
  const buttons = ['', ...names].map((name) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.dataset.stockGroup = name;
    button.textContent = name || allLabel;
    return button;
  });
  groups.replaceChildren(...buttons);
  showSelectedGroup(groups, selected);
}

function buildSubGroups() {
  const { subs } = categoryOptions(allRows, selectedMain);
  if (!subs.includes(selectedSub)) selectedSub = '';
  buildGroupStrip(subGroups, subs, 'كل المجموعات الفرعية', selectedSub);
}

function currentFilters() {
  return {
    search: $('search').value,
    preset: $('preset').value,
    main: selectedMain,
    sub: selectedSub,
    scope: $('scope').value,
    unit: $('stockUnit').value,
    item: new URL(location.href).searchParams.get('item'),
    quickFilter: stockFilter.value,
    inStock: inStockOnly.getAttribute('aria-pressed') === 'true',
    threshold: lowStockThreshold,
  };
}

function applyFiltersAndRender() {
  const filters = currentFilters();
  visibleRows = selectInventoryRows(allRows, filters, materialLabel);
  if (stockSummary) stockSummary.innerHTML = view.metricsHtml(visibleRows);
  rowActions.close(false);
  tbody.innerHTML = view.rowsHtml(visibleRows, {
    preordersByItem,
    canWrite,
    isAdmin,
    itemStatusBusy,
  });
  $('previewStock').disabled = visibleRows.length === 0;
  $('inventoryEmpty').hidden = visibleRows.length > 0;
  history.replaceState(null, '', inventoryViewUrl(location.href, filters));
  saveView();
  $('stockAdvancedStatus').hidden =
    filters.quickFilter === 'all' &&
    filters.scope === 'active' &&
    !filters.unit &&
    filters.threshold === 10;
}

function closeModal(id) {
  if (id === 'movesModal') historyDialogs.invalidateMoves();
  if (id === 'adjustModal' && adjustBusy) return;
  const el = $(id);
  if (el) el.style.display = 'none';
}

let adjustCurrentItem = null;

function openAdjustModal(itemId) {
  const row = allRows.find((r) => String(r.id) === String(itemId));
  if (!row || !canWrite || adjustBusy) return;
  adjustCurrentItem = row;

  $('adjustTitle').textContent = `تسوية المادة: ${materialLabel(row)}`;
  $('adjustDate').value = todayISO();
  $('adjustBookMain').value =
    `${Number(row.balance_main || 0).toFixed(3)} ${unitLabel(row.unit_type)}`;
  $('adjustBookRolls').value = String(parseInt(row.balance_rolls || 0, 10));
  $('adjustActualMain').value = '';
  $('adjustActualRolls').value = '';
  setMsg($('adjustMsg'), '', true);
  $('adjustModal').style.display = 'flex';
}

async function saveSingleItemAdjustment() {
  if (!adjustCurrentItem || !canWrite || adjustBusy) return;

  const currentItem = adjustCurrentItem;
  const reconDate = $('adjustDate').value;
  if (!reconDate) return setMsg($('adjustMsg'), 'اختر تاريخ التسوية', false);

  const actualMainRaw = $('adjustActualMain').value;
  const actualRollsRaw = $('adjustActualRolls').value;

  if (actualMainRaw === '' || actualRollsRaw === '') {
    return setMsg($('adjustMsg'), 'يجب إدخال الفعلي (رئيسية + أتواب) معاً لأي مادة', false);
  }

  const actualMain = Number(actualMainRaw);
  const actualRolls = Number(actualRollsRaw);
  if (!Number.isFinite(actualMain) || actualMain < 0 || actualRolls < 0)
    return setMsg($('adjustMsg'), 'أدخل كميات فعلية صحيحة وغير سالبة', false);
  if (!Number.isInteger(actualRolls))
    return setMsg($('adjustMsg'), 'الأتواب الفعلية يجب أن تكون عدد صحيح', false);

  const balMain = Number(adjustCurrentItem.balance_main || 0);
  const balRolls = Number(adjustCurrentItem.balance_rolls || 0);
  const diffMain = actualMain - balMain;
  const diffRolls = actualRolls - balRolls;

  if (diffMain === 0 && diffRolls === 0) {
    return setMsg($('adjustMsg'), 'لا يوجد فرق بين الرصيد والفعلي.', false);
  }

  adjustBusy = true;
  $('adjustSave').disabled = true;
  setMsg($('adjustMsg'), 'جارٍ اعتماد التسوية...', true);

  try {
    await reconciliationClient.save(reconDate, [
      {
        item_id: currentItem.id,
        book_main: balMain,
        book_rolls: balRolls,
        actual_main: actualMain,
        actual_rolls: actualRolls,
      },
    ]);
    setMsg($('adjustMsg'), 'تم اعتماد تسوية هذه المادة بنجاح.', true);
    await loadData();
    adjustBusy = false;
    closeModal('adjustModal');
  } catch (ex) {
    setMsg($('adjustMsg'), reconciliationError(ex), false);
  } finally {
    adjustBusy = false;
    $('adjustSave').disabled = false;
    refreshReconciliationRecovery();
  }
}

async function toggleItemStatus(itemId) {
  if (!isAdmin || loading || itemStatusBusy) return;
  const row = allRows.find((r) => String(r.id) === String(itemId));
  if (!row) return;
  const nextActive = !row.is_active;
  const actionLabel = nextActive ? 'تفعيل' : 'إيقاف';
  if (
    !confirm(
      `هل أنت متأكد من ${actionLabel} هذه المادة؟\n${materialLabel(row)}\nرقم اللون: ${row.color_code || '—'} — اسم اللون: ${row.color_name || '—'}`,
    )
  )
    return;
  itemStatusBusy = true;
  $('btnReload').disabled = true;
  tbody.querySelectorAll('[data-act="toggle-item-status"]').forEach((button) => {
    button.disabled = true;
  });
  setMsg(msg, `جارٍ ${actionLabel} المادة…`, true);
  try {
    const { data, error } = await supabase
      .from('items')
      .update({ is_active: nextActive })
      .eq('id', row.id)
      .select('id, is_active')
      .single();
    if (error) throw error;
    if (!data || data.is_active !== nextActive)
      throw new Error(`تعذر تأكيد ${actionLabel} المادة. حدّث الصفحة وحاول مجددًا.`);
    row.is_active = nextActive;
    for (const item of snapshot?.rows || []) {
      if (String(item.id) === String(row.id)) item.is_active = nextActive;
    }
    applyFiltersAndRender();
    setMsg(msg, `تم ${actionLabel} المادة بنجاح.`, true);
  } catch (ex) {
    setMsg(msg, explainSupabaseError(ex), false);
  } finally {
    itemStatusBusy = false;
    $('btnReload').disabled = false;
    tbody.querySelectorAll('[data-act="toggle-item-status"]').forEach((button) => {
      button.disabled = false;
    });
  }
}

async function loadData() {
  if (loading || itemStatusBusy) return;
  loading = true;
  $('btnReload').disabled = true;
  setMsg(msg, 'جارٍ تحديث الأرصدة والطلبات…');
  try {
    const next = await readStock();
    snapshot = next;
    ({ preordersByItem, preorderDetailsByItem } = buildPreordersState(next.lines));
    allRows = next.rows.map((r) => ({
      ...r,
      preorder_count: preordersByItem.get(r.id)?.count || 0,
    }));
    if (initialViewPending) {
      selectedMain = initialParams.get('main') || '';
      selectedSub = initialParams.get('sub') || '';
    }
    const { mains } = categoryOptions(allRows);
    if (!mains.includes(selectedMain)) selectedMain = '';
    buildGroupStrip(mainGroups, mains, 'كل المجموعات', selectedMain);
    buildSubGroups();
    initialViewPending = false;
    applyFiltersAndRender();
    setMsg(msg, '', true);
    $('lastStockUpdate').textContent = 'آخر تحديث: ' + formatTime(new Date());
  } catch (ex) {
    setMsg(msg, 'تعذر تحديث البيانات. ' + explainSupabaseError(ex), false);
  } finally {
    loading = false;
    $('btnReload').disabled = false;
  }
}
$('btnReload').addEventListener('click', loadData);
let searchTimer;
$('search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(applyFiltersAndRender, 200);
});
$('preset').addEventListener('change', applyFiltersAndRender);
inStockOnly.addEventListener('click', () => {
  const on = inStockOnly.getAttribute('aria-pressed') !== 'true';
  setInStockOnly(on);
  if (on && stockFilterNeedsEmpty(stockFilter.value)) stockFilter.value = 'all';
  applyFiltersAndRender();
});
$('scope').addEventListener('change', () => {
  if ($('scope').value === 'active' && stockFilter.value === 'inactive_stock')
    stockFilter.value = 'all';
  applyFiltersAndRender();
});

mainGroups.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-stock-group]');
  if (!button || button.dataset.stockGroup === selectedMain) return;
  selectedMain = button.dataset.stockGroup;
  showSelectedGroup(mainGroups, selectedMain);
  buildSubGroups();
  applyFiltersAndRender();
});
subGroups.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-stock-group]');
  if (!button || button.dataset.stockGroup === selectedSub) return;
  selectedSub = button.dataset.stockGroup;
  showSelectedGroup(subGroups, selectedSub);
  applyFiltersAndRender();
});

stockFilter.addEventListener('change', () => {
  if (stockFilter.value === 'inactive_stock') $('scope').value = 'inactive';
  if (stockFilterNeedsEmpty(stockFilter.value)) setInStockOnly(false);
  applyFiltersAndRender();
});

$('stockAdvancedToggle').addEventListener('click', (event) => {
  const advanced = $('stockAdvanced');
  advanced.hidden = !advanced.hidden;
  event.currentTarget.setAttribute('aria-expanded', String(!advanced.hidden));
});

$('btnClearFilters').addEventListener('click', () => {
  const u = new URL(location.href);
  u.searchParams.delete('item');
  history.replaceState(null, '', u);
  $('stockUnit').value = '';
  $('scope').value = 'active';
  $('preset').value = 'default';
  $('search').value = '';
  selectedMain = '';
  showSelectedGroup(mainGroups, selectedMain);
  selectedSub = '';
  buildSubGroups();
  stockFilter.value = 'all';
  setInStockOnly(true);
  lowStockThreshold = 10;
  $('stockThreshold').value = 10;
  applyFiltersAndRender();
});

tbody.addEventListener('click', (e) => {
  const img = e.target.closest('img.thumb.zoomable');
  if (img) {
    openImageViewer(img.dataset.full || img.src, img.alt);
    return;
  }

  const btn = e.target.closest('[data-act]');
  if (!btn || btn.closest('.inventory-actions-menu')) return;
  handleItemAction(btn);
});

function handleItemAction(btn) {
  if (!btn.matches('button[data-act]')) return;
  const itemId = btn.getAttribute('data-id');
  if (!itemId) return;

  const act = btn.getAttribute('data-act');
  if (act === 'view-moves') historyDialogs.openMoves(itemId);
  else if (act === 'adjust-item') openAdjustModal(itemId);
  else if (act === 'toggle-item-status') void toggleItemStatus(itemId);
  else if (act === 'edit-item' && isAdmin)
    window.open(`./items.html?item=${encodeURIComponent(itemId)}&status=all`, '_blank', 'noopener');
  else if (act === 'view-orders') historyDialogs.openOrders(itemId);
  else if (act === 'print-sticker' && canAccessPage(access.member, 'stock-sticker.html')) {
    const row = allRows.find((entry) => String(entry.id) === itemId);
    if (!row) return;

    const label = new URLSearchParams({
      fabric: row.item_name || row.sub_category || '',
      color: row.color_name || '',
      code: row.color_code ?? '',
    });
    window.open(`./stock-sticker.html?v=2#${label}`, '_blank', 'noopener');
  }
}

$('imageModal').addEventListener('click', () => {
  $('imageModal').style.display = 'none';
  $('imageModalImg').src = '';
});

$('movesClose').addEventListener('click', () => closeModal('movesModal'));
$('ordersClose').addEventListener('click', () => closeModal('ordersModal'));
$('adjustClose').addEventListener('click', () => closeModal('adjustModal'));

$('movesModal').addEventListener('click', (e) => {
  if (e.target.id === 'movesModal') closeModal('movesModal');
});
$('ordersModal').addEventListener('click', (e) => {
  if (e.target.id === 'ordersModal') closeModal('ordersModal');
});
$('adjustModal').addEventListener('click', (e) => {
  if (e.target.id === 'adjustModal') closeModal('adjustModal');
});

$('adjustReset').addEventListener('click', () => {
  $('adjustActualMain').value = '';
  $('adjustActualRolls').value = '';
  setMsg($('adjustMsg'), '', true);
});

$('adjustSave').addEventListener('click', saveSingleItemAdjustment);

$('stockThreshold').value = lowStockThreshold;
$('stockThreshold').addEventListener('change', () => {
  lowStockThreshold = Math.min(100000, Math.max(1, Number($('stockThreshold').value) || 10));
  $('stockThreshold').value = lowStockThreshold;
  applyFiltersAndRender();
});
$('previewStock').addEventListener('click', () => {
  if (!allowed(access.member, 'action_export')) return;
  if (!snapshot || !visibleRows.length) return;
  const html = inventoryPreviewHtml(visibleRows, {
    materialLabel,
    unitLabel,
    getThumbnailImageUrl,
    preordersByItem,
  });
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
});
$('exportStock').addEventListener('click', () => {
  if (!allowed(access.member, 'action_export')) return;
  if (!snapshot) return;
  const blob = new Blob([inventoryCsv(visibleRows, unitLabel)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = url;
  a.download = `ADLATEX_stock_${todayISO()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !adjustBusy)
    ['movesModal', 'ordersModal', 'adjustModal', 'imageModal'].forEach(closeModal);
});
$('stockExports').hidden = !allowed(access.member, 'action_export');
if (['kg', 'm'].includes(initialParams.get('unit')))
  $('stockUnit').value = initialParams.get('unit');
$('stockUnit').addEventListener('change', applyFiltersAndRender);
if (['all', 'inactive'].includes(initialParams.get('scope')))
  $('scope').value = initialParams.get('scope');
if (stockFilter.value === 'inactive_stock' && $('scope').value === 'active')
  $('scope').value = 'inactive';
let initialViewPending = true;
$('search').value = initialParams.get('search') || '';
if ([...$('preset').options].some((o) => o.value === initialParams.get('sort')))
  $('preset').value = initialParams.get('sort');
await loadData();
if (restoreScroll)
  requestAnimationFrame(() => {
    window.scrollTo(0, restoreScroll);
    restoreScroll = 0;
  });
