import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeSceneChainPlan, H3_HANDOFF_CLASSES, resolveSceneChainConfig, SCENE_GUIDE_NODE_CLASS } from '@simpligen/workflow-core';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { recipesFromPack } from '../shared/recipes.mjs';
import { createComfyApi } from './comfyApi.mjs';
import { fakeComfy } from './fakeComfy.fixture.mjs';
import { createPromptWatcher } from './promptWatcher.mjs';
import { createRunRecords } from './runRecords.mjs';
import { createComfyRunActions, createComfyRunStore } from './runs.mjs';

const settle = () => new Promise((resolve) => setImmediate(resolve));
/** Let the run's chain of fetches move on until `cond` holds (or give up after many turns). */
async function until(cond, turns = 400) {
  for (let i = 0; i < turns && !cond(); i += 1) await settle();
  return cond();
}

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

const fakeTimers = () => {
  const timers = new Map();
  let next = 1;
  return {
    setInterval: (fn) => { const id = next++; timers.set(id, fn); return id; },
    clearInterval: (id) => { timers.delete(id); },
    fire: () => { for (const fn of [...timers.values()]) fn(); },
    count: () => timers.size,
  };
};

const people = pack.presets.find((p) => p.id === 'simplijutsu-people');
const chainPlan = (seconds) => computeSceneChainPlan({ durationSeconds: seconds, config: resolveSceneChainConfig(people.video, 'video') });
const TAKE_ID = /^take-[a-z0-9]+-[a-z0-9]{6}$/;

/** A ComfyUI with the pack's workflows, our clip and media routes, and the node classes given. */
function setup({ classes = [], silent = false, clipSeconds = 20, storage = memoryStorage(), runSeconds = 5, wrapFetch = null } = {}) {
  const comfy = fakeComfy();
  comfy.objects = Object.fromEntries(classes.map((c) => [c, {}]));
  for (const preset of pack.presets) {
    const file = preset.video.workflow.split('/').pop();
    comfy.texts[`/simplijutsu/api/workflow/${file}`] = readFileSync(new URL(`../../workflows/${file}`, import.meta.url), 'utf8');
  }
  const plan = chainPlan(runSeconds);
  comfy.script('POST /simplijutsu/api/clip/probe', { seconds: clipSeconds, width: 1920, height: 1080, hasAudio: !silent });
  comfy.script('POST /simplijutsu/api/clip/trim', { handle: 'input/simplijutsu/cache/trim_1.mp4' });
  // A scene's workflow cuts its result to the frames of the clip window it was given,
  // so a scene file holds as many frames as its window does, as in ComfyUI.
  const windows = new Map();
  comfy.script('POST /simplijutsu/api/media/probe', (body) => {
    const scene = /scene_(\d+)_/.exec(body.args[0]);
    if (scene) return { result: { fps: 24, frameCount: Math.round(24 * windows.get(Number(scene[1]))), hasAudio: !silent } };
    return { result: { fps: 24, frameCount: 24 * clipSeconds, hasAudio: !silent } };
  });
  comfy.script('POST /simplijutsu/api/media/cutWindow', (body) => {
    const scene = /^ref0_scene(\d+)$/.exec(body.args[2]);
    if (scene) windows.set(Number(scene[1]), body.args[1].durationSeconds);
    return { result: `${body.dir}/${body.args[2]}.mp4` };
  });
  comfy.script('POST /simplijutsu/api/media/cutSound', (body) => ({ result: silent ? null : `${body.dir}/${body.args[2]}.wav` }));
  comfy.script('POST /simplijutsu/api/media/lastFrames', (body) => ({ result: `${body.dir}/${body.args[2]}.mp4` }));
  comfy.script('POST /simplijutsu/api/media/join', (body) => ({ result: `${body.dir}/${body.args[2]}.mp4` }));
  comfy.script('POST /simplijutsu/api/take/delete', { deleted: 3 });
  const api = createComfyApi({ fetch: wrapFetch ? wrapFetch(comfy) : comfy.fetch, WebSocket: comfy.WebSocket });
  const watcher = createPromptWatcher({ api, clientId: 'page-1', wait: async () => {} });
  const records = createRunRecords({ storage });
  const timers = fakeTimers();
  let clock = 1_000_000;
  const store = createComfyRunStore({
    api, records, watcher, now: () => clock, setInterval: timers.setInterval, clearInterval: timers.clearInterval, wait: async () => {},
  });
  const actions = createComfyRunActions({
    api, pack, recipes: recipesFromPack(pack), runs: store, objectInfo: () => api.objectInfo(), cutOuts: null,
    t: (_k, fallback) => fallback, clientId: 'page-1',
  });
  return {
    comfy, api, watcher, records, store, actions, timers, plan, storage,
    tick: (ms) => { clock += ms; timers.fire(); },
  };
}

const input = (over = {}) => ({
  mode: 'people',
  recipeId: 'simplijutsu-people',
  clip: { path: 'input/simplijutsu/uploads/clip.mp4', start: 0, seconds: 5, width: 1920, height: 1080, hasAudio: true },
  pictures: [{ path: 'input/simplijutsu/uploads/hero.png' }],
  sentence: 'man in the red coat',
  switches: {},
  removeBackground: false,
  size: 0,
  quality: null,
  seed: null,
  ...over,
});

