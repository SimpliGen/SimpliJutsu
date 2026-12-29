import { test } from 'node:test';
import assert from 'node:assert/strict';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { createRecipesStore } from './recipes.mjs';
import { fakeSg, settle } from './fakeSg.fixture.mjs';

const motionId = 'simplijutsu-pack:simplijutsu-motion';
const motionOf = (store) => store.getSnapshot().recipes.find((r) => r.mode === 'motion');
const view = (busy, actions, label = '') => ({ id: motionId, mediaType: 'video', view: { label, detail: '', progress: null, busy, actions } });

test('ready mirrors the preset readiness SimpliGen reports', async () => {
  const sg = fakeSg({ 'presets.readiness': ({ presetId }) => ({ ready: presetId === 'simplijutsu-pack:simplijutsu-things', missing: [] }) });
  const store = createRecipesStore({ sg, pack });
  assert.equal(store.getSnapshot().status, 'loading');
  await store.load();
  const snap = store.getSnapshot();
  assert.equal(snap.status, 'ready');
  assert.deepEqual(snap.recipes.map((r) => [r.mode, r.ready]), [['people', false], ['things', true], ['restyle', false], ['motion', false]]);
  assert.deepEqual(sg.callsOf('presets.readiness'), [
    { presetId: 'simplijutsu-pack:simplijutsu-people', mediaType: 'video' },
    { presetId: 'simplijutsu-pack:simplijutsu-things', mediaType: 'video' },
    { presetId: 'simplijutsu-pack:simplijutsu-restyle', mediaType: 'video' },
    { presetId: 'simplijutsu-pack:simplijutsu-motion', mediaType: 'video' },
  ]);
});

test('every mode is listed at once and each turns usable when its own check answers', async () => {
  const pending = new Map();
  const sg = fakeSg({
    'presets.readiness': ({ presetId }) => new Promise((resolve) => pending.set(presetId, resolve)),
  });
  const store = createRecipesStore({ sg, pack });
  let heard = 0;
  store.subscribe(() => { heard += 1; });
  await settle();
  const first = store.getSnapshot();
  assert.equal(first.status, 'ready');
  assert.deepEqual(first.recipes.map((r) => [r.mode, r.checking, r.ready]), [
    ['people', true, false], ['things', true, false], ['restyle', true, false], ['motion', true, false],
  ]);
  pending.get('simplijutsu-pack:simplijutsu-people')({ ready: true, missing: [] });
  await settle();
  await settle();
  const second = store.getSnapshot();
  assert.deepEqual(second.recipes.map((r) => [r.mode, r.checking, r.ready]), [
    ['people', false, true], ['things', true, false], ['restyle', true, false], ['motion', true, false],
  ], 'people is usable while the others are still being checked');
  pending.get('simplijutsu-pack:simplijutsu-things')({ ready: false, missing: ['x'] });
  await settle();
  await settle();
  pending.get('simplijutsu-pack:simplijutsu-restyle')({ ready: true, missing: [] });
  await settle();
  await settle();
  pending.get('simplijutsu-pack:simplijutsu-motion')({ ready: true, missing: [] });
  await store.load();
  assert.deepEqual(store.getSnapshot().recipes.map((r) => [r.mode, r.checking, r.ready]), [
    ['people', false, true], ['things', false, false], ['restyle', false, true], ['motion', false, true],
  ]);
  assert.ok(heard >= 4, 'subscribers hear the list, then each answer');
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
  sg.emit('presets.view', { id: 'simplijutsu-pack:simplijutsu-motion', mediaType: 'video', view: {} });
  await settle();
  await settle();
  assert.equal(store.getSnapshot().recipes.find((r) => r.mode === 'motion').ready, true);
  assert.ok(heard >= 2);
  sg.emit('presets.view', { id: 'other-pack:other', mediaType: 'video', view: {} });
  await settle();
  assert.equal(sg.callsOf('presets.readiness').length, 5, 'another plugin\'s preset is not asked about');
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
    'simplijutsu-pack:simplijutsu-people', 'simplijutsu-pack:simplijutsu-things', 'simplijutsu-pack:simplijutsu-restyle', 'simplijutsu-pack:simplijutsu-motion',
  ]);
  unsubscribe();
});

