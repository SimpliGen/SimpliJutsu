import { test } from 'node:test';
import assert from 'node:assert/strict';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { jobToRunState, createRunStore, createRunActions } from './runs.mjs';
import { recipesFromPack } from '../shared/recipes.mjs';
import { createFileCache } from './clips.mjs';
import { createCutOuts } from './cutOuts.mjs';
import { fakeSg, settle, toolkitError } from './fakeSg.fixture.mjs';

const job = (over = {}) => ({
  jobId: 'j1', status: 'running', backend: 'local', mediaType: 'video', presetId: 'simplijutsu-pack:simplijutsu-people',
  projectId: null, createdAt: '2026-12-15T10:00:00.000Z', completedAt: null, localEngine: null, loop: null,
  error: null, results: [], ...over,
});

test('a running job reads as running, with its part and its progress within the part', () => {
  const state = jobToRunState(job({ progress: { percent: 50, phase: 'sampling' } }), 3);
  assert.equal(state.status, 'running');
  assert.equal(state.where, 'local');
  assert.equal(state.pass, 2);
  assert.equal(state.passes, 3);
  assert.equal(state.chunkProgress, 50);
  assert.equal(state.cancellable, true);
  assert.equal(state.resultPath, null);
  assert.equal(state.error, null);
});

test('a job without a percent is queued', () => {
  for (const progress of [undefined, { percent: null, phase: 'queued' }]) {
    const state = jobToRunState(job({ status: 'pending', progress }), 2);
    assert.equal(state.status, 'queued');
    assert.equal(state.pass, 0);
    assert.equal(state.chunkProgress, 0);
    assert.equal(state.cancellable, true);
  }
});

test('a completed job is done, its result the first result\'s handle', () => {
  const state = jobToRunState(job({ status: 'completed', results: [{ handle: 'r1', url: 'u', kind: 'video' }] }), 3);
  assert.equal(state.status, 'done');
  assert.equal(state.resultPath, 'r1');
  assert.equal(state.pass, 3);
  assert.equal(state.chunkProgress, 100);
  assert.equal(state.cancellable, false);
  assert.equal(jobToRunState(job({ status: 'completed', results: [] }), 1).resultPath, null);
});

test('failed and cancelled jobs keep their status and the job\'s error', () => {
  const failed = jobToRunState(job({ status: 'failed', error: { code: 'OOM', message: 'out of memory' } }), 2);
  assert.equal(failed.status, 'failed');
  assert.deepEqual(failed.error, { code: 'OOM', message: 'out of memory' });
  assert.equal(failed.cancellable, false);
  const cancelled = jobToRunState(job({ status: 'cancelled' }), 2);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.error, null);
  assert.deepEqual(jobToRunState(job({ status: 'failed', error: null }), 1).error, { code: 'failed', message: '' });
});

// ---- the run store and the run actions ----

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

const CLIP_SHAPE = { seconds: 12, width: 1920, height: 1080, hasAudio: true, fps: 25 };

function setup(answers = {}, { recipes = recipesFromPack(pack), log = () => {} } = {}) {
  let clock = Date.parse('2026-12-15T10:00:00.000Z');
  const sg = fakeSg({
    'media.probe': CLIP_SHAPE,
    'media.trim': ({ handle }) => ({ handle: `${handle}-cut`, name: 'cut.mp4', kind: 'video', url: `sg-plugin://simplijutsu/@file/${handle}-cut` }),
    'queue.submit': job({ status: 'pending' }),
    'queue.watch': job({ status: 'pending' }),
    'media.removeBackgroundModel': { installed: true, bytes: 972666916, downloading: false, progress: null },
    'media.removeBackground': ({ handle }) => ({ handle: `${handle}-bg`, name: 'cutout.png', kind: 'image', url: `sg-plugin://simplijutsu/@file/${handle}-bg` }),
    ...answers,
  });
  const files = createFileCache({ baseHref: null });
  const timers = fakeTimers();
  const waits = [];
  const wait = (ms) => { waits.push(ms); return Promise.resolve(); };
  const runs = createRunStore({ sg, files, log, now: () => clock, setInterval: timers.setInterval, clearInterval: timers.clearInterval, wait });
  const t = (key, fallback) => `${key}|${fallback}`;
  const cutOuts = createCutOuts({ sg });
  const actions = createRunActions({ sg, recipes, runs, files, t, cutOuts });
  return { sg, files, runs, cutOuts, actions, timers, waits, tick: (ms) => { clock += ms; timers.fire(); } };
}

