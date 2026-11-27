const express = require('express');
const Joi = require('joi');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/auth');
const cartService = require('../services/cartService');

const router = express.Router();
router.use(authenticate); // tot coșul cere autentificare; fiecare utilizator vede doar coșul lui (req.user.id)

const productParam = Joi.object({ productId: Joi.number().integer().positive().required() });
const quantity = Joi.number().integer().min(1).max(100);
const cartQuery = Joi.object({
  deliveryMethodId: Joi.number().integer().positive(),
  promoCode: Joi.string().trim().max(40).allow(''),
});

// GET /cart?deliveryMethodId=2&promoCode=WELCOME10 — produsele din coș + sumarul comenzii (cu costul de livrare)
router.get('/', validate(cartQuery, 'query'), asyncHandler(async (req, res) => {
  res.json(await cartService.getCart(req.user.id, req.query));
}));

// POST /cart/items { productId, quantity } — adaugă produsul (dacă există deja, cantitatea crește)
router.post('/items', validate(Joi.object({ productId: Joi.number().integer().positive().required(), quantity: quantity.default(1) })),
  asyncHandler(async (req, res) => {
    await cartService.addItem(req.user.id, req.body.productId, req.body.quantity);
    res.status(201).json(await cartService.getCart(req.user.id));
  }));

// PUT /cart/items/:productId { quantity } — setează cantitatea
router.put('/items/:productId', validate(productParam, 'params'), validate(Joi.object({ quantity: quantity.required() })),
  asyncHandler(async (req, res) => {
    await cartService.setQuantity(req.user.id, req.params.productId, req.body.quantity);
    res.json(await cartService.getCart(req.user.id));
  }));

// DELETE /cart/items/:productId — scoate un produs din coș
router.delete('/items/:productId', validate(productParam, 'params'), asyncHandler(async (req, res) => {
  await cartService.removeItem(req.user.id, req.params.productId);
  res.status(204).end();
}));

// DELETE /cart — golește coșul
router.delete('/', asyncHandler(async (req, res) => {
  await cartService.clear(req.user.id);
  res.status(204).end();
}));

module.exports = router;
