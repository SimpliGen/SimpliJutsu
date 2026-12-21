import { test } from 'node:test';
import assert from 'node:assert/strict';
import server from 'react-dom/server';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { assertSlots } from '../editor/hostContract.mjs';
import { createTranslator } from '../copy/translator.mjs';
import { BUNDLES } from '../copy/locales.mjs';
import { recipesFromPack } from '../shared/recipes.mjs';
import { importJsx } from '../../tests/support/importJsx.mjs';

const { createComfySlots, fileNumber } = await importJsx('src/comfy/slots.jsx');
const html = (node) => server.renderToStaticMarkup(node);
const translator = createTranslator({ bundles: BUNDLES, language: 'en' });

const GB = 1e9;
const KJ = { name: 'ComfyUI-KJNodes', url: 'https://github.com/kijai/ComfyUI-KJNodes.git' };
const missing = (over = {}) => ({
  ready: false, comfyOld: false, missingPacks: [], missingClasses: [], missingFiles: [{ folder: 'vae', filename: 'a.safetensors', bytes: 40 * GB }],
  installable: true, ...over,
});
const idle = { active: false, file: null, done: 0, count: 0, received: 0, total: 0, error: null };

const make = ({ readiness = null, state = idle, active = 'simplijutsu-people', ready = false, checking = false } = {}) => {
  const calls = [];
  const recipes = { subscribe: () => () => {}, readinessOf: () => readiness, refresh: (id) => calls.push(['refresh', id]) };
  const installs = {
    subscribe: () => () => {}, getState: () => state, activePreset: () => active,
    start: (id) => calls.push(['start', id]), cancel: () => calls.push(['cancel']),
  };
  const slots = createComfySlots({ host: {}, recipes, installs, translator });
  const base = recipesFromPack(pack, { 'simplijutsu-people': ready }).find((r) => r.mode === 'people');
  const recipe = { ...base, checking };
  const render = () => html(slots.modelsArea({ recipe, input: null, onRunLocal: () => {}, runLabel: 'Run on this PC', disabled: false, announce: () => {} }));
  return { slots, calls, render };
};

test('the slots meet the contract', () => {
  assert.deepEqual(assertSlots(make().slots), []);
  assert.equal(typeof make().slots.modelsArea, 'function');
});

test('a ready recipe shows the run button', () => {
  const out = make({ ready: true, readiness: missing({ missingFiles: [] }) }).render();
  assert.match(out, /Run on this PC/);
  assert.doesNotMatch(out, /Install/);
});

test('a recipe still being checked shows a disabled run button', () => {
  const out = make({ checking: true }).render();
  assert.match(out, /Run on this PC/);
  assert.match(out, /disabled/);
});

test('a missing node pack is linked, opens in a new tab and keeps the Install button with its size', () => {
  const out = make({ readiness: missing({ missingPacks: [KJ] }) }).render();
  assert.match(out, /href="https:\/\/github\.com\/kijai\/ComfyUI-KJNodes\.git"/);
  assert.match(out, /target="_blank"/);
  assert.match(out, /rel="noopener noreferrer"/);
  assert.match(out, /Install, 40\.0 GB/);
});

test('the update line comes first, then packs, then files', () => {
  const out = make({ readiness: missing({ comfyOld: true, missingPacks: [KJ]}) }).render();
  const at = (re) => out.search(re);
  assert.ok(at(/Update ComfyUI to 0\.42\.0/) >= 0);
  assert.ok(at(/Update ComfyUI/) < at(/ComfyUI-KJNodes/));
  assert.ok(at(/ComfyUI-KJNodes/) < at(/Install, /));
});

test('a class no pack provides says to update ComfyUI', () => {
  const out = make({ readiness: missing({ missingClasses: ['MiniMaxH3AddGuide'] }) }).render();
  assert.match(out, /MiniMaxH3AddGuide/);
  assert.match(out, /Update ComfyUI/);
});

test('no Install button when a missing file has no link', () => {
  const out = make({ readiness: missing({ installable: false }) }).render();
  assert.doesNotMatch(out, /Install, /);
  assert.match(out, /a\.safetensors/);
});

test('progress shows file done + 1 of count and the percent', () => {
  const state = { ...idle, active: true, done: 1, count: 3, received: 25, total: 100 };
  const out = make({ readiness: missing(), state }).render();
  assert.match(out, /Installing file 2 of 3, 25%/);
  assert.match(out, /Cancel/);
  assert.doesNotMatch(out, /Install, /);
});

test('the file number never passes the count', () => {
  assert.equal(fileNumber({ done: 2, count: 2 }), 2);
  assert.equal(fileNumber({ done: 0, count: 2 }), 1);
});

test('progress belongs to the recipe being installed only', () => {
  const state = { ...idle, active: true, done: 0, count: 2 };
  const out = make({ readiness: missing(), state, active: 'simplijutsu-things' }).render();
  assert.match(out, /Install, 40\.0 GB/);
});

test('an install error shows with Try again', () => {
  const state = { ...idle, error: { code: 'download_failed', message: 'network dropped' } };
  const out = make({ readiness: missing(), state }).render();
  assert.match(out, /The install stopped: network dropped/);
  assert.match(out, /Try again/);
});

test('a recipe that could not be checked offers Try again', () => {
  const out = make({ readiness: missing({ checkFailed: true }) }).render();
  assert.match(out, /could not check/);
  assert.match(out, /Try again/);
});

test('the standalone page fills the window with the studio canvas, so no white shows below it', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('./slots.css', import.meta.url), 'utf8');
  assert.match(css, /html,\s*body,\s*#root\s*\{[^}]*height:\s*100%[^}]*background:\s*var\(--sg2-bg-canvas\)/);
  assert.match(css, /#root\s*>\s*\.sj-studio\s*\{[^}]*flex:\s*1/);
});
