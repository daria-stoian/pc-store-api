const db = require('../db');
const HttpError = require('../utils/httpError');
const { toCents, fromCents } = require('../utils/money');
const pricing = require('./pricingService');

/** Stările unei comenzi și tranzițiile permise (PROCESSING -> SHIPPED -> DELIVERED; anulare doar din PROCESSING). */
const STATUSES = ['PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'];
const TRANSITIONS = { PROCESSING: ['SHIPPED', 'CANCELLED'], SHIPPED: ['DELIVERED'], DELIVERED: [], CANCELLED: [] };

const ORDER_SELECT = `
  SELECT o.*, u.email AS user_email, u.name AS user_name
  FROM orders o JOIN users u ON u.id = o.user_id`;

function toDto(o, items, { withUser = false } = {}) {
  const dto = {
    id: o.id,
    status: o.status,
    statusUpdatedAt: o.status_updated_at,
    cancellable: o.status === 'PROCESSING', // clientul (sau adminul) o mai poate anula
    createdAt: o.created_at,
    items: items.map((i) => ({
      productId: i.product_id, // null dacă produsul a fost șters între timp (numele și prețul rămân)
      name: i.product_name,
      unitPrice: i.unit_price,
      quantity: i.quantity,
      lineTotal: fromCents(toCents(i.unit_price) * i.quantity),
    })),
    subtotal: o.subtotal,
    discount: o.discount,
    promoCode: o.promo_code,
    deliveryMethod: { id: o.delivery_method_id, name: o.delivery_method_name },
    deliveryCost: o.delivery_cost,
    total: o.total,
    shippingAddress: {
      fullName: o.ship_full_name, phone: o.ship_phone, street: o.ship_street,
      city: o.ship_city, county: o.ship_county, postalCode: o.ship_postal_code,
    },
    payment: { cardHolder: o.card_holder, cardLast4: o.card_last4 },
  };
  if (withUser) dto.user = { id: o.user_id, email: o.user_email, name: o.user_name };
  return dto;
}

async function attachItems(orders, opts) {
  if (!orders.length) return [];
  const items = await db.query('SELECT * FROM order_items WHERE order_id = ANY($1::int[]) ORDER BY id', [orders.map((o) => o.id)]);
  return orders.map((o) => toDto(o, items.filter((i) => i.order_id === o.id), opts));
}

async function page(whereSql, params, { page: pageNo, size }, opts) {
  const [{ total }] = await db.query(`SELECT COUNT(*)::int AS total FROM orders o ${whereSql}`, params);
  const rows = await db.query(
    `${ORDER_SELECT} ${whereSql} ORDER BY o.created_at DESC, o.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, size, pageNo * size]
  );
  return { content: await attachItems(rows, opts), page: pageNo, size, totalElements: total, totalPages: Math.ceil(total / size) };
}

// WHERE cu filtrul opțional după stare (valorile merg ca parametri, nu lipite în SQL)
function where(conds, params, status) {
  if (status) { params.push(status); conds.push(`o.status = $${params.length}`); }
  return conds.length ? 'WHERE ' + conds.join(' AND ') : '';
}

/** Istoricul comenzilor unui utilizator (cele mai noi primele), opțional doar o anumită stare. */
function listForUser(userId, paging, status) {
  const params = [userId];
  return page(where(['o.user_id = $1'], params, status), params, paging, {});
}
/** Toate comenzile (doar ADMIN), opțional doar o anumită stare. */
function listAll(paging, status) {
  const params = [];
  return page(where([], params, status), params, paging, { withUser: true });
}

/** O comandă; un utilizator obișnuit o vede doar dacă e a lui (altfel 404, ca să nu aflăm că există). */
async function getById(id, { userId, isAdmin }) {
  const rows = await db.query(`${ORDER_SELECT} WHERE o.id = $1`, [id]);
  if (!rows.length || (!isAdmin && rows[0].user_id !== userId)) throw new HttpError(404, 'Order not found');
  const [dto] = await attachItems(rows, { withUser: isAdmin });
  return dto;
}

/**
 * Finalizează cumpărarea din coș. Totul se întâmplă într-o TRANZACȚIE: ori se face tot
 * (comandă + produse + scădere stoc + cod bonus consumat + coș golit), ori nimic.
 * Plata este simulată: din card se păstrează doar ultimele 4 cifre; numărul complet și CVV nu se salvează.
 */
async function placeOrder(userId, { shippingAddress: a, card, deliveryMethodId, promoCode }) {
  const orderId = await db.transaction(async (tx) => {
    // 1) produsele din coș; blocăm rândurile produselor (în ordinea id) ca doi clienți să nu cumpere același ultim stoc
    const cart = await tx.query(
      `SELECT c.product_id, c.quantity, p.name, p.price, p.stock
       FROM cart_items c JOIN products p ON p.id = c.product_id
       WHERE c.user_id = $1 ORDER BY p.id FOR UPDATE OF p`,
      [userId]
    );
    if (!cart.length) throw new HttpError(400, 'The cart is empty');

    // 2) stocul
    const shortages = cart.filter((r) => r.quantity > r.stock)
      .map((r) => ({ field: 'productId', message: `${r.name}: requested ${r.quantity}, available ${r.stock}` }));
    if (shortages.length) throw new HttpError(409, 'Not enough stock for some products', shortages);

    // 3) livrare și cod bonus
    const delivery = await pricing.getDeliveryMethod(tx, deliveryMethodId);
    const subtotalCents = cart.reduce((sum, r) => sum + toCents(r.price) * r.quantity, 0);
    let promo = null;
    let discountCents = 0;
    if (promoCode) ({ promo, discountCents } = await pricing.evaluatePromo(tx, promoCode, { userId, subtotalCents, lock: true }));
    const summary = pricing.buildSummary({ subtotalCents, discountCents, deliveryMethod: delivery, promo, itemsCount: cart.length });

    // 4) comanda
    const [order] = await tx.query(
      `INSERT INTO orders (user_id, subtotal, discount, delivery_cost, total, promo_code_id, promo_code,
                           delivery_method_id, delivery_method_name,
                           ship_full_name, ship_phone, ship_street, ship_city, ship_county, ship_postal_code,
                           card_holder, card_last4)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
      [userId, summary.subtotal, summary.discount, summary.deliveryCost, summary.total,
        promo ? promo.id : null, promo ? promo.code : null, delivery.id, delivery.name,
        a.fullName, a.phone, a.street, a.city, a.county, a.postalCode,
        card.holderName, card.number.slice(-4)]
    );

    // 5) produsele comenzii (cu preț și nume copiate), stocul, codul bonus, coșul
    for (const r of cart) {
      await tx.query('INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity) VALUES ($1,$2,$3,$4,$5)',
        [order.id, r.product_id, r.name, r.price, r.quantity]);
      await tx.query('UPDATE products SET stock = stock - $1 WHERE id = $2', [r.quantity, r.product_id]);
    }
    if (promo) await tx.query('UPDATE promo_codes SET used_count = used_count + 1 WHERE id = $1', [promo.id]);
    await tx.query('DELETE FROM cart_items WHERE user_id = $1', [userId]);
    return order.id;
  });
  return getById(orderId, { userId, isAdmin: false });
}