test('the presets are unwatched when the last listener leaves, and on dispose', async () => {
  const sg = fakeSg({ 'presets.readiness': { ready: false, missing: [] } });
  const store = createRecipesStore({ sg, pack });
  const a = store.subscribe(() => {});
  const b = store.subscribe(() => {});
  await settle();
  assert.equal(sg.callsOf('presets.watch').length, 4, 'one watch per preset, however many listen');
  a();
  assert.equal(sg.callsOf('presets.unwatch').length, 0);
  b();
  assert.deepEqual(sg.callsOf('presets.unwatch'), [
    { presetId: 'simplijutsu-pack:simplijutsu-people', mediaType: 'video' },
    { presetId: 'simplijutsu-pack:simplijutsu-things', mediaType: 'video' },
    { presetId: 'simplijutsu-pack:simplijutsu-restyle', mediaType: 'video' },
    { presetId: 'simplijutsu-pack:simplijutsu-motion', mediaType: 'video' },
  ]);

  store.subscribe(() => {});
  await settle();
  assert.equal(sg.callsOf('presets.watch').length, 8);
  assert.equal(sg.listenerCount('presets.view'), 1);
  store.dispose();
  assert.equal(sg.callsOf('presets.unwatch').length, 8);
  assert.equal(sg.listenerCount('presets.view'), 0);
  store.dispose();
  assert.equal(sg.callsOf('presets.unwatch').length, 8, 'a second dispose unwatches nothing');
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

// ---- final fix wave: readiness answers out of order ----

test('an older readiness answer that resolves after a newer one is dropped', async () => {
  // Each motion readiness call waits for the test to answer it.
  const pending = [];
  const sg = fakeSg({
    'presets.readiness': ({ presetId }) => (presetId === motionId
      ? new Promise((resolve) => pending.push(resolve))
      : { ready: false, missing: [] }),
  });
  const store = createRecipesStore({ sg, pack });
  const off = store.subscribe(() => {});
  await settle();
  pending.shift()({ ready: false, missing: [] }); // the first load
  await settle();
  await settle();
  assert.equal(store.getSnapshot().status, 'ready');
  sg.emit('presets.view', view(true, ['pause']));
  sg.emit('presets.view', view(false, []));
  await settle();
  assert.equal(pending.length, 2);
  const [older, newer] = pending.splice(0, 2);
  newer({ ready: true, missing: [] });
  await settle();
  older({ ready: false, missing: [] });
  await settle();
  await settle();
  assert.equal(motionOf(store).ready, true);
  off();
});

test('a view that changes neither busy nor the actions does not ask readiness again', async () => {
  const sg = fakeSg({ 'presets.readiness': { ready: false, missing: [] } });
  const store = createRecipesStore({ sg, pack });
  const off = store.subscribe(() => {});
  await store.load();
  await settle();
  const asked = () => sg.callsOf('presets.readiness').filter((a) => a.presetId === motionId).length;
  const before = asked();
  sg.emit('presets.view', view(true, ['pause'], '10%'));
  await settle();
  assert.equal(asked(), before + 1);
  sg.emit('presets.view', view(true, ['pause'], '11%'));
  sg.emit('presets.view', view(true, ['pause'], '12%'));
  await settle();
  assert.equal(asked(), before + 1, 'progress alone is not a reason to ask');
  sg.emit('presets.view', view(false, []));
  await settle();
  assert.equal(asked(), before + 2);
  off();
});

test('an install that ends on one preset asks the others again, since presets share files', async () => {
  // Melvyl, 2026-12-28: after Swap a Person's install, Swap a Thing still offered the 2.0 GB it shares.
  let ready = false;
  const sg = fakeSg({ 'presets.readiness': () => ({ ready, missing: [] }) });
  const store = createRecipesStore({ sg, pack });
  const off = store.subscribe(() => {});
  await store.load();
  await settle();
  const thingsAsked = () => sg.callsOf('presets.readiness').filter((a) => a.presetId === 'simplijutsu-pack:simplijutsu-things').length;
  const before = thingsAsked();
  sg.emit('presets.view', view(true, ['pause']));
  await settle();
  assert.equal(thingsAsked(), before, 'an install starting is no news for the others');
  ready = true;
  sg.emit('presets.view', view(false, []));
  for (let i = 0; i < 6; i++) await settle();
  assert.equal(thingsAsked(), before + 1);
  assert.equal(store.getSnapshot().recipes.find((r) => r.mode === 'things').ready, true);
  off();
});

test('a view during the first load does not lose to the load\'s older answer', async () => {
  const pending = [];
  const sg = fakeSg({
    'presets.readiness': ({ presetId }) => (presetId === motionId
      ? new Promise((resolve) => pending.push(resolve))
      : { ready: false, missing: [] }),
  });
  const store = createRecipesStore({ sg, pack });
  const off = store.subscribe(() => {});
  await settle();
  assert.equal(pending.length, 1, 'the load asks about motion');
  sg.emit('presets.view', view(false, []));
  await settle();
  assert.equal(pending.length, 2);
  pending[1]({ ready: true, missing: [] });
  await settle();
  pending[0]({ ready: false, missing: [] });
  await settle();
  await settle();
  assert.equal(store.getSnapshot().status, 'ready');
  assert.equal(motionOf(store).ready, true);
  off();
});
