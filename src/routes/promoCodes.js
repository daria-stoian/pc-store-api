const express = require('express');
const Joi = require('joi');
const db = require('../db');
const HttpError = require('../utils/httpError');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { adminOnly } = require('../middleware/auth');

const router = express.Router();
router.use(adminOnly); // codurile bonus se administrează doar de admin; utilizatorii le aplică în coș / la comandă

const idParam = Joi.object({ id: Joi.number().integer().positive().required() });

const promoBody = Joi.object({
  code: Joi.string().trim().uppercase().pattern(/^[A-Z0-9_-]{3,40}$/).required()
    .messages({ 'string.pattern.base': 'Code must have 3-40 characters: letters, digits, _ or -' }),
  description: Joi.string().trim().max(255).allow('', null),
  discountPercent: Joi.number().integer().min(1).max(100).required(),
  minOrderAmount: Joi.number().min(0).max(99999999.99).default(0),
  maxUses: Joi.number().integer().min(1).allow(null).default(null),
  validFrom: Joi.date().iso().allow(null).default(null),
  validUntil: Joi.date().iso().allow(null).default(null)
    .when('validFrom', { is: Joi.date().required(), then: Joi.date().iso().greater(Joi.ref('validFrom')).allow(null) }),
  onePerUser: Joi.boolean().default(true),
  active: Joi.boolean().default(true),
});

const toDto = (r) => ({
  id: r.id,
  code: r.code,
  description: r.description,
  discountPercent: r.discount_percent,
  minOrderAmount: r.min_order_amount,
  maxUses: r.max_uses,
  usedCount: r.used_count,
  validFrom: r.valid_from,
  validUntil: r.valid_until,
  onePerUser: r.one_per_user,
  active: r.active,
});

const values = (b) => [b.code, b.description || null, b.discountPercent, b.minOrderAmount, b.maxUses, b.validFrom, b.validUntil, b.onePerUser, b.active];

async function findOr404(id) {
  const rows = await db.query('SELECT * FROM promo_codes WHERE id = $1', [id]);
  if (!rows.length) throw new HttpError(404, 'Promo code not found');
  return toDto(rows[0]);
}

router.get('/', asyncHandler(async (req, res) => {
  res.json((await db.query('SELECT * FROM promo_codes ORDER BY id')).map(toDto));
}));

router.get('/:id', validate(idParam, 'params'), asyncHandler(async (req, res) => res.json(await findOr404(req.params.id))));

router.post('/', validate(promoBody), asyncHandler(async (req, res) => {
  const [created] = await db.query(
    `INSERT INTO promo_codes (code, description, discount_percent, min_order_amount, max_uses, valid_from, valid_until, one_per_user, active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, values(req.body));
  res.status(201).json(await findOr404(created.id));
}));

router.put('/:id', validate(idParam, 'params'), validate(promoBody), asyncHandler(async (req, res) => {
  await findOr404(req.params.id);
  await db.query(
    `UPDATE promo_codes SET code=$1, description=$2, discount_percent=$3, min_order_amount=$4, max_uses=$5,
            valid_from=$6, valid_until=$7, one_per_user=$8, active=$9 WHERE id=$10`, [...values(req.body), req.params.id]);
  res.json(await findOr404(req.params.id));
}));

// Comenzile deja făcute păstrează textul codului (promo_code_id devine NULL).
router.delete('/:id', validate(idParam, 'params'), asyncHandler(async (req, res) => {
  const deleted = await db.query('DELETE FROM promo_codes WHERE id = $1 RETURNING id', [req.params.id]);
  if (!deleted.length) throw new HttpError(404, 'Promo code not found');
  res.status(204).end();
}));

module.exports = router;
