import test from 'node:test';
import assert from 'node:assert/strict';
import { HOST_CONTRACT_VERSION, HOST_MEMBERS, assertHost, assertSlots } from './hostContract.mjs';

const fakeHost = () => ({
  contractVersion: HOST_CONTRACT_VERSION,
  edition: 'simpligen',
  t: (key, fallback) => fallback ?? key,
  useRecipes: () => ({ status: 'ready', recipes: [] }),
  pickClip: async () => null,
  probeClip: async () => ({}),
  pickPicture: async () => null,
  attachPicture: async () => ({ path: 'p', name: 'p' }),
  startRun: async () => ({ takeId: 't1' }),
  useRun: () => null,
  cancelRun: async () => {},
  deleteTake: async () => {},
  downloadTake: () => {},
  useEstimate: () => null,
  mediaUrl: (p) => p,
  openGuide: () => {},
  session: { load: () => null, save: () => {} },
});

test('a complete host passes and a host missing startRun is named', () => {
  assert.deepEqual(assertHost(fakeHost()), []);
  const { startRun: _s, ...rest } = fakeHost();
  assert.deepEqual(assertHost(rest), ['startRun']);
});

test('a host from another contract version is refused', () => {
  assert.deepEqual(assertHost({ ...fakeHost(), contractVersion: 1 }), ['contractVersion']);
  assert.equal(HOST_CONTRACT_VERSION, 2);
});

test('an unknown edition and a wrong-typed member are named', () => {
  assert.deepEqual(assertHost({ ...fakeHost(), edition: 'pro' }), ['edition']);
  assert.deepEqual(assertHost({ ...fakeHost(), mediaUrl: 'nope' }), ['mediaUrl']);
});

test('a session without save is named, and failures follow the declared order', () => {
  assert.deepEqual(assertHost({ ...fakeHost(), session: { load: () => null } }), ['session']);
  const bad = { ...fakeHost(), openGuide: null, edition: 'x', t: 1 };
  assert.deepEqual(assertHost(bad), ['edition', 't', 'openGuide']);
  assert.deepEqual(HOST_MEMBERS.slice(0, 3), ['contractVersion', 'edition', 't']);
});

test('null and non-objects fail every member', () => {
  assert.deepEqual(assertHost(null), [...HOST_MEMBERS]);
  assert.deepEqual(assertHost(undefined), [...HOST_MEMBERS]);
});

test('takeDestinations is a function slot that returns an array of destinations', () => {
  const slots = { takeDestinations: () => [{ id: 'gallery', label: 'Gallery', onSelect() {} }] };
  assert.deepEqual(assertSlots(slots), []);
  assert.deepEqual(assertSlots({}), []);
  assert.deepEqual(assertSlots({ takeDestinations: [] }), ['takeDestinations']);
  assert.deepEqual(assertSlots({ takeDestinations: null }), []);
});
