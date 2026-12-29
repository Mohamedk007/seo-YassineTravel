import crypto from 'node:crypto';
import express from 'express';
import { isDatabaseConfigured } from '../db.js';
import { consumeRateLimit } from '../modules/rate-limit.js';
import { createLead, createNewsletterSubscription, createTransfer, createWhatsAppClick, validateLead, validateNewsletter, validateTransfer } from '../modules/leads.js';

const fallbackAttempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 12;

function clientKey(req) {
  return req.ip || req.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

function fallbackAllowed(req) {
  const now = Date.now();
  const key = clientKey(req);
  const entry = fallbackAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    fallbackAttempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  entry.count += 1;
  return entry.count <= MAX_ATTEMPTS;
}

function idempotencyKey(req) {
  return (req.get('idempotency-key') || crypto.randomUUID()).slice(0, 120);
}

function metadata(req, body) {
  return {
    ...body,
    landingPath: body.landingPath || req.get('referer') || null,
    referrer: req.get('referer') || null,
    metadata: {
      tourId: typeof body.metadata?.tourId === 'string' ? body.metadata.tourId.trim().slice(0, 120) : null,
      tourTitle: typeof body.metadata?.tourTitle === 'string' ? body.metadata.tourTitle.trim().slice(0, 200) : null,
      userAgent: req.get('user-agent')?.slice(0, 300) || null,
    },
  };
}

export function mountPublicLeadRoutes(app) {
  const router = express.Router();
  router.use(express.json({ limit: '30kb' }));

  router.use(async (req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
    if (!isDatabaseConfigured()) {
      res.status(503).json({ error: 'Lead capture is temporarily unavailable. Please contact us on WhatsApp.' });
      return;
    }
    try {
      const result = await consumeRateLimit(`public-leads:${clientKey(req)}`, {
        limit: MAX_ATTEMPTS,
        windowMs: WINDOW_MS,
      });
      if (!result.allowed) {
        res.status(429).json({ error: 'Too many requests. Please try again later.' });
        return;
      }
    } catch (error) {
      // A missing/unavailable limiter must not take lead capture down. Keep a
      // bounded per-process fallback until the database limiter is restored.
      console.error('[public-lead] shared rate limiter unavailable', { code: error.code });
      if (!fallbackAllowed(req)) {
        res.status(429).json({ error: 'Too many requests. Please try again later.' });
        return;
      }
    }
    next();
  });

  router.post('/whatsapp-clicks', async (req, res) => {
    const locale = req.body?.locale === 'fr' ? 'fr' : 'en';
    const landingPath = typeof req.body?.landingPath === 'string' ? req.body.landingPath.slice(0, 500) : null;
    const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 10000) || null : null;
    try {
      const result = await createWhatsAppClick({ locale, landingPath, message, referrer: req.get('referer') || null });
      res.status(201).json({ ok: true, reference: result.reference, enquiryId: result.publicId });
    } catch (error) {
      console.error('[public-lead] WhatsApp click failed', { code: error.code });
      res.status(503).json({ error: 'WhatsApp contact tracking is temporarily unavailable.' });
    }
  });

  router.post('/inquiries', async (req, res) => {
    const { errors, value } = validateLead(metadata(req, req.body));
    if (errors.length) {
      res.status(422).json({ error: 'Please check the highlighted information.', details: errors });
      return;
    }
    try {
      const result = await createLead(value, { source: 'quote', idempotencyKey: idempotencyKey(req) });
      res.status(result.duplicate ? 200 : 201).json({ ok: true, reference: result.reference, enquiryId: result.publicId, proformaId: result.proformaPublicId, duplicate: result.duplicate });
    } catch (error) {
      console.error('[public-lead] inquiry failed', { code: error.code });
      res.status(503).json({ error: 'We could not save your request. Please retry or contact us on WhatsApp.' });
    }
  });

  router.post('/transfers', async (req, res) => {
    const { errors, value } = validateTransfer(metadata(req, req.body));
    if (errors.length) {
      res.status(422).json({ error: 'Please check the transfer information.', details: errors });
      return;
    }
    try {
      const result = await createTransfer(value, { idempotencyKey: idempotencyKey(req) });
      res.status(result.duplicate ? 200 : 201).json({ ok: true, reference: result.reference, enquiryId: result.publicId, proformaId: result.proformaPublicId, duplicate: result.duplicate });
    } catch (error) {
      console.error('[public-lead] transfer failed', { code: error.code });
      res.status(503).json({ error: 'We could not save your request. Please retry or contact us on WhatsApp.' });
    }
  });

  router.post('/newsletter', async (req, res) => {
    const { errors, value } = validateNewsletter({ ...req.body, sourcePath: req.get('referer')?.slice(0, 500) || null });
    if (errors.length) {
      res.status(422).json({ error: 'Please check your email and consent.', details: errors });
      return;
    }
    try {
      const result = await createNewsletterSubscription(value, { idempotencyKey: idempotencyKey(req) });
      res.status(result.duplicate ? 200 : 201).json({ ok: true, duplicate: result.duplicate });
    } catch (error) {
      console.error('[public-lead] newsletter failed', { code: error.code });
      res.status(503).json({ error: 'Subscription could not be saved. Please try again.' });
    }
  });

  app.use('/api/public', router);
}
