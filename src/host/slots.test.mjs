import { test } from 'node:test';
import assert from 'node:assert/strict';
import server from 'react-dom/server';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { assertSlots } from '../editor/hostContract.mjs';
import { createTranslator } from '../copy/translator.mjs';
import { BUNDLES } from '../copy/locales.mjs';
import { createSimpliGenHost } from './createSimpliGenHost.mjs';
import { recipesFromPack } from '../shared/recipes.mjs';
import { fakeSg, settle } from './fakeSg.fixture.mjs';
import { importJsx } from '../../tests/support/importJsx.mjs';

const { createSlots, castPickHandler } = await importJsx('src/host/slots.jsx');
const html = (node) => server.renderToStaticMarkup(node);

const make = (answers = {}) => {
  const sg = fakeSg({ 'presets.readiness': { ready: false, missing: [] }, ...answers });
  const translator = createTranslator({ bundles: BUNDLES, language: 'en' });
  const host = createSimpliGenHost({ sg, pack, translator, session: { initial: null }, baseHref: null });
  const slots = createSlots({ sg, host, translator });
  return { sg, host, slots, translator };
};

const people = (ready) => recipesFromPack(pack, { 'simplijutsu-people': ready }).find((r) => r.mode === 'people');
const ctx = (recipe, over = {}) => ({
  recipe,
  input: null,
  onRunLocal: () => {},
  runLabel: 'Run on this PC',
  disabled: false,
  announce: () => {},
  ...over,
});

test('the slots meet the contract and there is no cloud slot', () => {
  const { slots, host } = make();
  assert.deepEqual(assertSlots(slots), []);
  assert.equal(slots.runCloud, undefined);
  for (const name of ['shell', 'pictureSources', 'modelsArea', 'takeDestinations']) assert.equal(typeof slots[name], 'function', name);
  host.dispose();
});

test('the models area is SimpliGen\'s install button while the models are not ready', () => {
  const { slots, host } = make();
  const out = html(slots.modelsArea(ctx(people(false))));
  assert.match(out, /<simpligen-install-button[^>]*preset="simplijutsu-pack:simplijutsu-people"/);
  assert.match(out, /media-type="video"/);
  assert.doesNotMatch(out, /Run on this PC/);
  host.dispose();
});

test('the models area is the run button once the models are ready', () => {
  const { slots, host } = make();
  const out = html(slots.modelsArea(ctx(people(true))));
  assert.doesNotMatch(out, /simpligen-install-button/);
  assert.match(out, /sj-btn--main/);
  assert.match(out, /Run on this PC/);
  assert.doesNotMatch(out, /disabled/);
  const off = html(slots.modelsArea(ctx(people(true), { disabled: true })));
  assert.match(off, /disabled/);
  host.dispose();
});

test('while SimpliGen is still checking the model files the models area is a run button that waits', () => {
  const { slots, host } = make();
  const out = html(slots.modelsArea(ctx({ ...people(false), checking: true })));
  assert.doesNotMatch(out, /simpligen-install-button/, 'no Install while the files are being checked');
  assert.match(out, /Run on this PC/);
  assert.match(out, /disabled/);
  host.dispose();
});

test('a picture of a person can come from the cast; other modes get nothing', () => {
  const { slots, host } = make();
  const out = html(slots.pictureSources({ mode: 'people', slot: 0, onPick: () => {}, disabled: false }));
  assert.match(out, /From your cast/);
  assert.equal(html(slots.pictureSources({ mode: 'things', slot: 0, onPick: () => {}, disabled: false })), '');
  assert.equal(html(slots.pictureSources({ mode: 'restyle', slot: 0, onPick: () => {}, disabled: false })), '');
  assert.equal(html(slots.pictureSources({ mode: 'motion', slot: 0, onPick: () => {}, disabled: false })), '');
  host.dispose();
});

test('the cast button asks SimpliGen inside the click and fills the slot with the character\'s sheet', async () => {
  const sheet = { handle: 'h-sheet', name: 'Ana.png', kind: 'image', url: 'sg-plugin://simplijutsu/@file/h-sheet' };
  const { sg, host } = make({ 'characters.pick': { id: 'c1', name: 'Ana', sheet } });
  const picked = [];
  const onClick = castPickHandler({ pickCharacterPicture: host.pickCharacterPicture, onPick: (p) => picked.push(p) });
  onClick();
  // Synchronously, before any await: the picker needs the click.
  assert.equal(sg.callsOf('characters.pick').length, 1);
  await settle();
  assert.equal(picked.length, 1);
  assert.equal(picked[0].path, 'h-sheet');
  assert.equal(picked[0].characterId, 'c1');
  assert.equal(host.mediaUrl('h-sheet'), sheet.url);
  host.dispose();
});

test('a cancelled pick or a character without a sheet fills nothing', async () => {
  for (const answer of [null, { id: 'c2', name: 'Bo', sheet: null }]) {
    const { host } = make({ 'characters.pick': answer });
    const picked = [];
    castPickHandler({ pickCharacterPicture: host.pickCharacterPicture, onPick: (p) => picked.push(p) })();
    await settle();
    assert.deepEqual(picked, []);
    host.dispose();
  }
});

test('a failed pick fills nothing and throws nothing', async () => {
  const { host } = make({ 'characters.pick': () => Promise.reject(new Error('boom')) });
  const picked = [];
  const original = console.error;
  console.error = () => {};
  try {
    castPickHandler({ pickCharacterPicture: host.pickCharacterPicture, onPick: (p) => picked.push(p) })();
    await settle();
  } finally {
    console.error = original;
  }
  assert.deepEqual(picked, []);
  host.dispose();
});

test('a take has nowhere to go in version 1', () => {
  const { slots, host } = make();
  assert.deepEqual(slots.takeDestinations({ take: { id: 't1', path: 'h' } }), []);
  host.dispose();
});

test('the shell wraps the studio in the page', () => {
  const { slots, host } = make();
  const out = html(slots.shell({ children: 'studio' }));
  assert.match(out, /^<div class="sj-page">studio<\/div>$/);
  host.dispose();
});
