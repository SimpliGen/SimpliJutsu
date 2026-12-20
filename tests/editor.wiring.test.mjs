// How the editor's buttons reach the host, without a DOM: a probe component calls the
// component under test inside its own render (so its hooks run), keeps the element tree
// it returned, and the test calls the handlers in that tree as a click would.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import server from 'react-dom/server';
import { importJsx } from './support/importJsx.mjs';

const { default: SimpliJutsuEditor } = await importJsx('src/editor/SimpliJutsuEditor.jsx');
const { default: ClipDropZone } = await importJsx('src/editor/components/ClipDropZone.jsx');

const settle = () => new Promise((resolve) => setImmediate(resolve));
const t = (key, fallback) => fallback ?? key;

/** Render `Component(props)` inside a probe and return the element tree it gave back. */
function treeOf(Component, props) {
  let tree = null;
  function Probe() {
    tree = Component(props);
    return null;
  }
  server.renderToStaticMarkup(React.createElement(Probe));
  return tree;
}

/** Every element in the tree whose component is named `name` (bundling may add a digit). */
function findAll(node, name, out = []) {
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, name, out);
    return out;
  }
  if (!node || typeof node !== 'object' || !node.props) return out;
  const type = node.type;
  if (typeof type === 'function' && new RegExp(`^${name}\\d*$`).test(type.name)) out.push(node);
  findAll(node.props.children, name, out);
  return out;
}

const fakeHost = (over = {}) => {
  const calls = { pickClip: 0, probeClip: [] };
  const host = {
    contractVersion: 2,
    edition: 'simpligen',
    t,
    useRecipes: () => ({ status: 'ready', recipes: [] }),
    pickClip: () => { calls.pickClip += 1; return Promise.resolve('h-picked'); },
    probeClip: (arg) => { calls.probeClip.push(arg); return new Promise(() => {}); },
    pickPicture: async () => null,
    attachPicture: async () => null,
    startRun: async () => ({ takeId: 'x' }),
    useRun: () => null,
    cancelRun: async () => {},
    deleteTake: async () => {},
    downloadTake: () => {},
    useEstimate: () => null,
    mediaUrl: () => '',
    openGuide: () => {},
    session: { load: () => null, save: () => {} },
    ...over,
  };
  return { host, calls };
};

test('the empty screen\'s drop zone has no file input of its own', () => {
  const out = server.renderToStaticMarkup(React.createElement(ClipDropZone, { onFile: () => {}, onChoose: () => {}, t }));
  assert.doesNotMatch(out, /type="file"/);
  assert.match(out, /Choose a clip/);
});

test('the drop zone\'s button chooses through onChoose, never as a file', () => {
  const chosen = [];
  const files = [];
  const tree = treeOf(ClipDropZone, { onFile: (f) => files.push(f), onChoose: () => chosen.push(1), t });
  const [button] = findAll(tree, 'Button');
  button.props.onClick();
  assert.equal(chosen.length, 1);
  assert.deepEqual(files, []);
});

test('Choose a clip on the empty screen asks the host\'s picker in the click and loads the handle it gives', async () => {
  const { host, calls } = fakeHost();
  const tree = treeOf(SimpliJutsuEditor, { host, slots: {} });
  const [zone] = findAll(tree, 'ClipDropZone');
  assert.ok(zone, 'the empty screen shows the drop zone');
  assert.equal(typeof zone.props.onChoose, 'function');
  zone.props.onChoose();
  assert.equal(calls.pickClip, 1, 'the picker is asked synchronously, inside the click');
  await settle();
  assert.deepEqual(calls.probeClip, ['h-picked'], 'the picked handle is probed, never a File');
});

test('a file dropped on the empty screen still goes to the host, which refuses it as a drop', async () => {
  const { host, calls } = fakeHost();
  const tree = treeOf(SimpliJutsuEditor, { host, slots: {} });
  const [zone] = findAll(tree, 'ClipDropZone');
  const dropped = { name: 'clip.mp4' };
  zone.props.onFile(dropped);
  await settle();
  assert.equal(calls.pickClip, 0);
  assert.deepEqual(calls.probeClip, [dropped]);
});

const vars = (text, v = {}) => text.replace(/\{\{(\w+)\}\}/g, (_, k) => String(v[k] ?? ''));
const tWithVars = (key, fallback, v) => vars(fallback ?? key, v);

test('the Remove background switch shows its download size, and only on a host that offers it', () => {
  const removal = { offered: true, installed: false, bytes: 972666916, progress: null };
  const { host } = fakeHost({ t: tWithVars, useBackgroundRemoval: () => removal });
  const out = server.renderToStaticMarkup(React.createElement(SimpliJutsuEditor, { host }));
  assert.match(out, /Remove background, 973 MB one-time download/);
  assert.match(out, /type="checkbox"[^>]*checked=""/, 'on by default');

  const older = fakeHost({ t: tWithVars }).host;
  assert.doesNotMatch(server.renderToStaticMarkup(React.createElement(SimpliJutsuEditor, { host: older })), /Remove background/);
  const notOffered = fakeHost({ t: tWithVars, useBackgroundRemoval: () => ({ ...removal, offered: false }) }).host;
  assert.doesNotMatch(server.renderToStaticMarkup(React.createElement(SimpliJutsuEditor, { host: notOffered })), /Remove background/);
});

test('while the model downloads the switch says how far', () => {
  const { host } = fakeHost({ t: tWithVars, useBackgroundRemoval: () => ({ offered: true, installed: false, bytes: 972666916, progress: 0.426 }) });
  assert.match(server.renderToStaticMarkup(React.createElement(SimpliJutsuEditor, { host })), /Remove background, downloading 42%/);
});
