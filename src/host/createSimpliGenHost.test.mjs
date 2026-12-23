import { test } from 'node:test';
import assert from 'node:assert/strict';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { assertHost, HOST_CONTRACT_VERSION } from '../editor/hostContract.mjs';
import { createTranslator } from '../copy/translator.mjs';
import { BUNDLES } from '../copy/locales.mjs';
import { createSimpliGenHost } from './createSimpliGenHost.mjs';
import { fakeSg } from './fakeSg.fixture.mjs';

const make = (over = {}, answers = {}) => {
  const sg = fakeSg({ 'presets.readiness': { ready: false, missing: [] }, ...answers });
  const opened = [];
  let refused = 0;
  const host = createSimpliGenHost({
    sg,
    pack,
    translator: createTranslator({ bundles: BUNDLES, language: 'en' }),
    session: { initial: { mode: 'things' } },
    guides: { things: '# Things guide', restyle: '# Restyle guide', motion: '# Motion guide' },
    onDropRefused: () => { refused += 1; },
    openGuidePanel: (text) => opened.push(text),
    ...over,
  });
  return { sg, host, opened, refused: () => refused };
};

test('the host meets the editor contract as the SimpliGen edition', () => {
  const { host } = make();
  assert.deepEqual(assertHost(host), []);
  assert.equal(host.edition, 'simpligen');
  assert.equal(host.contractVersion, HOST_CONTRACT_VERSION);
  assert.equal(host.contractVersion, 2);
  assert.equal(typeof host.clipStrip, 'function');
  host.dispose();
});

test('t is the translator\'s', () => {
  const { host } = make();
  assert.equal(host.t('no.such.key', 'Fallback {{n}}', { n: 2 }), 'Fallback 2');
  host.dispose();
});

test('the session starts from what SimpliGen held', () => {
  const { host } = make();
  assert.deepEqual(host.session.load(), { mode: 'things' });
  host.dispose();
});

test('openGuide opens the mode\'s guide, and does nothing for a mode without one', () => {
  const { host, opened } = make();
  host.openGuide({ mode: 'things' });
  host.openGuide({ mode: 'people' });
  host.openGuide(null);
  host.openGuide({ mode: 'restyle' });
  assert.deepEqual(opened, ['# Things guide', '# Restyle guide']);
  host.dispose();
});

test('a dropped file reaches onDropRefused through the host', async () => {
  const { host, refused } = make();
  await assert.rejects(host.probeClip({ name: 'x.mp4' }), (err) => err.code === 'drop_unsupported');
  await assert.rejects(host.attachPicture({ name: 'x.png' }), (err) => err.code === 'drop_unsupported');
  assert.equal(refused(), 2);
  host.dispose();
});

test('a cloud run is refused through the host', async () => {
  const { host, sg } = make();
  await assert.rejects(host.startRun({ recipeId: 'simplijutsu-people' }, 'cloud'), (err) => err.code === 'no_cloud');
  assert.equal(sg.calls.length, 0);
  host.dispose();
});

test('dispose stops listening for SimpliGen events', async () => {
  const pending = {
    jobId: 'j1', status: 'pending', backend: 'local', mediaType: 'video', presetId: 'simplijutsu-pack:simplijutsu-people',
    projectId: null, createdAt: null, completedAt: null, localEngine: null, loop: null, error: null, results: [],
  };
  const { host, sg } = make({}, {
    'media.probe': { seconds: 5, width: 1920, height: 1080, hasAudio: true, fps: 25 },
    'queue.submit': pending,
    'queue.watch': pending,
  });
  await host.startRun({
    mode: 'people', recipeId: 'simplijutsu-people',
    clip: { path: 'h1', start: 0, seconds: 5, width: 1920, height: 1080, hasAudio: true },
    pictures: [{ path: 'p1' }], sentence: 'a knight', switches: {}, size: 0, quality: null, seed: null,
  }, 'local');
  assert.equal(sg.listenerCount('queue.progress'), 1);
  host.dispose();
  assert.equal(sg.listenerCount('queue.progress'), 0);
});

test('the host offers background removal and its runs send the cut-outs', async () => {
  const pending = {
    jobId: 'j1', status: 'pending', backend: 'local', mediaType: 'video', presetId: 'simplijutsu-pack:simplijutsu-people',
    projectId: null, createdAt: null, completedAt: null, localEngine: null, loop: null, error: null, results: [],
  };
  const { host, sg } = make({}, {
    'media.probe': { seconds: 5, width: 1920, height: 1080, hasAudio: true, fps: 25 },
    'media.removeBackgroundModel': { installed: true, bytes: 972666916, downloading: false, progress: null },
    'media.removeBackground': ({ handle }) => ({ handle: `${handle}-bg`, name: 'cutout.png', kind: 'image', url: 'u' }),
    'queue.submit': pending,
    'queue.watch': pending,
  });
  assert.equal(typeof host.useBackgroundRemoval, 'function');
  assert.equal(sg.calls.length, 0, 'nothing is asked until the state is read');
  const run = {
    mode: 'people', recipeId: 'simplijutsu-people', removeBackground: true,
    clip: { path: 'h1', start: 0, seconds: 5, width: 1920, height: 1080, hasAudio: true },
    pictures: [{ path: 'p1', characterId: 'c1' }], sentence: 'a knight', switches: {}, size: 0, quality: null, seed: null,
  };
  // The first read asks SimpliGen; until it answers the run goes as it is.
  await host.startRun(run, 'local');
  assert.equal(sg.callsOf('media.removeBackgroundModel').length, 1);
  assert.equal(sg.callsOf('queue.submit')[0].inputs.references[0].handle, 'p1');
  await host.startRun(run, 'local');
  assert.equal(sg.callsOf('queue.submit')[1].inputs.references[0].handle, 'p1-bg');
  assert.equal(sg.listenerCount('media.backgroundModel'), 1);
  host.dispose();
  assert.equal(sg.listenerCount('media.backgroundModel'), 0);
});

test('copyText calls SimpliGen at once, with the text', async () => {
  const { host, sg } = make({}, { 'app.copyText': { copied: true } });
  const done = host.copyText('busy: wait');
  assert.deepEqual(sg.calls.at(-1), { method: 'app.copyText', args: { text: 'busy: wait' } });
  await done;
  host.dispose();
});
