import { test } from 'node:test';
import assert from 'node:assert/strict';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { createTranslator } from '../copy/translator.mjs';
import { BUNDLES } from '../copy/locales.mjs';
import { createSimpliGenHost } from './createSimpliGenHost.mjs';
import { fakeSg, settle } from './fakeSg.fixture.mjs';
import {
  applyTheme,
  createGuidePanel,
  dropRefusedToast,
  followLanguage,
  closePage,
  hostInLanguage,
  markReady,
  readyOnce,
  showFatal,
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

test('the theme tokens become custom properties; anything else is left out', () => {
  const set = [];
  const style = { setProperty: (name, value) => set.push([name, value]) };
  applyTheme({ '--sg2-accent': '#7c3aed', '--sg2-bg-canvas': '#111', color: 'red', '--bad': 3 }, style);
  assert.deepEqual(set, [['--sg2-accent', '#7c3aed'], ['--sg2-bg-canvas', '#111']]);
  applyTheme(null, style);
  applyTheme(undefined, undefined);
  assert.equal(set.length, 2);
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

test('the host in a new language is a new object with the same members and the current t', () => {
  const sg = fakeSg();
  const translator = createTranslator({ bundles: BUNDLES, language: 'en' });
  const host = makeHost(sg, translator);
  const en = hostInLanguage(host, translator);
  translator.setLanguage('fr');
  const fr = hostInLanguage(host, translator);
  assert.notEqual(en, fr);
  assert.notEqual(fr, host);
  for (const [name, value] of Object.entries(host)) {
    if (name === 't') continue;
    assert.equal(fr[name], value, name);
    assert.equal(en[name], value, name);
  }
  assert.equal(fr.t('consent.title'), BUNDLES.fr.consent.title);
  host.dispose();
});

test('the guide panel opens with a guide and closes; listeners hear both', () => {
  const panel = createGuidePanel();
  let heard = 0;
  const stop = panel.subscribe(() => { heard += 1; });
  assert.equal(panel.getSnapshot(), null);
  panel.open('# Things');
  assert.equal(panel.getSnapshot(), '# Things');
  panel.close();
  assert.equal(panel.getSnapshot(), null);
  assert.equal(heard, 2);
  stop();
  panel.open('# Motion');
  assert.equal(heard, 2);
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

test('closing the page unmounts the studio before the host lets go', () => {
  const order = [];
  closePage({ root: { unmount: () => order.push('unmount') }, host: { dispose: () => order.push('dispose') } });
  assert.deepEqual(order, ['unmount', 'dispose']);
});

test('a studio that fails to unmount still lets the host go', () => {
  const order = [];
  const original = console.error;
  console.error = () => {};
  try {
    closePage({ root: { unmount: () => { throw new Error('boom'); } }, host: { dispose: () => order.push('dispose') } });
  } finally {
    console.error = original;
  }
  assert.deepEqual(order, ['dispose']);
});

test('ready is told at most once, however many places ask', async () => {
  const sg = fakeSg();
  const ready = readyOnce(sg);
  ready();
  ready();
  ready();
  await settle();
  assert.equal(sg.callsOf('app.ready').length, 1);
});

const fakeContainer = () => {
  const children = [];
  const doc = { createElement: (tag) => ({ tag, className: '', textContent: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }) };
  return {
    children,
    ownerDocument: doc,
    replaceChildren: (...nodes) => { children.splice(0, children.length, ...nodes); },
  };
};

test('a page that cannot start shows one plain line in the language known, and tells SimpliGen it is ready', async () => {
  const sg = fakeSg();
  const container = fakeContainer();
  const translator = createTranslator({ bundles: BUNDLES, language: 'de' });
  showFatal({ container, translator, ready: readyOnce(sg) });
  await settle();
  assert.equal(container.children.length, 1);
  assert.equal(container.children[0].tag, 'p');
  assert.equal(container.children[0].className, 'sj-fatal');
  assert.equal(container.children[0].textContent, BUNDLES.de.page.couldNotOpen);
  assert.equal(container.children[0].attrs.role, 'alert');
  assert.equal(BUNDLES.en.page.couldNotOpen, 'SimpliJutsu could not open. Close it and open it again.');
  assert.equal(sg.callsOf('app.ready').length, 1);
});

test('without a translator or a container the line is English and nothing throws', async () => {
  const sg = fakeSg();
  const container = fakeContainer();
  showFatal({ container, ready: readyOnce(sg) });
  showFatal({ container: null, ready: readyOnce(sg) });
  await settle();
  assert.equal(container.children[0].textContent, 'SimpliJutsu could not open. Close it and open it again.');
  assert.equal(sg.callsOf('app.ready').length, 2);
});
