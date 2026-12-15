import assert from 'node:assert/strict';
import test from 'node:test';
import { tally, toMarkdown } from './tally.mjs';

const cases = [{ id: 'p1', mode: 'people' }, { id: 'p2', mode: 'people' }, { id: 'p3', mode: 'people' }, { id: 'm1', mode: 'motion' }];
const mapping = {
  p1: { A: 'h3-swap/p1.mp4', B: 'wan-replace/p1.mp4' },
  p2: { A: 'wan-replace/p2.mp4', B: 'h3-swap/p2.mp4' },
  p3: { A: 'wan-replace/p3.mp4', B: 'h3-swap/p3.mp4' },
};
const runs = [
  { case: 'p1', candidate: 'h3-swap', ok: true, seconds: 100, peakVramMiB: 20000 },
  { case: 'p2', candidate: 'h3-swap', ok: true, seconds: 300, peakVramMiB: 22000 },
  { case: 'p3', candidate: 'h3-swap', ok: true, seconds: 200, peakVramMiB: 21000 },
  { case: 'p1', candidate: 'wan-replace', ok: true, seconds: 400, peakVramMiB: 25000 },
  { case: 'm1', candidate: 'ltx-v2v', ok: false, seconds: 5, peakVramMiB: 0 },
];

test('picks become wins and abouts-the-same per candidate', () => {
  const rows = tally({ p1: 'A', p2: 'same', p3: 'B' }, mapping, runs, cases);
  const h3 = rows.find((r) => r.candidate === 'h3-swap');
  assert.equal(h3.wins, 2);
  assert.equal(h3.same, 1);
  assert.equal(h3.groups, 3);
  assert.equal(h3.medianSeconds, 200);
  assert.equal(h3.peakVramMiB, 22000);
  assert.equal(rows.find((r) => r.candidate === 'wan-replace').wins, 0);
});

test('a failed run is counted, and an unjudged group counts for nobody', () => {
  const rows = tally({ p1: 'A' }, mapping, runs, cases);
  assert.equal(rows.find((r) => r.candidate === 'ltx-v2v').failed, 1);
  assert.equal(rows.find((r) => r.candidate === 'h3-swap').groups, 1);
});

test('toMarkdown gives each mode its own table', () => {
  const md = toMarkdown(tally({ p1: 'A' }, mapping, runs, cases));
  assert.match(md, /### people/);
  assert.match(md, /### motion/);
  assert.doesNotMatch(md, /[–—]/);
});
