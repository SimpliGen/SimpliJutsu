import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSession, SESSION_KEY } from './session.mjs';
import { fakeSg } from '../host/fakeSg.fixture.mjs';

const fakeTimeouts = () => {
  const pending = new Map();
  let next = 1;
  return {
    setTimeout: (fn, ms) => { const id = next++; pending.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => { pending.delete(id); },
    fire: () => { const due = [...pending.values()]; pending.clear(); for (const { fn } of due) fn(); },
    count: () => pending.size,
    delays: () => [...pending.values()].map((p) => p.ms),
  };
};

test('load gives the session SimpliGen held at start, at once', () => {
  const initial = { mode: 'people' };
  const session = createSession({ initial, storage: fakeSg().storage });
  assert.equal(session.load(), initial);
  assert.equal(createSession({ initial: null, storage: fakeSg().storage }).load(), null);
});

test('save writes the latest value at most once per 500 ms', () => {
  const sg = fakeSg({ 'storage.set': { stored: true } });
  const timers = fakeTimeouts();
  const session = createSession({ initial: null, storage: sg.storage, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  session.save({ n: 1 });
  session.save({ n: 2 });
  session.save({ n: 3 });
  assert.equal(sg.callsOf('storage.set').length, 0);
  assert.deepEqual(timers.delays(), [500]);
  timers.fire();
  assert.deepEqual(sg.callsOf('storage.set'), [{ key: SESSION_KEY, value: { n: 3 } }]);
  assert.equal(SESSION_KEY, 'session');
  session.save({ n: 4 });
  timers.fire();
  assert.deepEqual(sg.callsOf('storage.set').at(-1), { key: 'session', value: { n: 4 } });
  assert.equal(sg.callsOf('storage.set').length, 2);
  assert.equal(timers.count(), 0);
});

test('load after a save gives the latest saved session', () => {
  const timers = fakeTimeouts();
  const session = createSession({ initial: { n: 0 }, storage: fakeSg().storage, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  session.save({ n: 5 });
  assert.deepEqual(session.load(), { n: 5 });
});

test('flush writes a waiting save now, and a failed write is dropped quietly', async () => {
  const sg = fakeSg({ 'storage.set': () => { throw new Error('disk full'); } });
  const timers = fakeTimeouts();
  const session = createSession({ initial: null, storage: sg.storage, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  session.save({ n: 1 });
  session.flush();
  assert.equal(timers.count(), 0);
  assert.equal(sg.callsOf('storage.set').length, 1);
  session.flush();
  assert.equal(sg.callsOf('storage.set').length, 1, 'nothing waits, nothing is written');
  await new Promise((r) => setImmediate(r));
});
