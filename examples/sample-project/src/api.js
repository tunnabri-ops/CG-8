'use strict';

const { createOrder, getOrder } = require('./orders');

function handleCreateOrder(request) {
  return createOrder(request.items, request.discountPercent);
}

function handleGetOrder(request) {
  return getOrder(request.id);
}

module.exports = { handleCreateOrder, handleGetOrder };
