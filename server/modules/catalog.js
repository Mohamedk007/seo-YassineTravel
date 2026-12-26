import crypto from 'node:crypto';
import { query } from '../db.js';

const DEFAULT_TIMEZONE = 'Africa/Casablanca';

function publicId() {
  return crypto.randomBytes(16).toString('hex');
}

function maxCapacityFromStaticTour(tour) {
  const match = String(tour?.group || '').match(/(?:up to|maximum of)\s+(\d+)/i);
  return match ? Number(match[1]) : null;
}

function basePriceFromStaticTour(tour) {
  const value = Number(tour?.price);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function operationalTourFields(staticTour) {
  return {
    staticTourId: String(staticTour?.id || '').trim(),
    basePrice: basePriceFromStaticTour(staticTour),
    maxCapacity: maxCapacityFromStaticTour(staticTour),
    currency: 'EUR',
    timezone: process.env.APP_TIMEZONE || DEFAULT_TIMEZONE,
  };
}

export async function ensureTourProduct(connection, staticTour, actorId = null) {
  const fields = operationalTourFields(staticTour);
  if (!fields.staticTourId) {
    const error = new Error('The selected tour has no stable id.');
    error.code = 'VALIDATION';
    throw error;
  }
  await connection.execute(
    `INSERT INTO tour_products
      (public_id, static_tour_id, currency, base_price, max_capacity, timezone, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
    [publicId(), fields.staticTourId, fields.currency, fields.basePrice, fields.maxCapacity, fields.timezone, actorId, actorId]
  );
  const [rows] = await connection.execute(
    `SELECT id, public_id AS publicId, static_tour_id AS staticTourId,
            currency, base_price AS basePrice, max_capacity AS maxCapacity,
            timezone, active
       FROM tour_products WHERE static_tour_id = ? LIMIT 1 FOR UPDATE`,
    [fields.staticTourId]
  );
  return rows[0] || null;
}

export async function listTourProducts(staticTours = []) {
  const products = await query(
    `SELECT public_id AS publicId, static_tour_id AS staticTourId,
            currency, base_price AS basePrice, max_capacity AS maxCapacity,
            timezone, active, createdAt, updatedAt
       FROM (
         SELECT public_id, static_tour_id, currency, base_price, max_capacity,
                timezone, active, created_at AS createdAt, updated_at AS updatedAt
           FROM tour_products
       ) products
      ORDER BY static_tour_id ASC`
  );
  if (!Array.isArray(staticTours) || staticTours.length === 0) return products;

  const productsByTourId = new Map(products.map((product) => [product.staticTourId, product]));
  return staticTours
    .filter((tour) => typeof tour?.id === 'string' && tour.id.trim())
    .map((tour) => {
      const staticTourId = tour.id.trim();
      const product = productsByTourId.get(staticTourId);
      if (product) return { ...product, title: tour.title || staticTourId };
      const fields = operationalTourFields(tour);
      return {
        publicId: null,
        staticTourId: fields.staticTourId,
        title: tour.title || staticTourId,
        currency: fields.currency,
        basePrice: fields.basePrice,
        maxCapacity: fields.maxCapacity,
        timezone: fields.timezone,
        active: 1,
        createdAt: null,
        updatedAt: null,
      };
    });
}
