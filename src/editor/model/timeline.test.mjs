import test from 'node:test';
import assert from 'node:assert/strict';
import { passTicks, positionToSeconds, nudge, fillFor, snapDrag } from './timeline.mjs';

test('a 20 s trim in 5 s passes has ticks at 5, 10 and 15 from the start', () => {
  assert.deepEqual(passTicks({ start: 2, end: 22 }, 4), [7, 12, 17]);
});
test('one pass has no ticks', () => {
  assert.deepEqual(passTicks({ start: 0, end: 5 }, 1), []);
});
test('positionToSeconds maps and clamps', () => {
  assert.equal(positionToSeconds(50, 200, 40), 10);
  assert.equal(positionToSeconds(-5, 200, 40), 0);
  assert.equal(positionToSeconds(900, 200, 40), 40);
  assert.equal(positionToSeconds(10, 0, 40), 0);
});
test('arrow keys move the end handle 0.1 s and Shift 1 s, inside the mode range', () => {
  assert.deepEqual(nudge({ start: 0, end: 10 }, 'end', 0.1, 40, { min: 4, max: 10 }), { start: 0, end: 10 });
  assert.deepEqual(nudge({ start: 0, end: 8 }, 'end', 1, 40, { min: 4, max: 10 }), { start: 0, end: 9 });
  assert.deepEqual(nudge({ start: 0, end: 4 }, 'end', -0.1, 40, { min: 4, max: 10 }), { start: 0, end: 4 });
});
test('the start handle moves and keeps the length in range', () => {
  assert.deepEqual(nudge({ start: 2, end: 8 }, 'start', 1, 40, { min: 4, max: 10 }), { start: 3, end: 8 });
  assert.deepEqual(nudge({ start: 4, end: 8 }, 'start', 1, 40, { min: 4, max: 10 }), { start: 4, end: 8 });
});
test('pass 2 of 4 at 30% fills the first pass and 30% of the second', () => {
  assert.deepEqual(fillFor({ pass: 2, passes: 4, chunkProgress: 30 }), [1, 0.3, 0, 0]);
});
test('fillFor clamps progress and pass', () => {
  assert.deepEqual(fillFor({ pass: 1, passes: 2, chunkProgress: 150 }), [1, 0]);
  assert.deepEqual(fillFor({ pass: 9, passes: 2, chunkProgress: 50 }), [1, 1]);
  assert.deepEqual(fillFor({ pass: 0, passes: 2, chunkProgress: 50 }), [0, 0]);
});
test('a start handle dragged past the minimum length stops at it rather than staying behind', () => {
  // A fast drag lands well past the limit in one pointer move: the handle pins at end - min.
  assert.deepEqual(nudge({ start: 2, end: 8 }, 'start', 3, 40, { min: 4, max: 10 }), { start: 4, end: 8 });
});

// Snapping: a dragged handle lands where the run is a whole number of seconds long,
// or on the clip's start or end or a hard cut when it comes within reach of one.
const SWAP = { min: 4, max: 30 };
test('a snapped end handle makes the run a whole number of seconds', () => {
  assert.deepEqual(snapDrag({ start: 0, end: 5 }, 'end', 7.3, 20, SWAP), { start: 0, end: 7 });
  assert.deepEqual(snapDrag({ start: 1.5, end: 6.5 }, 'end', 8.9, 20, SWAP), { start: 1.5, end: 8.5 });
});
test('a snapped start handle keeps the end and makes the run whole seconds', () => {
  assert.deepEqual(snapDrag({ start: 0, end: 10 }, 'start', 2.6, 20, SWAP), { start: 3, end: 10 });
});
test('a handle within reach of a hard cut or the clip\'s end lands on it', () => {
  assert.deepEqual(snapDrag({ start: 0, end: 5 }, 'end', 6.05, 20, SWAP, { cuts: [6.2], reach: 0.3 }), { start: 0, end: 6.2 });
  assert.deepEqual(snapDrag({ start: 0, end: 5 }, 'end', 9.5, 9.7, SWAP, { reach: 0.3 }), { start: 0, end: 9.7 });
  assert.deepEqual(snapDrag({ start: 2, end: 9 }, 'start', 0.2, 20, SWAP, { reach: 0.3 }), { start: 0, end: 9 });
});
test('a cut out of reach does not pull the handle', () => {
  assert.deepEqual(snapDrag({ start: 0, end: 5 }, 'end', 6.05, 20, SWAP, { cuts: [6.9], reach: 0.3 }), { start: 0, end: 6 });
});
test('snapping still keeps the run inside the mode\'s range', () => {
  assert.deepEqual(snapDrag({ start: 0, end: 5 }, 'end', 2.2, 20, SWAP), { start: 0, end: 4 });
});
