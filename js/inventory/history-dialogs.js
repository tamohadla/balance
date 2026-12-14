import { formatNumber } from '../core/format.js';
import { invoiceQuery } from '../sale-reference.js';
import { sortItemMoves } from './model.js';

/** Own the asynchronous history dialog lifetime; late responses cannot reopen it. */
export function createInventoryHistory({
  getRows,
  getOrderDetails,
  readItemMoves,
  $,
  view,
  materialLabel,
  onError,
}) {
  let movesVersion = 0;
  return {
    invalidateMoves() {
      movesVersion++;
    },
    async openMoves(itemId) {
      const row = getRows().find((item) => String(item.id) === String(itemId));
      if (!row) return;
      const version = ++movesVersion;
      $('movesTitle').textContent = 'حركة المادة: ' + materialLabel(row);
      $('movesTbody').innerHTML = '<tr><td colspan="6">جارٍ تحميل الحركة…</td></tr>';
      $('movesModal').style.display = 'flex';
      try {
        const first = await readItemMoves(itemId, 'active', 0);
        if (version !== movesVersion) return;
        let firstPage = first;
        let scope = 'active',
          offset = 0;
        let controls = document.getElementById('itemHistoryControls');
        if (!controls) {
          controls = document.createElement('div');
          controls.id = 'itemHistoryControls';
          controls.className = 'toolbar';
          $('movesTbody').closest('table').before(controls);
        }
        controls.innerHTML =
          '<label>الحركات<select id="itemHistoryScope"><option value="active">النشطة والتسويات</option><option value="archived">المؤرشفة</option><option value="all">كامل التاريخ</option></select></label><p id="itemHistorySummary"></p><button id="itemHistoryPrev" class="secondary">السابق</button><span id="itemHistoryPage"></span><button id="itemHistoryNext" class="secondary">التالي</button>';
        const input = $('moveNumber');
        // A number search must never silently search only the loaded page.
        if (input) {
          input.value = '';
          input.hidden = false;
        }
        let pageVersion = 0;
        const loadPage = async () => {
          const pageRequest = ++pageVersion;
          const data =
            firstPage ||
            (await readItemMoves(
              itemId,
              scope,
              offset,
              invoiceQuery(input?.value || '')
                .trim()
                .toUpperCase(),
            ));
          firstPage = null;
          if (version !== movesVersion || pageRequest !== pageVersion) return;
          const moves = Array.isArray(data) ? data : data.rows;
          $('movesTbody').innerHTML = view.movesHtml(sortItemMoves(moves), row.unit_type, {
            showRunning: false,
          });
          const number = (n) => formatNumber(n);
          if (!Array.isArray(data))
            $('itemHistorySummary').textContent =
              `الرصيد الحالي الإجمالي: ${number(data.balance.main)} / ${number(data.balance.rolls)} توب · صافي الحركات المؤرشفة: ${number(data.archived_net.main)} / ${number(data.archived_net.rolls)} توب. الملخص للعرض فقط؛ لا يمثل رصيدًا افتتاحيًا في تاريخ معين. إجمالي المطابق: ${data.count}`;
          $('itemHistoryPage').textContent = `صفحة ${offset / 50 + 1}`;
          $('itemHistoryPrev').disabled = offset === 0;
          $('itemHistoryNext').disabled = Array.isArray(data) || offset + 50 >= data.count;
        };
        // eslint-disable-next-line no-restricted-syntax -- each opened item replaces the previous handler
        $('itemHistoryScope').onchange = async (e) => {
          scope = e.target.value;
          offset = 0;
          try {
            await loadPage();
          } catch (e2) {
            onError(e2);
          }
        };
        // eslint-disable-next-line no-restricted-syntax -- each opened item replaces the previous handler
        $('itemHistoryPrev').onclick = async () => {
          offset = Math.max(0, offset - 50);
          try {
            await loadPage();
          } catch (e) {
            onError(e);
          }
        };
        // eslint-disable-next-line no-restricted-syntax -- each opened item replaces the previous handler
        $('itemHistoryNext').onclick = async () => {
          offset += 50;
          try {
            await loadPage();
          } catch (e) {
            onError(e);
          }
        };
        if (input) {
          let timer;
          // eslint-disable-next-line no-restricted-syntax -- each opened item replaces the previous handler
          input.oninput = () => {
            clearTimeout(timer);
            timer = setTimeout(async () => {
              offset = 0;
              try {
                await loadPage();
              } catch (e) {
                onError(e);
              }
            }, 250);
          };
        }
        await loadPage();
      } catch (error) {
        if (version !== movesVersion) return;
        $('movesTbody').innerHTML =
          '<tr><td colspan="6">تعذر تحميل الحركة. أغلق النافذة وأعد المحاولة.</td></tr>';
        onError(error);
      }
    },
    openOrders(itemId) {
      const row = getRows().find((item) => String(item.id) === String(itemId));
      if (!row) return;
      $('ordersTitle').textContent = 'طلبات المادة: ' + materialLabel(row);
      $('ordersTbody').innerHTML = view.ordersHtml(getOrderDetails().get(String(itemId)) || []);
      $('ordersModal').style.display = 'flex';
    },
  };
}
