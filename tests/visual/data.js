import { item } from '../browser/fixture.js';

// Fixed dates only: the page clock is frozen, and data built from the real
// clock would change the screenshots from one day to the next.
function material(id, name, rolls, lastMove, details = {}) {
  return {
    ...item,
    id,
    item_name: name,
    balance_rolls: rolls,
    balance_main: rolls * 2,
    last_move_date: lastMove,
    ...details,
  };
}

export const materialRows = [
  item,
  material('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'ريب ناعم', 3, '2026-10-27', {
    sub_category: 'ريب',
    color_code: '204',
    color_name: 'زيتي',
  }),
  material('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'قطن مسرّح', -1, '2026-08-28', {
    color_code: 'REF-307',
    color_name: 'كحلي',
  }),
  material('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'لينن مستورد', 12, '2026-08-28', {
    main_category: 'مستورد',
    sub_category: 'لينن',
    unit_type: 'm',
    color_code: '18',
    color_name: 'بيج',
  }),
  material('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'فليس قديم', 7, '2026-11-26', {
    is_active: false,
    color_code: '5',
    color_name: 'رمادي',
  }),
];

const order = {
  id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
  status: 'confirmed',
  customer_name: 'زبون تجريبي',
  customer_phone: '0100000000',
  created_at: '2026-11-29T09:00:00Z',
};

export const tableRows = {
  customer_orders: [order],
  customer_order_lines: [
    {
      id: '99999999-9999-4999-8999-999999999999',
      order_id: order.id,
      item_id: item.id,
      qty_rolls: 4,
      customer_orders: order,
    },
  ],
};
