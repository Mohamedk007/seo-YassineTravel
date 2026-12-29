import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROUTE_PATHS_BY_LANG } from '../apps/web/src/seo/sitemap.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROUTE_CONFIG = path.join(ROOT, 'apps/web/src/data/route-config.js');
const CLIENT_ROUTES = path.join(ROOT, 'apps/web/src/routes.jsx');
const SSR_ROUTES = path.join(ROOT, 'apps/web/src/routes.server.jsx');

function readRouteKeys(source, exportName) {
	const match = source.match(new RegExp(`export const ${exportName} = \\[([^\\]]+)\\]`));
	assert.ok(match, `${exportName} must remain exported from route-config.js`);
	return [...match[1].matchAll(/'([^']+)'/g)].map(([, key]) => key);
}

test('public client and SSR route tables share complete route keys', async () => {
	const [routeConfig, clientRoutes, ssrRoutes] = await Promise.all([
		fs.readFile(ROUTE_CONFIG, 'utf8'),
		fs.readFile(CLIENT_ROUTES, 'utf8'),
		fs.readFile(SSR_ROUTES, 'utf8'),
	]);
	const keys = [
		...readRouteKeys(routeConfig, 'CONTENT_PAGE_ROUTE_KEYS'),
		...readRouteKeys(routeConfig, 'SERVICE_PAGE_ROUTE_KEYS'),
	];

	assert.equal(new Set(keys).size, keys.length, 'shared route keys must be unique');
	for (const language of Object.keys(ROUTE_PATHS_BY_LANG)) {
		for (const key of keys) {
			assert.ok(ROUTE_PATHS_BY_LANG[language][key], `${language} is missing the ${key} route path`);
		}
	}

	for (const [label, source] of [['client', clientRoutes], ['SSR', ssrRoutes]]) {
		assert.match(source, /CONTENT_PAGE_ROUTE_KEYS/si, `${label} routes must use shared content keys`);
		assert.match(source, /SERVICE_PAGE_ROUTE_KEYS/si, `${label} routes must use shared service keys`);
		assert.match(source, /CONTENT_PAGE_ROUTE_KEYS\.map\(/, `${label} content routes must be derived from shared keys`);
		assert.match(source, /SERVICE_PAGE_ROUTE_KEYS\.map\(/, `${label} service routes must be derived from shared keys`);
	}
});
