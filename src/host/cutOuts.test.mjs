import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createCutOuts, CACHE_KEY, CACHE_LIMIT } from './cutOuts.mjs';
import { fakeSg, settle, toolkitError } from './fakeSg.fixture.mjs';

const MODEL_BYTES = 972666916;
const model = (over = {}) => ({ installed: false, bytes: MODEL_BYTES, downloading: false, progress: null, ...over });

/** The identity cutOuts keeps for a picture holding `text`. */
const sha = (text) => `sha256:${createHash('sha256').update(text).digest('hex')}`;

/**
 * A fake whose storage keeps what is set, and whose cut-out of `p` is `p-bg`. A picture's
 * content is `contents[handle]`, else its handle; `readFile` reads it by its url.
 */
function setup(answers = {}, { stored = null, contents = {}, readFile, waits = [] } = {}) {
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
  const read = readFile ?? (async (url) => new TextEncoder().encode(contents[url.split('/').pop()] ?? url.split('/').pop()));
  // The wait before a busy cut is asked again: recorded, never slept.
  const wait = async (ms) => { waits.push(ms); };
  const cutOuts = createCutOuts({ sg, now: () => { clock += 1; return clock; }, readFile: read, wait });
  return { sg, cutOuts, waits, cache: () => memory.get(CACHE_KEY) ?? null };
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

  assert.equal(cache().p1.identity, sha('p1'));

  const before = sg.callsOf('files.info').length;
  assert.deepEqual(await cutOuts.prepare(['p2', 'p1']), ['p2-bg', 'p1-bg']);
  assert.equal(sg.callsOf('media.removeBackground').length, 2, 'nothing is cut again');
  assert.deepEqual(sg.callsOf('files.info').slice(before), [{ handle: 'p2' }, { handle: 'p2-bg' }, { handle: 'p1' }, { handle: 'p1-bg' }]);
});

test('a changed picture under the same handle is cut again, and its old cut-out ages out', async () => {
  const contents = { p1: 'look A' };
  let n = 0;
  const { sg, cutOuts, cache } = setup({
    'media.removeBackground': ({ handle }) => { n += 1; return { handle: `${handle}-bg${n}`, name: 'cutout.png', kind: 'image', url: 'u' }; },
  }, { contents });
  assert.deepEqual(await cutOuts.prepare(['p1']), ['p1-bg1']);
  contents.p1 = 'look B'; // a character's sheet redrawn in place: same handle, new picture
  assert.deepEqual(await cutOuts.prepare(['p1']), ['p1-bg2']);
  assert.deepEqual(sg.callsOf('media.removeBackground'), [{ handle: 'p1' }, { handle: 'p1' }]);
  assert.equal(cache().p1.identity, sha('look B'));
  assert.equal(cache()['retired:p1-bg1'].handle, 'p1-bg1', 'kept, a queued job may still name it');
  assert.equal(sg.callsOf('media.delete').length, 0);
  assert.deepEqual(await cutOuts.prepare(['p1']), ['p1-bg2']);
  assert.equal(n, 2);
});

test('a kept cut-out without an identity is cut again', async () => {
  const { sg, cutOuts, cache } = setup({}, { stored: { p1: { handle: 'old-bg', at: 5 } } });
  assert.deepEqual(await cutOuts.prepare(['p1']), ['p1-bg']);
  assert.deepEqual(sg.callsOf('media.removeBackground'), [{ handle: 'p1' }]);
  assert.equal(cache()['retired:old-bg'].handle, 'old-bg');
});

test('a picture whose content cannot be read is known by its size', async () => {
  let bytes = 100;
  const { sg, cutOuts, cache } = setup({
    'files.info': ({ handle }) => ({ name: 'x.png', kind: 'image', bytes, url: `sg-plugin://simplijutsu/@file/${handle}` }),
  }, { readFile: async () => { throw new Error('no fetch'); } });
  await cutOuts.prepare(['p1']);
  assert.equal(cache().p1.identity, 'bytes:100');
  await cutOuts.prepare(['p1']);
  assert.equal(sg.callsOf('media.removeBackground').length, 1);
  bytes = 120;
  await cutOuts.prepare(['p1']);
  assert.equal(sg.callsOf('media.removeBackground').length, 2);
});

