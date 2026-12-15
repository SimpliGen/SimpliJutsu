import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSceneChainPlan, resolveSceneChainConfig } from '@simpligen/workflow-core';
import pack from '../../packs/simjutsu-pack.json' with { type: 'json' };
import {
  PACK_ID, presetIdOf, passesFor, recipesFromPack, runAspect, runOptions, createRecipesStore,
} from './recipes.mjs';
import { fakeSg, settle } from './fakeSg.fixture.mjs';

const presetOf = (id) => pack.presets.find((p) => p.id === id);

test('a preset id is the pack id and the recipe id', () => {
  assert.equal(PACK_ID, pack.id);
  assert.equal(presetIdOf('simjutsu-things'), 'simjutsu-pack:simjutsu-things');
});

test('the three recipes come people, things, motion, never offered in the cloud', () => {
  const recipes = recipesFromPack(pack);
  assert.deepEqual(recipes.map((r) => r.mode), ['people', 'things', 'motion']);
  assert.deepEqual(recipes.map((r) => r.id), ['simjutsu-people', 'simjutsu-things', 'simjutsu-motion']);
  for (const r of recipes) {
    assert.equal(r.cloud, false);
    assert.equal(r.ready, false);
  }
});

test('a recipe reads the preset: range, slots, sizes, credit, qualities, sound', () => {
  const [people, things, motion] = recipesFromPack(pack);
  const video = presetOf('simjutsu-people').video;
  assert.equal(people.name, presetOf('simjutsu-people').name);
  assert.deepEqual(people.range, { min: video.duration.min, max: video.duration.max });
  assert.equal(people.slots, video.acceptsReferenceImages.max);
  assert.deepEqual(people.sizes.map((s) => s.label), video.resolutionOptions.map((o) => o.label));
  assert.deepEqual(people.sizes.map((s) => s.index), video.resolutionOptions.map((_, i) => i));
  assert.deepEqual(people.sizes[0].aspects, Object.keys(video.resolutionOptions[0].aspects));
  assert.equal(people.defaultSize, video.defaultResolutionTier);
  assert.equal(people.credit, video.simjutsu.credit);
  assert.equal(people.credit, 'MiniMax H3');
  assert.equal(motion.credit, null);
  assert.equal(people.qualities, null);
  assert.equal(people.sound, 'kept');
  assert.equal(things.sound, 'kept');
  assert.equal(motion.sound, 'new');
});

test('qualities are the preset video block\'s qualities when it has some', () => {
  const qualities = [{ id: 'draft', steps: 4 }, { id: 'final', steps: 8, default: true }];
  const withQualities = {
    ...pack,
    presets: pack.presets.map((p) => (p.id === 'simjutsu-things' ? { ...p, video: { ...p.video, qualities } } : p)),
  };
  const things = recipesFromPack(withQualities).find((r) => r.mode === 'things');
  assert.deepEqual(things.qualities, qualities);
});

test('passesFor counts the scene chain plan the render splits the clip by', () => {
  const [people, , motion] = recipesFromPack(pack);
  const chain = resolveSceneChainConfig(presetOf('simjutsu-people').video, 'video');
  for (const seconds of [4, 5, 6, 12, 30]) {
    assert.equal(people.passesFor(seconds), computeSceneChainPlan({ durationSeconds: seconds, config: chain }).scenes.length);
  }
  assert.equal(people.passesFor(12), 2);
  assert.equal(people.passesFor(30), 6);
  assert.equal(motion.passesFor(10), 1);
  assert.equal(passesFor(presetOf('simjutsu-people').video, 0), 1);
});

test('ready mirrors the preset readiness SimpliGen reports', async () => {
  const sg = fakeSg({ 'presets.readiness': ({ presetId }) => ({ ready: presetId === 'simjutsu-pack:simjutsu-things', missing: [] }) });
  const store = createRecipesStore({ sg, pack });
  assert.equal(store.getSnapshot().status, 'loading');
  await store.load();
  const snap = store.getSnapshot();
  assert.equal(snap.status, 'ready');
  assert.deepEqual(snap.recipes.map((r) => [r.mode, r.ready]), [['people', false], ['things', true], ['motion', false]]);
  assert.deepEqual(sg.callsOf('presets.readiness'), [
    { presetId: 'simjutsu-pack:simjutsu-people', mediaType: 'video' },
    { presetId: 'simjutsu-pack:simjutsu-things', mediaType: 'video' },
    { presetId: 'simjutsu-pack:simjutsu-motion', mediaType: 'video' },
  ]);
});

test('a readiness that fails reads as not ready, and the store still settles', async () => {
  const sg = fakeSg({ 'presets.readiness': () => { throw new Error('no answer'); } });
  const store = createRecipesStore({ sg, pack });
  await store.load();
  assert.equal(store.getSnapshot().status, 'ready');
  assert.ok(store.getSnapshot().recipes.every((r) => r.ready === false));
});

