import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import server from 'react-dom/server';
import { importJsx } from './support/importJsx.mjs';
import { noticeStateAfterError } from '../src/editor/model/hostErrors.mjs';

const { noticeFor } = await importJsx('src/editor/SimpliJutsuEditor.jsx');
const { default: StageBanner } = await importJsx('src/editor/components/StageBanner.jsx');
const t = (key, fallback) => fallback;

test('a notice with a code says what to do and carries the details', () => {
  const err = Object.assign(new Error('Another clip action is running.'), { code: 'busy' });
  const shown = noticeFor(noticeStateAfterError('runStart', err), t);
  assert.match(shown.text, /busy with another clip action/);
  assert.equal(shown.tone, 'error');
  assert.deepEqual(shown.details, { code: 'busy', message: 'Another clip action is running.' });
});

test('a plain error keeps the sentence of its kind and offers no details', () => {
  const shown = noticeFor(noticeStateAfterError('runStart', new Error('boom')), t);
  assert.match(shown.text, /The run could not start/);
  assert.equal(shown.details, null);
  assert.equal(noticeFor(null, t), null);
});

test('every mapped key has a sentence', () => {
  for (const key of ['busy', 'notInstalled', 'noLocalPath', 'pluginUpdated', 'storageFull', 'mediaFailed', 'tooMany', 'needsClick', 'tooLarge', 'hostTimeout']) {
    assert.ok(noticeFor({ key }, t)?.text, key);
  }
});

test('the banner draws a Details toggle only when it has details', () => {
  const withDetails = server.renderToStaticMarkup(
    React.createElement(StageBanner, { tone: 'error', title: 'x', details: { code: 'busy', message: 'm' }, t }),
  );
  assert.match(withDetails, /Details/);
  assert.doesNotMatch(withDetails, /busy: m/);
  const without = server.renderToStaticMarkup(React.createElement(StageBanner, { tone: 'error', title: 'x', t }));
  assert.doesNotMatch(without, /Details/);
});
