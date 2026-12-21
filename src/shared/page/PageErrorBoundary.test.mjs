import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import server from 'react-dom/server';
import { importJsx } from '../../../tests/support/importJsx.mjs';

const { default: PageErrorBoundary } = await importJsx('src/shared/page/PageErrorBoundary.jsx');

const t = (key, fallback) => fallback;

test('a render error becomes the failed state', () => {
  assert.deepEqual(PageErrorBoundary.getDerivedStateFromError(new Error('boom')), { failed: true });
});

test('while nothing failed the boundary shows the studio', () => {
  const out = server.renderToStaticMarkup(React.createElement(PageErrorBoundary, { t, onFail: () => {} }, 'studio'));
  assert.equal(out, 'studio');
});

test('once failed it shows one plain line and tells the page, which lifts SimpliGen\'s veil', () => {
  const failures = [];
  const boundary = new PageErrorBoundary({ t, onFail: (err) => failures.push(err), children: 'studio' });
  boundary.state = PageErrorBoundary.getDerivedStateFromError(new Error('boom'));
  const out = server.renderToStaticMarkup(boundary.render());
  assert.equal(out, '<p class="sj-fatal" role="alert">SimpliJutsu could not open. Close it and open it again.</p>');
  const original = console.error;
  console.error = () => {};
  try {
    boundary.componentDidCatch(new Error('boom'), { componentStack: '' });
  } finally {
    console.error = original;
  }
  assert.equal(failures.length, 1);
});
