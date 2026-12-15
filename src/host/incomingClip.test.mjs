import { test } from 'node:test';
import assert from 'node:assert/strict';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { createTranslator } from '../copy/translator.mjs';
import { BUNDLES } from '../copy/locales.mjs';
import { createSimpliGenHost } from './createSimpliGenHost.mjs';
import { createFileCache } from './clips.mjs';
import { createIncomingClip } from './incomingClip.mjs';
import { fakeSg } from './fakeSg.fixture.mjs';

const video = (handle) => ({ handle, name: `${handle}.mp4`, kind: 'video', url: `sg-plugin://simplijutsu/@file/${handle}` });

test('a video sent to SimpliJutsu becomes the incoming clip, counted', () => {
  const sg = fakeSg();
  const files = createFileCache({ baseHref: null });
  const incoming = createIncomingClip({ sg, files });
  let heard = 0;
  incoming.subscribe(() => { heard += 1; });
  assert.equal(incoming.getSnapshot(), null);
  sg.emit('sendTo', { file: video('v1') });
  assert.deepEqual(incoming.getSnapshot(), { n: 1, handle: 'v1' });
  sg.emit('sendTo', { file: video('v2') });
  assert.deepEqual(incoming.getSnapshot(), { n: 2, handle: 'v2' });
  assert.equal(heard, 2);
  // The file's address and name are known, as for a picked clip.
  assert.equal(files.urlOf('v2'), 'sg-plugin://simplijutsu/@file/v2');
  assert.equal(files.nameOf('v2'), 'v2.mp4');
  incoming.dispose();
  assert.equal(sg.listenerCount('sendTo'), 0);
});

test('anything but a held video is ignored', () => {
  const sg = fakeSg();
  const incoming = createIncomingClip({ sg, files: createFileCache({ baseHref: null }) });
  sg.emit('sendTo', null);
  sg.emit('sendTo', { file: null });
  sg.emit('sendTo', { file: { handle: '', kind: 'video' } });
  sg.emit('sendTo', { file: { handle: 'p1', name: 'p.png', kind: 'image', url: 'x' } });
  assert.equal(incoming.getSnapshot(), null);
  incoming.dispose();
});

test('the host listens for Send to from the start and offers the incoming clip as a hook', () => {
  const sg = fakeSg({ 'presets.readiness': { ready: false, missing: [] } });
  const host = createSimpliGenHost({
    sg, pack, translator: createTranslator({ bundles: BUNDLES, language: 'en' }), session: { initial: null }, baseHref: null,
  });
  assert.equal(typeof host.useIncomingClip, 'function');
  assert.equal(sg.listenerCount('sendTo'), 1);
  sg.emit('sendTo', { file: video('v9') });
  assert.equal(host.mediaUrl('v9'), 'sg-plugin://simplijutsu/@file/v9');
  host.dispose();
  assert.equal(sg.listenerCount('sendTo'), 0);
});
