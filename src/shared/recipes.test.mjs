import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSceneChainPlan, resolveSceneChainConfig } from '@simpligen/workflow-core';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import {
  PACK_ID, presetIdOf, passesFor, recipesFromPack, runAspect, runOptions,
} from './recipes.mjs';

const presetOf = (id) => pack.presets.find((p) => p.id === id);

test('a preset id is the pack id and the recipe id', () => {
  assert.equal(PACK_ID, pack.id);
  assert.equal(presetIdOf('simplijutsu-things'), 'simplijutsu-pack:simplijutsu-things');
});

test('the four recipes come people, things, restyle, motion, never offered in the cloud', () => {
  const recipes = recipesFromPack(pack);
  assert.deepEqual(recipes.map((r) => r.mode), ['people', 'things', 'restyle', 'motion']);
  assert.deepEqual(recipes.map((r) => r.id), ['simplijutsu-people', 'simplijutsu-things', 'simplijutsu-restyle', 'simplijutsu-motion']);
  for (const r of recipes) {
    assert.equal(r.cloud, false);
    assert.equal(r.ready, false);
    assert.equal(r.checking, true, 'a preset with no readiness answer is still being checked');
  }
});

test('a recipe reads the preset: range, slots, sizes, credit, qualities, sound', () => {
  const [people, things, restyle, motion] = recipesFromPack(pack);
  const video = presetOf('simplijutsu-people').video;
  assert.equal(people.name, presetOf('simplijutsu-people').name);
  assert.deepEqual(people.range, { min: video.duration.min, max: video.duration.max });
  assert.equal(people.slots, video.acceptsReferenceImages.max);
  assert.deepEqual(people.sizes.map((s) => s.label), video.resolutionOptions.map((o) => o.label));
  assert.deepEqual(people.sizes.map((s) => s.index), video.resolutionOptions.map((_, i) => i));
  assert.deepEqual(people.sizes[0].aspects, Object.keys(video.resolutionOptions[0].aspects));
  assert.equal(people.defaultSize, video.defaultResolutionTier);
  assert.equal(people.credit, video.simplijutsu.credit);
  assert.equal(people.credit, 'MiniMax H3');
  assert.equal(restyle.credit, null);
  assert.equal(motion.credit, 'MiniMax H3');
  assert.equal(people.qualities, null);
  assert.equal(people.sound, 'kept');
  assert.equal(things.sound, 'kept');
  assert.equal(restyle.sound, 'new');
  assert.equal(motion.sound, 'kept');
});

test('restyle reads its own preset: one look picture, 4 to 10 s, two sizes, its own sound', () => {
  const restyle = recipesFromPack(pack).find((r) => r.mode === 'restyle');
  const video = presetOf('simplijutsu-restyle').video;
  assert.equal(restyle.id, 'simplijutsu-restyle');
  assert.equal(restyle.name, 'Restyle a Clip');
  assert.deepEqual(restyle.range, { min: 4, max: 10 });
  assert.equal(restyle.slots, 1);
  assert.deepEqual(restyle.sizes.map((s) => s.label), ['512p', '704p']);
  assert.deepEqual(restyle.sizes[0].aspects, Object.keys(video.resolutionOptions[0].aspects));
  assert.equal(restyle.defaultSize, 0);
  assert.equal(restyle.qualities, null);
  assert.equal(restyle.sound, 'new');
  for (const seconds of [4, 5, 10]) assert.equal(restyle.passesFor(seconds), 1);
});

test('qualities are the preset video block\'s qualities when it has some', () => {
  const qualities = [{ id: 'draft', steps: 4 }, { id: 'final', steps: 8, default: true }];
  const withQualities = {
    ...pack,
    presets: pack.presets.map((p) => (p.id === 'simplijutsu-things' ? { ...p, video: { ...p.video, qualities } } : p)),
  };
  const things = recipesFromPack(withQualities).find((r) => r.mode === 'things');
  assert.deepEqual(things.qualities, qualities);
});

