import test from 'node:test';
import assert from 'node:assert/strict';
import { BEFORE_END_MARGIN, beforeTarget } from './compareSync.mjs';

test('the before side is the take time plus where the take starts', () => {
  assert.deepEqual(beforeTarget(2, 6, 22), { time: 8, atEnd: false });
});
test('past the source end it holds just before the end and says so', () => {
  const r = beforeTarget(16.2, 6, 22);
  assert.equal(r.atEnd, true);
  assert.equal(r.time, 22 - BEFORE_END_MARGIN);
});
test('exactly at the end counts as the end', () => {
  assert.equal(beforeTarget(16 - BEFORE_END_MARGIN, 6, 22).atEnd, true);
});
test('an unknown duration does not clamp', () => {
  assert.deepEqual(beforeTarget(30, 6, Number.NaN), { time: 36, atEnd: false });
  assert.deepEqual(beforeTarget(30, 6, undefined), { time: 36, atEnd: false });
  assert.deepEqual(beforeTarget(30, 6, Infinity), { time: 36, atEnd: false });
});
test('a missing offset or time counts as 0, never negative', () => {
  assert.deepEqual(beforeTarget(3, undefined, 22), { time: 3, atEnd: false });
  assert.deepEqual(beforeTarget(Number.NaN, -2, 22), { time: 0, atEnd: false });
});