const sceneOutput = (takeId, i, sep = '/') => ({
  outputs: {
    h3_save: { images: [{ filename: `scene_${i}_00001_.mp4`, subfolder: `simplijutsu${sep}${takeId}`, type: 'output' }], animated: [true] },
  },
});
const saves = (graph) => Object.values(graph).filter((n) => n.class_type === 'SaveVideo');
const mediaCalls = (comfy, op) => comfy.requests.filter((r) => r.path === `/simplijutsu/api/media/${op}`);

test('a 5 s people run queues one prompt from input handles and follows it to done', async () => {
  const { comfy, store, actions, records } = setup();
  const { takeId } = await actions.startRun(input(), 'local');
  assert.match(takeId, TAKE_ID);
  assert.equal(comfy.queued.length, 1);
  const { prompt, clientId } = comfy.queued[0];
  assert.equal(clientId, 'page-1');
  assert.equal(JSON.stringify(prompt).includes('{{'), false);
  assert.equal(prompt.sgopt_ref_video_1__load.inputs.file, 'simplijutsu/cache/trim_1.mp4');
  assert.equal(prompt.sgopt_ref_video_audio_1__load.inputs.audio, `simplijutsu/runs/${takeId}/own_sound.wav`);
  for (const save of saves(prompt)) assert.equal(save.inputs.filename_prefix, `simplijutsu/${takeId}/scene_0`);
  // The clip's own track was cut from the trimmed clip, at the format SimpliGen sends.
  assert.deepEqual(mediaCalls(comfy, 'cutSound')[0].body.args, [
    'input/simplijutsu/cache/trim_1.mp4', { startSeconds: 0, durationSeconds: 5, sampleRate: 32000, channels: 2 }, 'own_sound',
  ]);
  assert.equal(store.getRun(takeId).status, 'queued');
  assert.deepEqual(records.get(takeId).promptIds, ['prompt-1']);
  assert.equal(records.get(takeId).chained, false);

  await until(() => comfy.socket);
  comfy.emit({ type: 'execution_start', data: { prompt_id: 'prompt-1' } });
  comfy.emit({ type: 'progress', data: { prompt_id: 'prompt-1', value: 4, max: 8, node: 'h3_sampler' } });
  const running = store.getRun(takeId);
  assert.equal(running.status, 'running');
  assert.equal(running.pass, 1);
  assert.equal(running.passes, 1);
  assert.equal(running.chunkProgress, 50);
  assert.equal(running.where, 'local');
  assert.equal(running.cancellable, true);

  comfy.finish('prompt-1', 'success', sceneOutput(takeId, 0));
  assert.ok(await until(() => store.getRun(takeId).status === 'done'));
  const done = store.getRun(takeId);
  assert.equal(done.resultPath, `output/simplijutsu/${takeId}/scene_0_00001_.mp4`);
  assert.equal(done.chunkProgress, 100);
  assert.equal(done.cancellable, false);
  assert.equal(records.get(takeId).resultHandle, done.resultPath);
  assert.equal(records.get(takeId).status, 'done');
});

test('a run on the whole clip is not trimmed', async () => {
  const { comfy, actions } = setup({ clipSeconds: 5 });
  await actions.startRun(input(), 'local');
  assert.equal(comfy.requests.filter((r) => r.path === '/simplijutsu/api/clip/trim').length, 0);
  assert.equal(comfy.queued[0].prompt.sgopt_ref_video_1__load.inputs.file, 'simplijutsu/uploads/clip.mp4');
});

test('a run on part of the clip trims its window first', async () => {
  const { comfy, actions } = setup();
  await actions.startRun(input({ clip: { ...input().clip, start: 2, seconds: 5 } }), 'local');
  const trims = comfy.requests.filter((r) => r.path === '/simplijutsu/api/clip/trim');
  assert.deepEqual(trims.map((r) => r.body), [{ handle: 'input/simplijutsu/uploads/clip.mp4', start: 2, seconds: 5 }]);
  assert.equal(trims[0].headers['X-SimpliJutsu'], '1');
});

test('a 14 s people run with the scene guide node chains three prompts, one after another, and ends on the join', async () => {
  const { comfy, store, actions, plan, records } = setup({ classes: [SCENE_GUIDE_NODE_CLASS], runSeconds: 14 });
  assert.equal(plan.scenes.length, 3);
  const { takeId } = await actions.startRun(input({ clip: { ...input().clip, seconds: 14 } }), 'local');
  assert.equal(comfy.queued.length, 1);
  assert.equal(store.getRun(takeId).passes, 3);
  assert.equal(records.get(takeId).chained, true);
  for (let i = 0; i < 3; i += 1) {
    assert.ok(await until(() => comfy.queued.length === i + 1), `scene ${i} queued`);
    await settle();
    assert.equal(comfy.queued.length, i + 1, 'the next scene waits for this one');
    const graph = comfy.queued[i].prompt;
    assert.equal(JSON.stringify(graph).includes('{{'), false);
    for (const save of saves(graph)) assert.equal(save.inputs.filename_prefix, `simplijutsu/${takeId}/scene_${i}`);
    if (i > 0) assert.equal(graph.sgopt_guide_tail__load.inputs.file, `simplijutsu/runs/${takeId}/tail_${i - 1}.mp4`);
    await until(() => comfy.socket);
    comfy.emit({ type: 'progress', data: { prompt_id: comfy.queued[i].promptId, value: 2, max: 8 } });
    assert.equal(store.getRun(takeId).pass, i + 1);
    assert.equal(store.getRun(takeId).chunkProgress, 25);
    comfy.finish(comfy.queued[i].promptId, 'success', sceneOutput(takeId, i));
  }
  assert.ok(await until(() => store.getRun(takeId).status === 'done'));
  assert.equal(comfy.queued.length, 3);
  assert.ok(mediaCalls(comfy, 'cutWindow').length >= 3);
  assert.equal(mediaCalls(comfy, 'lastFrames').length, 2);
  const join = mediaCalls(comfy, 'join');
  assert.equal(join.length, 1);
  assert.equal(join[0].body.dir, `output/simplijutsu/${takeId}`);
  assert.deepEqual(join[0].body.args[0], [0, 1, 2].map((i) => `output/simplijutsu/${takeId}/scene_${i}_00001_.mp4`));
  assert.equal(join[0].body.args[1].withSound, true);
  assert.equal(store.getRun(takeId).resultPath, `output/simplijutsu/${takeId}/chained.mp4`);
  assert.deepEqual(records.get(takeId).promptIds, ['prompt-1', 'prompt-2', 'prompt-3']);
  assert.equal(records.get(takeId).resultHandle, `output/simplijutsu/${takeId}/chained.mp4`);
});