test('a cut-out that is gone is cut again', async () => {
  const { sg, cutOuts, cache } = setup({
    'files.info': ({ handle }) => {
      if (handle === 'old-bg') throw toolkitError('not_found');
      return { name: 'p.png', kind: 'image', bytes: 1, url: `sg-plugin://simplijutsu/@file/${handle}` };
    },
  }, { stored: { p1: { handle: 'old-bg', at: 5, identity: sha('p1') } } });
  assert.deepEqual(await cutOuts.prepare(['p1']), ['p1-bg']);
  assert.deepEqual(sg.callsOf('files.info'), [{ handle: 'p1' }, { handle: 'old-bg' }]);
  assert.deepEqual(sg.callsOf('media.removeBackground'), [{ handle: 'p1' }]);
  assert.deepEqual(Object.keys(cache()), ['p1']);
  assert.equal(cache().p1.handle, 'p1-bg');
  assert.equal(sg.callsOf('media.delete').length, 0, 'a file that is gone is not given back');
});

test('a kept cut-out SimpliGen could not look up is used, not cut again or deleted', async () => {
  const { sg, cutOuts } = setup({
    'files.info': ({ handle }) => {
      if (handle === 'old-bg') throw toolkitError('internal');
      return { name: 'p.png', kind: 'image', bytes: 1, url: `sg-plugin://simplijutsu/@file/${handle}` };
    },
  }, { stored: { p1: { handle: 'old-bg', at: 5, identity: sha('p1') } } });
  assert.deepEqual(await cutOuts.prepare(['p1']), ['old-bg']);
  assert.equal(sg.callsOf('media.removeBackground').length, 0);
  assert.equal(sg.callsOf('media.delete').length, 0);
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

test('a cut that fails rejects bg_failed, and the cut-outs made are kept', async () => {
  for (const code of ['media_failed', 'model_missing', 'bad_args']) {
    const { sg, cutOuts, cache, waits } = setup({
      'media.removeBackground': ({ handle }) => {
        if (handle === 'p2') throw toolkitError(code);
        return { handle: `${handle}-bg`, name: 'cutout.png', kind: 'image', url: 'u' };
      },
    });
    await assert.rejects(cutOuts.prepare(['p1', 'p2']), (err) => err.code === 'bg_failed' && err.cause?.code === code);
    assert.equal(sg.callsOf('media.removeBackground').length, 2, 'never asked again');
    assert.deepEqual(waits, []);
    assert.equal(cache().p1.handle, 'p1-bg');
  }
});

test('a busy cut is asked once more after a wait', async () => {
  let busy = 1;
  const { sg, cutOuts, waits } = setup({
    'media.removeBackground': ({ handle }) => {
      if (handle === 'p2' && busy > 0) { busy -= 1; throw toolkitError('busy'); }
      return { handle: `${handle}-bg`, name: 'cutout.png', kind: 'image', url: 'u' };
    },
  });
  assert.deepEqual(await cutOuts.prepare(['p1', 'p2']), ['p1-bg', 'p2-bg']);
  assert.deepEqual(sg.callsOf('media.removeBackground'), [{ handle: 'p1' }, { handle: 'p2' }, { handle: 'p2' }]);
  assert.equal(waits.length, 1);
  assert.ok(waits[0] > 0);
});

test('a cut that is busy twice rejects bg_failed and the cut-outs made are kept', async () => {
  const { sg, cutOuts, cache, waits } = setup({
    'media.removeBackground': ({ handle }) => {
      if (handle === 'p2') throw toolkitError('busy');
      return { handle: `${handle}-bg`, name: 'cutout.png', kind: 'image', url: 'u' };
    },
  });
  await assert.rejects(cutOuts.prepare(['p1', 'p2']), (err) => err.code === 'bg_failed' && err.cause?.code === 'busy');
  assert.deepEqual(sg.callsOf('media.removeBackground'), [{ handle: 'p1' }, { handle: 'p2' }, { handle: 'p2' }]);
  assert.equal(waits.length, 1);
  assert.equal(cache().p1.handle, 'p1-bg');
});

test('a full file area gives back the oldest cut-outs, never this run\'s, and cuts once more', async () => {
  const stored = {
    old1: { handle: 'old1-bg', at: 1, identity: sha('old1') },
    'retired:old2-bg': { handle: 'old2-bg', at: 2, identity: null },
    old3: { handle: 'old3-bg', at: 3, identity: sha('old3') },
    old4: { handle: 'old4-bg', at: 4, identity: sha('old4') },
  };
  let full = 1;
  const { sg, cutOuts, cache, waits } = setup({
    'media.removeBackground': ({ handle }) => {
      if (handle === 'p2' && full > 0) { full -= 1; throw toolkitError('storage_full'); }
      return { handle: `${handle}-bg`, name: 'cutout.png', kind: 'image', url: 'u' };
    },
  }, { stored });
  assert.deepEqual(await cutOuts.prepare(['p1', 'p2']), ['p1-bg', 'p2-bg']);
  // Four older entries besides this run's p1: the older half goes, oldest first.
  assert.deepEqual(sg.callsOf('media.delete'), [{ handle: 'old1-bg' }, { handle: 'old2-bg' }]);
  assert.deepEqual(sg.callsOf('media.removeBackground'), [{ handle: 'p1' }, { handle: 'p2' }, { handle: 'p2' }]);
  assert.deepEqual(Object.keys(cache()).sort(), ['old3', 'old4', 'p1', 'p2']);
  assert.deepEqual(waits, []);
});

test('a file area full twice, or with nothing to give back, rejects bg_failed', async () => {
  const fullAlways = {
    'media.removeBackground': ({ handle }) => {
      if (handle === 'p2') throw toolkitError('storage_full');
      return { handle: `${handle}-bg`, name: 'cutout.png', kind: 'image', url: 'u' };
    },
  };
  const twice = setup(fullAlways, { stored: { old1: { handle: 'old1-bg', at: 1, identity: sha('old1') } } });
  await assert.rejects(twice.cutOuts.prepare(['p1', 'p2']), (err) => err.code === 'bg_failed' && err.cause?.code === 'storage_full');
  assert.equal(twice.sg.callsOf('media.removeBackground').length, 3, 'asked once more, then not again');
  assert.deepEqual(twice.sg.callsOf('media.delete'), [{ handle: 'old1-bg' }]);
  assert.equal(twice.cache().p1.handle, 'p1-bg', 'this run\'s cut-out is kept');

  const nothing = setup(fullAlways);
  await assert.rejects(nothing.cutOuts.prepare(['p1', 'p2']), (err) => err.code === 'bg_failed' && err.cause?.code === 'storage_full');
  assert.equal(nothing.sg.callsOf('media.removeBackground').length, 2, 'nothing given back, so not asked again');
  assert.equal(nothing.sg.callsOf('media.delete').length, 0);
});

test('a cache that cannot be written does not stop the cuts', async () => {
  const { cutOuts } = setup({ 'storage.set': () => { throw toolkitError('storage_full'); } });
  assert.deepEqual(await cutOuts.prepare(['p1']), ['p1-bg']);
});

test('a cache that cannot be read is not written over, and nothing is given back', async () => {
  const { sg, cutOuts } = setup({ 'storage.get': () => { throw toolkitError('internal'); } });
  assert.deepEqual(await cutOuts.prepare(['p1']), ['p1-bg']);
  assert.equal(sg.callsOf('storage.set').length, 0, 'the kept entries stay as they are');
  assert.equal(sg.callsOf('media.delete').length, 0);
});

test('a model file gone missing reads not installed, is asked about again, and the next run downloads it', async () => {
  const { sg, cutOuts } = setup({ 'media.removeBackground': () => { throw toolkitError('model_missing'); } });
  assert.equal((await known(cutOuts)).installed, true);
  await assert.rejects(cutOuts.prepare(['p1']), (err) => err.code === 'bg_failed');
  assert.equal(cutOuts.getState().installed, false);
  await settle();
  assert.equal(sg.callsOf('media.removeBackgroundModel').length, 2, 'the next read asks SimpliGen again');
  // The fake still says installed; a run started before that answer lands downloads.
  const { sg: sg2, cutOuts: c2 } = setup({
    'media.removeBackground': () => { throw toolkitError('model_missing'); },
    'media.removeBackgroundModel': model({ installed: true }),
  });
  await known(c2);
  await assert.rejects(c2.prepare(['p1']));
  c2.startInstallIfNeeded();
  assert.equal(sg2.callsOf('media.installRemoveBackgroundModel').length, 1);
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
