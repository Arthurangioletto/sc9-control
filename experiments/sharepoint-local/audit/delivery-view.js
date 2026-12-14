/* The audit exercises the same projection consumed by the operation overview. */
const { apply } = require('../../../delivery-live.js');
function applyDelivery(orders, snapshot, warehouse = 'Cambuci') {
  if (!snapshot?.orders || warehouse !== 'Cambuci') return orders;
  return apply(orders, { ready: true, warehouse, pedidos: [...snapshot.orders.keys()] });
}
module.exports = { applyDelivery };