test('a 10 s chained run ends on the join: its last scene gets a whole window of the clip', async () => {
  const { comfy, store, actions } = setup({ classes: [SCENE_GUIDE_NODE_CLASS], runSeconds: 10 });
  const clip = { ...input().clip, seconds: 10 };
  const { takeId } = await actions.startRun(input({ clip }), 'local');
  const passes = store.getRun(takeId).passes;
  assert.ok(passes >= 2);
  for (let i = 0; i < passes; i += 1) {
    assert.ok(await until(() => comfy.queued.length === i + 1), `scene ${i} queued`);
    assert.ok(comfy.queued[i].prompt.sgopt_ref_video_1__load.inputs.file.endsWith(`ref0_scene${i}.mp4`), 'each scene loads its own window');
    await until(() => comfy.socket);
    comfy.finish(comfy.queued[i].promptId, 'success', sceneOutput(takeId, i));
  }
  assert.ok(await until(() => ['done', 'failed'].includes(store.getRun(takeId).status)));
  assert.equal(store.getRun(takeId).status, 'done', store.getRun(takeId).error?.message);
  const cuts = mediaCalls(comfy, 'cutWindow').filter((c) => /^ref0_scene\d+$/.test(c.body.args[2]));
  assert.equal(cuts.length, passes);
  for (const cut of cuts) assert.ok(cut.body.args[1].startSeconds + cut.body.args[1].durationSeconds <= clip.seconds, 'no window runs past the clip');
});

test('a chained run on Windows, whose history subfolders have backslashes, hands forward-slash handles on and ends on the join', async () => {
  const { comfy, store, actions } = setup({ classes: [SCENE_GUIDE_NODE_CLASS], runSeconds: 14 });
  const { takeId } = await actions.startRun(input({ clip: { ...input().clip, seconds: 14 } }), 'local');
  for (let i = 0; i < 3; i += 1) {
    assert.ok(await until(() => comfy.queued.length === i + 1), `scene ${i} queued`);
    await until(() => comfy.socket);
    comfy.finish(comfy.queued[i].promptId, 'success', sceneOutput(takeId, i, '\\'));
  }
  assert.ok(await until(() => store.getRun(takeId).status === 'done'), store.getRun(takeId).error?.message);
  const tails = mediaCalls(comfy, 'lastFrames');
  assert.deepEqual(tails.map((r) => r.body.args[0]), [0, 1].map((i) => `output/simplijutsu/${takeId}/scene_${i}_00001_.mp4`));
  assert.deepEqual(mediaCalls(comfy, 'join')[0].body.args[0], [0, 1, 2].map((i) => `output/simplijutsu/${takeId}/scene_${i}_00001_.mp4`));
});

test('a single-pass run on Windows ends on a forward-slash handle', async () => {
  const { comfy, store, actions } = setup();
  const { takeId } = await actions.startRun(input(), 'local');
  await until(() => comfy.socket);
  comfy.finish('prompt-1', 'success', sceneOutput(takeId, 0, '\\'));
  assert.ok(await until(() => store.getRun(takeId).status === 'done'));
  assert.equal(store.getRun(takeId).resultPath, `output/simplijutsu/${takeId}/scene_0_00001_.mp4`);
});

test('without the scene guide node a long run queues one prompt', async () => {
  const { comfy, store, actions } = setup({ runSeconds: 14 });
  const { takeId } = await actions.startRun(input({ clip: { ...input().clip, seconds: 14 } }), 'local');
  await until(() => false, 20);
  assert.equal(comfy.queued.length, 1);
  assert.equal(store.getRun(takeId).passes, 1);
  assert.equal(mediaCalls(comfy, 'join').length, 0);
});

test('Review Focus 1: a silent clip in a mode that keeps sound runs with no soundtrack', async () => {
  const { comfy, actions } = setup({ silent: true });
  await actions.startRun(input({ clip: { ...input().clip, hasAudio: false } }), 'local');
  const graph = comfy.queued[0].prompt;
  assert.equal('sgopt_ref_video_audio_1__load' in graph, false);
  assert.equal(JSON.stringify(graph).includes('own_sound'), false);
});

