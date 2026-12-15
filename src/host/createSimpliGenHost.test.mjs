import { test } from 'node:test';
import assert from 'node:assert/strict';
import pack from '../../packs/simjutsu-pack.json' with { type: 'json' };
import { assertHost, HOST_CONTRACT_VERSION } from '../editor/hostContract.mjs';
import { createTranslator } from '../copy/translator.mjs';
import { BUNDLES } from '../copy/locales.mjs';
import { createSimpliGenHost } from './createSimpliGenHost.mjs';
import { fakeSg } from './fakeSg.fixture.mjs';

const make = (over = {}) => {
  const sg = fakeSg({ 'presets.readiness': { ready: false, missing: [] } });
  const opened = [];
  let refused = 0;
  const host = createSimpliGenHost({
    sg,
    pack,
    translator: createTranslator({ bundles: BUNDLES, language: 'en' }),
    session: { initial: { mode: 'things' } },
    guides: { things: '# Things guide', motion: '# Motion guide' },
    onDropRefused: () => { refused += 1; },
    openGuidePanel: (text) => opened.push(text),
    download: () => {},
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
  assert.deepEqual(opened, ['# Things guide']);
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
  await assert.rejects(host.startRun({ recipeId: 'simjutsu-people' }, 'cloud'), (err) => err.code === 'no_cloud');
  assert.equal(sg.calls.length, 0);
  host.dispose();
});

test('dispose stops listening for SimpliGen events', () => {
  const { host, sg } = make();
  host.dispose();
  assert.equal(sg.listenerCount('queue.progress'), 0);
  assert.equal(sg.listenerCount('presets.view'), 0);
});
