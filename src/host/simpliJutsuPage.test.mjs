// The SimpliGen page shows the version notice only when SimpliGen reports a readable
// version older than SimpliJutsu supports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import server from 'react-dom/server';
import { importJsx } from '../../tests/support/importJsx.mjs';
import { createGuidePanel } from '../shared/page/pageParts.mjs';

const { default: SimpliJutsuPage } = await importJsx('src/host/SimpliJutsuPage.jsx');

const t = (key, fallback, vars) => (vars ? fallback.replace(/\{\{(\w+)\}\}/g, (m, k) => vars[k]) : fallback);

/** The element tree the page returns, with its hooks run in a probe's render. */
function treeOf(props) {
  let tree = null;
  function Probe() {
    tree = SimpliJutsuPage(props);
    return null;
  }
  server.renderToStaticMarkup(React.createElement(Probe));
  return tree;
}

const noticeIn = (node) => {
  if (Array.isArray(node)) return node.map(noticeIn).find(Boolean) ?? null;
  if (!node || typeof node !== 'object' || !node.props) return null;
  if (typeof node.type === 'function' && /^VersionNotice\d*$/.test(node.type.name)) return node;
  return noticeIn(node.props.children);
};

const props = (simpligenVersion) => ({
  sg: { on: () => () => {} },
  host: { t },
  slots: {},
  translator: { language: () => 'en', t },
  guidePanel: createGuidePanel(),
  ready: () => {},
  simpligenVersion,
});

test('SimpliGen 1.99.0 shows the notice, with the version it reported', () => {
  const notice = noticeIn(treeOf(props('1.99.0')));
  assert.ok(notice);
  assert.equal(notice.props.kind, 'simpligen');
  assert.equal(notice.props.version, '1.99.0');
});

test('SimpliGen 1.103.0 shows no notice', () => {
  assert.equal(noticeIn(treeOf(props('1.103.0'))), null);
});

test('a version SimpliGen did not report shows no notice', () => {
  assert.equal(noticeIn(treeOf(props(undefined))), null);
});
