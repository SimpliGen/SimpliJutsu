import test from 'node:test';
import assert from 'node:assert/strict';
import { announcementFor, clipChangePlan, eventForRun, incomingClipToLoad, leftMsFor, undoPlan } from './useStudioSession.mjs';

// eventForRun: a run's terminal status becomes the reducer's event

test('a finished run becomes RUN_FINISHED with its file', () => {
  assert.deepEqual(eventForRun({ takeId: 'g1' }, { status: 'done', resultPath: 'C:/o.mp4' }), { type: 'RUN_FINISHED', takeId: 'g1', path: 'C:/o.mp4' });
});
test('a failed run carries code and pass', () => {
  assert.deepEqual(eventForRun({ takeId: 'g1' }, { status: 'failed', pass: 2, error: { code: 'OOM', message: 'm' } }),
    { type: 'RUN_FAILED', takeId: 'g1', code: 'OOM', message: 'm', pass: 2 });
});
test('a run still going makes no event', () => {
  assert.equal(eventForRun({ takeId: 'g1' }, { status: 'running' }), null);
});
test('a queued run makes no event', () => {
  assert.equal(eventForRun({ takeId: 'g1' }, { status: 'queued' }), null);
});
test('a cancelled run becomes RUN_CANCELLED', () => {
  assert.deepEqual(eventForRun({ takeId: 'g1' }, { status: 'cancelled' }), { type: 'RUN_CANCELLED', takeId: 'g1' });
});
test('a run the host lost ends like a failure with the code LOST, so the screen says so', () => {
  assert.deepEqual(eventForRun({ takeId: 'g1' }, { status: 'lost', pass: 2 }), { type: 'RUN_FAILED', takeId: 'g1', code: 'LOST', message: '', pass: 2 });
});
test('a failed run without an error still fails, with a generic code', () => {
  assert.deepEqual(eventForRun({ takeId: 'g1' }, { status: 'failed', pass: 1, error: null }),
    { type: 'RUN_FAILED', takeId: 'g1', code: 'FAILED', message: '', pass: 1 });
});
test('a done run with no file is a failure, never a take without a path', () => {
  assert.deepEqual(eventForRun({ takeId: 'g1' }, { status: 'done', resultPath: null, pass: 3 }),
    { type: 'RUN_FAILED', takeId: 'g1', code: 'NO_RESULT', message: '', pass: 3 });
});
test('no run, or no run state yet, makes no event', () => {
  assert.equal(eventForRun(null, { status: 'done', resultPath: 'C:/o.mp4' }), null);
  assert.equal(eventForRun({ takeId: 'g1' }, null), null);
  assert.equal(eventForRun({}, { status: 'done', resultPath: 'C:/o.mp4' }), null);
});

// leftMsFor: the estimate minus what already ran

test('time left is the estimate minus the elapsed time', () => {
  assert.equal(leftMsFor({ minutes: 10 }, { elapsedMs: 4 * 60000 }), 6 * 60000);
});
test('time left never goes below zero', () => {
  assert.equal(leftMsFor({ minutes: 1 }, { elapsedMs: 5 * 60000 }), 0);
});
test('no estimate, or no run, gives no time left', () => {
  assert.equal(leftMsFor(null, { elapsedMs: 0 }), undefined);
  assert.equal(leftMsFor({ minutes: Number.NaN }, { elapsedMs: 0 }), undefined);
  assert.equal(leftMsFor({ minutes: 5 }, null), undefined);
});
test('a run with no elapsed time yet has the whole estimate left', () => {
  assert.equal(leftMsFor({ minutes: 2 }, {}), 120000);
});

// undoPlan: one undo at a time

test('a first delete commits nothing yet', () => {
  assert.deepEqual(undoPlan(null, 'g2'), { commitNow: null });
});
test('a second delete commits the pending one at once', () => {
  assert.deepEqual(undoPlan({ take: { id: 'g1' }, index: 0, at: 1 }, 'g2'), { commitNow: 'g1' });
});
test('deleting the pending take again commits nothing twice', () => {
  assert.deepEqual(undoPlan({ take: { id: 'g1' }, index: 0, at: 1 }, 'g1'), { commitNow: null });
});

