import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { jobDataFor } from '@simpligen/workflow-core';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { recipesFromPack } from '../shared/recipes.mjs';
import * as prepare from './prepare.mjs';
import { jobInputsFor, mediaConfigOf, renderPass, savedVideoOf, scenePrefix, workflowNameOf } from './prepare.mjs';

const recipes = recipesFromPack(pack);
const recipeOf = (mode) => recipes.find((r) => r.mode === mode);
const presetOf = (mode) => pack.presets.find((p) => p.video.simplijutsu?.mode === mode);
const workflowOf = (mode) => readFileSync(new URL(`../../workflows/${workflowNameOf(presetOf(mode).video)}`, import.meta.url), 'utf8');

const runInput = (over = {}) => ({
  mode: 'people',
  recipeId: 'simplijutsu-people',
  clip: { path: 'input/simplijutsu/cache/trim_a.mp4', start: 0, seconds: 5, width: 1920, height: 1080, hasAudio: true },
  pictures: [{ path: 'input/simplijutsu/uploads/hero.png' }],
  sentence: 'man in the red coat',
  switches: { greenScreen: false },
  removeBackground: false,
  size: 1,
  quality: null,
  seed: null,
  ...over,
});

const OWN = { path: 'input/simplijutsu/runs/take-x/own_sound.wav', durationSeconds: 5 };

test('a people run sends the sentence, switches, pictures, the clip with its own sound, and the run options', () => {
  const inputs = jobInputsFor(runInput(), recipeOf('people'), { ownTrack: OWN });
  assert.deepEqual(inputs, {
    prompt: 'man in the red coat',
    switches: { greenScreen: false },
    referenceImages: [{ path: 'input/simplijutsu/uploads/hero.png' }],
    referenceVideos: [{
      path: 'input/simplijutsu/cache/trim_a.mp4', soundtrackMode: 'own', durationSeconds: 5, soundtrack: OWN,
    }],
    sizeStep: '544p',
    aspectRatio: '16:9',
    durationSeconds: 5,
  });
});

test('Review Focus 1: a clip with no sound in a mode that keeps sound runs with its soundtrack set to none', () => {
  const inputs = jobInputsFor(runInput(), recipeOf('people'), { ownTrack: null });
  assert.equal(inputs.referenceVideos[0].soundtrackMode, 'none');
  assert.equal('soundtrack' in inputs.referenceVideos[0], false);
});

test('a mode that makes a new sound sends the clip without its own', () => {
  const inputs = jobInputsFor(runInput({ mode: 'restyle', recipeId: 'simplijutsu-restyle' }), recipeOf('restyle'), { ownTrack: OWN });
  assert.equal(inputs.referenceVideos[0].soundtrackMode, 'none');
  assert.equal('soundtrack' in inputs.referenceVideos[0], false);
});

test('a motion run keeps the clip\'s own sound, so a dance stays in time', () => {
  const inputs = jobInputsFor(runInput({ mode: 'motion', recipeId: 'simplijutsu-motion' }), recipeOf('motion'), { ownTrack: OWN });
  assert.equal(inputs.referenceVideos[0].soundtrackMode, 'own');
  assert.deepEqual(inputs.referenceVideos[0].soundtrack, OWN);
});

test('a quality is sent only when the recipe offers qualities and one is chosen; a set seed is sent', () => {
  const people = recipeOf('people');
  assert.equal('quality' in jobInputsFor(runInput({ quality: 'high' }), people, { ownTrack: null }), false);
  const withQualities = { ...people, qualities: [{ id: 'high' }, { id: 'fast', default: true }] };
  assert.equal(jobInputsFor(runInput({ quality: 'high' }), withQualities, { ownTrack: null }).quality, 'high');
  assert.equal('quality' in jobInputsFor(runInput({ quality: null }), withQualities, { ownTrack: null }), false);
  assert.equal(jobInputsFor(runInput({ seed: 42 }), people, { ownTrack: null }).seed, 42);
});