test('a presets.view event for one of the presets asks its readiness again and tells subscribers', async () => {
  let ready = false;
  const sg = fakeSg({ 'presets.readiness': () => ({ ready, missing: [] }) });
  const store = createRecipesStore({ sg, pack });
  let heard = 0;
  const unsubscribe = store.subscribe(() => { heard += 1; });
  await store.load();
  const before = store.getSnapshot();
  assert.equal(store.getSnapshot(), before, 'the snapshot is stable between changes');
  ready = true;
  sg.emit('presets.view', { id: 'simjutsu-pack:simjutsu-motion', mediaType: 'video', view: {} });
  await settle();
  await settle();
  assert.equal(store.getSnapshot().recipes.find((r) => r.mode === 'motion').ready, true);
  assert.ok(heard >= 2);
  sg.emit('presets.view', { id: 'other-pack:other', mediaType: 'video', view: {} });
  await settle();
  assert.equal(sg.callsOf('presets.readiness').length, 4, 'another plugin\'s preset is not asked about');
  unsubscribe();
  assert.equal(sg.listenerCount('presets.view'), 0);
});

test('the first subscriber starts the load and watches the presets', async () => {
  const sg = fakeSg({ 'presets.readiness': { ready: true, missing: [] } });
  const store = createRecipesStore({ sg, pack });
  const unsubscribe = store.subscribe(() => {});
  await settle();
  await settle();
  assert.equal(store.getSnapshot().status, 'ready');
  assert.deepEqual(sg.callsOf('presets.watch').map((a) => a.presetId), [
    'simjutsu-pack:simjutsu-people', 'simjutsu-pack:simjutsu-things', 'simjutsu-pack:simjutsu-motion',
  ]);
  unsubscribe();
});

const input = (over = {}) => ({
  mode: 'people',
  recipeId: 'simjutsu-people',
  clip: { path: 'h-clip', start: 0, seconds: 7, width: 1920, height: 1080, hasAudio: true },
  pictures: [],
  sentence: 'a knight',
  switches: {},
  size: 1,
  quality: null,
  seed: null,
  ...over,
});

test('runAspect is the chosen size\'s offered ratio nearest the clip, else 16:9', () => {
  const [people] = recipesFromPack(pack);
  assert.equal(runAspect(input(), people), '16:9');
  assert.equal(runAspect(input({ clip: { ...input().clip, width: 1080, height: 1920 } }), people), '9:16');
  assert.equal(runAspect(input({ clip: { ...input().clip, width: 2560, height: 1080 } }), people), '21:9');
  assert.equal(runAspect(input({ size: 99 }), people), '16:9');
});

test('runOptions carry the size label, the ratio and the run seconds', () => {
  const [people] = recipesFromPack(pack);
  assert.deepEqual(runOptions(input(), people), { resolution: '544p', aspectRatio: '16:9', durationSeconds: 7 });
  assert.deepEqual(runOptions(input({ seed: 42 }), people), { resolution: '544p', aspectRatio: '16:9', durationSeconds: 7, seed: 42 });
});

test('the presets are unwatched when the last listener leaves, and on dispose', async () => {
  const sg = fakeSg({ 'presets.readiness': { ready: false, missing: [] } });
  const store = createRecipesStore({ sg, pack });
  const a = store.subscribe(() => {});
  const b = store.subscribe(() => {});
  await settle();
  assert.equal(sg.callsOf('presets.watch').length, 3, 'one watch per preset, however many listen');
  a();
  assert.equal(sg.callsOf('presets.unwatch').length, 0);
  b();
  assert.deepEqual(sg.callsOf('presets.unwatch'), [
    { presetId: 'simjutsu-pack:simjutsu-people', mediaType: 'video' },
    { presetId: 'simjutsu-pack:simjutsu-things', mediaType: 'video' },
    { presetId: 'simjutsu-pack:simjutsu-motion', mediaType: 'video' },
  ]);

  store.subscribe(() => {});
  await settle();
  assert.equal(sg.callsOf('presets.watch').length, 6);
  assert.equal(sg.listenerCount('presets.view'), 1);
  store.dispose();
  assert.equal(sg.callsOf('presets.unwatch').length, 6);
  assert.equal(sg.listenerCount('presets.view'), 0);
  store.dispose();
  assert.equal(sg.callsOf('presets.unwatch').length, 6, 'a second dispose unwatches nothing');
});

test('a listener that comes back reads readiness again, so an install finished meanwhile shows ready', async () => {
  let ready = false;
  const sg = fakeSg({ 'presets.readiness': () => ({ ready, missing: [] }) });
  const store = createRecipesStore({ sg, pack });
  const leave = store.subscribe(() => {});
  await settle();
  await settle();
  assert.ok(store.getSnapshot().recipes.every((r) => r.ready === false));
  leave();
  ready = true;
  store.subscribe(() => {});
  await settle();
  await settle();
  assert.ok(store.getSnapshot().recipes.every((r) => r.ready === true));
});
