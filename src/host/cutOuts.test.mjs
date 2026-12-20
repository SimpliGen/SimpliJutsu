import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCutOuts, CACHE_KEY, CACHE_LIMIT } from './cutOuts.mjs';
import { fakeSg, settle, toolkitError } from './fakeSg.fixture.mjs';

const MODEL_BYTES = 972666916;
const model = (over = {}) => ({ installed: false, bytes: MODEL_BYTES, downloading: false, progress: null, ...over });

/** A fake whose storage keeps what is set, and whose cut-out of `p` is `p-bg`. */
function setup(answers = {}, { stored = null } = {}) {
  const memory = new Map(stored ? [[CACHE_KEY, stored]] : []);
  let clock = 1000;
  const sg = fakeSg({
    'media.removeBackgroundModel': model({ installed: true }),
    'media.installRemoveBackgroundModel': { started: true },
    'media.removeBackground': ({ handle }) => ({ handle: `${handle}-bg`, name: 'cutout.png', kind: 'image', url: `sg-plugin://simplijutsu/@file/${handle}-bg` }),
    'files.info': ({ handle }) => ({ name: 'cutout.png', kind: 'image', bytes: 1, url: `sg-plugin://simplijutsu/@file/${handle}` }),
    'storage.get': ({ key }) => memory.get(key) ?? null,
    'storage.set': ({ key, value }) => { memory.set(key, structuredClone(value)); return { stored: true }; },
    'media.delete': true,
    ...answers,
  });
  const cutOuts = createCutOuts({ sg, now: () => { clock += 1; return clock; } });
  return { sg, cutOuts, cache: () => memory.get(CACHE_KEY) ?? null };
}

/** Read the model state once and let SimpliGen's answer land. */
async function known(cutOuts) {
  cutOuts.getState();
  await settle();
  return cutOuts.getState();
}

test('older SimpliGen is not offered', async () => {
  for (const code of ['unknown_method', 'permission_denied']) {
    const { sg, cutOuts } = setup({ 'media.removeBackgroundModel': () => { throw toolkitError(code); } });
    assert.deepEqual(cutOuts.getState(), { offered: false, installed: false, bytes: null, progress: null });
    await settle();
    assert.equal(cutOuts.getState().offered, false);
    await settle();
    assert.equal(sg.callsOf('media.removeBackgroundModel').length, 1, 'asked once, never again');
    sg.emit('media.backgroundModel', model({ installed: true }));
    assert.equal(cutOuts.getState().offered, false, 'for good');
    await cutOuts.startInstallIfNeeded();
    assert.equal(sg.callsOf('media.installRemoveBackgroundModel').length, 0);
  }
});

test('a toolkit without the calls is not offered either', async () => {
  const { sg, cutOuts } = setup();
  delete sg.media.removeBackgroundModel;
  assert.equal((await known(cutOuts)).offered, false);
});

test('the model state is read once, then follows the event', async () => {
  const { sg, cutOuts } = setup({ 'media.removeBackgroundModel': model() });
  let heard = 0;
  cutOuts.subscribe(() => { heard += 1; });
  assert.equal(sg.calls.length, 0, 'nothing is asked before the state is read');
  const first = await known(cutOuts);
  assert.deepEqual(first, { offered: true, installed: false, bytes: MODEL_BYTES, progress: null });
  assert.equal(cutOuts.getState(), first, 'the same object while nothing changes');
  assert.equal(sg.callsOf('media.removeBackgroundModel').length, 1);
  sg.emit('media.backgroundModel', model({ downloading: true, progress: 0.25 }));
  assert.deepEqual(cutOuts.getState(), { offered: true, installed: false, bytes: MODEL_BYTES, progress: 0.25 });
  assert.equal(heard, 2);
  cutOuts.dispose();
  assert.equal(sg.listenerCount('media.backgroundModel'), 0);
});

test('prepare cuts once and reuses the cut-out', async () => {
  let active = 0;
  let most = 0;
  const { sg, cutOuts, cache } = setup({
    'media.removeBackground': async ({ handle }) => {
      active += 1;
      most = Math.max(most, active);
      await settle();
      active -= 1;
      return { handle: `${handle}-bg`, name: 'cutout.png', kind: 'image', url: 'u' };
    },
  });
  assert.deepEqual(await cutOuts.prepare(['p1', 'p2']), ['p1-bg', 'p2-bg']);
  assert.equal(most, 1, 'one cut at a time: SimpliGen answers busy to a second');
  assert.deepEqual(sg.callsOf('media.removeBackground'), [{ handle: 'p1' }, { handle: 'p2' }]);
  assert.deepEqual(Object.keys(cache()), ['p1', 'p2']);
  assert.equal(cache().p1.handle, 'p1-bg');
  assert.equal(typeof cache().p1.at, 'number');

  assert.deepEqual(await cutOuts.prepare(['p2', 'p1']), ['p2-bg', 'p1-bg']);
  assert.equal(sg.callsOf('media.removeBackground').length, 2, 'nothing is cut again');
  assert.deepEqual(sg.callsOf('files.info'), [{ handle: 'p2-bg' }, { handle: 'p1-bg' }]);
});