/** Blochează rândul comenzii pe durata tranzacției, ca două cereri simultane să nu o schimbe în paralel. */
async function lockOrder(tx, id) {
  const rows = await tx.query('SELECT id, user_id, status, promo_code_id FROM orders WHERE id = $1 FOR UPDATE', [id]);
  return rows[0];
}

/** Anulare (în tranzacție): stare CANCELLED, stocul produselor se readuce, codul bonus se eliberează. */
async function cancelLocked(tx, order) {
  const items = await tx.query(
    'SELECT product_id, quantity FROM order_items WHERE order_id = $1 AND product_id IS NOT NULL ORDER BY product_id', [order.id]);
  for (const i of items) await tx.query('UPDATE products SET stock = stock + $1 WHERE id = $2', [i.quantity, i.product_id]);
  if (order.promo_code_id) await tx.query('UPDATE promo_codes SET used_count = GREATEST(used_count - 1, 0) WHERE id = $1', [order.promo_code_id]);
  await tx.query("UPDATE orders SET status = 'CANCELLED', status_updated_at = NOW() WHERE id = $1", [order.id]);
}

/** Anulează o comandă: doar cât este în procesare. Un utilizator o poate anula doar pe a lui (altfel 404); adminul pe oricare. */
async function cancel(id, { userId, isAdmin }) {
  await db.transaction(async (tx) => {
    const order = await lockOrder(tx, id);
    if (!order || (!isAdmin && order.user_id !== userId)) throw new HttpError(404, 'Order not found');
    if (order.status !== 'PROCESSING') {
      throw new HttpError(409, `Only orders in PROCESSING status can be cancelled (current status: ${order.status})`);
    }
    await cancelLocked(tx, order);
  });
  return getById(id, { userId, isAdmin });
}

/** Schimbă starea (ADMIN): PROCESSING -> SHIPPED -> DELIVERED, sau PROCESSING -> CANCELLED. Alte salturi dau 409. */
async function setStatus(id, status, { userId }) {
  await db.transaction(async (tx) => {
    const order = await lockOrder(tx, id);
    if (!order) throw new HttpError(404, 'Order not found');
    const allowed = TRANSITIONS[order.status] || [];
    if (!allowed.includes(status)) {
      throw new HttpError(409, `Cannot change status from ${order.status} to ${status}` +
        (allowed.length ? ` (allowed: ${allowed.join(', ')})` : ' (final status)'));
    }
    if (status === 'CANCELLED') await cancelLocked(tx, order);
    else await tx.query('UPDATE orders SET status = $1, status_updated_at = NOW() WHERE id = $2', [status, id]);
  });
  return getById(id, { userId, isAdmin: true });
}

module.exports = { STATUSES, listForUser, listAll, getById, placeOrder, cancel, setStatus };
