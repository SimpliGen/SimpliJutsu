import test from 'node:test';
import assert from 'node:assert/strict';
import { installAnnouncement, INSTALL_WATCH_START } from './installAnnounce.mjs';

const step = (watch, presetId, known, ready) => installAnnouncement(watch, { presetId, known, ready });

test('ready from the first read never announces', () => {
  let r = step(INSTALL_WATCH_START, 'p1', false, false);
  assert.equal(r.announce, false);
  r = step(r.watch, 'p1', true, true);
  assert.equal(r.announce, false);
});

test('known not ready, then ready, announces once', () => {
  let r = step(INSTALL_WATCH_START, 'p1', true, false);
  assert.equal(r.announce, false);
  r = step(r.watch, 'p1', true, true);
  assert.equal(r.announce, true);
  r = step(r.watch, 'p1', true, true);
  assert.equal(r.announce, false, 'not again on the next read');
});

test('a read still checking says nothing and forgets nothing', () => {
  let r = step(INSTALL_WATCH_START, 'p1', true, false);
  r = step(r.watch, 'p1', false, false);
  assert.equal(r.announce, false);
  r = step(r.watch, 'p1', true, true);
  assert.equal(r.announce, true);
});

test('switching to another mode whose preset is ready does not announce', () => {
  // Person is not installed; Motion is.
  let r = step(INSTALL_WATCH_START, 'person', true, false);
  r = step(r.watch, 'motion', true, true);
  assert.equal(r.announce, false);
  // And back: Person is still not ready, nothing to say.
  r = step(r.watch, 'person', true, false);
  assert.equal(r.announce, false);
  r = step(r.watch, 'person', true, true);
  assert.equal(r.announce, true, 'its own install finishing still announces');
});

test('no preset yet: nothing', () => {
  const r = step(INSTALL_WATCH_START, null, false, false);
  assert.equal(r.announce, false);
  assert.deepEqual(r.watch, INSTALL_WATCH_START);
});