const input = (over = {}) => ({
  mode: 'people',
  recipeId: 'simplijutsu-people',
  clip: { path: 'h-clip', start: 2, seconds: 7, width: 1920, height: 1080, hasAudio: true },
  pictures: [{ path: 'p1' }, { path: 'p2', characterId: 'c1' }],
  sentence: 'a knight in silver armour',
  switches: { greenScreen: true },
  size: 0,
  quality: null,
  seed: null,
  ...over,
});

test('a run on part of the clip trims it first and submits the cut', async () => {
  const { sg, actions } = setup();
  assert.deepEqual(await actions.startRun(input(), 'local'), { takeId: 'j1' });
  assert.deepEqual(sg.callsOf('media.trim'), [{ handle: 'h-clip', start: 2, seconds: 7 }]);
  assert.deepEqual(sg.callsOf('queue.submit'), [{
    presetId: 'simplijutsu-pack:simplijutsu-people',
    mediaType: 'video',
    engine: 'auto',
    inputs: {
      prompt: 'a knight in silver armour',
      references: [{ handle: 'p1', label: 'Picture 1' }, { handle: 'p2', label: 'Picture 2' }],
      referenceVideos: [{ handle: 'h-clip-cut', soundtrack: 'own', durationSeconds: 7 }],
      switches: { greenScreen: true },
      // A run that splits into parts asks for the frames the clip holds whole: 158 of 7 s.
      options: { resolution: '480p', aspectRatio: '16:9', durationSeconds: (158 - 0.5) / 24 },
    },
  }]);
  assert.deepEqual(sg.callsOf('queue.watch'), [{ jobId: 'j1' }]);
  const order = sg.calls.map((c) => c.method).filter((m) => m !== 'media.probe');
  assert.deepEqual(order, ['media.trim', 'queue.submit', 'queue.watch']);
});

test('a run on the whole clip submits the clip itself and does not trim', async () => {
  const { sg, actions } = setup();
  await actions.startRun(input({ clip: { path: 'h-clip', start: 0, seconds: 12, width: 1080, height: 1920, hasAudio: true } }), 'local');
  assert.equal(sg.callsOf('media.trim').length, 0);
  const [submit] = sg.callsOf('queue.submit');
  assert.deepEqual(submit.inputs.referenceVideos, [{ handle: 'h-clip', soundtrack: 'own', durationSeconds: 12 }]);
  assert.equal('video' in submit.inputs, false, 'every mode reads the clip as a reference clip, never the main video');
  assert.equal(submit.inputs.options.aspectRatio, '9:16');
  assert.equal(submit.inputs.options.durationSeconds, (277 - 0.5) / 24, 'the 277 frames 12 s holds whole');
});

test('a mode that makes a new sound sends the clip without its sound', async () => {
  const { sg, actions } = setup();
  await actions.startRun(input({ mode: 'restyle', recipeId: 'simplijutsu-restyle', pictures: [{ path: 'p1' }] }), 'local');
  const [submit] = sg.callsOf('queue.submit');
  assert.equal(submit.presetId, 'simplijutsu-pack:simplijutsu-restyle');
  assert.deepEqual(submit.inputs.referenceVideos, [{ handle: 'h-clip-cut', soundtrack: 'none', durationSeconds: 7 }]);
});

test('a motion run sends the clip with its own sound', async () => {
  const { sg, actions } = setup();
  await actions.startRun(input({ mode: 'motion', recipeId: 'simplijutsu-motion', pictures: [{ path: 'p1' }] }), 'local');
  const [submit] = sg.callsOf('queue.submit');
  assert.equal(submit.presetId, 'simplijutsu-pack:simplijutsu-motion');
  assert.deepEqual(submit.inputs.referenceVideos, [{ handle: 'h-clip-cut', soundtrack: 'own', durationSeconds: 7 }]);
});

