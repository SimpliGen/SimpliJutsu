import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createComfyApi } from './comfyApi.mjs';
import { CHECK_EVERY_MS, createPromptWatcher } from './promptWatcher.mjs';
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

/** Interval timers the test fires by hand. */
const handTimers = () => {
  const timers = new Map();
  let next = 1;
  return {
    setInterval: (fn, ms) => { const id = next++; timers.set(id, { fn, ms }); return id; },
    clearInterval: (id) => { timers.delete(id); },
    fire: () => { for (const { fn } of [...timers.values()]) fn(); },
    list: () => [...timers.values()],
  };
};

const watchdogSetup = () => {
  const comfy = fakeComfy();
  const api = createComfyApi({ fetch: comfy.fetch, WebSocket: comfy.WebSocket });
  const timers = handTimers();
  const watcher = createPromptWatcher({
    api, clientId: 'c', wait: async () => {}, setInterval: timers.setInterval, clearInterval: timers.clearInterval,
  });
  return { comfy, watcher, timers };
};

test('Ruling T11-watchdog: an end the socket never delivers is found in /history after the interval', async () => {
  const { comfy, watcher, timers } = watchdogSetup();
  let ended = null;
  const done = watcher.done('p1').then((entry) => { ended = entry; });
  await tick();
  assert.equal(CHECK_EVERY_MS, 20_000);
  assert.deepEqual(timers.list().map((t) => t.ms), [CHECK_EVERY_MS]);
  // A second tab with the same client id took the socket's events: the end comes only to /history.
  comfy.finishQuietly('p1');
  await tick();
  assert.equal(ended, null, 'nothing before the interval');
  timers.fire();
  await done;
  assert.equal(ended.status.status_str, 'success');
  assert.equal(timers.list().length, 0, 'no check once nothing is followed');
  watcher.close();
});

test('Ruling T11-watchdog: an error found by the slow check rejects like a socket error', async () => {
  const { comfy, watcher, timers } = watchdogSetup();
  const done = watcher.done('p1');
  await tick();
  comfy.finishQuietly('p1', 'error');
  timers.fire();
  await assert.rejects(done, { code: 'execution_error', exceptionType: 'RuntimeError' });
  watcher.close();
});

test('Ruling T11-watchdog: a run still going is left alone, and the check stops with the socket', async () => {
  const { comfy, watcher, timers } = watchdogSetup();
  const seen = [];
  watcher.follow('p1', (m) => seen.push(m.type));
  await tick();
  timers.fire();
  await tick();
  assert.deepEqual(seen, []);
  assert.equal(timers.list().length, 1);
  watcher.close();
  assert.equal(timers.list().length, 0);
  assert.ok(comfy.sockets.length >= 1);
});

test('Ruling T11-watchdog: no check runs while nothing is followed', async () => {
  const { watcher, timers } = watchdogSetup();
  await tick();
  assert.equal(timers.list().length, 0);
  watcher.close();
});
