import test from 'node:test';
import assert from 'node:assert/strict';
import { nextMenuIndex } from './menuKeys.mjs';

test('ArrowDown and ArrowUp move and wrap, Home and End jump', () => {
  assert.equal(nextMenuIndex(3, 0, 'ArrowDown'), 1);
  assert.equal(nextMenuIndex(3, 2, 'ArrowDown'), 0);
  assert.equal(nextMenuIndex(3, 0, 'ArrowUp'), 2);
  assert.equal(nextMenuIndex(3, 1, 'Home'), 0);
  assert.equal(nextMenuIndex(3, 0, 'End'), 2);
});

test('other keys and an empty menu do not move', () => {
  assert.equal(nextMenuIndex(3, 0, 'a'), null);
  assert.equal(nextMenuIndex(0, 0, 'ArrowDown'), null);
});

test('no item focused yet: down goes to the first, up to the last', () => {
  assert.equal(nextMenuIndex(3, -1, 'ArrowDown'), 0);
  assert.equal(nextMenuIndex(3, -1, 'ArrowUp'), 2);
});