test('a quality is sent only when the recipe has qualities and the input names one', async () => {
  const plain = setup();
  await plain.actions.startRun(input({ quality: 'final' }), 'local');
  assert.equal('quality' in plain.sg.callsOf('queue.submit')[0].inputs, false);

  const qualities = [{ id: 'draft', steps: 4 }, { id: 'final', steps: 8, default: true }];
  const recipes = recipesFromPack(pack).map((r) => (r.mode === 'people' ? { ...r, qualities } : r));
  const rich = setup({}, { recipes });
  await rich.actions.startRun(input({ quality: 'draft' }), 'local');
  assert.equal(rich.sg.callsOf('queue.submit')[0].inputs.quality, 'draft');
  await rich.actions.startRun(input({ quality: null }), 'local');
  assert.equal('quality' in rich.sg.callsOf('queue.submit')[1].inputs, false);
});

test('a cloud run is refused and calls nothing', async () => {
  const { sg, actions } = setup();
  await assert.rejects(actions.startRun(input(), 'cloud'), (err) => err.code === 'no_cloud');
  assert.equal(sg.calls.length, 0);
});

test('an unknown recipe is refused before anything is called', async () => {
  const { sg, actions } = setup();
  await assert.rejects(actions.startRun(input({ recipeId: 'nope' }), 'local'), /Unknown recipe/);
  assert.equal(sg.calls.length, 0);
});

test('a started run is queued, then follows the queue.progress events to its result', async () => {
  const { sg, actions, runs, files } = setup();
  await actions.startRun(input({ clip: { ...input().clip, start: 0, seconds: 12 } }), 'local');
  const first = runs.getRun('j1');
  assert.equal(first.status, 'queued');
  assert.equal(first.passes, 2, 'passes come from the recipe at the run seconds');
  assert.equal(runs.getRun('j1'), first, 'the snapshot is stable between changes');

  sg.emit('queue.progress', job({ progress: { percent: 75, phase: 'sampling' } }));
  assert.equal(runs.getRun('j1').status, 'running');
  assert.equal(runs.getRun('j1').pass, 2);
  assert.equal(runs.getRun('j1').chunkProgress, 50);

  sg.emit('queue.progress', job({ status: 'completed', results: [{ handle: 'r1', url: 'sg-plugin://simplijutsu/@file/r1', kind: 'video' }] }));
  assert.equal(runs.getRun('j1').status, 'done');
  assert.equal(runs.getRun('j1').resultPath, 'r1');
  assert.equal(files.urlOf('r1'), 'sg-plugin://simplijutsu/@file/r1');
});

test('a job event without progress does not set a running run back to queued', async () => {
  const { sg, actions, runs } = setup();
  await actions.startRun(input(), 'local');
  sg.emit('queue.progress', job({ progress: { percent: 30, phase: 'sampling' } }));
  sg.emit('queue.progress', job());
  assert.equal(runs.getRun('j1').status, 'running');
});

test('an ended run ignores later events, and other jobs are not tracked', async () => {
  const { sg, actions, runs } = setup();
  await actions.startRun(input(), 'local');
  sg.emit('queue.progress', job({ status: 'cancelled' }));
  sg.emit('queue.progress', job({ progress: { percent: 10, phase: null } }));
  assert.equal(runs.getRun('j1').status, 'cancelled');
  sg.emit('queue.progress', job({ jobId: 'other', progress: { percent: 10, phase: null } }));
  assert.equal(runs.getRun('other'), null);
});

test('subscribers hear every change', async () => {
  const { sg, actions, runs } = setup();
  let heard = 0;
  const unsubscribe = runs.subscribe(() => { heard += 1; });
  await actions.startRun(input(), 'local');
  sg.emit('queue.progress', job({ progress: { percent: 10, phase: null } }));
  assert.ok(heard >= 2);
  unsubscribe();
});

test('the elapsed time counts from the job\'s creation while the run is active', async () => {
  const { sg, actions, runs, tick, timers } = setup();
  await actions.startRun(input(), 'local');
  tick(3000);
  assert.equal(runs.getRun('j1').elapsedMs, 3000);
  sg.emit('queue.progress', job({ status: 'completed', results: [{ handle: 'r1', url: 'u', kind: 'video' }] }));
  tick(1000);
  assert.equal(runs.getRun('j1').elapsedMs, 3000);
  assert.equal(timers.count(), 0, 'the ticker stops once no run is active');
});

