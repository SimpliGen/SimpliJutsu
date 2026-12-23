import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createTranslator } from './translator.mjs';
import { BUNDLES } from './locales.mjs';

const flat = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v]]));
const DASH = /[\u2014\u2013]| -- /;

test('reads the current language and switches', () => {
  const tr = createTranslator({ bundles: BUNDLES, language: 'en' });
  assert.equal(tr.t('consent.title'), BUNDLES.en.consent.title);
  tr.setLanguage('de');
  assert.equal(tr.language(), 'de');
  assert.equal(tr.t('consent.title'), BUNDLES.de.consent.title);
  assert.notEqual(BUNDLES.de.consent.title, BUNDLES.en.consent.title);
});

test('regional and unknown languages fall back', () => {
  const tr = createTranslator({ bundles: BUNDLES, language: 'de-AT' });
  assert.equal(tr.t('consent.title'), BUNDLES.de.consent.title);
  tr.setLanguage('pt');
  assert.equal(tr.t('consent.title'), BUNDLES.en.consent.title);
});

test('missing keys fall back to en, then fallback, then the key', () => {
  const tr = createTranslator({ bundles: { en: { a: 'A' }, de: {} }, language: 'de' });
  assert.equal(tr.t('a'), 'A');
  assert.equal(tr.t('nope', 'fb'), 'fb');
  assert.equal(tr.t('nope'), 'nope');
});

test('fills {{var}} variables', () => {
  const tr = createTranslator({ bundles: { en: { x: '{{n}} parts, {{n}} again {{ m }}' } }, language: 'en' });
  assert.equal(tr.t('x', undefined, { n: 3, m: 'k' }), '3 parts, 3 again k');
  assert.equal(tr.t('missing', '{{n}} left', { n: 2 }), '2 left');
});

test('every locale has the key set of en', () => {
  const keys = flat(BUNDLES.en).map(([k]) => k).sort();
  assert.ok(keys.length > 50);
  for (const [lang, b] of Object.entries(BUNDLES)) assert.deepEqual(flat(b).map(([k]) => k).sort(), keys, lang);
  assert.deepEqual(Object.keys(BUNDLES).sort(), ['de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'tr', 'zh-CN']);
});

test('no locale value has a dash aside', () => {
  for (const [lang, b] of Object.entries(BUNDLES)) for (const [k, v] of flat(b)) assert.ok(!DASH.test(String(v)), `${lang} ${k}`);
});

test('guides exist, are non-empty and have no dash asides', () => {
  for (const name of ['things', 'restyle', 'motion']) {
    const p = new URL(`../../guides/${name}.md`, import.meta.url);
    assert.ok(existsSync(p), name);
    const text = readFileSync(p, 'utf8');
    assert.ok(text.trim().length > 200, name);
    assert.ok(!DASH.test(text), name);
  }
});
