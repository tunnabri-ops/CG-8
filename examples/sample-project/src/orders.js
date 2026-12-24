'use strict';

const { calculateTotal } = require('./pricing');
const { saveOrder, findOrder } = require('./db');

function createOrder(items, discountPercent) {
  const total = calculateTotal(items, discountPercent);
  return saveOrder({ id: Date.now(), items, total, status: 'new' });
}

function getOrder(id) {
  return findOrder(id);
}

module.exports = { createOrder, getOrder };