test('passesFor counts the scene chain plan the render splits the clip by', () => {
  const [people, , restyle, motion] = recipesFromPack(pack);
  const chain = resolveSceneChainConfig(presetOf('simplijutsu-people').video, 'video');
  for (const seconds of [4, 5, 6, 12, 30]) {
    assert.equal(people.passesFor(seconds), computeSceneChainPlan({ durationSeconds: seconds, config: chain }).scenes.length);
  }
  assert.equal(people.passesFor(12), 2);
  assert.equal(people.passesFor(30), 6);
  assert.equal(restyle.passesFor(10), 1);
  // Motion runs in the same 5 s scenes as a people swap.
  for (const seconds of [4, 5, 10, 30]) assert.equal(motion.passesFor(seconds), people.passesFor(seconds));
  assert.equal(passesFor(presetOf('simplijutsu-people').video, 0), 1);
});

test('a run that splits into parts asks for no more than its clip holds, and loses at most one block', () => {
  const [people, things, restyle, motion] = recipesFromPack(pack);
  const chain = resolveSceneChainConfig(presetOf('simplijutsu-people').video, 'video');
  const clipOf = (seconds) => ({ path: 'h-clip', start: 0, seconds, width: 1920, height: 1080, hasAudio: true });
  for (const recipe of [people, things, motion]) {
    for (const seconds of [5.2, 7, 10, 10.125, 14, 20, 29.9, 30]) {
      const { durationSeconds } = runOptions({ clip: clipOf(seconds), size: 1 }, recipe);
      const plan = computeSceneChainPlan({ durationSeconds, config: chain });
      const last = plan.scenes.at(-1);
      if (plan.chained) {
        assert.ok(last.refWindowStartSeconds + last.refWindowDurationSeconds <= seconds, `${recipe.mode} ${seconds} s: the last window fits the clip`);
        assert.ok(seconds * 24 - plan.totalFrames <= 17, `${recipe.mode} ${seconds} s: at most one block shorter`);
      }
      assert.equal(recipe.passesFor(seconds), plan.scenes.length, 'the pass count is the plan the run asks for');
    }
  }
  // A single pass and restyle keep the clip's own seconds.
  assert.equal(runOptions({ clip: clipOf(4), size: 1 }, people).durationSeconds, 4);
  assert.equal(runOptions({ clip: clipOf(10), size: 0 }, restyle).durationSeconds, 10);
});

const input = (over = {}) => ({
  mode: 'people',
  recipeId: 'simplijutsu-people',
  clip: { path: 'h-clip', start: 0, seconds: 7, width: 1920, height: 1080, hasAudio: true },
  pictures: [],
  sentence: 'a knight',
  switches: {},
  size: 1,
  quality: null,
  seed: null,
  ...over,
});

test('runAspect is the chosen size\'s offered ratio nearest the clip, else 16:9', () => {
  const [people] = recipesFromPack(pack);
  assert.equal(runAspect(input(), people), '16:9');
  assert.equal(runAspect(input({ clip: { ...input().clip, width: 1080, height: 1920 } }), people), '9:16');
  assert.equal(runAspect(input({ clip: { ...input().clip, width: 2560, height: 1080 } }), people), '21:9');
  assert.equal(runAspect(input({ size: 99 }), people), '16:9');
});

test('runOptions carry the size label, the ratio and the run seconds', () => {
  const [people] = recipesFromPack(pack);
  // 7 s splits into parts, so it asks for the 158 frames (6.56 s) the clip holds whole.
  assert.deepEqual(runOptions(input(), people), { resolution: '544p', aspectRatio: '16:9', durationSeconds: 6.5625 });
  assert.deepEqual(runOptions(input({ seed: 42 }), people), { resolution: '544p', aspectRatio: '16:9', durationSeconds: 6.5625, seed: 42 });
});
