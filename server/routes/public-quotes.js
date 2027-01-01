import express from 'express';
import { isDatabaseConfigured } from '../db.js';
import { consumeRateLimit } from '../modules/rate-limit.js';
import { acceptPublicQuote, getPublicQuoteByToken, isPublicQuoteToken } from '../modules/public-quotes.js';

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 30;
const fallbackAttempts = new Map();

function clientKey(req) {
  return req.ip || req.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

function fallbackAllowed(req) {
  const now = Date.now();
  const key = clientKey(req);
  for (const [entryKey, entry] of fallbackAttempts) {
    if (entry.resetAt <= now) fallbackAttempts.delete(entryKey);
  }
  const entry = fallbackAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    fallbackAttempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  entry.count += 1;
  return entry.count <= MAX_ATTEMPTS;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));
}

function money(value, currency) {
  return `${escapeHtml(value)} ${escapeHtml(currency)}`;
}

function unavailablePage(message) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Quote unavailable · Yassine Travel</title><style>body{font:16px/1.6 system-ui,sans-serif;margin:0;background:#f7f5f0;color:#24313b}.card{max-width:680px;margin:12vh auto;padding:32px;background:#fff;border:1px solid #e4e0d7;border-radius:12px}h1{font-size:1.6rem}</style></head><body><main class="card"><h1>Quote unavailable</h1><p>${escapeHtml(message)}</p><p>Please contact Yassine Travel if you need help.</p></main></body></html>`;
}

