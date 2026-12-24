'use strict';

function applyDiscount(total, percent) {
  return Math.round(total * (1 - percent / 100));
}

function calculateTotal(items, discountPercent = 0) {
  const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  return applyDiscount(subtotal, discountPercent);
}

module.exports = { calculateTotal, applyDiscount };
