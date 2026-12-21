import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import server from 'react-dom/server';
import { importJsx } from '../../../tests/support/importJsx.mjs';
import { createTranslator } from '../../copy/translator.mjs';
import { BUNDLES } from '../../copy/locales.mjs';

const { default: VersionNotice } = await importJsx('src/shared/page/VersionNotice.jsx');

// The page's own interpolation, so the test reads the same copy a user does.
const fill = (f, v) => f.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (v && k in v ? String(v[k]) : m));
const t = (k, f, v) => fill(f, v);
const render = (props) => server.renderToStaticMarkup(React.createElement(VersionNotice, { t, ...props }));

test('the SimpliGen notice names the version it needs', () => {
  const html = render({ kind: 'simpligen', version: '1.99.0' });
  assert.match(html, /1\.103\.0/);
  assert.match(html, /1\.99\.0/);
  assert.match(html, /role="status"/);
});

test('the ComfyUI notice names its own minimum', () => {
  const html = render({ kind: 'comfyui', version: '0.40.1' });
  assert.match(html, /ComfyUI 0\.42\.0 or later/);
  assert.match(html, /0\.40\.1/);
});

test('every language carries both keys, filled from the translator', () => {
  for (const language of Object.keys(BUNDLES)) {
    const tr = createTranslator({ bundles: BUNDLES, language });
    const html = render({ kind: 'simpligen', version: '1.99.0', t: tr.t });
    assert.doesNotMatch(html, /\{\{/, language);
    assert.doesNotMatch(tr.t('version.comfyOld', 'x', { min: 'a', version: 'b' }), /^version\./, language);
  }
});
