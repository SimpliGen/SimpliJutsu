import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { requiredClasses } from './nodePacks.mjs';
import { readinessOf } from './readiness.mjs';
import { workflowNameOf } from './prepare.mjs';

const people = pack.presets.find((p) => p.id === 'simplijutsu-people').video;
const workflowText = readFileSync(new URL('../../workflows/video_simplijutsu_people.json', import.meta.url), 'utf8');
const everything = new Set(requiredClasses(people, workflowText));
const GB = 1e9;
const file = (filename, over = {}) => ({ folder: 'vae', filename, url: `https://x/${filename}`, bytes: GB, present: true, ...over });
const modelsReady = { files: [file('a.safetensors')], ready: true };

const run = (over = {}) => readinessOf({
  video: people, workflowText, objectInfo: everything, comfyVersion: '0.42.0', models: modelsReady, ...over,
});

test('everything present is ready', () => {
  assert.deepEqual(run(), { ready: true, comfyOld: false, missingPacks: [], missingClasses: [], missingFiles: [], installable: false });
});

test('a node pack that is not installed is named with its link', () => {
  const objectInfo = new Set(everything);
  objectInfo.delete('GetImageSizeAndCount');
  const r = run({ objectInfo });
  assert.equal(r.ready, false);
  assert.deepEqual(r.missingPacks, [{ name: 'ComfyUI-KJNodes', url: 'https://github.com/kijai/ComfyUI-KJNodes.git' }]);
  assert.deepEqual(r.missingClasses, []);
});

test('motion runs on MiniMax H3 like people, so without KJNodes it names that pack', () => {
  const motion = pack.presets.find((p) => p.id === 'simplijutsu-motion').video;
  const text = readFileSync(new URL(`../../workflows/${workflowNameOf(motion)}`, import.meta.url), 'utf8');
  const objectInfo = new Set(requiredClasses(motion, text));
  assert.ok(objectInfo.has('MiniMaxH3AddGuide'), 'the clip guide node is required');
  objectInfo.delete('GetImageSizeAndCount');
  const r = readinessOf({ video: motion, workflowText: text, objectInfo, comfyVersion: '0.45.0', models: modelsReady });
  assert.equal(r.ready, false);
  assert.deepEqual(r.missingPacks, [{ name: 'ComfyUI-KJNodes', url: 'https://github.com/kijai/ComfyUI-KJNodes.git' }]);
});

for (const mode of ['restyle']) {
  test(`${mode} needs nothing from KJNodes, so without that pack it is ready`, () => {
    const video = pack.presets.find((p) => p.id === `simplijutsu-${mode}`).video;
    const text = readFileSync(new URL(`../../workflows/${workflowNameOf(video)}`, import.meta.url), 'utf8');
    const all = new Set(requiredClasses(video, text));
    const objectInfo = new Set(all);
    objectInfo.delete('GetImageSizeAndCount');
    const r = readinessOf({ video, workflowText: text, objectInfo, comfyVersion: '0.45.0', models: modelsReady });
    assert.equal(r.ready, true);
    assert.deepEqual(r.missingPacks, []);
  });
}

test('a missing class no pack provides means ComfyUI needs an update', () => {
  const objectInfo = new Set(everything);
  objectInfo.delete('MiniMaxH3AddGuide');
  const r = run({ objectInfo });
  assert.equal(r.ready, false);
  assert.deepEqual(r.missingClasses, ['MiniMaxH3AddGuide']);
  assert.deepEqual(r.missingPacks, []);
});

test('an old ComfyUI is flagged, an unreadable version is not', () => {
  assert.equal(run({ comfyVersion: '0.41.0' }).comfyOld, true);
  assert.equal(run({ comfyVersion: '0.41.0' }).ready, false);
  assert.equal(run({ comfyVersion: undefined }).comfyOld, false);
  assert.equal(run({ comfyVersion: 'weird' }).ready, true);
});

test('missing files are listed with sizes and installable when each has a link', () => {
  const models = {
    ready: false,
    files: [file('a.safetensors', { present: false, bytes: 30 * GB }), file('b.safetensors', { present: false, bytes: 10 * GB }), file('c.safetensors')],
  };
  const r = run({ models });
  assert.equal(r.ready, false);
  assert.deepEqual(r.missingFiles, [
    { folder: 'vae', filename: 'a.safetensors', bytes: 30 * GB },
    { folder: 'vae', filename: 'b.safetensors', bytes: 10 * GB },
  ]);
  assert.equal(r.installable, true);
});

test('a missing file with no link is not installable', () => {
  const models = { ready: false, files: [file('a.safetensors', { present: false, url: null })] };
  const r = run({ models });
  assert.equal(r.missingFiles.length, 1);
  assert.equal(r.installable, false);
});
