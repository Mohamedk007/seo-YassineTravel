import test from 'node:test';
import assert from 'node:assert/strict';
import { blogTranslationStatus, buildNavigation } from '../apps/web/admin/catalog.js';

test('admin navigation expands registered language datasets', () => {
	const navigation = buildNavigation(
		[
			{ key: 'blog.en', overridden: false },
			{ key: 'blog.fr', overridden: true },
			{ key: 'site.brand', overridden: false },
		],
		['en', 'fr']
	);

	const blog = navigation.find((section) => section.id === 'blog');
	assert.ok(blog);
	assert.equal(blog.items.length, 1);
	assert.deepEqual(blog.items[0].variants.map((variant) => variant.key), ['blog.en', 'blog.fr']);
	assert.equal(blog.items[0].variants[1].overridden, true);
});

test('blog translation status reports stable IDs missing from either language', () => {
	const status = blogTranslationStatus(
		[{ id: 'shared' }, { id: 'english-only' }, { title: 'without-id' }],
		[{ id: 'shared' }, { id: 'french-only' }]
	);

	assert.deepEqual(status, {
		currentCount: 3,
		counterpartCount: 2,
		missingInCounterpart: ['english-only'],
		missingInCurrent: ['french-only'],
	});
});
