import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCampaignAttribution, safeLandingPath, safeReferrer } from '../server/routes/public-leads.js';

test('landing paths keep only the path and discard query and fragment', () => {
  assert.equal(safeLandingPath('/fr/contact?email=private@example.test#form'), '/fr/contact');
  assert.equal(safeLandingPath('https://outside.example/tour?token=secret'), '/tour');
  assert.equal(safeLandingPath(''), null);
});

test('referrers retain origin and path but not query or fragment', () => {
  assert.equal(safeReferrer('https://campaign.example/visit?email=private@example.test#form'), 'https://campaign.example/visit');
  assert.equal(safeReferrer('ftp://campaign.example/visit?utm_source=bad'), null);
  assert.equal(safeReferrer('https://user:pass@campaign.example/visit'), null);
});

test('campaign attribution keeps bounded source, medium and campaign values only', () => {
  const attribution = extractCampaignAttribution('https://yassinetravel.com/fr/tours?utm_source=partner&utm_medium=referral&utm_campaign=summer_2027&utm_term=private-email%40example.test');
  assert.deepEqual(attribution, {
    utm_source: 'partner',
    utm_medium: 'referral',
    utm_campaign: 'summer_2027',
  });
  assert.equal(Object.keys(extractCampaignAttribution('mailto:test@example.test?utm_source=bad')).length, 0);
  assert.equal(extractCampaignAttribution(`https://yassinetravel.com/?utm_campaign=${'a'.repeat(150)}`).utm_campaign.length, 120);
});
