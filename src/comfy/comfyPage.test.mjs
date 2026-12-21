// The ComfyUI page shows the version notice only when ComfyUI reports a readable version
// older than SimpliJutsu supports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import server from 'react-dom/server';
import { importJsx } from '../../tests/support/importJsx.mjs';
import { createGuidePanel } from '../shared/page/pageParts.mjs';

const { default: ComfyPage } = await importJsx('src/comfy/ComfyPage.jsx');

const t = (key, fallback, vars) => (vars ? fallback.replace(/\{\{(\w+)\}\}/g, (m, k) => vars[k]) : fallback);

function treeOf(props) {
  let tree = null;
  function Probe() {
    tree = ComfyPage(props);
    return null;
  }
  server.renderToStaticMarkup(React.createElement(Probe));
  return tree;
}

const find = (node, name) => {
  if (Array.isArray(node)) return node.map((n) => find(n, name)).find(Boolean) ?? null;
  if (!node || typeof node !== 'object' || !node.props) return null;
  if (typeof node.type === 'function' && new RegExp(`^${name}\\d*$`).test(node.type.name)) return node;
  return find(node.props.children, name);
};

const props = (comfyVersion, guidePanel = createGuidePanel()) => ({
  host: { t }, slots: { modelsArea: () => null }, guidePanel, comfyVersion,
});

test('ComfyUI 0.41.0 shows the ComfyUI notice, with the version it reported', () => {
  const notice = find(treeOf(props('0.41.0')), 'VersionNotice');
  assert.ok(notice);
  assert.equal(notice.props.kind, 'comfyui');
  assert.equal(notice.props.version, '0.41.0');
});

test('ComfyUI 0.42.0 and an unreadable version show no notice', () => {
  assert.equal(find(treeOf(props('0.42.0')), 'VersionNotice'), null);
  assert.equal(find(treeOf(props(undefined)), 'VersionNotice'), null);
});

test('the editor gets the host and the slots, inside the error boundary', () => {
  const p = props('0.45.0');
  const editor = find(treeOf(p), 'SimpliJutsuEditor');
  assert.equal(editor.props.host, p.host);
  assert.equal(editor.props.slots, p.slots);
  assert.ok(find(treeOf(p), 'PageErrorBoundary'));
});

test('an open guide is drawn in the panel', () => {
  const guidePanel = createGuidePanel();
  guidePanel.open('# Motion guide');
  const panel = find(treeOf(props('0.45.0', guidePanel)), 'GuidePanel');
  assert.equal(panel.props.text, '# Motion guide');
});