// announcementFor: what the polite live region says

test('a part done is announced with its number', () => {
  assert.deepEqual(
    announcementFor({ status: 'running', pass: 1, passes: 4 }, { status: 'running', pass: 2, passes: 4 }),
    { key: 'live.partDone', fallback: 'Part {{part}} of {{parts}} done', vars: { part: 1, parts: 4 } },
  );
});
test('a single part run announces no part', () => {
  assert.equal(announcementFor({ status: 'running', pass: 1, passes: 1 }, { status: 'running', pass: 1, passes: 1 }), null);
});
test('a finished run announces the take', () => {
  assert.deepEqual(announcementFor({ status: 'running', pass: 4, passes: 4 }, { status: 'done', pass: 4, passes: 4 }),
    { key: 'live.takeReady', fallback: 'Your take is ready' });
});
test('a failed run is announced once', () => {
  const failed = { status: 'failed', pass: 2, passes: 4 };
  assert.deepEqual(announcementFor({ status: 'running', pass: 2, passes: 4 }, failed),
    { key: 'live.runFailed', fallback: 'The run stopped at part {{part}}', vars: { part: 2 } });
  assert.equal(announcementFor(failed, failed), null);
});
test('the first state seen says nothing about parts', () => {
  assert.equal(announcementFor(null, { status: 'running', pass: 3, passes: 4 }), null);
  assert.equal(announcementFor(null, null), null);
});

test('a failed run with no part says so without a part', () => {
  assert.deepEqual(announcementFor({ status: 'running', pass: 0, passes: 1 }, { status: 'failed', pass: 0, passes: 1 }),
    { key: 'live.runFailedNoPart', fallback: 'The run stopped' });
  assert.deepEqual(announcementFor(null, { status: 'failed' }), { key: 'live.runFailedNoPart', fallback: 'The run stopped' });
});

// clipChangePlan: a new or cleared clip drops the undo window, so its delete goes through first

test('changing the clip commits a delete still waiting for its undo', () => {
  assert.deepEqual(clipChangePlan({ take: { id: 'g1' }, index: 0, at: 1 }), { commitNow: 'g1' });
});
test('changing the clip with nothing pending commits nothing', () => {
  assert.deepEqual(clipChangePlan(null), { commitNow: null });
});

test('changing the clip twice commits the waiting delete once', () => {
  assert.deepEqual(clipChangePlan({ take: { id: 'g1' }, index: 0, at: 1 }, 'g1'), { commitNow: null });
  assert.deepEqual(clipChangePlan({ take: { id: 'g2' }, index: 0, at: 2 }, 'g1'), { commitNow: 'g2' });
});

// incomingClipToLoad: a clip the host hands over (Send to) loads like a picked one, never over a run

test('no clip handed over: nothing to load', () => {
  assert.equal(incomingClipToLoad(null, 0, false), null);
});
test('a new clip handed over loads when no run is going', () => {
  assert.equal(incomingClipToLoad({ n: 1, handle: 'v1' }, 0, false), 'v1');
});
test('the same hand-over never loads twice', () => {
  assert.equal(incomingClipToLoad({ n: 1, handle: 'v1' }, 1, false), null);
});
test('while a run is going the clip waits, and loads once the run ends', () => {
  assert.equal(incomingClipToLoad({ n: 1, handle: 'v1' }, 0, true), null);
  assert.equal(incomingClipToLoad({ n: 1, handle: 'v1' }, 0, false), 'v1');
});
test('a newer hand-over replaces one still waiting', () => {
  // v1 arrived during the run (n 1), then v2 (n 2): only v2 loads when the run ends.
  assert.equal(incomingClipToLoad({ n: 2, handle: 'v2' }, 0, true), null);
  assert.equal(incomingClipToLoad({ n: 2, handle: 'v2' }, 0, false), 'v2');
  assert.equal(incomingClipToLoad({ n: 2, handle: 'v2' }, 2, false), null);
});
