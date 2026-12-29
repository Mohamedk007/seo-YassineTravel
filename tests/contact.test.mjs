import test from 'node:test';
import assert from 'node:assert/strict';
import { getWhatsAppPageMessage, waLink } from '../apps/web/src/data/contact.js';

test('WhatsApp page messages preserve localized page context', () => {
  assert.match(getWhatsAppPageMessage('/fr/contact', 'fr'), /Bonjour/);
  assert.match(getWhatsAppPageMessage('/fr/contact', 'fr'), /\/fr\/contact/);
  assert.match(getWhatsAppPageMessage('/contact', 'en'), /Hello/);
  assert.match(getWhatsAppPageMessage('/contact', 'en'), /\/contact/);
});

test('waLink URL-encodes contextual messages and accepts explicit messages', () => {
  const contextual = getWhatsAppPageMessage('/blog/morocco', 'en');
  const encoded = encodeURIComponent(contextual);
  assert.equal(waLink(contextual), `https://wa.me/212645945717?text=${encoded}`);
  assert.match(waLink('Custom request: 2 days'), /Custom%20request%3A%202%20days/);
});
