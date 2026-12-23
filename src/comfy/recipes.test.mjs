import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { createComfyApi } from './comfyApi.mjs';
import { fakeComfy } from './fakeComfy.fixture.mjs';
import { requiredClasses } from './nodePacks.mjs';
import { createComfyRecipesStore } from './recipes.mjs';

const settle = () => new Promise((resolve) => setImmediate(resolve));
const IDS = ['simplijutsu-people', 'simplijutsu-things', 'simplijutsu-restyle', 'simplijutsu-motion'];

/** A ComfyUI with every node class every recipe needs, and models present unless `missing` names the preset. */
function setup({ missing = [], without = [], version = '0.42.0' } = {}) {
  const comfy = fakeComfy();
  comfy.stats = { system: { comfyui_version: version } };
  const classes = new Set();
  for (const preset of pack.presets) {
    const file = preset.video.workflow.split('/').pop();
    const text = readFileSync(new URL(`../../workflows/${file}`, import.meta.url), 'utf8');
    comfy.texts[`/simplijutsu/api/workflow/${file}`] = text;
    for (const c of requiredClasses(preset.video, text)) classes.add(c);
  }
  for (const c of without) classes.delete(c);
  comfy.objects = Object.fromEntries([...classes].map((c) => [c, {}]));
  for (const id of IDS) {
    const absent = missing.includes(id);
    comfy.script(`GET /simplijutsu/api/models/${id}`, {
      ready: !absent,
      files: [{ folder: 'vae', filename: `${id}.safetensors`, url: 'https://x/f', bytes: 1e9, present: !absent }],
    });
  }
  const api = createComfyApi({ fetch: comfy.fetch, WebSocket: comfy.WebSocket });
  return { comfy, store: createComfyRecipesStore({ api, pack }) };
}

const modes = (store) => store.getSnapshot().recipes.map((r) => [r.mode, r.checking ? 'checking' : r.ready ? 'ready' : 'not ready']);

test('the four recipes are listed checking, then each turns ready as its answer arrives', async () => {
  const { store } = setup();
  const seen = [];
  store.subscribe(() => seen.push(modes(store)));
  assert.deepEqual(modes(store), [['people', 'checking'], ['things', 'checking'], ['restyle', 'checking'], ['motion', 'checking']]);
  await settle();
  assert.deepEqual(modes(store), [['people', 'ready'], ['things', 'ready'], ['restyle', 'ready'], ['motion', 'ready']]);
  assert.deepEqual(seen[0], [['people', 'ready'], ['things', 'checking'], ['restyle', 'checking'], ['motion', 'checking']]);
  assert.equal(store.getSnapshot().status, 'ready');
});

test('a recipe whose models are missing is not ready and says what is missing', async () => {
  const { store } = setup({ missing: ['simplijutsu-things'] });
  store.subscribe(() => {});
  await settle();
  assert.deepEqual(modes(store), [['people', 'ready'], ['things', 'not ready'], ['restyle', 'ready'], ['motion', 'ready']]);
  const r = store.readinessOf('simplijutsu-things');
  assert.equal(r.ready, false);
  assert.equal(r.missingFiles.length, 1);
  assert.equal(r.installable, true);
});

test('an old ComfyUI and a missing pack each keep every recipe that needs them from running', async () => {
  const old = setup({ version: '0.41.0' });
  old.store.subscribe(() => {});
  await settle();
  assert.equal(old.store.readinessOf('simplijutsu-people').comfyOld, true);
  assert.ok(old.store.getSnapshot().recipes.every((r) => !r.ready));

  const noKj = setup({ without: ['GetImageSizeAndCount'] });
  noKj.store.subscribe(() => {});
  await settle();
  assert.equal(noKj.store.readinessOf('simplijutsu-people').missingPacks[0].name, 'ComfyUI-KJNodes');
});

test('a recipe blocked only by a node pack or an old ComfyUI is marked setup, one missing files is not', async () => {
  const noKj = setup({ without: ['GetImageSizeAndCount'] });
  noKj.store.subscribe(() => {});
  await settle();
  const byId = (store) => Object.fromEntries(store.getSnapshot().recipes.map((r) => [r.id, r.blocker ?? null]));
  assert.equal(byId(noKj.store)['simplijutsu-people'], 'setup');
  assert.equal(byId(noKj.store)['simplijutsu-restyle'], null);
  assert.equal(byId(noKj.store)['simplijutsu-motion'], 'setup');

  const old = setup({ version: '0.41.0' });
  old.store.subscribe(() => {});
  await settle();
  assert.equal(byId(old.store)['simplijutsu-people'], 'setup');

  const noFiles = setup({ missing: ['simplijutsu-things'] });
  noFiles.store.subscribe(() => {});
  await settle();
  assert.equal(byId(noFiles.store)['simplijutsu-things'], null);
});

test('readinessOf is null while a recipe is checking', () => {
  const { store } = setup();
  assert.equal(store.readinessOf('simplijutsu-people'), null);
});

test('refresh asks again for one recipe and publishes the change', async () => {
  const { comfy, store } = setup({ missing: ['simplijutsu-people'] });
  store.subscribe(() => {});
  await settle();
  assert.equal(store.getSnapshot().recipes[0].ready, false);
  comfy.script('GET /simplijutsu/api/models/simplijutsu-people', {
    ready: true, files: [{ folder: 'vae', filename: 'a', url: 'https://x/f', bytes: 1, present: true }],
  });
  const before = comfy.requests.filter((r) => r.path.includes('/models/')).length;
  await store.refresh('simplijutsu-people');
  assert.equal(store.getSnapshot().recipes[0].ready, true);
  assert.equal(comfy.requests.filter((r) => r.path.includes('/models/')).length, before + 1);
});

test('a recipe ComfyUI could not answer for is not ready and says the check failed', async () => {
  const { comfy, store } = setup();
  comfy.script('GET /simplijutsu/api/models/simplijutsu-motion', { status: 500, body: { code: 'boom', message: 'no' } });
  store.subscribe(() => {});
  await settle();
  assert.deepEqual(modes(store), [['people', 'ready'], ['things', 'ready'], ['restyle', 'ready'], ['motion', 'not ready']]);
  assert.equal(store.readinessOf('simplijutsu-motion').checkFailed, true);
});

test('the last subscriber leaving lets the next one ask again', async () => {
  const { comfy, store } = setup();
  const off = store.subscribe(() => {});
  await settle();
  off();
  const asked = comfy.requests.length;
  store.subscribe(() => {});
  await settle();
  assert.ok(comfy.requests.length > asked);
});
