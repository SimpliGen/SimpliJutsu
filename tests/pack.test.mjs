import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  checkPack, parseWorkflowTemplate, undeclaredModelFiles, workflowFileProblems, checkPluginWorkflow, PLUGIN_NODE_CLASSES, stepsForQuality,
} from '@simpligen/workflow-core';

const packDir = fileURLToPath(new URL('../packs/', import.meta.url));
const readText = (rel) => readFileSync(`${packDir}${rel}`, 'utf8');
const readJson = (rel) => JSON.parse(readText(rel));
const pack = readJson('simplijutsu-pack.json');
const MODES = ['people', 'things', 'motion'];

test('the pack passes the structural check and has the agreed identity', () => {
  assert.deepEqual(checkPack(pack), { ok: true, problems: [] });
  assert.equal(pack.id, 'simplijutsu-pack');
  assert.equal(pack.schemaVersion, 1);
  assert.equal(pack.minAppVersion, '1.99.0');
  assert.deepEqual(pack.presets.map((p) => p.id), MODES.map((m) => `simplijutsu-${m}`));
});

test('the pack carries no studio gate and no cloud field at any depth', () => {
  const keys = [];
  (function walk(v) {
    if (Array.isArray(v)) return v.forEach(walk);
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.push(k); walk(x); }
  })(pack);
  assert.ok(!keys.includes('studioOnly'));
  assert.ok(!keys.includes('studioAccess'));
  assert.deepEqual(keys.filter((k) => /cloud/i.test(k)), []);
});

test('the pack text has no dashes used as asides', () => {
  for (const text of [pack.name, pack.description, ...pack.presets.flatMap((p) => [p.name, p.description, p.tagline])]) {
    assert.doesNotMatch(text, /[\u2013\u2014]| -- /);
  }
});

for (const mode of MODES) {
  const preset = pack.presets.find((p) => p.id === `simplijutsu-${mode}`);

  test(`${mode}: studio block and switches sit where the plugin reads them`, () => {
    const { video } = preset;
    assert.equal(video.simplijutsu.mode, mode);
    assert.ok('credit' in video.simplijutsu);
    assert.ok(Array.isArray(video.simplijutsu.passMinutes));
    assert.ok(!('promptSwitches' in video.simplijutsu));
    assert.ok(!('qualities' in video.simplijutsu));
    assert.equal(video.workflow, `workflows/video_simplijutsu_${mode}.json`);
    if (mode === 'people') assert.equal(video.promptSwitches.greenScreen, ' Keep the plain green background.');
    else assert.deepEqual(video.promptSwitches ?? {}, {});
    // The source's qualities are null for things and motion, so none are carried.
    assert.ok(video.qualities == null);
    for (const q of video.qualities ?? []) assert.equal(typeof stepsForQuality(video, q.id), 'number');
  });

  test(`${mode}: the workflow loads only declared files and only allowed nodes`, () => {
    const { video } = preset;
    const workflow = parseWorkflowTemplate(readFileSync(fileURLToPath(new URL(`../workflows/video_simplijutsu_${mode}.json`, import.meta.url)), "utf8"));
    const declared = [
      video.unet, video.clip, video.vae, video.audio_vae,
      ...(video.extraModels ?? []).map((m) => m.filename),
      ...(video.loras ?? []).map((l) => l.filename),
    ].filter(Boolean);
    assert.deepEqual(undeclaredModelFiles(workflow, declared), []);
    const options = {
      isDeclaredModel: (name) => declared.includes(name),
      isDeclaredLora: (name) => (video.loras ?? []).some((l) => l.filename === name),
      // A model placeholder is fine only when its key is a model file the preset itself declares.
      modelPlaceholderAllowed: (key) => declared.includes(video[key]),
    };
    assert.deepEqual(workflowFileProblems(workflow, options), []);
    for (const node of Object.values(workflow)) {
      if (node && typeof node === 'object' && node.class_type) assert.ok(node.class_type in PLUGIN_NODE_CLASSES, node.class_type);
    }
    assert.deepEqual(checkPluginWorkflow(workflow, options).problems, []);
  });
}
