import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WHOLE_CLIP_TOLERANCE_S, needsTrim } from './clipWindow.mjs';

test('a window that starts after the clip\'s start is always cut', () => {
  assert.equal(needsTrim({ start: 2, seconds: 5 }, 12), true);
  assert.equal(needsTrim({ start: 0.01, seconds: 12 }, 12), true);
});

test('a window from the start that covers the clip, give or take the tolerance, is the whole clip', () => {
  assert.equal(WHOLE_CLIP_TOLERANCE_S, 0.05);
  assert.equal(needsTrim({ start: 0, seconds: 12 }, 12), false);
  assert.equal(needsTrim({ start: 0, seconds: 11.96 }, 12), false);
  assert.equal(needsTrim({ start: 0, seconds: 12.4 }, 12), false);
});

test('a window shorter than the clip is cut', () => {
  assert.equal(needsTrim({ start: 0, seconds: 7 }, 12), true);
  assert.equal(needsTrim({ start: 0, seconds: 11.9 }, 12), true);
});

test('a clip whose length is not known is cut, so the run never sees more than its window', () => {
  for (const unknown of [undefined, Number.NaN, 'x']) {
    assert.equal(needsTrim({ start: 0, seconds: 5 }, unknown), true);
  }
});