test('Review Focus 1: a chained run on a silent clip joins without sound', async () => {
  const { comfy, store, actions } = setup({ classes: [SCENE_GUIDE_NODE_CLASS], runSeconds: 14, silent: true });
  const { takeId } = await actions.startRun(input({ clip: { ...input().clip, seconds: 14, hasAudio: false } }), 'local');
  for (let i = 0; i < 3; i += 1) {
    assert.ok(await until(() => comfy.queued.length === i + 1));
    await until(() => comfy.socket);
    assert.equal('sgopt_ref_video_audio_1__load' in comfy.queued[i].prompt, false);
    comfy.finish(comfy.queued[i].promptId, 'success', sceneOutput(takeId, i));
  }
  assert.ok(await until(() => store.getRun(takeId).status === 'done'));
  assert.equal(mediaCalls(comfy, 'join')[0].body.args[1].withSound, false);
});

test('a cloud run is refused, as in SimpliGen', async () => {
  const { comfy, actions } = setup();
  await assert.rejects(actions.startRun(input(), 'cloud'), (err) => err.code === 'no_cloud');
  assert.equal(comfy.queued.length, 0);
});

test('a prompt ComfyUI refuses rejects the start and holds no run', async () => {
  const { comfy, actions, storage } = setup();
  comfy.refusePrompt = { error: { message: 'Prompt outputs failed validation' }, node_errors: {} };
  await assert.rejects(actions.startRun(input(), 'local'), (err) => err.code === 'prompt_refused');
  assert.equal(comfy.queued.length, 0);
  assert.equal(storage.getItem('simplijutsu.runs'), null);
});

test('cancel while waiting deletes the prompt from the queue and reads cancelled', async () => {
  const { comfy, store, actions } = setup();
  const { takeId } = await actions.startRun(input(), 'local');
  comfy.queueState = { queue_running: [], queue_pending: [[1, 'prompt-1', {}, {}, []]] };
  await actions.cancelRun(takeId);
  assert.deepEqual(comfy.deleted, ['prompt-1']);
  assert.deepEqual(comfy.interrupted, []);
  assert.ok(await until(() => store.getRun(takeId).status === 'cancelled'));
  assert.equal(store.getRun(takeId).cancellable, false);
});

test('cancel while running interrupts that prompt, and its interrupt reads cancelled', async () => {
  const { comfy, store, actions } = setup();
  const { takeId } = await actions.startRun(input(), 'local');
  await until(() => comfy.socket);
  comfy.queueState = { queue_running: [[1, 'prompt-1', {}, {}, []]], queue_pending: [] };
  await actions.cancelRun(takeId);
  assert.deepEqual(comfy.interrupted, ['prompt-1']);
  assert.deepEqual(comfy.deleted, []);
  comfy.emit({ type: 'execution_interrupted', data: { prompt_id: 'prompt-1' } });
  assert.ok(await until(() => store.getRun(takeId).status === 'cancelled'));
  assert.equal(store.getRun(takeId).error, null);
});

test('a cancel ComfyUI refuses rejects CANCEL_FAILED and the run goes on', async () => {
  const { comfy, store, actions } = setup();
  const { takeId } = await actions.startRun(input(), 'local');
  comfy.queueState = { queue_running: [[1, 'prompt-1', {}, {}, []]], queue_pending: [] };
  comfy.script('POST /interrupt', { status: 500, body: { error: 'no' } });
  await assert.rejects(actions.cancelRun(takeId), (err) => err.code === 'CANCEL_FAILED');
  assert.equal(store.getRun(takeId).status, 'queued');
});

test('cancel during a chain interrupts the scene and no later scene queues', async () => {
  const { comfy, store, actions } = setup({ classes: [SCENE_GUIDE_NODE_CLASS], runSeconds: 14 });
  const { takeId } = await actions.startRun(input({ clip: { ...input().clip, seconds: 14 } }), 'local');
  await until(() => comfy.socket);
  comfy.queueState = { queue_running: [[1, 'prompt-1', {}, {}, []]], queue_pending: [] };
  await actions.cancelRun(takeId);
  assert.deepEqual(comfy.interrupted, ['prompt-1']);
  comfy.emit({ type: 'execution_interrupted', data: { prompt_id: 'prompt-1' } });
  assert.ok(await until(() => store.getRun(takeId).status === 'cancelled'));
  await until(() => false, 30);
  assert.equal(comfy.queued.length, 1);
  assert.equal(mediaCalls(comfy, 'join').length, 0);
});

test('a cancel that lands as a scene finishes stops the chain before the next scene', async () => {
  const { comfy, store, actions } = setup({ classes: [SCENE_GUIDE_NODE_CLASS], runSeconds: 14 });
  const { takeId } = await actions.startRun(input({ clip: { ...input().clip, seconds: 14 } }), 'local');
  await until(() => comfy.socket);
  // The scene has just left the queue: nothing to delete or interrupt, so the chain is told.
  await actions.cancelRun(takeId);
  comfy.finish('prompt-1', 'success', sceneOutput(takeId, 0));
  assert.ok(await until(() => store.getRun(takeId).status === 'cancelled'));
  await until(() => false, 30);
  assert.equal(comfy.queued.length, 1);
});

