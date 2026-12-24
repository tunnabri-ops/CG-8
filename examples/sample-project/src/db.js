'use strict';

const rows = new Map();

function saveOrder(order) {
  rows.set(order.id, order);
  return order;
}

function findOrder(id) {
  return rows.get(id) || null;
}

module.exports = { saveOrder, findOrder };