test('a run SimpliGen no longer knows is lost', async () => {
  const { runs } = setup({ 'queue.status': () => { throw toolkitError('not_found'); } });
  assert.equal(runs.getRun('gone'), null);
  await runs.resume('gone');
  assert.equal(runs.getRun('gone').status, 'lost');
  assert.equal(runs.getRun('gone').cancellable, false);
});

test('a run picked up again by its id reads its job and is watched while it goes on', async () => {
  const { sg, runs } = setup({ 'queue.status': job({ jobId: 'j7', progress: undefined }) });
  await runs.resume('j7');
  assert.equal(runs.getRun('j7').status, 'queued');
  assert.deepEqual(sg.callsOf('queue.watch'), [{ jobId: 'j7' }]);
  const done = setup({ 'queue.status': job({ jobId: 'j8', status: 'completed', results: [{ handle: 'r8', url: 'u8', kind: 'video' }] }) });
  await done.runs.resume('j8');
  assert.equal(done.runs.getRun('j8').status, 'done');
  assert.equal(done.sg.callsOf('queue.watch').length, 0);
});

test('a resume that cannot reach SimpliGen asks again after 1, 3 and 9 s, then the run is lost', async () => {
  const { sg, runs, waits } = setup({ 'queue.status': () => { throw toolkitError('internal'); } });
  await runs.resume('j9');
  assert.deepEqual(waits, [1000, 3000, 9000]);
  assert.equal(sg.callsOf('queue.status').length, 4);
  assert.equal(runs.getRun('j9').status, 'lost');
});

test('a resume that gets through on a later ask holds and watches the run', async () => {
  let asks = 0;
  const { sg, runs, waits } = setup({
    'queue.status': () => { asks += 1; if (asks < 3) throw toolkitError('internal'); return job({ jobId: 'j9', progress: undefined }); },
  });
  await runs.resume('j9');
  assert.deepEqual(waits, [1000, 3000]);
  assert.equal(runs.getRun('j9').status, 'queued');
  assert.deepEqual(sg.callsOf('queue.watch'), [{ jobId: 'j9' }]);
});

test('a resume whose job turns out gone on a later ask is lost at once', async () => {
  let asks = 0;
  const { runs, waits } = setup({
    'queue.status': () => { asks += 1; throw toolkitError(asks === 1 ? 'internal' : 'not_found'); },
  });
  await runs.resume('j9');
  assert.deepEqual(waits, [1000]);
  assert.equal(runs.getRun('j9').status, 'lost');
});

test('a resume still retrying stops when the store is disposed', async () => {
  let release;
  const sg = fakeSg({ 'queue.status': () => { throw toolkitError('internal'); } });
  const runs = createRunStore({
    sg, files: createFileCache({ baseHref: null }), log: () => {},
    setInterval: () => 1, clearInterval: () => {},
    wait: () => new Promise((resolve) => { release = resolve; }),
  });
  const pending = runs.resume('j9');
  await settle();
  runs.dispose();
  release();
  await pending;
  assert.equal(sg.callsOf('queue.status').length, 1);
  assert.equal(runs.getRun('j9'), null);
});

test('a watch that finds the job gone makes a started run lost', async () => {
  const { actions, runs } = setup({ 'queue.watch': () => { throw toolkitError('not_found'); } });
  await actions.startRun(input(), 'local');
  await settle();
  assert.equal(runs.getRun('j1').status, 'lost');
});

test('cancelRun asks SimpliGen to cancel the job and marks the run cancelled', async () => {
  const { sg, actions, runs } = setup({ 'queue.cancel': job({ status: 'cancelled' }) });
  await actions.startRun(input(), 'local');
  await actions.cancelRun('j1');
  assert.deepEqual(sg.callsOf('queue.cancel'), [{ jobId: 'j1' }]);
  assert.equal(runs.getRun('j1').status, 'cancelled');
});

test('cancelRun rejects when SimpliGen could not stop the run, which goes on', async () => {
  const { actions, runs } = setup({ 'queue.cancel': () => { throw toolkitError('internal', 'busy'); } });
  await actions.startRun(input(), 'local');
  await assert.rejects(actions.cancelRun('j1'), (err) => err.code === 'CANCEL_FAILED');
  assert.equal(runs.getRun('j1').status, 'queued');
});

