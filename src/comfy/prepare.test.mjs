import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { jobDataFor } from '@simpligen/workflow-core';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { recipesFromPack } from '../shared/recipes.mjs';
import * as prepare from './prepare.mjs';
import { jobInputsFor, renderPass, savedVideoOf, scenePrefix, workflowNameOf } from './prepare.mjs';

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

for (const mode of ['restyle', 'motion']) {
  test(`a mode that makes a new sound sends the clip without its own (${mode})`, () => {
    const inputs = jobInputsFor(runInput({ mode, recipeId: `simplijutsu-${mode}` }), recipeOf(mode), { ownTrack: OWN });
    assert.equal(inputs.referenceVideos[0].soundtrackMode, 'none');
    assert.equal('soundtrack' in inputs.referenceVideos[0], false);
  });
}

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
