import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { planRuns, substitute } from './runs.mjs';

const cases = [{ id: 'people-01', mode: 'people' }, { id: 'things-01', mode: 'things' }];
const candidates = [
  { id: 'h3-swap', modes: ['people', 'things'] },
  { id: 'wan-replace', modes: ['people'] },
  { id: 'ltx-v2v', modes: ['motion', 'things'] },
];

test('planRuns pairs a people case only with the candidates that do people', () => {
  const runs = planRuns(cases, candidates, { outRoot: '/o', only: 'people' });
  assert.deepEqual(runs.map((r) => r.candidate), ['h3-swap', 'wan-replace']);
  assert.equal(runs[0].out, path.join('/o', 'h3-swap', 'people-01.mp4'));
});

test('planRuns skips a run whose output already exists', () => {
  const done = path.join('/o', 'h3-swap', 'people-01.mp4');
  const runs = planRuns(cases, candidates, { outRoot: '/o', exists: (p) => p === done });
  assert.deepEqual(runs.map((r) => `${r.candidate}:${r.case}`), ['wan-replace:people-01', 'h3-swap:things-01', 'ltx-v2v:things-01']);
});

test('substitute fills sentences, keeps numbers numbers, and keeps a portrait clip portrait', () => {
  const wf = { 1: { inputs: { text: 'Replace only the {{who}} in <Video 1>.', length: '{{frames}}', width: '{{width}}', height: '{{height}}', keep: 3 } } };
  const out = substitute(wf, { who: 'man in the black t-shirt', frames: 121, width: 480, height: 848 });
  assert.equal(out[1].inputs.text, 'Replace only the man in the black t-shirt in <Video 1>.');
  assert.equal(out[1].inputs.length, 121);
  assert.equal(out[1].inputs.width, 480);
  assert.equal(out[1].inputs.height, 848);
  assert.equal(out[1].inputs.keep, 3);
});

test('substitute throws naming a placeholder with no value', () => {
  assert.throws(() => substitute({ 1: { inputs: { seed: '{{seed}}' } } }, {}), /missing value for \{\{seed\}\}/);
});

test('planRuns leaves out a candidate the case skips', () => {
  const runs = planRuns([{ id: 'motion-02', mode: 'motion', skip: ['ltx-v2v'] }], candidates, { outRoot: '/o' });
  assert.deepEqual(runs, []);
});
