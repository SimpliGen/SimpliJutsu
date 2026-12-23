import { test } from 'node:test';
import assert from 'node:assert/strict';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { estimateFor, estimateKey, createEstimateStore } from './estimate.mjs';
import { recipesFromPack } from '../shared/recipes.mjs';
import { fakeSg, settle } from './fakeSg.fixture.mjs';

const [people] = recipesFromPack(pack);
const input = (over = {}) => ({
  mode: 'people',
  recipeId: 'simplijutsu-people',
  clip: { path: 'h1', start: 0, seconds: 9, width: 1080, height: 1920, hasAudio: true },
  pictures: [],
  sentence: '',
  switches: {},
  size: 2,
  quality: null,
  seed: null,
  ...over,
});

test('estimateFor asks SimpliGen with the run\'s own options', async () => {
  const sg = fakeSg({ 'presets.estimate': { minutes: 12.5 } });
  assert.deepEqual(await estimateFor(sg, input(), people), { minutes: 12.5, gpuLabel: '' });
  assert.deepEqual(sg.callsOf('presets.estimate'), [{
    presetId: 'simplijutsu-pack:simplijutsu-people',
    mediaType: 'video',
    inputs: { options: { resolution: '608p', aspectRatio: '9:16', durationSeconds: (209 - 0.5) / 24 } },
  }]);
});

test('estimateFor is null when SimpliGen has no estimate, or cannot say', async () => {
  assert.equal(await estimateFor(fakeSg({ 'presets.estimate': { minutes: null } }), input(), people), null);
  assert.equal(await estimateFor(fakeSg({ 'presets.estimate': () => { throw new Error('x'); } }), input(), people), null);
  assert.equal(await estimateFor(fakeSg(), null, people), null);
  assert.equal(await estimateFor(fakeSg(), input(), null), null);
});

test('the estimate key changes with what the estimate depends on, and only that', () => {
  assert.equal(estimateKey(input(), people), estimateKey(input({ sentence: 'other words' }), people));
  assert.notEqual(estimateKey(input(), people), estimateKey(input({ size: 0 }), people));
  assert.notEqual(estimateKey(input(), people), estimateKey(input({ clip: { ...input().clip, seconds: 10 } }), people));
  assert.equal(estimateKey(null, people), null);
});

test('the estimate store asks once per key and tells subscribers when it lands', async () => {
  const sg = fakeSg({ 'presets.estimate': { minutes: 4 } });
  const store = createEstimateStore({ sg });
  let heard = 0;
  store.subscribe(() => { heard += 1; });
  const key = estimateKey(input(), people);
  assert.equal(store.get(key), null);
  store.request(input(), people);
  store.request(input(), people);
  await settle();
  assert.deepEqual(store.get(key), { minutes: 4, gpuLabel: '' });
  assert.equal(store.get(key), store.get(key));
  assert.equal(sg.callsOf('presets.estimate').length, 1);
  assert.equal(heard, 1);
});

test('an estimate call that fails is asked again next time', async () => {
  let calls = 0;
  const sg = fakeSg({ 'presets.estimate': () => { calls += 1; if (calls === 1) throw new Error('busy'); return { minutes: 6 }; } });
  const store = createEstimateStore({ sg });
  const key = estimateKey(input(), people);
  store.request(input(), people);
  await settle();
  assert.equal(store.get(key), null);
  store.request(input(), people);
  await settle();
  assert.deepEqual(store.get(key), { minutes: 6, gpuLabel: '' });
  store.request(input(), people);
  await settle();
  assert.equal(sg.callsOf('presets.estimate').length, 2, 'an answer, even a null one, is kept');
});
