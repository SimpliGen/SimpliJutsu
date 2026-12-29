import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { assertHost, HOST_CONTRACT_VERSION } from '../editor/hostContract.mjs';
import { createTranslator } from '../copy/translator.mjs';
import { BUNDLES } from '../copy/locales.mjs';
import { SAVE_INTERVAL_MS } from '../shared/session.mjs';
import { createComfyApi } from './comfyApi.mjs';
import { fakeComfy } from './fakeComfy.fixture.mjs';
import { COMFY_SESSION_KEY, createComfyHost } from './createComfyHost.mjs';

const settle = () => new Promise((resolve) => setImmediate(resolve));
async function until(cond, turns = 200) {
  for (let i = 0; i < turns && !cond(); i += 1) await settle();
  return cond();
}

function memoryStorage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

function make({ storage = memoryStorage(), clientId = 'page-7' } = {}) {
  const comfy = fakeComfy();
  for (const preset of pack.presets) {
    const file = preset.video.workflow.split('/').pop();
    comfy.texts[`/simplijutsu/api/workflow/${file}`] = readFileSync(new URL(`../../workflows/${file}`, import.meta.url), 'utf8');
  }
  comfy.script('POST /simplijutsu/api/clip/probe', { seconds: 5, width: 1920, height: 1080, hasAudio: false, cuts: [] });
  comfy.script('POST /simplijutsu/api/media/probe', { result: { fps: 24, frameCount: 120, hasAudio: false } });
  comfy.script('POST /simplijutsu/api/media/cutWindow', (body) => ({ result: `${body.dir}/${body.args[2]}.mp4` }));
  comfy.script('POST /simplijutsu/api/media/cutSound', { result: null });
  const api = createComfyApi({ fetch: comfy.fetch, WebSocket: comfy.WebSocket });
  const opened = [];
  const host = createComfyHost({
    api,
    pack,
    translator: createTranslator({ bundles: BUNDLES, language: 'en' }),
    guides: { things: '# Things guide', restyle: '# Restyle guide', motion: '# Motion guide' },
    openGuidePanel: (text) => opened.push(text),
    storage,
    clientId,
  });
  return { comfy, api, host, opened, storage };
}

test('the host meets the editor contract as the free edition', () => {
  const { host } = make();
  assert.deepEqual(assertHost(host), []);
  assert.equal(host.edition, 'free');
  assert.equal(host.contractVersion, HOST_CONTRACT_VERSION);
  for (const name of ['clipStrip', 'useBackgroundRemoval', 'copyText', 'dispose']) {
    assert.equal(typeof host[name], 'function', name);
  }
  assert.equal(host.useIncomingClip, undefined, 'nothing hands a clip over in ComfyUI');
  host.dispose();
});

test('there is no estimate in ComfyUI', () => {
  const { host } = make();
  assert.equal(host.useEstimate({ recipeId: 'simplijutsu-people' }, {}), null);
  host.dispose();
});

test('probeClip of a dropped File uploads it, then answers the probe with the upload\'s handle', async () => {
  const { comfy, host } = make();
  const info = await host.probeClip(new File(['v'], 'clip.mp4', { type: 'video/mp4' }));
  assert.equal(info.seconds, 5);
  assert.equal(info.path, 'input/simplijutsu/uploads/clip.mp4');
  assert.equal(comfy.uploads.length, 1);
  host.dispose();
});

test('a dropped picture is taken, not refused', async () => {
  const { host } = make();
  const picture = await host.attachPicture(new File(['p'], 'face.png', { type: 'image/png' }));
  assert.deepEqual(picture, { path: 'input/simplijutsu/uploads/face.png', name: 'face.png' });
  host.dispose();
});

test('the session loads what the browser kept and saves it after the interval', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const storage = memoryStorage({ [COMFY_SESSION_KEY]: JSON.stringify({ mode: 'things' }) });
    const { host } = make({ storage });
    assert.equal(COMFY_SESSION_KEY, 'simplijutsu.session');
    assert.deepEqual(host.session.load(), { mode: 'things' });
    host.session.save({ mode: 'motion' });
    assert.equal(storage.getItem(COMFY_SESSION_KEY), JSON.stringify({ mode: 'things' }), 'not before the interval');
    mock.timers.tick(SAVE_INTERVAL_MS);
    assert.deepEqual(JSON.parse(storage.getItem(COMFY_SESSION_KEY)), { mode: 'motion' });
    host.dispose();
  } finally {
    mock.timers.reset();
  }
});

test('an unreadable kept session starts empty', () => {
  const { host } = make({ storage: memoryStorage({ [COMFY_SESSION_KEY]: '{not json' }) });
  assert.equal(host.session.load(), null);
  host.dispose();
});

test('dispose writes a waiting session save', () => {
  const storage = memoryStorage();
  const { host } = make({ storage });
  host.session.save({ mode: 'people' });
  host.dispose();
  assert.deepEqual(JSON.parse(storage.getItem(COMFY_SESSION_KEY)), { mode: 'people' });
});

