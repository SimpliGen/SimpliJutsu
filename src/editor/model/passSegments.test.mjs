import test from 'node:test';
import assert from 'node:assert/strict';
import { segmentFills, overallPercent } from './passSegments.mjs';

test('one segment per part: done parts full, the current part at its progress, the rest empty', () => {
  assert.deepEqual(segmentFills({ status: 'running', pass: 2, passes: 3, chunkProgress: 40 }), [100, 40, 0]);
  assert.deepEqual(segmentFills({ status: 'running', pass: 1, passes: 1, chunkProgress: 75 }), [75]);
});

test('queued and lost runs are empty, done and joining are full', () => {
  assert.deepEqual(segmentFills({ status: 'queued', pass: 0, passes: 2, chunkProgress: 0 }), [0, 0]);
  assert.deepEqual(segmentFills({ status: 'lost', pass: 2, passes: 2, chunkProgress: 50 }), [0, 0]);
  assert.deepEqual(segmentFills({ status: 'done', pass: 3, passes: 3, chunkProgress: 100 }), [100, 100, 100]);
  assert.deepEqual(segmentFills({ status: 'running', pass: 3, passes: 3, chunkProgress: 100 }), [100, 100, 100]);
});

test('progress is clamped and a missing part count reads as one part', () => {
  assert.deepEqual(segmentFills({ status: 'running', pass: 1, passes: 2, chunkProgress: 180 }), [100, 0]);
  assert.deepEqual(segmentFills({ status: 'running', pass: 1, passes: 0, chunkProgress: 10 }), [10]);
});

test('overallPercent is the mean of the segments', () => {
  assert.equal(overallPercent({ status: 'running', pass: 2, passes: 3, chunkProgress: 50 }), 50);
  assert.equal(overallPercent({ status: 'queued', pass: 0, passes: 2, chunkProgress: 0 }), 0);
});