test('a cancel accepted while a scene is being queued holds, even when the retry to stop that scene is refused', async () => {
  const held = {};
  const s = setup({
    classes: [SCENE_GUIDE_NODE_CLASS],
    runSeconds: 14,
    // The user cancels while the second scene's POST /prompt is on its way, and ComfyUI
    // then refuses the /queue read the retry makes.
    wrapFetch: (comfy) => async (url, init) => {
      const res = await comfy.fetch(url, init);
      if (String(url).endsWith('/prompt') && comfy.queued.length === 2 && !held.cancel) {
        comfy.script('GET /queue', { status: 500, body: { error: 'busy' } });
        held.cancel = held.actions.cancelRun(held.takeId);
      }
      return res;
    },
  });
  held.actions = s.actions;
  const { comfy, store, actions } = s;
  const started = actions.startRun(input({ clip: { ...input().clip, seconds: 14 } }), 'local');
  held.takeId = (await started).takeId;
  const { takeId } = held;
  await until(() => comfy.socket);
  comfy.finish('prompt-1', 'success', sceneOutput(takeId, 0));
  assert.ok(await until(() => comfy.queued.length === 2));
  await held.cancel; // accepted: the user was told it worked
  await until(() => false, 50);
  assert.equal(store.isCancelling(takeId), true);
  comfy.finish('prompt-2', 'success', sceneOutput(takeId, 1));
  assert.ok(await until(() => store.getRun(takeId).status === 'cancelled'));
  await until(() => false, 30);
  assert.equal(comfy.queued.length, 2);
  assert.equal(mediaCalls(comfy, 'join').length, 0);
});

test('a cancel ComfyUI refuses leaves an earlier accepted cancel in force', async () => {
  const { comfy, store, actions } = setup({ classes: [SCENE_GUIDE_NODE_CLASS], runSeconds: 14 });
  const { takeId } = await actions.startRun(input({ clip: { ...input().clip, seconds: 14 } }), 'local');
  await until(() => comfy.socket);
  await actions.cancelRun(takeId); // nothing queued or running to stop: accepted, the chain is told
  comfy.queueState = { queue_running: [[1, 'prompt-1', {}, {}, []]], queue_pending: [] };
  comfy.script('POST /interrupt', { status: 500, body: { error: 'no' } });
  await assert.rejects(actions.cancelRun(takeId), (err) => err.code === 'CANCEL_FAILED');
  assert.equal(store.isCancelling(takeId), true);
  comfy.finish('prompt-1', 'success', sceneOutput(takeId, 0));
  assert.ok(await until(() => store.getRun(takeId).status === 'cancelled'));
  assert.equal(comfy.queued.length, 1);
});

test('an out-of-memory error reads failed with code OOM', async () => {
  const { comfy, store, actions, records } = setup();
  const { takeId } = await actions.startRun(input(), 'local');
  await until(() => comfy.socket);
  comfy.emit({ type: 'progress', data: { prompt_id: 'prompt-1', value: 3, max: 8 } });
  comfy.finish('prompt-1', 'error', { exception_type: 'torch.OutOfMemoryError', exception_message: 'CUDA out of memory' });
  assert.ok(await until(() => store.getRun(takeId).status === 'failed'));
  const failed = store.getRun(takeId);
  assert.deepEqual(failed.error, { code: 'OOM', message: 'CUDA out of memory' });
  assert.equal(failed.pass, 1);
  assert.equal(records.get(takeId).status, 'failed');
});

test('another error reads failed with its exception type and message', async () => {
  const { comfy, store, actions } = setup();
  const { takeId } = await actions.startRun(input(), 'local');
  await until(() => comfy.socket);
  comfy.finish('prompt-1', 'error', { exception_type: 'ValueError', exception_message: 'bad frame count' });
  assert.ok(await until(() => store.getRun(takeId).status === 'failed'));
  assert.deepEqual(store.getRun(takeId).error, { code: 'ValueError', message: 'bad frame count' });
});

test('elapsed time counts from the start on a 1 s tick and stops with the run', async () => {
  const { comfy, store, actions, tick, timers } = setup();
  const { takeId } = await actions.startRun(input(), 'local');
  tick(3000);
  assert.equal(store.getRun(takeId).elapsedMs, 3000);
  await until(() => comfy.socket);
  comfy.finish('prompt-1', 'success', sceneOutput(takeId, 0));
  await until(() => store.getRun(takeId).status === 'done');
  tick(1000);
  assert.equal(store.getRun(takeId).elapsedMs, 3000);
  assert.equal(timers.count(), 0);
});

// ---- Review Focus 4: the page reloaded while a run goes ----

/** A second page over the same ComfyUI and the same storage. */
function reloaded(first) {
  const api = createComfyApi({ fetch: first.comfy.fetch, WebSocket: first.comfy.WebSocket });
  const watcher = createPromptWatcher({ api, clientId: 'page-1', wait: async () => {} });
  const timers = fakeTimers();
  const store = createComfyRunStore({
    api, records: createRunRecords({ storage: first.storage }), watcher, now: () => 2_000_000,
    setInterval: timers.setInterval, clearInterval: timers.clearInterval, wait: async () => {},
  });
  return { store };
}

test('Review Focus 4: a single-pass run still in the queue is picked up again and followed to done', async () => {
  const first = setup();
  first.records.put('take-abc-000001', { promptIds: ['prompt-7'], chained: false, status: 'running', startedAt: 1_000_000 });
  first.comfy.queueState = { queue_running: [[1, 'prompt-7', {}, {}, []]], queue_pending: [] };
  const { store } = reloaded(first);
  await store.resume('take-abc-000001');
  assert.equal(store.getRun('take-abc-000001').status, 'running');
  assert.equal(store.getRun('take-abc-000001').elapsedMs, 1_000_000);
  await until(() => first.comfy.socket);
  first.comfy.finish('prompt-7', 'success', sceneOutput('take-abc-000001', 0));
  assert.ok(await until(() => store.getRun('take-abc-000001').status === 'done'));
  assert.equal(store.getRun('take-abc-000001').resultPath, 'output/simplijutsu/take-abc-000001/scene_0_00001_.mp4');
  assert.equal(first.comfy.queued.length, 0);
});