test('deleteTake removes the take from the Gallery', async () => {
  const { sg, actions } = setup({ 'gallery.delete': { deleted: true } });
  await actions.deleteTake('j1');
  assert.deepEqual(sg.callsOf('gallery.delete'), [{ id: 'j1' }]);
});

test('downloadTake says the take is in the Gallery: SimpliGen lets a plugin page download nothing', async () => {
  const { sg, actions } = setup();
  await actions.startRun(input(), 'local');
  sg.emit('queue.progress', job({ status: 'completed', results: [{ handle: 'r1', url: 'sg-plugin://simplijutsu/@file/r1', kind: 'video' }] }));
  actions.downloadTake({ id: 'j1', path: 'r1', mode: 'people' });
  await settle();
  assert.deepEqual(sg.callsOf('ui.toast'), [{ text: 'download.inGallery|This take is in your Gallery. Save it from there.', kind: 'info' }]);
  actions.downloadTake({ id: 'j2', path: null, mode: 'people' });
  await settle();
  assert.equal(sg.callsOf('ui.toast').length, 1, 'a take without a file says nothing');
});

test('downloadTake whose toast is refused stays quiet', async () => {
  const { sg, actions } = setup({ 'ui.toast': () => Promise.reject(new Error('no')) });
  actions.downloadTake({ id: 'j1', path: 'r1', mode: 'people' });
  await settle();
  assert.equal(sg.callsOf('ui.toast').length, 1);
});

// ---- review fixes ----

test('a run that was running stays running when an event carries no percent', async () => {
  const { sg, actions, runs } = setup();
  await actions.startRun(input({ clip: { ...input().clip, start: 0, seconds: 12 } }), 'local');
  sg.emit('queue.progress', job({ progress: { percent: 75, phase: 'sampling' } }));
  const before = runs.getRun('j1');
  sg.emit('queue.progress', job({ progress: { percent: null, phase: 'starting' } }));
  const after = runs.getRun('j1');
  assert.equal(after.status, 'running');
  assert.equal(after.pass, before.pass);
  assert.equal(after.chunkProgress, before.chunkProgress);
});

test('a run that has not run yet stays queued on an event without a percent', async () => {
  const { sg, actions, runs } = setup();
  await actions.startRun(input(), 'local');
  sg.emit('queue.progress', job({ status: 'pending', progress: { percent: null, phase: 'queued' } }));
  assert.equal(runs.getRun('j1').status, 'queued');
});

test('a watch that fails reads the job and watches again once', async () => {
  let watches = 0;
  const { sg, actions, runs } = setup({
    'queue.watch': () => { watches += 1; if (watches === 1) throw toolkitError('internal'); return job({ status: 'pending' }); },
    'queue.status': job({ progress: { percent: 20, phase: 'sampling' } }),
  });
  await actions.startRun(input(), 'local');
  assert.equal(sg.callsOf('queue.watch').length, 2);
  assert.deepEqual(sg.callsOf('queue.status'), [{ jobId: 'j1' }]);
  assert.equal(runs.getRun('j1').status, 'running');
});

test('a watch that fails twice makes the run lost (it may still go on), never failed', async () => {
  const logged = [];
  const { sg, actions, runs } = setup({
    'queue.watch': () => { throw toolkitError('internal', 'bridge down'); },
    'queue.status': job({ status: 'pending' }),
  }, { log: (...args) => logged.push(args) });
  assert.deepEqual(await actions.startRun(input(), 'local'), { takeId: 'j1' });
  assert.equal(sg.callsOf('queue.watch').length, 2);
  const run = runs.getRun('j1');
  assert.equal(run.status, 'lost');
  assert.equal(run.error, null);
  assert.equal(run.cancellable, false);
  assert.equal(logged.length, 1);
  await settle();
  assert.equal(sg.callsOf('media.delete').length, 0, 'the job may still run on its cut, so the cut stays');
});

