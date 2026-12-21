import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateText } from './estimateText.mjs';

// A t that shows which key it was asked for and the vars it filled.
const t = (key, fallback, vars) => `${key}|${(fallback ?? '').replace(/\{\{(\w+)\}\}/g, (m, name) => (vars && name in vars ? String(vars[name]) : m))}`;

test('no clip and no models have their own lines', () => {
  assert.match(estimateText({ variant: 'empty' }, t), /^estimate\.empty\|/);
  assert.match(estimateText({ variant: 'install' }, t), /^estimate\.install\|/);
  assert.match(estimateText({ variant: 'setup' }, t), /^comfy\.estimateSetup\|/);
});

test('with a card name, the line names the card', () => {
  assert.equal(
    estimateText({ minutes: 4, passes: 1, gpuLabel: 'RTX 3060' }, t),
    'estimate.one|Made in one part, time.aboutMinutes|about 4 min on your RTX 3060',
  );
  assert.match(estimateText({ minutes: 8, passes: 2, partSeconds: 5, gpuLabel: 'RTX 3060' }, t), /^estimate\.many\|.*on your RTX 3060$/);
});

test('without a card name, the line says this PC and never ends on "your"', () => {
  const one = estimateText({ minutes: 4, passes: 1, gpuLabel: '' }, t);
  assert.equal(one, 'estimate.oneHere|Made in one part, time.aboutMinutes|about 4 min on this PC');
  const many = estimateText({ minutes: 8, passes: 2, partSeconds: 5, gpuLabel: null }, t);
  assert.equal(many, 'estimate.manyHere|Made in 2 parts of about 5 s of video each, time.aboutMinutes|about 4 min per part on this PC');
  for (const line of [one, many]) assert.doesNotMatch(line, /your\s*$/);
});
