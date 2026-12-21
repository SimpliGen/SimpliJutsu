import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUNDLES } from '../copy/locales.mjs';
import { pageLanguage } from './pageLanguage.mjs';

const languages = Object.keys(BUNDLES);

test('a language SimpliJutsu ships is taken as it is', () => {
  assert.equal(pageLanguage(['de'], languages), 'de');
  assert.equal(pageLanguage(['zh-CN'], languages), 'zh-CN');
  assert.equal(pageLanguage(['ja-JP'], languages), 'ja');
});

test('the first of the browser\'s languages that ships wins', () => {
  assert.equal(pageLanguage(['nl-NL', 'fr-FR', 'de'], languages), 'fr');
});

test('simplified Chinese reads zh-CN; any other language reads English', () => {
  assert.equal(pageLanguage(['zh'], languages), 'zh-CN');
  assert.equal(pageLanguage(['zh-Hans-CN'], languages), 'zh-CN');
  assert.equal(pageLanguage(['zh-TW'], languages), 'en');
  assert.equal(pageLanguage(['nl'], languages), 'en');
  assert.equal(pageLanguage([], languages), 'en');
  assert.equal(pageLanguage([undefined, ''], languages), 'en');
});
