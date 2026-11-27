const Joi = require('joi');

// Listă de id-uri: ?supplierId=1,3  sau  ?supplierId=1&supplierId=3  (max. 20)
const idList = Joi.alternatives().try(
  Joi.array().items(Joi.number().integer().positive()).single().max(20),
  Joi.string().pattern(/^\d+(,\d+){0,19}$/).custom((v) => v.split(',').map(Number))
);

const paging = {
  page: Joi.number().integer().min(0).default(0),
  size: Joi.number().integer().min(1).max(100).default(20),
  sort: Joi.string().valid('id', 'name', 'price', 'stock').default('id'),
  order: Joi.string().lowercase().valid('asc', 'desc').default('asc'),
};

// Criteriile de filtrare (Raportarea II). Între criterii se aplică operatorul `operator` (and / or).
const criteria = {
  minPrice: Joi.number().min(0),
  maxPrice: Joi.number().min(0).when('minPrice', { is: Joi.exist(), then: Joi.number().min(Joi.ref('minPrice')).messages({ 'number.min': "'maxPrice' must not be lower than 'minPrice'" }) }),
  inStock: Joi.boolean(),
  minStock: Joi.number().integer().min(0),
  maxStock: Joi.number().integer().min(0).when('minStock', { is: Joi.exist(), then: Joi.number().integer().min(Joi.ref('minStock')).messages({ 'number.min': "'maxStock' must not be lower than 'minStock'" }) }),
  model: Joi.string().trim().min(1).max(100),
  supplierId: idList,
  deliveryMethodId: idList,
  operator: Joi.string().lowercase().valid('and', 'or').default('and'),
};

/** Schema pentru query string. `withCategory`: acceptă și ?categoryId= ca filtru (nu pe /categories/:id/products). */
function listQuery({ withCategory = true, withSearch = false } = {}) {
  const keys = { ...paging, ...criteria };
  if (withCategory) keys.categoryId = idList;
  if (withSearch) keys.q = Joi.string().trim().min(1).max(100).required();
  return Joi.object(keys);
}

/** Transformă query-ul validat în obiectul de filtre pe care îl înțelege productService.list */
function toFilters(query, extra = {}) {
  return {
    ...extra,
    operator: query.operator,
    minPrice: query.minPrice,
    maxPrice: query.maxPrice,
    inStock: query.inStock,
    minStock: query.minStock,
    maxStock: query.maxStock,
    model: query.model,
    supplierIds: query.supplierId,
    deliveryMethodIds: query.deliveryMethodId,
    categoryIds: query.categoryId,
  };
}

module.exports = { listQuery, toFilters };
