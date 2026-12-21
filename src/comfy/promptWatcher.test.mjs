import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createComfyApi } from './comfyApi.mjs';
import { createPromptWatcher } from './promptWatcher.mjs';
import { fakeComfy } from './fakeComfy.fixture.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));
const setup = () => {
  const comfy = fakeComfy();
  const api = createComfyApi({ fetch: comfy.fetch, WebSocket: comfy.WebSocket });
  const watcher = createPromptWatcher({ api, clientId: 'c', wait: async () => {} });
  return { comfy, watcher };
};

test('done resolves with the history entry after execution_success', async () => {
  const { comfy, watcher } = setup();
  const done = watcher.done('p1');
  await tick();
  assert.match(comfy.sockets[0].url, /\/ws\?clientId=c$/);
  comfy.finish('p1');
  assert.equal((await done).status.status_str, 'success');
  watcher.close();
});

test('done rejects with the exception type after execution_error', async () => {
  const { comfy, watcher } = setup();
  const done = watcher.done('p1');
  await tick();
  comfy.finish('p1', 'error');
  await assert.rejects(done, { code: 'execution_error', exceptionType: 'RuntimeError', message: 'boom' });
  watcher.close();
});

test('done rejects as interrupted on execution_interrupted', async () => {
  const { comfy, watcher } = setup();
  const done = watcher.done('p1');
  await tick();
  comfy.emit({ type: 'execution_interrupted', data: { prompt_id: 'p1' } });
  await assert.rejects(done, { code: 'interrupted' });
  watcher.close();
});

test('follow passes only that prompt\'s messages, until unfollowed', async () => {
  const { comfy, watcher } = setup();
  const seen = [];
  const unfollow = watcher.follow('p1', (m) => seen.push(m.type));
  await tick();
  comfy.emit({ type: 'execution_start', data: { prompt_id: 'p1' } });
  comfy.emit({ type: 'progress', data: { prompt_id: 'p2', value: 1, max: 2 } });
  comfy.emit({ type: 'progress', data: { prompt_id: 'p1', value: 1, max: 2 } });
  comfy.emit({ type: 'status', data: { status: {} } });
  comfy.emitBinary();
  unfollow();
  comfy.emit({ type: 'progress', data: { prompt_id: 'p1', value: 2, max: 2 } });
  assert.deepEqual(seen, ['execution_start', 'progress']);
  watcher.close();
});

test('one socket serves every followed prompt', async () => {
  const { comfy, watcher } = setup();
  const a = watcher.done('p1');
  const b = watcher.done('p2');
  await tick();
  assert.equal(comfy.sockets.length, 1);
  comfy.finish('p2');
  comfy.finish('p1');
  await Promise.all([a, b]);
  watcher.close();
});

test('a success that came while the socket was closed is found on reopen', async () => {
  const { comfy, watcher } = setup();
  const done = watcher.done('p1');
  await tick();
  comfy.drop();
  comfy.finishQuietly('p1');
  const entry = await done;
  assert.equal(entry.status.status_str, 'success');
  assert.equal(comfy.sockets.length, 2, 'the watcher opened a second socket');
  watcher.close();
});

test('an error that came while the socket was closed rejects on reopen', async () => {
  const { comfy, watcher } = setup();
  const done = watcher.done('p1');
  await tick();
  comfy.drop();
  comfy.finishQuietly('p1', 'error');
  await assert.rejects(done, { code: 'execution_error', exceptionType: 'RuntimeError' });
  watcher.close();
});

test('a run still going after a reopen keeps being followed', async () => {
  const { comfy, watcher } = setup();
  const done = watcher.done('p1');
  await tick();
  comfy.drop();
  await tick();
  comfy.finish('p1');
  assert.equal((await done).status.status_str, 'success');
  watcher.close();
});

test('close ends the socket for good and a drop after it does not reopen', async () => {
  const { comfy, watcher } = setup();
  watcher.follow('p1', () => {});
  await tick();
  watcher.close();
  await tick();
  assert.equal(comfy.sockets.length, 1);
  assert.equal(comfy.socket, null);
});

test('a prompt that ended before it was followed, on a socket already open, still resolves', async () => {
  const { comfy, watcher } = setup();
  watcher.follow('other', () => {});
  await tick();
  comfy.finishQuietly('p1');
  assert.equal((await watcher.done('p1')).status.status_str, 'success');
  watcher.close();
});

test('a history fetch that fails once after execution_success still resolves done', async () => {
  const { comfy, watcher } = setup();
  const done = watcher.done('p1');
  await tick();
  let fails = 1;
  comfy.script('GET /history/p1', () => {
    if (fails-- > 0) throw new Error('network');
    return { p1: { status: { status_str: 'success', completed: true, messages: [] }, outputs: {} } };
  });
  comfy.emit({ type: 'execution_success', data: { prompt_id: 'p1' } });
  assert.equal((await done).status.status_str, 'success');
  watcher.close();
});

test('a failed history check on reopen is retried while the socket stays up', async () => {
  const { comfy, watcher } = setup();
  comfy.finishQuietly('p1');
  const real = comfy.history.p1;
  delete comfy.history.p1;
  let fails = 2;
  comfy.script('GET /history/p1', () => {
    if (fails-- > 0) throw new Error('network');
    return { p1: real };
  });
  assert.equal((await watcher.done('p1')).status.status_str, 'success');
  watcher.close();
});

test('a socket that drops twice still finds a success', async () => {
  const { comfy, watcher } = setup();
  const done = watcher.done('p1');
  await tick();
  comfy.drop();
  await tick();
  comfy.drop();
  await tick();
  comfy.finishQuietly('p1');
  comfy.drop();
  assert.equal((await done).status.status_str, 'success');
  assert.equal(comfy.sockets.length, 4);
  watcher.close();
});

test('unfollowing during the reconnect wait opens no new socket', async () => {
  const comfy = fakeComfy();
  const api = createComfyApi({ fetch: comfy.fetch, WebSocket: comfy.WebSocket });
  let release;
  const gate = new Promise((r) => { release = r; });
  const watcher = createPromptWatcher({ api, clientId: 'c', wait: () => gate });
  const unfollow = watcher.follow('p1', () => {});
  await tick();
  comfy.drop();
  unfollow();
  release();
  await tick();
  assert.equal(comfy.sockets.length, 1);
  watcher.close();
});
