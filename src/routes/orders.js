const express = require('express');
const Joi = require('joi');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const orderService = require('../services/orderService');

const router = express.Router();
router.use(authenticate);

const idParam = Joi.object({ id: Joi.number().integer().positive().required() });
const pagingQuery = Joi.object({
  page: Joi.number().integer().min(0).default(0),
  size: Joi.number().integer().min(1).max(50).default(10),
  status: Joi.string().uppercase().valid(...orderService.STATUSES), // filtru opțional după stare
});
// Admin: stările în care poate muta o comandă (PROCESSING e doar starea de început)
const statusBody = Joi.object({ status: Joi.string().uppercase().valid('SHIPPED', 'DELIVERED', 'CANCELLED').required() });

/* ---- validări pentru plată (mesaje fără valoarea introdusă, ca să nu se repete datele cardului în răspuns) ---- */
const luhn = (digits) => {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
};

const cardNumber = Joi.string().required().custom((value, helpers) => {
  const digits = value.replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(digits) || !luhn(digits)) return helpers.message('Invalid card number');
  return digits; // în continuare lucrăm cu cifrele, fără spații
}).messages({ 'string.empty': 'Card number is required', 'any.required': 'Card number is required' });

const cardExpiry = Joi.string().required().custom((value, helpers) => {
  const m = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(value.trim());
  if (!m) return helpers.message('Expiry must be in MM/YY format');
  // cardul e valabil până la sfârșitul lunii de expirare
  if (new Date(2000 + Number(m[2]), Number(m[1]), 1) <= new Date()) return helpers.message('The card has expired');
  return value.trim();
}).messages({ 'string.empty': 'Expiry date is required', 'any.required': 'Expiry date is required' });

const checkoutBody = Joi.object({
  shippingAddress: Joi.object({
    fullName: Joi.string().trim().min(2).max(100).required(),
    phone: Joi.string().trim().pattern(/^[0-9+\s().-]{7,20}$/).required().messages({ 'string.pattern.base': 'Invalid phone number' }),
    street: Joi.string().trim().min(3).max(200).required(),
    city: Joi.string().trim().min(2).max(100).required(),
    county: Joi.string().trim().min(2).max(100).required(),
    postalCode: Joi.string().trim().pattern(/^\d{6}$/).required().messages({ 'string.pattern.base': 'Postal code must have 6 digits' }),
  }).required(),
  card: Joi.object({
    holderName: Joi.string().trim().min(2).max(100).required(),
    number: cardNumber,
    expiry: cardExpiry,
    cvv: Joi.string().trim().pattern(/^\d{3,4}$/).required().messages({ 'string.pattern.base': 'CVV must have 3 or 4 digits', 'string.empty': 'CVV is required' }),
  }).required(),
  deliveryMethodId: Joi.number().integer().positive().required(),
  promoCode: Joi.string().trim().max(40).allow('', null),
});

// POST /orders — cumpără produsele din coș (adresă, date card, metodă de livrare, cod bonus opțional)
router.post('/', validate(checkoutBody), asyncHandler(async (req, res) => {
  res.status(201).json(await orderService.placeOrder(req.user.id, req.body));
}));

// GET /orders — istoricul comenzilor mele (cele mai noi primele)
router.get('/', validate(pagingQuery, 'query'), asyncHandler(async (req, res) => {
  res.json(await orderService.listForUser(req.user.id, req.query, req.query.status));
}));

// GET /orders/all — toate comenzile (ADMIN). Declarat ÎNAINTE de /:id.
router.get('/all', authorize('ADMIN'), validate(pagingQuery, 'query'), asyncHandler(async (req, res) => {
  res.json(await orderService.listAll(req.query, req.query.status));
}));

// GET /orders/:id — o comandă (a mea; adminul le vede pe toate)
router.get('/:id', validate(idParam, 'params'), asyncHandler(async (req, res) => {
  res.json(await orderService.getById(req.params.id, { userId: req.user.id, isAdmin: req.user.role === 'ADMIN' }));
}));

// POST /orders/:id/cancel — anulează comanda (doar cât este în procesare; stocul se readuce, codul bonus se eliberează)
router.post('/:id/cancel', validate(idParam, 'params'), asyncHandler(async (req, res) => {
  res.json(await orderService.cancel(req.params.id, { userId: req.user.id, isAdmin: req.user.role === 'ADMIN' }));
}));

// PATCH /orders/:id/status — schimbă starea (ADMIN): PROCESSING -> SHIPPED -> DELIVERED
router.patch('/:id/status', authorize('ADMIN'), validate(idParam, 'params'), validate(statusBody), asyncHandler(async (req, res) => {
  res.json(await orderService.setStatus(req.params.id, req.body.status, { userId: req.user.id }));
}));

module.exports = router;