test('scenePrefix names where scene i of a take saves; the prefix itself is set by workflow-core (no copy here)', () => {
  assert.equal(scenePrefix('take-1', 2), 'simplijutsu/take-1/scene_2');
  assert.equal(prepare.withOutputPrefix, undefined);
});

test('savedVideoOf reads the SaveVideo output of a history entry as a handle', () => {
  const entry = {
    outputs: {
      p: { images: [{ filename: 'preview.png', subfolder: '', type: 'temp' }] },
      s: { images: [{ filename: 'scene_0_00001_.mp4', subfolder: 'simplijutsu/take-1', type: 'output' }], animated: [true] },
    },
  };
  assert.equal(savedVideoOf(entry), 'output/simplijutsu/take-1/scene_0_00001_.mp4');
  assert.equal(savedVideoOf({ outputs: { i: { images: [{ filename: 'a.png', subfolder: 'x', type: 'output' }] } } }), null);
  assert.equal(savedVideoOf(null), null);
});

test('savedVideoOf reads a Windows history entry, whose subfolder has backslashes, as a forward-slash handle', () => {
  const entry = {
    outputs: { s: { images: [{ filename: 'scene_0_00001_.mp4', subfolder: 'simplijutsu\\take-1', type: 'output' }], animated: [true] } },
  };
  assert.equal(savedVideoOf(entry), 'output/simplijutsu/take-1/scene_0_00001_.mp4');
});

test('renderPass fills the real people workflow from input handles, leaves no placeholder, and prefixes the save', async () => {
  const preset = presetOf('people');
  const inputs = jobInputsFor(runInput(), recipeOf('people'), { ownTrack: OWN });
  const { mediaConfig, prompt, request } = jobDataFor({ id: preset.id, mediaType: 'video', config: preset.video }, inputs);
  const graph = await renderPass({
    presetId: preset.id, mediaConfig, request, prompt, workflowJson: workflowOf('people'),
    classes: new Set(), prefix: 'simplijutsu/take-x/scene_0',
  });
  const text = JSON.stringify(graph);
  assert.equal(text.includes('{{'), false);
  assert.equal(graph.sgopt_ref_video_1__load.inputs.file, 'simplijutsu/cache/trim_a.mp4');
  assert.equal(graph.sgopt_ref_video_audio_1__load.inputs.audio, 'simplijutsu/runs/take-x/own_sound.wav');
  const images = Object.values(graph).filter((n) => n.class_type === 'LoadImage').map((n) => n.inputs.image);
  assert.ok(images.includes('simplijutsu/uploads/hero.png'));
  const saves = Object.values(graph).filter((n) => n.class_type === 'SaveVideo');
  assert.equal(saves.length, 1);
  assert.equal(saves[0].inputs.filename_prefix, 'simplijutsu/take-x/scene_0');
});

test('renderPass refuses a file that is not an input handle (nothing is uploaded again)', async () => {
  const preset = presetOf('people');
  const inputs = jobInputsFor(runInput({ clip: { ...runInput().clip, path: 'C:/clips/a.mp4' } }), recipeOf('people'), { ownTrack: null });
  const { mediaConfig, prompt, request } = jobDataFor({ id: preset.id, mediaType: 'video', config: preset.video }, inputs);
  await assert.rejects(
    renderPass({ presetId: preset.id, mediaConfig, request, prompt, workflowJson: workflowOf('people'), classes: new Set(), prefix: 'p' }),
    /not an input handle/,
  );
});

// Motion Transfer: the clip guides the motion from frame 0; a later scene's tail is pinned after it.
const motionRender = async (requestOver = {}) => {
  const preset = presetOf('motion');
  const inputs = jobInputsFor(runInput({ mode: 'motion', recipeId: 'simplijutsu-motion', sentence: 'a knight walks down a sunny medieval street', switches: {} }), recipeOf('motion'), { ownTrack: OWN });
  const { mediaConfig, prompt, request } = jobDataFor({ id: preset.id, mediaType: 'video', config: mediaConfigOf(preset) }, inputs);
  const graph = await renderPass({
    presetId: preset.id, mediaConfig, request: { ...request, ...requestOver }, prompt, workflowJson: workflowOf('motion'),
    classes: new Set(), prefix: 'simplijutsu/take-x/scene_0',
  });
  return { graph, prompt };
};

