import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partsOf, isActiveRun, cancelFailed } from './runProgress.mjs';

test('the parts of a chained run follow the overall percent', () => {
  assert.deepEqual(partsOf(50, 3), { pass: 2, chunkProgress: 50 });
  assert.deepEqual(partsOf(100, 3), { pass: 3, chunkProgress: 100 });
  assert.deepEqual(partsOf(0, 3), { pass: 1, chunkProgress: 0 });
  assert.deepEqual(partsOf(40, 1), { pass: 1, chunkProgress: 40 });
  const near = partsOf(100 / 3, 3);
  assert.equal(near.pass, 2);
  assert.ok(Math.abs(near.chunkProgress) < 1e-9);
});

test('only a queued or running run is active', () => {
  assert.equal(isActiveRun({ status: 'queued' }), true);
  assert.equal(isActiveRun({ status: 'running' }), true);
  for (const status of ['done', 'failed', 'cancelled', 'lost']) assert.equal(isActiveRun({ status }), false);
  assert.equal(isActiveRun(null), false);
  assert.equal(isActiveRun(undefined), false);
});

test('cancelFailed is an error coded CANCEL_FAILED that keeps its cause', () => {
  const cause = new Error('network');
  const err = cancelFailed(cause);
  assert.equal(err.code, 'CANCEL_FAILED');
  assert.equal(err.cause, cause);
  assert.equal(cancelFailed().cause, undefined);
});
