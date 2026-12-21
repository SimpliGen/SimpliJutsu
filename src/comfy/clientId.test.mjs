import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLIENT_ID_KEY, pageClientId } from './clientId.mjs';

const memory = () => {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); } };
};

test('the client id is made once and kept for the tab, so a reloaded page hears its runs', () => {
  const storage = memory();
  let made = 0;
  const make = () => { made += 1; return `id-${made}`; };
  assert.equal(CLIENT_ID_KEY, 'simplijutsu.clientId');
  assert.equal(pageClientId(storage, make), 'id-1');
  assert.equal(pageClientId(storage, make), 'id-1');
  assert.equal(storage.map.get(CLIENT_ID_KEY), 'id-1');
  assert.equal(made, 1);
});

test('without a usable storage the page still gets an id', () => {
  assert.equal(pageClientId(null, () => 'fresh'), 'fresh');
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.equal(pageClientId(broken, () => 'fresh'), 'fresh');
});

test('the default id is text and differs between pages', () => {
  const a = pageClientId(memory());
  const b = pageClientId(memory());
  assert.equal(typeof a, 'string');
  assert.ok(a.length >= 8);
  assert.notEqual(a, b);
});