test('the prompt keeps the preset\'s sentence template: the wording sits around the sentence once', () => {
  const promptOf = (mode, sentence) => {
    const preset = presetOf(mode);
    const inputs = jobInputsFor(runInput({ mode, recipeId: preset.id, sentence }), recipeOf(mode), { ownTrack: null });
    return jobDataFor({ id: preset.id, mediaType: 'video', config: mediaConfigOf(preset) }, inputs).prompt;
  };
  assert.ok(promptOf('people', 'the man in the red coat').startsWith('Replace only the man in the red coat in <Video 1> with the character in <Picture 1>.'));
  assert.ok(promptOf('things', 'the white mug').startsWith('Replace only the white mug in <Video 1> with the thing in <Picture 1>.'));
  assert.equal(mediaConfigOf(presetOf('motion')).template, 'sentence');
  assert.equal(mediaConfigOf(presetOf('motion')).workflow, presetOf('motion').video.workflow);
});

test('renderPass fills the motion workflow: the clip guides from frame 0, the picture is the character, the prompt is the instruction', async () => {
  const { graph, prompt } = await motionRender();
  assert.equal(JSON.stringify(graph).includes('{{'), false);
  assert.equal(graph.sgopt_ref_video_1__load.inputs.file, 'simplijutsu/cache/trim_a.mp4');
  assert.equal(graph.sgopt_ref_video_audio_1__load.inputs.audio, 'simplijutsu/runs/take-x/own_sound.wav');
  assert.equal(graph.sgopt_ref_image_1__load.inputs.image, 'simplijutsu/uploads/hero.png');
  assert.ok(prompt.startsWith('motion_transfer: subject_definitions: <Picture 1> is the character.'));
  assert.ok(prompt.includes('detailed_description: a knight walks down a sunny medieval street. overall_soundscape: Silent.'));
  assert.equal(graph.h3_conditioning.inputs.prompt, prompt);
  const guides = Object.keys(graph).filter((id) => graph[id].class_type === 'MiniMaxH3AddGuide');
  assert.deepEqual(guides, ['h3_motion_guide']);
  assert.deepEqual(graph.h3_guider.inputs.conditioning, ['h3_motion_guide', 0]);
  assert.deepEqual(graph.h3_motion_guide.inputs.image, ['sgopt_ref_video_1__padded', 0], 'the clip, held to the generated length');
  assert.equal(graph.h3_save.inputs.filename_prefix, 'simplijutsu/take-x/scene_0');
});

test('renderPass pins a later scene\'s tail after the clip guide, so a long motion run chains', async () => {
  const { graph } = await motionRender({ guideVideo: { path: 'input/simplijutsu/runs/take-x/tail_0.mp4' } });
  const guides = Object.keys(graph).filter((id) => graph[id].class_type === 'MiniMaxH3AddGuide');
  assert.equal(guides.length, 2);
  const tail = guides.find((id) => id !== 'h3_motion_guide');
  assert.deepEqual(graph[tail].inputs.positive, ['h3_motion_guide', 0], 'the tail comes after the clip guide');
  assert.equal(graph[tail].inputs.frame_idx, 0);
  assert.deepEqual(graph.h3_guider.inputs.conditioning, [tail, 0]);
  const tailLoad = Object.values(graph).find((n) => n.class_type === 'LoadVideo' && n.inputs.file === 'simplijutsu/runs/take-x/tail_0.mp4');
  assert.ok(tailLoad, 'the tail clip is loaded');
  assert.deepEqual(graph.h3_motion_guide.inputs.image, ['sgopt_ref_video_1__padded', 0], 'the clip still guides the motion');
});
