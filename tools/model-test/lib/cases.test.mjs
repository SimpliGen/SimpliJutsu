import assert from 'node:assert/strict';
import test from 'node:test';
import { ffmpegArgs, validateCase } from './cases.mjs';

const ok = { id: 'people-01', mode: 'people', source: { url: 'u', licence: 'Pexels', start: 0, seconds: 5 }, clip: 'clips/people-01.mp4', references: ['refs/mira-sheet.png'], who: 'woman in the red coat', prompt: 'p' };
const all = () => true;

test('a valid case has no problems', () => {
  assert.deepEqual(validateCase(ok, all), []);
});

test('unknown mode, wrong length, missing clip or reference, people without who are each a problem', () => {
  assert.equal(validateCase({ ...ok, mode: 'dance' }, all).length, 1);
  assert.equal(validateCase({ ...ok, source: { ...ok.source, seconds: 3 } }, all).length, 1);
  assert.equal(validateCase({ ...ok, source: { ...ok.source, seconds: 31 } }, all).length, 1);
  assert.equal(validateCase(ok, (p) => p !== ok.clip).length, 1);
  assert.equal(validateCase(ok, (p) => p !== ok.references[0]).length, 1);
  assert.equal(validateCase({ ...ok, who: ' ' }, all).length, 1);
  assert.deepEqual(validateCase({ ...ok, mode: 'motion', who: undefined }, all), []);
});

test('ffmpegArgs cuts, writes 24 fps CFR and keeps sound only when there is some', () => {
  const a = ffmpegArgs('in.mp4', 'out.mp4', 2.5, 5);
  const at = (flag) => a[a.indexOf(flag) + 1];
  assert.equal(at('-ss'), '2.5');
  assert.equal(at('-t'), '5');
  assert.equal(at('-vf'), 'fps=24');
  assert.equal(at('-fps_mode'), 'cfr');
  assert.ok(a.includes('0:a?'), 'optional audio map, so a silent clip still converts');
});
