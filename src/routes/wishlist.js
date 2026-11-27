const express = require('express');
const Joi = require('joi');
const db = require('../db');
const HttpError = require('../utils/httpError');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/auth');
const productService = require('../services/productService');

const router = express.Router();
router.use(authenticate); // fiecare utilizator are lista lui de favorite (req.user.id)

const productParam = Joi.object({ productId: Joi.number().integer().positive().required() });

// GET /wishlist — produsele favorite (cele mai recent adăugate primele)
router.get('/', asyncHandler(async (req, res) => {
  const rows = await db.query(
    `SELECT ${productService.PRODUCT_COLUMNS} ${productService.PRODUCT_FROM}
     JOIN wishlist_items w ON w.product_id = p.id
     WHERE w.user_id = $1 ORDER BY w.created_at DESC, p.id DESC`,
    [req.user.id]
  );
  res.json(rows.map(productService.toDto));
}));

// POST /wishlist { productId } — adaugă un produs la favorite
router.post('/', validate(Joi.object({ productId: Joi.number().integer().positive().required() })), asyncHandler(async (req, res) => {
  const product = await productService.getById(req.body.productId);
  if (!product) throw new HttpError(404, 'Product not found');
  const inserted = await db.query(
    'INSERT INTO wishlist_items (user_id, product_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING product_id',
    [req.user.id, product.id]
  );
  if (!inserted.length) throw new HttpError(409, 'Product is already in the wishlist');
  res.status(201).json(product);
}));

// DELETE /wishlist/:productId — scoate un produs din favorite
router.delete('/:productId', validate(productParam, 'params'), asyncHandler(async (req, res) => {
  const deleted = await db.query('DELETE FROM wishlist_items WHERE user_id = $1 AND product_id = $2 RETURNING product_id', [req.user.id, req.params.productId]);
  if (!deleted.length) throw new HttpError(404, 'Product is not in the wishlist');
  res.status(204).end();
}));

module.exports = router;