test('a watch whose job has ended by the second look takes the ending and does not watch again', async () => {
  const { sg, actions, runs } = setup({
    'queue.watch': () => { throw toolkitError('internal'); },
    'queue.status': job({ status: 'completed', results: [{ handle: 'r1', url: 'u1', kind: 'video' }] }),
  });
  await actions.startRun(input(), 'local');
  assert.equal(sg.callsOf('queue.watch').length, 1);
  assert.equal(runs.getRun('j1').status, 'done');
});

test('a run on a cut deletes the cut once the run ends, whatever the ending', async () => {
  for (const ending of [
    (sg) => sg.emit('queue.progress', job({ status: 'completed', results: [{ handle: 'r1', url: 'u1', kind: 'video' }] })),
    (sg) => sg.emit('queue.progress', job({ status: 'failed', error: { code: 'OOM', message: 'm' } })),
    (sg) => sg.emit('queue.progress', job({ status: 'cancelled' })),
  ]) {
    const { sg, actions } = setup({ 'media.delete': () => { throw new Error('ignored'); } });
    await actions.startRun(input(), 'local');
    assert.equal(sg.callsOf('media.delete').length, 0, 'the cut stays while the run goes');
    ending(sg);
    ending(sg);
    await settle();
    assert.deepEqual(sg.callsOf('media.delete'), [{ handle: 'h-clip-cut' }]);
  }
});

test('a lost run on a cut deletes the cut, and a run on the whole clip deletes nothing', async () => {
  const lost = setup({ 'queue.watch': () => { throw toolkitError('not_found'); } });
  await lost.actions.startRun(input(), 'local');
  await settle();
  assert.equal(lost.runs.getRun('j1').status, 'lost');
  assert.deepEqual(lost.sg.callsOf('media.delete'), [{ handle: 'h-clip-cut' }]);

  const whole = setup();
  await whole.actions.startRun(input({ clip: { ...input().clip, start: 0, seconds: 12 } }), 'local');
  whole.sg.emit('queue.progress', job({ status: 'completed', results: [{ handle: 'r1', url: 'u1', kind: 'video' }] }));
  await settle();
  assert.equal(whole.sg.callsOf('media.delete').length, 0);
});

test('a cut whose submit fails is deleted, and the start rejects', async () => {
  const { sg, actions } = setup({ 'queue.submit': () => { throw toolkitError('invalid_input', 'no'); } });
  await assert.rejects(actions.startRun(input(), 'local'), (err) => err.code === 'invalid_input');
  await settle();
  assert.deepEqual(sg.callsOf('media.delete'), [{ handle: 'h-clip-cut' }]);
});

// ---- cut-outs before a run ----

/** Read the model state the way the switch does, before Run is clicked. */
async function offered(cutOuts) {
  cutOuts.getState();
  await settle();
}

test('a run with removeBackground sends the cut-outs as references, in order', async () => {
  const { sg, cutOuts, actions } = setup();
  await offered(cutOuts);
  const before = sg.calls.length;
  await actions.startRun(input({ removeBackground: true }), 'local');
  assert.deepEqual(sg.callsOf('media.removeBackground'), [{ handle: 'p1' }, { handle: 'p2' }]);
  const [submit] = sg.callsOf('queue.submit');
  assert.deepEqual(submit.inputs.references, [{ handle: 'p1-bg', label: 'Picture 1' }, { handle: 'p2-bg', label: 'Picture 2' }]);
  assert.equal('removeBackground' in submit.inputs, false);
  assert.deepEqual(submit.inputs.switches, { greenScreen: true }, 'the switch is the host\'s, never the preset\'s');
  const order = sg.calls.slice(before).map((c) => c.method).filter((m) => !['media.probe', 'files.info', 'storage.get', 'storage.set'].includes(m));
  assert.deepEqual(order, ['media.removeBackground', 'media.removeBackground', 'media.trim', 'queue.submit', 'queue.watch']);
  assert.equal(sg.callsOf('media.installRemoveBackgroundModel').length, 0, 'an installed model is not downloaded again');
});

