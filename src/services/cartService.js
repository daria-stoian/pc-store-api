const db = require('../db');
const HttpError = require('../utils/httpError');
const { toCents, fromCents } = require('../utils/money');
const { toDto, PRODUCT_COLUMNS, PRODUCT_FROM } = require('./productService');
const pricing = require('./pricingService');

/**
 * Coșul utilizatorului: produsele, cantitățile și sumarul comenzii (produse + reducere + livrare = total).
 * options.deliveryMethodId - metoda de livrare pentru calculul costului (implicit: prima metodă)
 * options.promoCode        - cod bonus de verificat (dacă nu e valid, răspunde 400 cu motivul)
 */
async function getCart(userId, { deliveryMethodId, promoCode } = {}) {
  const rows = await db.query(
    `SELECT ci.quantity, ${PRODUCT_COLUMNS} ${PRODUCT_FROM}
     JOIN cart_items ci ON ci.product_id = p.id
     WHERE ci.user_id = $1 ORDER BY ci.added_at, p.id`,
    [userId]
  );
  const items = rows.map((r) => ({
    product: toDto(r),
    quantity: r.quantity,
    lineTotal: fromCents(toCents(r.price) * r.quantity),
  }));
  const subtotalCents = rows.reduce((sum, r) => sum + toCents(r.price) * r.quantity, 0);
  const deliveryMethod = await pricing.getDeliveryMethod(db, deliveryMethodId);

  let promo = null;
  let discountCents = 0;
  if (promoCode && items.length) {
    ({ promo, discountCents } = await pricing.evaluatePromo(db, promoCode, { userId, subtotalCents }));
  }
  return {
    items,
    summary: pricing.buildSummary({ subtotalCents, discountCents, deliveryMethod, promo, itemsCount: items.length }),
  };
}

/** Verifică ce se poate cumpăra: produsul există și cantitatea cerută nu depășește stocul. */
async function assertStock(productId, quantity) {
  const rows = await db.query('SELECT name, stock FROM products WHERE id = $1', [productId]);
  if (!rows.length) throw new HttpError(404, 'Product not found');
  if (quantity > rows[0].stock) {
    throw new HttpError(409, `Not enough stock for '${rows[0].name}' (available: ${rows[0].stock})`);
  }
}

async function addItem(userId, productId, quantity) {
  const existing = await db.query('SELECT quantity FROM cart_items WHERE user_id = $1 AND product_id = $2', [userId, productId]);
  const newQuantity = (existing.length ? existing[0].quantity : 0) + quantity;
  await assertStock(productId, newQuantity);
  await db.query(
    `INSERT INTO cart_items (user_id, product_id, quantity) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, product_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
    [userId, productId, newQuantity]
  );
}

async function setQuantity(userId, productId, quantity) {
  const existing = await db.query('SELECT 1 FROM cart_items WHERE user_id = $1 AND product_id = $2', [userId, productId]);
  if (!existing.length) throw new HttpError(404, 'Product is not in the cart');
  await assertStock(productId, quantity);
  await db.query('UPDATE cart_items SET quantity = $1 WHERE user_id = $2 AND product_id = $3', [quantity, userId, productId]);
}

async function removeItem(userId, productId) {
  const deleted = await db.query('DELETE FROM cart_items WHERE user_id = $1 AND product_id = $2 RETURNING product_id', [userId, productId]);
  if (!deleted.length) throw new HttpError(404, 'Product is not in the cart');
}

async function clear(userId) {
  await db.query('DELETE FROM cart_items WHERE user_id = $1', [userId]);
}

module.exports = { getCart, addItem, setQuantity, removeItem, clear };
