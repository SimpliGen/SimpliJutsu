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

// A swap (and a motion transfer, so a dance stays in time) keeps the clip's own sound and its length: the result is the clip with someone
// else in it, so it plays the clip's track, cut to the clip's frames at the clip's own
// frame rate. H3's own sound is not used (it drifted from the picture).
for (const mode of ['people', 'things', 'motion']) {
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

for (const mode of ['restyle']) test(`${mode}: the card describes the picture and the shot itself, and the edit reads that text only once cleaned`, () => {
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

// Motion Transfer: MiniMax H3 with the motion transfer LoRA. The clip is the motion guide from
// frame 0, never a native reference clip; the picture is the first look and stays.
const MOTION_LORA = {
  filename: 'minimax_h3_motion_transfer_v1.0_ref2va.safetensors',
  url: 'https://huggingface.co/Alissonerdx/Minimax-H3-ComfyUI/resolve/54518712e6e2f23a97c048e6f3d7e3a84aa93fb1/loras/minimax_h3_motion_transfer_v1.0_ref2va.safetensors',
  bytes: 184840504,
  sha256: '7512973749c3658e0fa2b398b5810dfc8666a32aba6262cf689d407e297076da',
};
const TURBO_LORA = 'minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors';
const motionPreset = () => pack.presets.find((p) => p.id === 'simplijutsu-motion');
const motionWorkflow = () => parseWorkflowTemplate(readFileSync(fileURLToPath(new URL('../workflows/video_simplijutsu_motion.json', import.meta.url)), 'utf8'));

test('motion: the clip is the guide from frame 0, fed its own frames and sound, and the guider reads it', () => {
  const wf = motionWorkflow();
  const guides = Object.entries(wf).filter(([, n]) => n.class_type === 'MiniMaxH3AddGuide');
  assert.equal(guides.length, 1, 'one guide: the clip');
  const [guideId, guide] = guides[0];
  assert.ok(!guideId.startsWith('sgopt_'), 'the guide is always there, not an optional group');
  assert.equal(guide.inputs.frame_idx, 0);
  assert.deepEqual(guide.inputs.image, ['sgopt_ref_video_1__padded', 0], 'the clip, held to the generated length');
  assert.deepEqual(guide.inputs.audio, ['sgopt_ref_video_1__components', 1]);
  assert.deepEqual(guide.inputs.positive, ['h3_conditioning', 0]);
  assert.deepEqual(guide.inputs.latent, ['h3_conditioning', 1]);
  assert.deepEqual(wf.sgopt_ref_video_1__components.inputs.video, ['sgopt_ref_video_1__trim', 0], 'the trimmed clip');
  assert.deepEqual(wf.h3_guider.inputs.conditioning, [guideId, 0]);
  assert.deepEqual(wf.h3_sampling.inputs.latent_image, ['h3_conditioning', 1]);
  assert.ok(!Object.keys(wf).some((id) => id.startsWith('sgopt_guide_tail__')), 'a later scene\'s tail is pinned by workflow-core after the clip guide');
});

// ComfyUI cuts a reference clip or a guide DOWN to the 17k + 5 grid below its length: a 5 s clip
// (120 frames) reached H3 as 107 against a take of 124, and its moves ran late (Melvyl, 2026-12-28).
// Each card holds the clip on its last frame up to the generated length instead
// (simplijutsu_nodes/card_math.py ref_frames, whose test evaluates these expressions).
for (const [card, source, reaches] of [
  ['people', 'sgopt_ref_video_1__scale', (wf) => wf.h3_conditioning.inputs['ref_videos.ref_video_0']],
  ['things', 'sgopt_ref_video_1__scale', (wf) => wf.h3_conditioning.inputs['ref_videos.ref_video_0']],
  ['motion', 'sgopt_ref_video_1__components', (wf) => wf.h3_motion_guide.inputs.image],
]) {
  test(`${card}: the clip reaches H3 held on its last frame to the generated length`, () => {
    const wf = parseWorkflowTemplate(readFileSync(fileURLToPath(new URL(`../workflows/video_simplijutsu_${card}.json`, import.meta.url)), 'utf8'));
    assert.deepEqual(reaches(wf), ['sgopt_ref_video_1__padded', 0]);
    const padded = wf.sgopt_ref_video_1__padded;
    assert.equal(padded.class_type, 'ImageBatch');
    assert.deepEqual([padded.inputs.image1, padded.inputs.image2], [['sgopt_ref_video_1__pad_head', 0], ['sgopt_ref_video_1__pad_hold', 0]]);
    assert.deepEqual(wf.sgopt_ref_video_1__pad_head.inputs.image, [source, 0]);
    assert.deepEqual(wf.sgopt_ref_video_1__pad_last.inputs.image, [source, 0]);
    assert.deepEqual(wf.sgopt_ref_video_1__pad_hold.inputs.image, ['sgopt_ref_video_1__pad_last', 0]);
    assert.deepEqual(wf.sgopt_ref_video_1__pad_copies.inputs['values.b'], ['h3_length', 1], 'held up to the length H3 makes');
    for (const node of Object.values(wf)) {
      for (const value of Object.values(node.inputs ?? {})) {
        if (Array.isArray(value) && typeof value[0] === 'string') assert.ok(value[0] in wf, `dangling link to ${value[0]}`);
      }
    }
  });
}

test('motion: the clip is never a native reference clip in the conditioning', () => {
  const wf = motionWorkflow();
  const keys = Object.keys(wf.h3_conditioning.inputs);
  assert.deepEqual(keys.filter((k) => k.startsWith('ref_videos.') || k.startsWith('ref_video_audios.')), []);
  assert.deepEqual(wf.h3_conditioning.inputs['ref_images.ref_image_0'], ['sgopt_ref_image_1__scale', 0], 'the character picture');
  assert.ok(!Object.keys(wf).some((id) => /^sgopt_ref_video_[23]__|^sgopt_ref_video_audio_[23]__/.test(id)), 'one clip only');
  assert.equal(wf.h3_save.inputs.filename_prefix, 'video/SimpliJutsu_motion');
});

test('motion: the motion LoRA runs at full strength after the turbo LoRA', () => {
  const wf = motionWorkflow();
  const loraOf = (link) => wf[link[0]];
  const user = wf.simpligen_lora_1;
  const motion = loraOf(user.inputs.model);
  assert.equal(motion.class_type, 'LoraLoaderModelOnly');
  assert.equal(motion.inputs.lora_name, MOTION_LORA.filename);
  assert.equal(motion.inputs.strength_model, 1);
  const turbo = loraOf(motion.inputs.model);
  assert.equal(turbo.inputs.lora_name, TURBO_LORA);
  assert.deepEqual(turbo.inputs.model, ['h3_unet', 0]);
  assert.ok(!JSON.stringify(wf).includes('h3_character_swap'), 'no swap LoRA');
});

test('motion: the prompt is the motion transfer instruction around the sentence', () => {
  const preset = motionPreset();
  const prompt = assemblePrompt({ userPrompt: 'a knight walks down a sunny medieval street.', presetConfig: { ...preset.video, template: preset.template }, mediaType: 'video' });
  assert.equal(prompt, 'motion_transfer: subject_definitions: <Picture 1> is the character. summary: The character from <Picture 1> moves exactly as the person in the guide video moves. retention_analysis: The face, hair, clothing, the place and the look of <Picture 1> stay exactly as in <Picture 1>; only the motion and its timing come from the guide video. detailed_description: a knight walks down a sunny medieval street. overall_soundscape: Silent. non_diegetic_music: None.');
});

test('motion: the preset declares the motion LoRA with its size and checksum, and no restyle model', () => {
  const { video } = motionPreset();
  const lora = video.loras.find((l) => l.filename === MOTION_LORA.filename);
  assert.equal(lora.url, MOTION_LORA.url);
  assert.equal(lora.strength, 1);
  assert.equal(video.sizes[MOTION_LORA.url], MOTION_LORA.bytes);
  assert.equal(video.checksums[MOTION_LORA.url], MOTION_LORA.sha256);
  assert.deepEqual(video.loras.map((l) => l.filename), [TURBO_LORA, MOTION_LORA.filename]);
  const people = pack.presets.find((p) => p.id === 'simplijutsu-people').video;
  assert.deepEqual([video.unet, video.clip, video.vae, video.audio_vae], [people.unet, people.clip, people.vae, people.audio_vae]);
  const text = JSON.stringify(video);
  for (const gone of ['h3_character_swap', 'qwen_image', 'ltx-2.3', 'moge', 'gemma']) assert.ok(!text.includes(gone), gone);
  assert.equal(Object.keys(video.sizes).length, Object.keys(video.checksums).length);
  assert.deepEqual(video.supports, ['local'], 'the LoRA licence forbids a hosted service');
  assert.equal(video.guides, 'minimax-h3');
  assert.equal(video.acceptsReferenceVideos.soundtrack, true);
  assert.deepEqual(video.acceptsReferenceImages, { min: 1, max: 1, slotLabels: ['Character'] });
  assert.deepEqual(video.sceneChain, people.sceneChain);
  assert.deepEqual([video.duration.min, video.duration.max], [4, 30]);
  assert.equal(video.steps, 8);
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
