import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  assemblePrompt, checkPack, parseWorkflowTemplate, injectReferenceSlots, undeclaredModelFiles, workflowFileProblems, checkPluginWorkflow, PLUGIN_NODE_CLASSES, stepsForQuality, PROMPT_CLEANER,
} from '@simpligen/workflow-core';

const packDir = fileURLToPath(new URL('../packs/', import.meta.url));
const readText = (rel) => readFileSync(`${packDir}${rel}`, 'utf8');
const readJson = (rel) => JSON.parse(readText(rel));
const pack = readJson('simplijutsu-pack.json');
const MODES = ['people', 'things', 'restyle', 'motion'];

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
    // The source's qualities are null for things, restyle and motion, so none are carried.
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

// A swap keeps the clip's own sound and its length: the result is the clip with someone
// else in it, so it plays the clip's track, cut to the clip's frames at the clip's own
// frame rate. H3's own sound is not used (it drifted from the picture).
for (const mode of ['people', 'things']) {
  const load = () => parseWorkflowTemplate(readFileSync(fileURLToPath(new URL(`../workflows/video_simplijutsu_${mode}.json`, import.meta.url)), 'utf8'));
  const nodeAt = (workflow, link) => (Array.isArray(link) ? workflow[link[0]] : undefined);
  const outputOf = (workflow) => Object.values(workflow).find((n) => n?.class_type === 'CreateVideo');

  test(`${mode}: the result plays the clip's own sound, cut to the clip's length`, () => {
    const workflow = load();
    const create = outputOf(workflow);
    assert.ok(create, 'a CreateVideo node');
    assert.ok(!Object.values(workflow).some((n) => n?.class_type === 'VAEDecodeAudio'), "H3's own sound is not decoded");

    const sound = nodeAt(workflow, create.inputs.audio);
    assert.equal(sound?.class_type, 'TrimAudioDuration');
    assert.deepEqual(sound.inputs.audio, ['sgopt_ref_video_audio_1__load', 0]);
    assert.match(create.inputs.audio[0], /^sgopt_ref_video_audio_1__/, 'the sound belongs to the clip-sound slot');

    const frames = nodeAt(workflow, create.inputs.images);
    assert.equal(frames?.class_type, 'ImageFromBatch');
    assert.equal(frames.inputs.batch_index, 0);
    assert.deepEqual(frames.inputs.length, ['sgopt_ref_video_1__size', 3], "cut to the clip's frame count");

    assert.deepEqual(create.inputs.fps, ['sgopt_ref_video_1__components', 2], "the clip's own frame rate");
    const length = workflow.h3_length;
    assert.ok(Object.values(length.inputs).some((v) => Array.isArray(v) && v[0] === 'sgopt_ref_video_1__size' && v[1] === 3),
      "the generated length counts the clip's frames");
  });

  test(`${mode}: a clip without sound gives a result without sound`, () => {
    const workflow = injectReferenceSlots(load(), ['ref_image_1', 'ref_video_1']);
    const create = outputOf(workflow);
    assert.ok(!('audio' in create.inputs));
    assert.ok(create.inputs.images && create.inputs.fps, 'frames and frame rate still come from the clip');
    for (const node of Object.values(workflow)) {
      for (const value of Object.values(node.inputs ?? {})) {
        if (Array.isArray(value) && typeof value[0] === 'string') assert.ok(value[0] in workflow, `dangling link to ${value[0]}`);
      }
    }
  });
}

// The card writes the instruction; a person only names what they mean (Raynold, 2026-12-21:
// "the whole point is that our app HELPS the user"). Things went out with the person's words
// as the whole instruction, so "the red car" asked the model for nothing and the car stayed.
const KEEP_REST = ' Keep everything else in <Video 1> exactly the same: the camera, the movement, the people, the background and the lighting.';
const thingsPrompt = (words) => {
  const preset = pack.presets.find((p) => p.id === 'simplijutsu-things');
  return assemblePrompt({ userPrompt: words, presetConfig: { ...preset.video, template: preset.template }, mediaType: 'video' });
};

test('things: a few words naming the thing become the whole swap instruction', () => {
  assert.equal(thingsPrompt('the red car'), `Replace only the red car in <Video 1> with the thing in <Picture 1>.${KEEP_REST}`);
  assert.equal(thingsPrompt('red car'), `Replace only the red car in <Video 1> with the thing in <Picture 1>.${KEEP_REST}`);
  assert.equal(thingsPrompt("the woman's black dress."), `Replace only the woman's black dress in <Video 1> with the thing in <Picture 1>.${KEEP_REST}`);
});

for (const mode of ['restyle', 'motion']) test(`${mode}: the card describes the picture and the shot itself, and the edit reads that text only once cleaned`, () => {
  const wf = JSON.parse(readFileSync(fileURLToPath(new URL(`../workflows/video_simplijutsu_${mode}.json`, import.meta.url)), 'utf8'));
  const from = (link) => wf[link[0]];
  const edit = wf['edit_459:474'].inputs;
  const cleaner = from(edit.prompt);
  assert.equal(cleaner.class_type, 'RegexReplace');
  assert.equal(cleaner.inputs.regex_pattern, PROMPT_CLEANER.regex_pattern);
  assert.equal(cleaner.inputs.replace, PROMPT_CLEANER.replace);
  // Walk the joins back to every piece of text the edit reads.
  const pieces = [];
  const walk = (value) => {
    if (!Array.isArray(value)) { pieces.push(value); return; }
    const node = from(value);
    if (node.class_type === 'StringConcatenate') { walk(node.inputs.string_a); walk(node.inputs.string_b); }
    else if (node.class_type === 'RegexReplace') walk(node.inputs.string);
    else pieces.push(node);
  };
  walk(edit.prompt);
  const described = pieces.filter((p) => p && p.class_type === 'TextGenerate');
  assert.deepEqual(described.map((n) => n.inputs.image), [edit['images.image_2'], edit['images.image_1']], 'the look picture, then the first frame');
  for (const n of described) assert.deepEqual(n.inputs.clip, edit.clip, 'the encoder the edit already loads');
  assert.ok(pieces.some((p) => typeof p === 'string' && p.includes('{{prompt}}')), 'the person\'s words reach the edit');
});

test('restyle: one look picture, 4 to 10 s, its own sound, the two LTX sizes, nothing from KJNodes', () => {
  const { video } = pack.presets.find((p) => p.id === 'simplijutsu-restyle');
  assert.deepEqual(video.supports, ['local']);
  assert.equal(video.acceptsReferenceImages.max, 1);
  assert.deepEqual(video.acceptsReferenceImages.slotLabels, ['New look']);
  assert.equal(video.acceptsReferenceVideos.soundtrack, false);
  assert.deepEqual([video.duration.min, video.duration.max], [4, 10]);
  assert.deepEqual(video.resolutionOptions.map((o) => o.label), ['512p', '704p']);
  assert.deepEqual(video.extensions.map((e) => e.name), ['rgthree-comfy']);
  for (const m of video.extraModels) {
    assert.ok(video.sizes[m.url] > 0, m.filename);
    assert.match(video.checksums[m.url], /^[0-9a-f]{64}$/, m.filename);
  }
});

test('things: the start or end of the instruction typed by the person is not said twice', () => {
  const want = `Replace only the white mug in <Video 1> with the thing in <Picture 1>.${KEEP_REST}`;
  assert.equal(thingsPrompt('Replace the white mug'), want);
  assert.equal(thingsPrompt('replace only the white mug with the thing'), want);
  assert.equal(thingsPrompt('swap the white mug for my picture'), want);
  assert.equal(thingsPrompt('the white mug in the video'), want);
});