test('Review Focus 4: a single-pass run waiting in the queue reads queued again', async () => {
  const first = setup();
  first.records.put('take-abc-000002', { promptIds: ['prompt-8'], chained: false, status: 'queued' });
  first.comfy.queueState = { queue_running: [], queue_pending: [[2, 'prompt-8', {}, {}, []]] };
  const { store } = reloaded(first);
  await store.resume('take-abc-000002');
  assert.equal(store.getRun('take-abc-000002').status, 'queued');
});

test('Review Focus 4: a single-pass run that ended while the page was away reads its end from the history', async () => {
  const first = setup();
  first.records.put('take-abc-000003', { promptIds: ['prompt-9'], chained: false, status: 'running' });
  first.comfy.finishQuietly('prompt-9', 'success', sceneOutput('take-abc-000003', 0));
  const { store } = reloaded(first);
  await store.resume('take-abc-000003');
  assert.ok(await until(() => store.getRun('take-abc-000003').status === 'done'));
  assert.equal(store.getRun('take-abc-000003').resultPath, 'output/simplijutsu/take-abc-000003/scene_0_00001_.mp4');

  first.records.put('take-abc-000004', { promptIds: ['prompt-10'], chained: false, status: 'running' });
  first.comfy.finishQuietly('prompt-10', 'error', { exception_type: 'torch.cuda.OutOfMemoryError', exception_message: 'oom' });
  await store.resume('take-abc-000004');
  assert.ok(await until(() => store.getRun('take-abc-000004').status === 'failed'));
  assert.equal(store.getRun('take-abc-000004').error.code, 'OOM');
});

test('Review Focus 4: an unfinished chained run reads lost and nothing is queued again', async () => {
  const first = setup({ classes: [SCENE_GUIDE_NODE_CLASS] });
  first.records.put('take-abc-000005', { promptIds: ['prompt-1', 'prompt-2'], chained: true, status: 'running' });
  first.comfy.queueState = { queue_running: [[1, 'prompt-2', {}, {}, []]], queue_pending: [] };
  const { store } = reloaded(first);
  await store.resume('take-abc-000005');
  assert.equal(store.getRun('take-abc-000005').status, 'lost');
  assert.equal(store.getRun('take-abc-000005').cancellable, false);
  await until(() => false, 20);
  assert.equal(first.comfy.queued.length, 0);
  assert.deepEqual(first.comfy.interrupted, []);
});

test('Review Focus 4: no record reads lost, a record with its result reads done, a prompt ComfyUI forgot reads lost', async () => {
  const first = setup();
  const { store } = reloaded(first);
  await store.resume('take-abc-000006');
  assert.equal(store.getRun('take-abc-000006').status, 'lost');
  first.records.put('take-abc-000007', {
    promptIds: ['prompt-1', 'prompt-2'], chained: true, status: 'done', resultHandle: 'output/simplijutsu/take-abc-000007/chained.mp4',
  });
  await store.resume('take-abc-000007');
  assert.equal(store.getRun('take-abc-000007').status, 'done');
  assert.equal(store.getRun('take-abc-000007').resultPath, 'output/simplijutsu/take-abc-000007/chained.mp4');
  first.records.put('take-abc-000008', { promptIds: ['prompt-11'], chained: false, status: 'running' });
  await store.resume('take-abc-000008');
  assert.equal(store.getRun('take-abc-000008').status, 'lost');
});

test('Review Focus 4: a resume while ComfyUI does not answer reads lost after its retries', async () => {
  const first = setup();
  first.records.put('take-abc-000009', { promptIds: ['prompt-12'], chained: false, status: 'running' });
  first.comfy.script('GET /history/prompt-12', { status: 500, body: { error: 'down' } });
  const { store } = reloaded(first);
  await store.resume('take-abc-000009');
  assert.equal(store.getRun('take-abc-000009').status, 'lost');
});

// ---- takes ----

test('deleteTake of a running take posts nothing', async () => {
  const { comfy, actions } = setup();
  const { takeId } = await actions.startRun(input(), 'local');
  await actions.deleteTake(takeId);
  assert.equal(comfy.requests.filter((r) => r.path === '/simplijutsu/api/take/delete').length, 0);
});

test('deleteTake of an ended take deletes its folders and its record', async () => {
  const { comfy, actions, records, store } = setup();
  const { takeId } = await actions.startRun(input(), 'local');
  await until(() => comfy.socket);
  comfy.finish('prompt-1', 'success', sceneOutput(takeId, 0));
  await until(() => store.getRun(takeId).status === 'done');
  await actions.deleteTake(takeId);
  const posts = comfy.requests.filter((r) => r.path === '/simplijutsu/api/take/delete');
  assert.deepEqual(posts.map((r) => r.body), [{ takeId }]);
  assert.equal(posts[0].headers['X-SimpliJutsu'], '1');
  assert.equal(records.get(takeId), null);
});

