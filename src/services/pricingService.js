// Calcule comune pentru coș și finalizarea comenzii: metoda de livrare, codul bonus, totaluri.
const HttpError = require('../utils/httpError');
const { toCents, fromCents } = require('../utils/money');

/**
 * Metoda de livrare aleasă. Fără id se folosește metoda implicită (prima, cea cu id-ul cel mai mic).
 * `q` = obiect cu `query(sql, params)` (db sau o tranzacție).
 */
async function getDeliveryMethod(q, id) {
  if (id !== undefined && id !== null) {
    const rows = await q.query('SELECT id, name, cost FROM delivery_methods WHERE id = $1', [id]);
    if (!rows.length) throw new HttpError(400, 'Invalid delivery method', [{ field: 'deliveryMethodId', message: `No record with id ${id}` }]);
    return rows[0];
  }
  const rows = await q.query('SELECT id, name, cost FROM delivery_methods ORDER BY id LIMIT 1');
  return rows[0] || null;
}

const promoError = (message) => new HttpError(400, `Promo code cannot be used: ${message}`, [{ field: 'promoCode', message }]);

/**
 * Verifică condițiile codului bonus și calculează reducerea (procent din valoarea produselor, fără livrare).
 * Condiții: există, activ, în perioada de valabilitate, limita de utilizări, valoare minimă a comenzii,
 * o singură utilizare per cont (dacă e setat). Cu lock=true rândul codului se blochează până la finalul tranzacției.
 */
async function evaluatePromo(q, rawCode, { userId, subtotalCents, lock = false }) {
  const code = String(rawCode).trim().toUpperCase();
  const rows = await q.query(`SELECT * FROM promo_codes WHERE code = $1${lock ? ' FOR UPDATE' : ''}`, [code]);
  const promo = rows[0];
  if (!promo) throw promoError('code does not exist');
  const now = new Date();
  if (!promo.active) throw promoError('code is not active');
  if (promo.valid_from && promo.valid_from > now) throw promoError('code is not valid yet');
  if (promo.valid_until && promo.valid_until < now) throw promoError('code has expired');
  if (promo.max_uses !== null && promo.used_count >= promo.max_uses) throw promoError('usage limit reached');
  if (subtotalCents < toCents(promo.min_order_amount)) {
    throw promoError(`minimum order amount is ${Number(promo.min_order_amount).toFixed(2)} lei`);
  }
  if (promo.one_per_user) {
    const used = await q.query("SELECT 1 FROM orders WHERE user_id = $1 AND promo_code_id = $2 AND status <> 'CANCELLED' LIMIT 1", [userId, promo.id]);
    if (used.length) throw promoError('code was already used on this account');
  }
  return { promo, discountCents: Math.round((subtotalCents * promo.discount_percent) / 100) };
}

/** Totaluri în bani (cenți) -> sumar cu numere zecimale. Livrarea nu se taxează pentru un coș gol. */
function buildSummary({ subtotalCents, discountCents = 0, deliveryMethod, promo = null, itemsCount }) {
  const deliveryCents = itemsCount > 0 && deliveryMethod ? toCents(deliveryMethod.cost) : 0;
  return {
    itemsCount,
    subtotal: fromCents(subtotalCents),
    promo: promo ? { code: promo.code, discountPercent: promo.discount_percent } : null,
    discount: fromCents(discountCents),
    deliveryMethod: deliveryMethod ? { id: deliveryMethod.id, name: deliveryMethod.name, cost: deliveryMethod.cost } : null,
    deliveryCost: fromCents(deliveryCents),
    total: fromCents(subtotalCents - discountCents + deliveryCents),
  };
}

module.exports = { getDeliveryMethod, evaluatePromo, buildSummary };
