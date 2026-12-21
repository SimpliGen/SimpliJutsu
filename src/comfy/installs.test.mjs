import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createComfyApi } from './comfyApi.mjs';
import { fakeComfy } from './fakeComfy.fixture.mjs';
import { createInstalls } from './installs.mjs';

const idle = { active: false, file: null, done: 0, count: 0, received: 0, total: 0, error: null };
const running = (done, received = 0) => ({ active: true, file: { folder: 'vae', filename: 'a' }, done, count: 2, received, total: 100, error: null });

function setup(polls) {
  const comfy = fakeComfy();
  const api = createComfyApi({ fetch: comfy.fetch, WebSocket: comfy.WebSocket });
  const queue = [...polls];
  comfy.script('POST /simplijutsu/api/models/simplijutsu-people/install', running(0));
  comfy.script('GET /simplijutsu/api/install', () => (queue.length > 1 ? queue.shift() : queue[0]));
  comfy.script('POST /simplijutsu/api/install/cancel', { ...idle });
  const done = [];
  const waits = [];
  const installs = createInstalls({ api, onDone: (id) => done.push(id), wait: async (ms) => { waits.push(ms); } });
  return { comfy, installs, done, waits };
}

test('start installs, polls while active and calls onDone when it ends without error', async () => {
  const { comfy, installs, done, waits } = setup([running(0, 40), running(1, 10), idle]);
  const seen = [];
  installs.subscribe(() => seen.push(installs.getState()));
  await installs.start('simplijutsu-people');
  assert.deepEqual(done, ['simplijutsu-people']);
  assert.equal(installs.getState().active, false);
  assert.ok(seen.some((s) => s.active && s.done === 1));
  assert.deepEqual([...new Set(waits)], [1000]);
  const post = comfy.requests.find((r) => r.method === 'POST' && r.path.endsWith('/install'));
  assert.equal(post.headers['X-SimpliJutsu'], '1');
});

test('an install that ends with an error keeps the error and does not call onDone', async () => {
  const error = { code: 'download_failed', message: 'network' };
  const { installs, done } = setup([{ ...idle, error }]);
  await installs.start('simplijutsu-people');
  assert.deepEqual(installs.getState().error, error);
  assert.equal(installs.activePreset(), 'simplijutsu-people');
  assert.deepEqual(done, []);
});

test('a start the server refuses becomes the error state', async () => {
  const { comfy, installs, done } = setup([idle]);
  comfy.script('POST /simplijutsu/api/models/simplijutsu-people/install', { status: 404, body: { code: 'not_found', message: 'not found' } });
  await installs.start('simplijutsu-people');
  assert.deepEqual(installs.getState().error, { code: 'not_found', message: 'not found' });
  assert.deepEqual(done, []);
});

test('cancel asks the server to stop and the next poll ends the install', async () => {
  const { comfy, installs, done } = setup([running(0, 5), idle]);
  const started = installs.start('simplijutsu-people');
  await installs.cancel();
  await started;
  assert.ok(comfy.requests.some((r) => r.path === '/simplijutsu/api/install/cancel'));
  assert.deepEqual(done, ['simplijutsu-people']);
});

test('a second start while one runs does not start another', async () => {
  const { comfy, installs } = setup([running(0), idle]);
  const first = installs.start('simplijutsu-people');
  await installs.start('simplijutsu-people');
  await first;
  assert.equal(comfy.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/install')).length, 1);
});

const failed = { status: 500, body: { code: 'write_failed', message: 'ComfyUI is busy' } };

test('a few failed polls in a row are tolerated: the install goes on and ends as the server says', async () => {
  const { installs, done } = setup([running(0), failed, failed, failed, failed, running(1), failed, failed, failed, failed, idle]);
  const seen = [];
  installs.subscribe(() => seen.push(installs.getState()));
  await installs.start('simplijutsu-people');
  assert.equal(installs.getState().error, null);
  assert.deepEqual(done, ['simplijutsu-people']);
  assert.ok(seen.every((s) => s.active || s === seen[seen.length - 1]), 'nothing reads stopped before the end');
});

test('five failed polls in a row stop the polling with the last error', async () => {
  const { installs, done } = setup([running(0), failed, failed, failed, failed, failed, running(1)]);
  await installs.start('simplijutsu-people');
  assert.equal(installs.getState().active, false);
  assert.equal(installs.getState().error.code, 'write_failed');
  assert.deepEqual(done, []);
});