test('a run whose model is not downloaded starts the download first, then cuts', async () => {
  const { sg, cutOuts, actions } = setup({ 'media.removeBackgroundModel': { installed: false, bytes: 972666916, downloading: false, progress: null } });
  await offered(cutOuts);
  const before = sg.calls.length;
  const started = actions.startRun(input({ removeBackground: true }), 'local');
  assert.deepEqual(sg.calls.slice(before).map((c) => c.method), ['media.installRemoveBackgroundModel'], 'the first call, while the click still counts');
  await settle();
  assert.equal(sg.callsOf('media.removeBackground').length, 0, 'nothing is cut before the model is there');
  sg.emit('media.backgroundModel', { installed: true, bytes: 972666916, downloading: false, progress: null });
  assert.deepEqual(await started, { takeId: 'j1' });
  assert.deepEqual(sg.callsOf('queue.submit')[0].inputs.references.map((r) => r.handle), ['p1-bg', 'p2-bg']);
});

test('a run without it sends the pictures as they are', async () => {
  const off = setup();
  await offered(off.cutOuts);
  await off.actions.startRun(input({ removeBackground: false }), 'local');
  await off.actions.startRun(input(), 'local');
  assert.equal(off.sg.callsOf('media.removeBackground').length, 0);
  for (const submit of off.sg.callsOf('queue.submit')) {
    assert.deepEqual(submit.inputs.references.map((r) => r.handle), ['p1', 'p2']);
  }

  // An older SimpliGen offers no background removal: the switch's value is not acted on.
  const older = setup({ 'media.removeBackgroundModel': () => { throw toolkitError('unknown_method'); } });
  await offered(older.cutOuts);
  await older.actions.startRun(input({ removeBackground: true }), 'local');
  assert.equal(older.sg.callsOf('media.removeBackground').length, 0);
  assert.equal(older.sg.callsOf('media.installRemoveBackgroundModel').length, 0);
  assert.deepEqual(older.sg.callsOf('queue.submit')[0].inputs.references.map((r) => r.handle), ['p1', 'p2']);
});

test('a cut failure starts no job and rejects bg_failed', async () => {
  const { sg, cutOuts, actions } = setup({ 'media.removeBackground': () => { throw toolkitError('media_failed'); } });
  await offered(cutOuts);
  await assert.rejects(actions.startRun(input({ removeBackground: true }), 'local'), (err) => err.code === 'bg_failed');
  assert.equal(sg.callsOf('media.removeBackground').length, 1);
  assert.equal(sg.callsOf('media.trim').length, 0);
  assert.equal(sg.callsOf('queue.submit').length, 0);
});

test('a download that stops starts no job and rejects bg_download_failed', async () => {
  const { sg, cutOuts, actions } = setup({ 'media.removeBackgroundModel': { installed: false, bytes: 972666916, downloading: false, progress: null } });
  await offered(cutOuts);
  const started = actions.startRun(input({ removeBackground: true }), 'local');
  await settle();
  sg.emit('media.backgroundModel', { installed: false, bytes: 972666916, downloading: false, progress: null });
  await assert.rejects(started, (err) => err.code === 'bg_download_failed');
  assert.equal(sg.callsOf('media.removeBackground').length, 0);
  assert.equal(sg.callsOf('queue.submit').length, 0);
});

// ---- final fix wave ----

test('out of memory reads as OOM, whichever word SimpliGen uses', () => {
  for (const code of ['out_of_memory', 'OOM']) {
    const state = jobToRunState(job({ status: 'failed', error: { code, message: 'CUDA out of memory' } }), 1);
    assert.deepEqual(state.error, { code: 'OOM', message: 'CUDA out of memory' }, code);
  }
  assert.equal(jobToRunState(job({ status: 'failed', error: { code: 'failed', message: '' } }), 1).error.code, 'failed');
});

test('a run that fails keeps the part it was on, so the banner can say where it stopped', async () => {
  const { sg, actions, runs } = setup();
  await actions.startRun(input({ clip: { ...input().clip, start: 0, seconds: 12 } }), 'local');
  const passes = runs.getRun('j1').passes;
  assert.ok(passes >= 2, 'a chained run');
  sg.emit('queue.progress', job({ progress: { percent: (100 / passes) * 1.5, phase: null } }));
  const running = runs.getRun('j1');
  assert.equal(running.pass, 2);
  sg.emit('queue.progress', job({ status: 'failed', error: { code: 'failed', message: 'boom' } }));
  const failed = runs.getRun('j1');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.pass, 2);
  assert.equal(failed.chunkProgress, running.chunkProgress);
});
