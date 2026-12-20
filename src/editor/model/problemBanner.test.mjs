import test from 'node:test';
import assert from 'node:assert/strict';
import { bannerPlan, smallestSize } from './problemBanner.mjs';

const ids = (plan) => plan.actions.map((a) => a.id);

test('no problem, no banner', () => {
  assert.equal(bannerPlan({ problem: null }), null);
});

test('hard cuts: a warning with Trim to the longest shot first and Keep the cuts, no dismiss', () => {
  const plan = bannerPlan({ problem: { kind: 'cuts', count: 2 }, clip: { seconds: 20 } });
  assert.equal(plan.tone, 'warning');
  assert.equal(plan.title.vars.count, 2);
  assert.deepEqual(ids(plan), ['trimLongest', 'keepCuts']);
  assert.equal(plan.actions[0].primary, true);
  assert.equal(plan.dismissible, false);
});

test('too short: a warning that offers another clip and cannot be dismissed', () => {
  const plan = bannerPlan({ problem: { kind: 'tooShort' }, clip: { seconds: 2.34 } });
  assert.equal(plan.tone, 'warning');
  assert.deepEqual(ids(plan), ['otherClip']);
  assert.equal(plan.title.vars.seconds, 2.3);
  assert.equal(plan.dismissible, false);
});

test('memory: Use the smaller size and Run in the cloud only when each is possible', () => {
  const both = bannerPlan({ problem: { kind: 'oom', pass: 2 }, smaller: { index: 0, label: '480p' }, cloud: true });
  assert.equal(both.tone, 'error');
  assert.deepEqual(ids(both), ['useSize', 'runCloud']);
  assert.equal(both.actions[0].vars.size, '480p');
  assert.equal(both.dismissible, true);
  const none = bannerPlan({ problem: { kind: 'oom' }, smaller: null, cloud: false });
  assert.deepEqual(ids(none), ['trimTen']);
  assert.equal(none.body.key, 'banner.oomBody');
  const cloudOnly = bannerPlan({ problem: { kind: 'oom' }, smaller: null, cloud: true });
  assert.deepEqual(ids(cloudOnly), ['runCloud']);
  assert.equal(cloudOnly.body.key, 'banner.oomBodyCloud');
});

test('failed: the honest copy, one action Try again, part N of M when known', () => {
  const plan = bannerPlan({ problem: { kind: 'failed', pass: 3, passes: 4, where: 'local' } });
  assert.equal(plan.tone, 'error');
  assert.equal(plan.title.key, 'banner.failedTitle');
  assert.deepEqual(plan.title.vars, { part: 3, parts: 4 });
  assert.equal(plan.body.key, 'banner.failedBody');
  assert.deepEqual(ids(plan), ['tryAgain']);
  assert.equal(plan.dismissible, true);
  assert.equal(bannerPlan({ problem: { kind: 'failed', pass: 3, passes: 2 } }).title.key, 'banner.failedTitlePart');
  assert.equal(bannerPlan({ problem: { kind: 'failed' } }).title.key, 'banner.failedTitleNoPart');
});

test('lost: a warning that points at the Gallery and offers no second run', () => {
  // The run may still be going: another run now would take the GPU twice.
  const plan = bannerPlan({ problem: { kind: 'lost' } });
  assert.equal(plan.tone, 'warning');
  assert.deepEqual(ids(plan), []);
  assert.equal(plan.dismissible, true);
  assert.match(plan.body.fallback, /Gallery/);
});

test('smallestSize picks the lowest numbered size, and none when already on it', () => {
  const sizes = [{ index: 0, label: '720p' }, { index: 1, label: '1080p' }, { index: 2, label: '480p' }];
  assert.deepEqual(smallestSize(sizes, 0), { index: 2, label: '480p' });
  assert.equal(smallestSize(sizes, 2), null);
  assert.equal(smallestSize([{ index: 0, label: 'Small' }], 0), null);
  assert.equal(smallestSize(null, 0), null);
});

test('the failed banner reads the run own part count, not the current trim', () => {
  const plan = bannerPlan({ problem: { kind: 'failed', pass: 2, passes: 3 }, passes: 1 });
  assert.deepEqual(plan.title.vars, { part: 2, parts: 3 });
});
test('every copy descriptor carries its English fallback', () => {
  const plan = bannerPlan({ problem: { kind: 'failed', pass: 2, passes: 3 } });
  assert.equal(plan.title.fallback, 'The run stopped at part {{part}} of {{parts}}');
  assert.equal(plan.actions[0].fallback, 'Try again');
});

test('a failed run offers the job code and message as details', () => {
  const plan = bannerPlan({ problem: { kind: 'failed', pass: 1, code: 'COMFY', message: 'node error' } });
  assert.deepEqual(plan.details, { code: 'COMFY', message: 'node error' });
  assert.equal(bannerPlan({ problem: { kind: 'failed', pass: 1, code: 'FAILED', message: '' } }).details, null);
  assert.equal(bannerPlan({ problem: { kind: 'failed' } }).details, null);
});