test('downloadTake clicks a hidden download link to the take\'s file', () => {
  const made = [];
  const document = {
    createElement: (tag) => {
      const el = { tag, style: {}, clicked: 0, removed: false, click() { this.clicked += 1; }, remove() { this.removed = true; } };
      made.push(el);
      return el;
    },
    body: { appendChild: (el) => { el.attached = true; } },
  };
  const actions = createComfyRunActions({
    api: {}, pack, recipes: [], runs: {}, objectInfo: () => new Set(), cutOuts: null, t: (_k, f) => f, clientId: 'c', document,
  });
  actions.downloadTake({ path: 'output/simplijutsu/take-1/chained_00001_.mp4' });
  assert.equal(made.length, 1);
  const a = made[0];
  assert.equal(a.tag, 'a');
  assert.equal(a.href, '/view?filename=chained_00001_.mp4&subfolder=simplijutsu%2Ftake-1&type=output');
  assert.equal(a.download, 'chained_00001_.mp4');
  assert.equal(a.style.display, 'none');
  assert.equal(a.attached, true);
  assert.equal(a.clicked, 1);
  assert.equal(a.removed, true);
  actions.downloadTake({ path: null });
  assert.equal(made.length, 1);
});

test('cut-outs: the model install starts before any await, then the pictures are cut out and sent', async () => {
  const calls = [];
  const cutOuts = {
    getState: () => ({ offered: true, installed: false, bytes: 1, progress: null }),
    startInstallIfNeeded: () => { calls.push('install'); return Promise.resolve(); },
    prepare: async (handles) => { calls.push(['prepare', handles]); return handles.map((_, i) => `input/simplijutsu/cutouts/cut_${i}.png`); },
  };
  const s = setup();
  const actions = createComfyRunActions({
    api: s.api, pack, recipes: recipesFromPack(pack), runs: s.store, objectInfo: () => s.api.objectInfo(), cutOuts,
    t: (_k, f) => f, clientId: 'page-1',
  });
  const started = actions.startRun(input({ removeBackground: true }), 'local');
  assert.deepEqual(calls, ['install']);
  await started;
  assert.deepEqual(calls[1], ['prepare', ['input/simplijutsu/uploads/hero.png']]);
  const images = Object.values(s.comfy.queued[0].prompt).filter((n) => n.class_type === 'LoadImage').map((n) => n.inputs.image);
  assert.ok(images.includes('simplijutsu/cutouts/cut_0.png'));
  assert.equal(images.includes('simplijutsu/uploads/hero.png'), false);
});

test('a 14 s motion run chains three prompts: the clip guides every scene, and a later scene pins the tail after it', async () => {
  const { comfy, store, actions } = setup({ classes: [SCENE_GUIDE_NODE_CLASS], runSeconds: 14 });
  const { takeId } = await actions.startRun(input({ mode: 'motion', recipeId: 'simplijutsu-motion', sentence: 'dances on a beach', clip: { ...input().clip, seconds: 14 } }), 'local');
  assert.equal(store.getRun(takeId).passes, 3);
  for (let i = 0; i < 3; i += 1) {
    assert.ok(await until(() => comfy.queued.length === i + 1), `scene ${i} queued`);
    const graph = comfy.queued[i].prompt;
    assert.equal(JSON.stringify(graph).includes('{{'), false);
    assert.ok(graph.h3_conditioning.inputs.prompt.includes('detailed_description: dances on a beach.'));
    const guides = Object.keys(graph).filter((id) => graph[id].class_type === 'MiniMaxH3AddGuide');
    assert.ok(guides.includes('h3_motion_guide'));
    assert.equal(guides.length, i === 0 ? 1 : 2);
    if (i > 0) {
      const tail = guides.find((id) => id !== 'h3_motion_guide');
      assert.deepEqual(graph[tail].inputs.positive, ['h3_motion_guide', 0]);
      assert.deepEqual(graph.h3_guider.inputs.conditioning, [tail, 0]);
    }
    await until(() => comfy.socket);
    comfy.finish(comfy.queued[i].promptId, 'success', sceneOutput(takeId, i));
  }
  assert.ok(await until(() => store.getRun(takeId).status === 'done'));
});

// ---- holding each scene from the take before ----

/** ComfyUI's hold route as takes.hold_take answers it: the take's input-root name and its header, of `size`. */
function scriptHold(comfy, size = () => comfy.queued[0].prompt.h3_conditioning.inputs) {
  comfy.script('POST /simplijutsu/api/take/hold', (body) => {
    const { width, height } = size();
    return {
      file: `simplijutsu_${body.takeId}_${body.saved.filename}`,
      header: { video: { shape: [1, 24, 37, height / 16, width / 16] }, audio: { shape: [1, 32, 2, 207] } },
    };
  });
}
const withTake = (takeId, i) => ({
  outputs: {
    ...sceneOutput(takeId, i).outputs,
    sg_h3_take_save: { latents: [{ filename: `scene_${i}_00002_.safetensors`, subfolder: `simplijutsu/${takeId}`, type: 'output' }] },
  },
});
const ofClass = (graph, cls) => Object.values(graph).filter((n) => n.class_type === cls);
const motion = (seconds) => input({ mode: 'motion', recipeId: 'simplijutsu-motion', sentence: 'dances on a beach', clip: { ...input().clip, seconds } });

