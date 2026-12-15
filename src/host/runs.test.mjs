import { test } from 'node:test';
import assert from 'node:assert/strict';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { jobToRunState, partsOf, createRunStore, createRunActions } from './runs.mjs';
import { recipesFromPack } from './recipes.mjs';
import { createFileCache } from './clips.mjs';
import { fakeSg, settle, toolkitError } from './fakeSg.fixture.mjs';

const job = (over = {}) => ({
  jobId: 'j1', status: 'running', backend: 'local', mediaType: 'video', presetId: 'simplijutsu-pack:simplijutsu-people',
  projectId: null, createdAt: '2026-12-15T10:00:00.000Z', completedAt: null, localEngine: null, loop: null,
  error: null, results: [], ...over,
});

test('the parts of a chained run follow the overall percent', () => {
  assert.deepEqual(partsOf(50, 3), { pass: 2, chunkProgress: 50 });
  assert.deepEqual(partsOf(100, 3), { pass: 3, chunkProgress: 100 });
  assert.deepEqual(partsOf(0, 3), { pass: 1, chunkProgress: 0 });
  assert.deepEqual(partsOf(40, 1), { pass: 1, chunkProgress: 40 });
  const near = partsOf(100 / 3, 3);
  assert.equal(near.pass, 2);
  assert.ok(Math.abs(near.chunkProgress) < 1e-9);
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
    ...answers,
  });
  const files = createFileCache({ baseHref: null });
  const timers = fakeTimers();
  const runs = createRunStore({ sg, files, log, now: () => clock, setInterval: timers.setInterval, clearInterval: timers.clearInterval });
  const downloads = [];
  const actions = createRunActions({ sg, recipes, runs, files, download: (url, name) => downloads.push({ url, name }) });
  return { sg, files, runs, actions, timers, downloads, tick: (ms) => { clock += ms; timers.fire(); } };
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
      video: { handle: 'h-clip-cut' },
      references: [{ handle: 'p1', label: 'Picture 1' }, { handle: 'p2', label: 'Picture 2' }],
      switches: { greenScreen: true },
      options: { resolution: '480p', aspectRatio: '16:9', durationSeconds: 7 },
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
  assert.deepEqual(submit.inputs.video, { handle: 'h-clip' });
  assert.equal(submit.inputs.options.aspectRatio, '9:16');
  assert.equal(submit.inputs.options.durationSeconds, 12);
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

test('a resume that cannot reach SimpliGen leaves the run unknown for the next ask', async () => {
  const { runs } = setup({ 'queue.status': () => { throw toolkitError('internal'); } });
  await runs.resume('j9');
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

test('downloadTake saves the take\'s file as simplijutsu-<mode>-<id><ext>', async () => {
  const { sg, actions, downloads } = setup();
  await actions.startRun(input(), 'local');
  sg.emit('queue.progress', job({ status: 'completed', results: [{ handle: 'r1', url: 'sg-plugin://simplijutsu/@file/r1', kind: 'video' }] }));
  actions.downloadTake({ id: 'j1', path: 'r1', mode: 'people' });
  assert.deepEqual(downloads, [{ url: 'sg-plugin://simplijutsu/@file/r1', name: 'simplijutsu-people-j1.mp4' }]);
  actions.downloadTake({ id: 'j2', path: null, mode: 'people' });
  assert.equal(downloads.length, 1, 'a take without a file downloads nothing');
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

test('a watch that fails twice ends the run as failed, telling the user where the result goes', async () => {
  const logged = [];
  const { sg, actions, runs } = setup({
    'queue.watch': () => { throw toolkitError('internal', 'bridge down'); },
    'queue.status': job({ status: 'pending' }),
  }, { log: (...args) => logged.push(args) });
  assert.deepEqual(await actions.startRun(input(), 'local'), { takeId: 'j1' });
  assert.equal(sg.callsOf('queue.watch').length, 2);
  const run = runs.getRun('j1');
  assert.equal(run.status, 'failed');
  assert.deepEqual(run.error, { code: 'watch_failed', message: 'SimpliJutsu lost track of this run. Its result will still appear in your Gallery.' });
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
