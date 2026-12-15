import test from 'node:test';
import assert from 'node:assert/strict';
import { thumbFor } from './scrollThumb.mjs';

test('nothing to scroll means no thumb', () => {
  assert.equal(thumbFor(0, 400, 400), null);
  assert.equal(thumbFor(0, 300, 400), null);
  assert.equal(thumbFor(0, 400, 0), null);
});
test('the thumb is the visible share and tracks the scroll position', () => {
  assert.deepEqual(thumbFor(0, 800, 400), { top: 0, height: 200 });
  assert.deepEqual(thumbFor(400, 800, 400), { top: 200, height: 200 });
  assert.deepEqual(thumbFor(200, 800, 400), { top: 100, height: 200 });
});
test('a long page keeps a grabbable minimum height', () => {
  assert.equal(thumbFor(0, 100000, 400).height, 24);
});
