import test from 'node:test';
import assert from 'node:assert/strict';

function pageBounds({ page = 1, pageSize = 25 } = {}) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safePageSize = Math.min(100, Math.max(1, Number.parseInt(pageSize, 10) || 25));
  return { page: safePage, pageSize: safePageSize, offset: (safePage - 1) * safePageSize };
}

test('notification outbox pagination is clamped to safe bounds', () => {
  assert.deepEqual(pageBounds({ page: '-2', pageSize: '999' }), { page: 1, pageSize: 100, offset: 0 });
  assert.deepEqual(pageBounds({ page: '3', pageSize: '10' }), { page: 3, pageSize: 10, offset: 20 });
});