function quotePage(quote, token, notice = '') {
  const rows = quote.lines.map((line) => `<tr><td>${escapeHtml(line.description)}</td><td>${escapeHtml(line.serviceDate || '—')}</td><td>${escapeHtml(line.quantity)}</td><td>${money(line.lineTotalMad, quote.currency)}</td></tr>`).join('');
  const accepted = Boolean(quote.acceptedAt);
  const banner = notice || (accepted ? 'You accepted this quote. The team will follow up to confirm the next steps.' : 'Review the services and total below. Accepting this quote records your approval; it does not confirm a booking or payment.');
  const action = accepted
    ? '<p class="success">Quote accepted</p>'
    : `<button id="accept" type="button">Accept this quote</button><p id="result" role="status" aria-live="polite"></p>`;
  const escapedToken = escapeHtml(token);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>Quote ${escapeHtml(quote.proformaNumber || quote.proformaPublicId)} · Yassine Travel</title><style>*{box-sizing:border-box}body{font:16px/1.55 system-ui,sans-serif;margin:0;background:#f7f5f0;color:#24313b}.card{max-width:820px;margin:32px auto;padding:clamp(20px,5vw,44px);background:#fff;border:1px solid #e4e0d7;border-radius:14px}.brand{font-size:.9rem;letter-spacing:.08em;text-transform:uppercase;color:#7e674b}h1{font-family:Georgia,serif;font-size:clamp(1.8rem,5vw,2.7rem);margin:.4em 0}.muted{color:#63717b}.notice{padding:14px 16px;background:#f5f1e8;border-radius:8px}table{width:100%;border-collapse:collapse;margin:24px 0}th,td{text-align:left;padding:12px 8px;border-bottom:1px solid #e7e5df}th{font-size:.8rem;text-transform:uppercase;color:#657078}.total{display:flex;justify-content:space-between;font-size:1.2rem;font-weight:700;border-top:2px solid #24313b;padding-top:16px}button{border:0;border-radius:6px;padding:13px 20px;background:#21483d;color:white;font:inherit;font-weight:650;cursor:pointer}button:disabled{opacity:.6;cursor:wait}.success{color:#21483d;font-weight:700}.footer{margin-top:30px;font-size:.85rem;color:#63717b}@media(max-width:600px){.card{margin:0;border:0;border-radius:0;min-height:100vh}table{font-size:.9rem}th,td{padding:9px 5px}}</style></head><body><main class="card"><div class="brand">Yassine Travel · Private journeys in Morocco</div><h1>Your travel quote</h1><p class="muted">Prepared for ${escapeHtml(quote.customerName)}${quote.proformaNumber ? ` · Reference ${escapeHtml(quote.proformaNumber)}` : ''}</p><p class="notice">${escapeHtml(banner)}</p><table><thead><tr><th>Service</th><th>Date</th><th>Quantity</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table><p class="total"><span>Total</span><span>${money(quote.totalMad, quote.currency)}</span></p>${action}<p class="footer">This secure link expires ${escapeHtml(new Date(quote.expiresAt).toLocaleDateString('en'))}. It does not expose internal costs, margins, or staff notes.</p></main>${accepted ? '' : `<script>document.getElementById('accept').addEventListener('click',async function(){const button=this;button.disabled=true;const result=document.getElementById('result');result.textContent='Saving your approval…';try{const response=await fetch('/api/public/quotes/${escapedToken}/accept',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});const data=await response.json();if(!response.ok)throw new Error(data.error||'Your approval could not be saved.');result.textContent='Thank you. Your approval has been recorded; this is not yet a confirmed booking.';button.remove();}catch(error){result.textContent=error.message;button.disabled=false;}});</script>`}</body></html>`;
}

async function allowRequest(req, res, next) {
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' });
  if (!isDatabaseConfigured()) {
    if (req.method === 'GET') return res.status(503).type('html').send(unavailablePage('Quote links are temporarily unavailable.'));
    return res.status(503).json({ error: 'Quote links are temporarily unavailable.' });
  }
  try {
    const result = await consumeRateLimit(`public-quotes:${clientKey(req)}`, { limit: MAX_ATTEMPTS, windowMs: WINDOW_MS });
    if (!result.allowed) return res.status(429).json({ error: 'Too many requests. Please try again later.' });
  } catch (error) {
    console.error('[public-quote] shared rate limiter unavailable', { code: error.code });
    if (!fallbackAllowed(req)) return res.status(429).json({ error: 'Too many requests. Please try again later.' });
  }
  return next();
}

export function mountPublicQuoteRoutes(app) {
  app.get('/quote/:token', allowRequest, async (req, res) => {
    if (!isPublicQuoteToken(req.params.token)) return res.status(404).type('html').send(unavailablePage('This quote link is invalid.'));
    try {
      const quote = await getPublicQuoteByToken(req.params.token);
      if (!quote) return res.status(404).type('html').send(unavailablePage('This quote link is not available.'));
      return res.status(200).type('html').send(quotePage(quote, req.params.token));
    } catch (error) {
      const message = error?.code === 'PUBLIC_QUOTE_EXPIRED'
        ? 'This quote link has expired.'
        : error?.code === 'PUBLIC_QUOTE_REVOKED'
          ? 'This quote link has been revoked.'
          : error?.code === 'PUBLIC_QUOTE_UNAVAILABLE'
            ? 'This quote is no longer available.'
            : null;
      if (!message) {
        console.error('[public-quote] quote lookup failed', { code: error?.code || 'UNKNOWN' });
        return res.status(503).type('html').send(unavailablePage('Quote links are temporarily unavailable.'));
      }
      return res.status(410).type('html').send(unavailablePage(message));
    }
  });

  app.post('/api/public/quotes/:token/accept', allowRequest, express.json({ limit: '2kb' }), async (req, res) => {
    if (!isPublicQuoteToken(req.params.token)) return res.status(404).json({ error: 'Quote link not found.' });
    try {
      const result = await acceptPublicQuote(req.params.token);
      if (!result) return res.status(404).json({ error: 'Quote link not found.' });
      return res.json({ accepted: true, alreadyAccepted: result.alreadyAccepted, proformaPublicId: result.quote.proformaPublicId });
    } catch (error) {
      if (['PUBLIC_QUOTE_EXPIRED', 'PUBLIC_QUOTE_REVOKED', 'PUBLIC_QUOTE_UNAVAILABLE'].includes(error?.code)) {
        return res.status(410).json({ error: error.message });
      }
      console.error('[public-quote] acceptance failed', { code: error?.code || 'UNKNOWN' });
      return res.status(503).json({ error: 'Your approval could not be saved. Please try again.' });
    }
  });
}
