import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator } from '../../copy/translator.mjs';
import { BUNDLES } from '../../copy/locales.mjs';
import {
  applyTheme,
  createGuidePanel,
  closePage,
  hostInLanguage,
  showFatal,
} from './pageParts.mjs';

test('the theme tokens become custom properties; anything else is left out', () => {
  const set = [];
  const style = { setProperty: (name, value) => set.push([name, value]) };
  applyTheme({ '--sg2-accent': '#7c3aed', '--sg2-bg-canvas': '#111', color: 'red', '--bad': 3 }, style);
  assert.deepEqual(set, [['--sg2-accent', '#7c3aed'], ['--sg2-bg-canvas', '#111']]);
  applyTheme(null, style);
  applyTheme(undefined, undefined);
  assert.equal(set.length, 2);
});

test('the host in a new language is a new object with the same members and the current t', () => {
  const translator = createTranslator({ bundles: BUNDLES, language: 'en' });
  let disposed = 0;
  const host = { dispose: () => { disposed += 1; }, runs: {}, recipes: {}, t: () => 'old' };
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
  assert.equal(disposed, 0);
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

const fakeContainer = () => {
  const children = [];
  const doc = { createElement: (tag) => ({ tag, className: '', textContent: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }) };
  return {
    children,
    ownerDocument: doc,
    replaceChildren: (...nodes) => { children.splice(0, children.length, ...nodes); },
  };
};

test('a page that cannot start shows one plain line in the language known, and tells the host it is ready', () => {
  let ready = 0;
  const container = fakeContainer();
  const translator = createTranslator({ bundles: BUNDLES, language: 'de' });
  showFatal({ container, translator, ready: () => { ready += 1; } });
  assert.equal(container.children.length, 1);
  assert.equal(container.children[0].tag, 'p');
  assert.equal(container.children[0].className, 'sj-fatal');
  assert.equal(container.children[0].textContent, BUNDLES.de.page.couldNotOpen);
  assert.equal(container.children[0].attrs.role, 'alert');
  assert.equal(BUNDLES.en.page.couldNotOpen, 'SimpliJutsu could not open. Close it and open it again.');
  assert.equal(ready, 1);
});

test('without a translator or a container the line is English and nothing throws', () => {
  let ready = 0;
  const container = fakeContainer();
  showFatal({ container, ready: () => { ready += 1; } });
  showFatal({ container: null, ready: () => { ready += 1; } });
  assert.equal(container.children[0].textContent, 'SimpliJutsu could not open. Close it and open it again.');
  assert.equal(ready, 2);
});