test('a cut-out that is gone is cut again', async () => {
  const { sg, cutOuts, cache } = setup({
    'files.info': () => { throw toolkitError('not_found'); },
  }, { stored: { p1: { handle: 'old-bg', at: 5 } } });
  assert.deepEqual(await cutOuts.prepare(['p1']), ['p1-bg']);
  assert.deepEqual(sg.callsOf('files.info'), [{ handle: 'old-bg' }]);
  assert.deepEqual(sg.callsOf('media.removeBackground'), [{ handle: 'p1' }]);
  assert.equal(cache().p1.handle, 'p1-bg');
});

test('the cache keeps 50 and gives the rest back', async () => {
  const stored = {};
  for (let i = 1; i <= CACHE_LIMIT; i += 1) stored[`s${i}`] = { handle: `s${i}-bg`, at: i };
  const { sg, cutOuts, cache } = setup({
    'media.delete': ({ handle }) => { if (handle === 's1-bg') throw toolkitError('not_found'); return true; },
  }, { stored });
  assert.equal(CACHE_LIMIT, 50);
  assert.deepEqual(await cutOuts.prepare(['n1', 'n2']), ['n1-bg', 'n2-bg']);
  const kept = cache();
  assert.equal(Object.keys(kept).length, 50);
  assert.equal('s1' in kept, false);
  assert.equal('s2' in kept, false);
  assert.equal(kept.n1.handle, 'n1-bg');
  assert.equal(kept.s3.handle, 's3-bg');
  assert.deepEqual(sg.callsOf('media.delete'), [{ handle: 's1-bg' }, { handle: 's2-bg' }]);
  const methods = sg.calls.map((c) => c.method);
  assert.ok(methods.lastIndexOf('media.removeBackground') < methods.indexOf('media.delete'), 'no delete while a cut runs (busy)');
});

test('a cut that fails rejects bg_failed, busy included, and the cut-outs made are kept', async () => {
  for (const code of ['busy', 'media_failed', 'model_missing']) {
    const { sg, cutOuts, cache } = setup({
      'media.removeBackground': ({ handle }) => {
        if (handle === 'p2') throw toolkitError(code);
        return { handle: `${handle}-bg`, name: 'cutout.png', kind: 'image', url: 'u' };
      },
    });
    await assert.rejects(cutOuts.prepare(['p1', 'p2']), (err) => err.code === 'bg_failed' && err.cause?.code === code);
    assert.equal(sg.callsOf('media.removeBackground').length, 2, 'never asked again in a loop');
    assert.equal(cache().p1.handle, 'p1-bg');
  }
});

test('a cache that cannot be read or written does not stop the cuts', async () => {
  const { cutOuts } = setup({
    'storage.get': () => { throw toolkitError('internal'); },
    'storage.set': () => { throw toolkitError('storage_full'); },
  });
  assert.deepEqual(await cutOuts.prepare(['p1']), ['p1-bg']);
});

test('install starts before anything is awaited and resolves on the installed event', async () => {
  const { sg, cutOuts } = setup({ 'media.removeBackgroundModel': model() });
  await known(cutOuts);
  let done = false;
  const install = cutOuts.startInstallIfNeeded().then(() => { done = true; });
  assert.equal(sg.callsOf('media.installRemoveBackgroundModel').length, 1, 'called in the same turn as the click');
  await settle();
  sg.emit('media.backgroundModel', model({ downloading: true, progress: 0.5 }));
  await settle();
  assert.equal(done, false);
  assert.equal(cutOuts.getState().progress, 0.5);
  sg.emit('media.backgroundModel', model({ installed: true }));
  await install;
  assert.equal(cutOuts.getState().installed, true);

  await cutOuts.startInstallIfNeeded();
  assert.equal(sg.callsOf('media.installRemoveBackgroundModel').length, 1, 'an installed model is not downloaded again');
});

test('two runs started together share one download', async () => {
  const { sg, cutOuts } = setup({ 'media.removeBackgroundModel': model() });
  await known(cutOuts);
  const a = cutOuts.startInstallIfNeeded();
  const b = cutOuts.startInstallIfNeeded();
  assert.equal(sg.callsOf('media.installRemoveBackgroundModel').length, 1);
  sg.emit('media.backgroundModel', model({ installed: true }));
  await Promise.all([a, b]);
});

test('a stopped download rejects bg_download_failed', async () => {
  const { sg, cutOuts } = setup({ 'media.removeBackgroundModel': model() });
  await known(cutOuts);
  const install = cutOuts.startInstallIfNeeded();
  await settle();
  sg.emit('media.backgroundModel', model({ downloading: true, progress: 0.1 }));
  sg.emit('media.backgroundModel', model({ downloading: false, installed: false }));
  await assert.rejects(install, (err) => err.code === 'bg_download_failed');

  // A later run asks again.
  const again = cutOuts.startInstallIfNeeded();
  assert.equal(sg.callsOf('media.installRemoveBackgroundModel').length, 2);
  sg.emit('media.backgroundModel', model({ installed: true }));
  await again;
});

test('a download SimpliGen refuses to start rejects bg_download_failed', async () => {
  const { cutOuts } = setup({
    'media.removeBackgroundModel': model(),
    'media.installRemoveBackgroundModel': () => { throw toolkitError('needs_click'); },
  });
  await known(cutOuts);
  await assert.rejects(cutOuts.startInstallIfNeeded(), (err) => err.code === 'bg_download_failed' && err.cause?.code === 'needs_click');
});