test('openGuide opens the mode\'s guide; people has none', () => {
  const { host, opened } = make();
  host.openGuide({ mode: 'things' });
  host.openGuide({ mode: 'people' });
  host.openGuide({ mode: 'restyle' });
  assert.deepEqual(opened, ['# Things guide', '# Restyle guide']);
  host.dispose();
});

test('copyText copies through the browser\'s clipboard, and rejects when there is none', async () => {
  const { host } = make();
  const copied = [];
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (text) => { copied.push(text); } } }, configurable: true });
    await host.copyText('details');
    assert.deepEqual(copied, ['details']);
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
    await assert.rejects(host.copyText('details'));
  } finally {
    if (before) Object.defineProperty(globalThis, 'navigator', before);
    else delete globalThis.navigator;
  }
  host.dispose();
});

const motionRun = {
  recipeId: 'simplijutsu-motion', mode: 'motion',
  clip: { path: 'input/simplijutsu/uploads/a.mp4', start: 0, seconds: 5, width: 1920, height: 1080, hasAudio: false },
  pictures: [{ path: 'input/simplijutsu/uploads/me.png' }], sentence: 'a dancer', switches: {}, removeBackground: false,
  size: null, quality: null, seed: null,
};

test('the run queues its prompt under the page\'s client id, the one the socket listens on', async () => {
  const { comfy, host } = make({ clientId: 'kept-id' });
  try {
    const { takeId } = await host.startRun(motionRun, 'local');
    assert.ok(takeId);
    assert.equal(comfy.queued.length, 1);
    assert.equal(comfy.queued[0].clientId, 'kept-id');
    await until(() => comfy.sockets.length > 0);
    assert.match(comfy.sockets[0].url, /clientId=kept-id/);
  } finally {
    host.dispose();
  }
});

test('a restyle run queues one prompt from its own workflow', async () => {
  const { comfy, host } = make();
  try {
    const { takeId } = await host.startRun({ ...motionRun, recipeId: 'simplijutsu-restyle', mode: 'restyle' }, 'local');
    assert.ok(takeId);
    assert.equal(comfy.queued.length, 1);
    assert.ok(comfy.requests.some((r) => r.path === '/simplijutsu/api/workflow/video_simplijutsu_restyle.json'), 'the restyle workflow is read');
  } finally {
    host.dispose();
  }
});

test('ComfyUI\'s node list is read once for the recipes and the runs, and again when the recipes refresh', async () => {
  const { comfy, host } = make();
  const objectInfoReads = () => comfy.requests.filter((r) => r.method === 'GET' && r.path === '/object_info').length;
  const unsubscribe = host.stores.recipes.subscribe(() => {});
  try {
    await until(() => host.stores.recipes.getSnapshot().recipes.every((r) => r.checking !== true) && objectInfoReads() > 0);
    assert.equal(objectInfoReads(), 1);
    // A run reads the cached list.
    await host.startRun(motionRun, 'local');
    assert.equal(comfy.queued.length, 1);
    assert.equal(objectInfoReads(), 1);
    await host.stores.recipes.refresh();
    assert.equal(objectInfoReads(), 2);
  } finally {
    unsubscribe();
    host.dispose();
  }
});

test('an install that ended asks every recipe again, since recipes share files', async () => {
  // Melvyl, 2026-12-28: after Swap a Person's install, Swap a Thing still offered the 2.0 GB it
  // shares, until the page was left and opened again.
  const { comfy, host } = make();
  comfy.script('POST /simplijutsu/api/models/simplijutsu-people/install', { active: false, file: null, done: 1, count: 1, received: 0, total: 0, error: null });
  comfy.script('GET /simplijutsu/api/models/simplijutsu-people', { files: [], ready: true });
  const before = comfy.requests.length;
  const asked = (id) => comfy.requests.slice(before).some((r) => r.path === `/simplijutsu/api/models/${id}` && r.method === 'GET');
  await host.stores.installs.start('simplijutsu-people');
  await until(() => asked('simplijutsu-people') && asked('simplijutsu-things'));
  for (const id of ['simplijutsu-people', 'simplijutsu-things', 'simplijutsu-motion']) assert.ok(asked(id), id);
  host.dispose();
});

test('a browser that blocks site data still gets a working host, with nothing kept', () => {
  // With site data blocked, merely reading localStorage or sessionStorage throws a SecurityError.
  const names = ['localStorage', 'sessionStorage'];
  const before = Object.fromEntries(names.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)]));
  for (const n of names) {
    Object.defineProperty(globalThis, n, { configurable: true, get() { throw new Error('SecurityError: access is denied'); } });
  }
  try {
    const comfy = fakeComfy();
    const api = createComfyApi({ fetch: comfy.fetch, WebSocket: comfy.WebSocket });
    const host = createComfyHost({ api, pack, translator: createTranslator({ bundles: BUNDLES, language: 'en' }), document: null });
    assert.deepEqual(assertHost(host), []);
    assert.equal(host.session.load(), null);
    host.session.save({ mode: 'people' });
    host.dispose();
  } finally {
    for (const n of names) {
      if (before[n]) Object.defineProperty(globalThis, n, before[n]);
      else delete globalThis[n];
    }
  }
});
