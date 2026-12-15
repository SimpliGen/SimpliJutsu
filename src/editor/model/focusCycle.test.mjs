import test from 'node:test';
import assert from 'node:assert/strict';
import { nextTrapIndex } from './focusCycle.mjs';

test('Tab moves forward and wraps from the last item to the first', () => {
  assert.equal(nextTrapIndex(3, 0, false), 1);
  assert.equal(nextTrapIndex(3, 2, false), 0);
});

test('Shift+Tab moves back and wraps from the first item to the last', () => {
  assert.equal(nextTrapIndex(3, 2, true), 1);
  assert.equal(nextTrapIndex(3, 0, true), 2);
});

test('focus outside the items goes to the first (Tab) or the last (Shift+Tab)', () => {
  assert.equal(nextTrapIndex(3, -1, false), 0);
  assert.equal(nextTrapIndex(3, -1, true), 2);
});

test('nothing to focus returns null', () => {
  assert.equal(nextTrapIndex(0, -1, false), null);
});
