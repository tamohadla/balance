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
        const moves = await readItemMoves(itemId);
        if (version !== movesVersion) return;
        const input = $('moveNumber');
        const render = (q = '') => {
          $('movesTbody').innerHTML = view.movesHtml(
            sortItemMoves(
              q
                ? moves.filter((m) =>
                    [
                      m.stock_entry_groups?.sale_document?.number,
                      m.stock_entry_groups?.sale_document?.original,
                    ].some((n) => n?.includes(q)),
                  )
                : moves,
            ),
            row.unit_type,
          );
        };
        if (input) {
          input.value = '';
          input.oninput = () => {
            if (version === movesVersion) render(invoiceQuery(input.value).trim().toUpperCase());
          };
        }
        render();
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
