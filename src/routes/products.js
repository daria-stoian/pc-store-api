const express = require('express');
const Joi = require('joi');
const db = require('../db');
const HttpError = require('../utils/httpError');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { adminOnly } = require('../middleware/auth');
const productService = require('../services/productService');
const imageService = require('../services/imageService');
const { listQuery: listQueryFor, toFilters } = require('../utils/productQuery');

const router = express.Router();

const idParam = Joi.object({ id: Joi.number().integer().positive().required() });

// Paginare + sortare + filtre (preț, stoc, model, furnizor, livrare, categorie) + operator and/or — vezi utils/productQuery.js
const listQuery = listQueryFor({ withCategory: true });
const searchQuery = listQueryFor({ withCategory: true, withSearch: true });

const productBody = Joi.object({
  name: Joi.string().trim().min(2).max(200).required(),
  description: Joi.string().trim().max(5000).allow('', null),
  // perechi cheie-valoare, diferite pe categorie (ex. { "socket": "AM5", "nuclee": 6 })
  specifications: Joi.object().unknown(true).allow(null).default({}),
  price: Joi.number().precision(2).min(0).max(99999999.99).required(),
  stock: Joi.number().integer().min(0).required(),
  categoryId: Joi.number().integer().positive().required(),
  supplierId: Joi.number().integer().positive().required(),
  deliveryMethodId: Joi.number().integer().positive().required(),
  // adresa pozei: cale locală (/uploads/...) sau URL http(s); gol/null = fără poză.
  // Dacă lipsește la PUT, poza existentă se păstrează. Fișierele se încarcă prin PUT /products/{id}/image.
  imageUrl: Joi.string().trim().max(500).pattern(/^(\/(?!\/)\S*|https?:\/\/\S+)$/).allow('', null)
    .messages({ 'string.pattern.base': "'imageUrl' must be a path starting with / or an http(s) URL" }),
});

// GET /products?page=0&size=20&sort=price&order=asc — public
// Filtre: minPrice, maxPrice, inStock, minStock, maxStock, model, supplierId=1,2, deliveryMethodId=1, categoryId=1,2
// operator=and (implicit: toate criteriile) | or (oricare criteriu).  Ex: /products?minPrice=500&supplierId=1,2&operator=or
router.get('/', validate(listQuery, 'query'), asyncHandler(async (req, res) => {
  res.json(await productService.list(toFilters(req.query), req.query));
}));

// GET /products/search?q=ryzen — trebuie declarat ÎNAINTE de /:id. Acceptă și aceleași filtre.
router.get('/search', validate(searchQuery, 'query'), asyncHandler(async (req, res) => {
  res.json(await productService.list(toFilters(req.query, { q: req.query.q }), req.query));
}));

router.get('/:id', validate(idParam, 'params'), asyncHandler(async (req, res) => {
  const product = await productService.getById(req.params.id);
  if (!product) throw new HttpError(404, 'Product not found');
  res.json(product);
}));

router.post('/', adminOnly, validate(productBody), asyncHandler(async (req, res) => {
  await productService.assertReferencesExist(req.body);
  const id = await productService.create(req.body);
  res.status(201).json(await productService.getById(id));
}));

router.put('/:id', adminOnly, validate(idParam, 'params'), validate(productBody), asyncHandler(async (req, res) => {
  if (!(await productService.getById(req.params.id))) throw new HttpError(404, 'Product not found');
  await productService.assertReferencesExist(req.body);
  // dacă PUT schimbă sau scoate imageUrl, fișierul încărcat înainte nu mai e necesar
  const previous = req.body.imageUrl !== undefined ? await productService.getImageUrl(req.params.id) : null;
  await productService.update(req.params.id, req.body);
  if (previous && previous !== (req.body.imageUrl || null)) await imageService.removeIfUploaded(previous);
  res.json(await productService.getById(req.params.id));
}));

router.delete('/:id', adminOnly, validate(idParam, 'params'), asyncHandler(async (req, res) => {
  const deleted = await db.query('DELETE FROM products WHERE id = $1 RETURNING id, image_url', [req.params.id]);
  if (!deleted.length) throw new HttpError(404, 'Product not found');
  await imageService.removeIfUploaded(deleted[0].image_url); // șterge și fișierul pozei încărcate
  res.status(204).end();
}));

// PUT /products/:id/image — ADMIN. Poza se trimite ca fișier brut în corp (Content-Type: image/png | jpeg | webp | gif | avif, max 3 MB).
// Ordinea contează: întâi se verifică autentificarea, abia apoi se citește fișierul.
router.put('/:id/image', adminOnly, validate(idParam, 'params'),
  express.raw({ type: ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'], limit: imageService.MAX_BYTES }),
  asyncHandler(async (req, res) => {
    const id = req.params.id;
    if (!(await productService.getById(id))) throw new HttpError(404, 'Product not found');
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      throw new HttpError(415, 'Send the image as the raw request body with Content-Type image/png, image/jpeg, image/webp, image/gif or image/avif');
    }
    const kind = imageService.detect(req.body); // verificăm conținutul real, nu doar Content-Type
    if (!kind.ext) {
      throw new HttpError(400, kind.unsupported
        ? `Unsupported image format (${kind.unsupported}). Use PNG, JPEG, WebP, GIF or AVIF`
        : 'The file is not a valid PNG, JPEG, WebP, GIF or AVIF image');
    }
    const ext = kind.ext;
    const previous = await productService.getImageUrl(id);
    const url = await imageService.save(id, req.body, ext);
    await productService.setImage(id, url);
    await imageService.removeIfUploaded(previous); // poza veche încărcată nu mai e necesară
    res.json(await productService.getById(id));
  }));

// DELETE /products/:id/image — ADMIN. Scoate poza produsului (fișierul încărcat se șterge de pe disc).
router.delete('/:id/image', adminOnly, validate(idParam, 'params'), asyncHandler(async (req, res) => {
  const id = req.params.id;
  if (!(await productService.getById(id))) throw new HttpError(404, 'Product not found');
  const previous = await productService.getImageUrl(id);
  await productService.setImage(id, null);
  await imageService.removeIfUploaded(previous);
  res.json(await productService.getById(id));
}));

module.exports = router;
