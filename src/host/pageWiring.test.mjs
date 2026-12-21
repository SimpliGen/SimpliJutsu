import { test } from 'node:test';
import assert from 'node:assert/strict';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { createTranslator } from '../copy/translator.mjs';
import { BUNDLES } from '../copy/locales.mjs';
import { createSimpliGenHost } from './createSimpliGenHost.mjs';
import { fakeSg, settle } from './fakeSg.fixture.mjs';
import {
  dropRefusedToast,
  followLanguage,
  markReady,
  readyOnce,
} from './pageWiring.mjs';

const DROP_TEXT = 'Use the button to choose the file. SimpliGen cannot take a file dropped from Explorer yet.';

const makeHost = (sg, translator) => createSimpliGenHost({
  sg,
  pack,
  translator,
  session: { initial: null },
  baseHref: null,
  onDropRefused: dropRefusedToast({ sg, translator }),
});

test('a file dropped on the clip zone shows how to pick it instead, and opens no picker', async () => {
  const sg = fakeSg();
  const translator = createTranslator({ bundles: BUNDLES, language: 'en' });
  const host = makeHost(sg, translator);
  const dropped = { name: 'clip.mp4', size: 10 };
  await assert.rejects(host.probeClip(dropped), (err) => err.code === 'drop_unsupported');
  assert.deepEqual(sg.callsOf('ui.toast'), [{ text: DROP_TEXT, kind: 'info' }]);
  assert.deepEqual(sg.callsOf('files.pick'), []);
  assert.deepEqual(sg.callsOf('characters.pick'), []);
  host.dispose();
});

test('a picture dropped on a slot gets the same toast, in the language shown now', async () => {
  const sg = fakeSg();
  const translator = createTranslator({ bundles: BUNDLES, language: 'en' });
  const host = makeHost(sg, translator);
  translator.setLanguage('de');
  await assert.rejects(host.attachPicture({ name: 'a.png' }), (err) => err.code === 'drop_unsupported');
  assert.deepEqual(sg.callsOf('ui.toast'), [{ text: BUNDLES.de.drop.usePicker, kind: 'info' }]);
  assert.notEqual(BUNDLES.de.drop.usePicker, DROP_TEXT);
  assert.deepEqual(sg.callsOf('files.pick'), []);
  host.dispose();
});

test('a toast SimpliGen refuses is left quietly', async () => {
  const sg = fakeSg({ 'ui.toast': () => Promise.reject(new Error('no')) });
  const translator = createTranslator({ bundles: BUNDLES, language: 'en' });
  dropRefusedToast({ sg, translator })();
  await settle();
  assert.equal(sg.callsOf('ui.toast').length, 1);
});

test('a language change moves the translator and tells the page; an empty one is ignored', () => {
  const sg = fakeSg();
  const translator = createTranslator({ bundles: BUNDLES, language: 'en' });
  const heard = [];
  const stop = followLanguage({ sg, translator, onChange: (lang) => heard.push(lang) });
  sg.emit('languageChanged', { language: 'ja' });
  assert.equal(translator.language(), 'ja');
  sg.emit('languageChanged', { language: '' });
  sg.emit('languageChanged', null);
  assert.deepEqual(heard, ['ja']);
  stop();
  assert.equal(sg.listenerCount('languageChanged'), 0);
});

test('ready is told once, and a refusal is caught', async () => {
  const sg = fakeSg({ 'app.ready': () => Promise.reject(new Error('no bridge')) });
  const original = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    markReady(sg);
    await settle();
  } finally {
    console.error = original;
  }
  assert.equal(sg.callsOf('app.ready').length, 1);
  assert.equal(logged.length, 1);
});

// ---- final fix wave ----

test('ready is told at most once, however many places ask', async () => {
  const sg = fakeSg();
  const ready = readyOnce(sg);
  ready();
  ready();
  ready();
  await settle();
  assert.equal(sg.callsOf('app.ready').length, 1);
});