test('a 14 s motion run on an engine with the hand-off nodes holds each scene from the take before', async () => {
  const { comfy, store, actions } = setup({ classes: [SCENE_GUIDE_NODE_CLASS, ...H3_HANDOFF_CLASSES], runSeconds: 14 });
  scriptHold(comfy);
  const { takeId } = await actions.startRun(motion(14), 'local');
  for (let i = 0; i < 3; i += 1) {
    assert.ok(await until(() => comfy.queued.length === i + 1), `scene ${i} queued`);
    const graph = comfy.queued[i].prompt;
    const saveTakes = ofClass(graph, 'SimpliGenH3SaveTake');
    // Every scene but the last keeps its take, saved in the take's own folder.
    assert.equal(saveTakes.length, i < 2 ? 1 : 0);
    if (i < 2) assert.equal(saveTakes[0].inputs.filename_prefix, `simplijutsu/${takeId}/scene_${i}`);
    const loads = ofClass(graph, 'SimpliGenH3LoadTake');
    const holds = ofClass(graph, 'SimpliGenH3ContinueFrom');
    if (i === 0) {
      assert.equal(loads.length, 0);
    } else {
      assert.equal(loads[0].inputs.file, `simplijutsu_${takeId}_scene_${i - 1}_00002_.safetensors`);
      assert.equal(holds[0].inputs.start_frame, 102);
      assert.equal(holds[0].inputs.frames, 22);
      // The held picture is let go over its last two steps, so the model settles inside the hand-over.
      assert.equal(holds[0].inputs.picture_release, 2);
      // Held from latents, so the tail is not pinned as pictures: the clip's own guide alone.
      assert.deepEqual(ofClass(graph, 'MiniMaxH3AddGuide').length, 1);
    }
    await until(() => comfy.socket);
    comfy.finish(comfy.queued[i].promptId, 'success', withTake(takeId, i));
  }
  assert.ok(await until(() => store.getRun(takeId).status === 'done'));
  const held = comfy.requests.filter((r) => r.path === '/simplijutsu/api/take/hold');
  assert.deepEqual(held.map((r) => r.body), [0, 1].map((i) => ({
    takeId, saved: { filename: `scene_${i}_00002_.safetensors`, subfolder: `simplijutsu/${takeId}`, type: 'output' },
  })));
  assert.equal(store.getRun(takeId).resultPath, `output/simplijutsu/${takeId}/chained.mp4`);
  // Each held scene takes over at handed-over frame 17, where its picture is still the take before's.
  assert.deepEqual(mediaCalls(comfy, 'join')[0].body.args[1].parts.map((p) => p.trimHeadFrames), [0, 17, 17]);
});

test('a take that could not be held hands the next scene over as pictures, and the run goes on', async () => {
  const { comfy, store, actions } = setup({ classes: [SCENE_GUIDE_NODE_CLASS, ...H3_HANDOFF_CLASSES], runSeconds: 10 });
  comfy.script('POST /simplijutsu/api/take/hold', { status: 400, body: { code: 'refused', message: 'no saved take there' } });
  const { takeId } = await actions.startRun(motion(10), 'local');
  assert.ok(await until(() => comfy.queued.length === 1));
  await until(() => comfy.socket);
  comfy.finish(comfy.queued[0].promptId, 'success', withTake(takeId, 0));
  assert.ok(await until(() => comfy.queued.length === 2));
  const graph = comfy.queued[1].prompt;
  assert.equal(ofClass(graph, 'SimpliGenH3LoadTake').length, 0);
  assert.equal(ofClass(graph, 'MiniMaxH3AddGuide').length, 2, 'the tail is pinned as pictures');
  comfy.finish(comfy.queued[1].promptId, 'success', withTake(takeId, 1));
  assert.ok(await until(() => store.getRun(takeId).status === 'done'));
  // and is joined where a picture join always was
  assert.deepEqual(mediaCalls(comfy, 'join')[0].body.args[1].parts.map((p) => p.trimHeadFrames), [0, 22]);
});

test('a take of another size is handed over as pictures', async () => {
  const { comfy, store, actions } = setup({ classes: [SCENE_GUIDE_NODE_CLASS, ...H3_HANDOFF_CLASSES], runSeconds: 10 });
  scriptHold(comfy, () => ({ width: 320, height: 320 }));
  const { takeId } = await actions.startRun(motion(10), 'local');
  assert.ok(await until(() => comfy.queued.length === 1));
  await until(() => comfy.socket);
  comfy.finish(comfy.queued[0].promptId, 'success', withTake(takeId, 0));
  assert.ok(await until(() => comfy.queued.length === 2));
  assert.equal(ofClass(comfy.queued[1].prompt, 'SimpliGenH3LoadTake').length, 0);
  assert.equal(ofClass(comfy.queued[1].prompt, 'MiniMaxH3AddGuide').length, 2);
  comfy.finish(comfy.queued[1].promptId, 'success', withTake(takeId, 1));
  assert.ok(await until(() => store.getRun(takeId).status === 'done'));
});

test('without the hand-off nodes a chained run saves no take and pins the tail as before', async () => {
  const { comfy, store, actions } = setup({ classes: [SCENE_GUIDE_NODE_CLASS], runSeconds: 10 });
  const { takeId } = await actions.startRun(motion(10), 'local');
  for (let i = 0; i < 2; i += 1) {
    assert.ok(await until(() => comfy.queued.length === i + 1));
    assert.equal(ofClass(comfy.queued[i].prompt, 'SimpliGenH3SaveTake').length, 0);
    await until(() => comfy.socket);
    comfy.finish(comfy.queued[i].promptId, 'success', sceneOutput(takeId, i));
  }
  assert.ok(await until(() => store.getRun(takeId).status === 'done'));
  assert.equal(comfy.requests.filter((r) => r.path === '/simplijutsu/api/take/hold').length, 0);
});
