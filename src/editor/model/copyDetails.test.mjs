import test from 'node:test';
import assert from 'node:assert/strict';
import { copyDetails } from './copyDetails.mjs';

test('the host copies first, and is called before anything is awaited', async () => {
  const calls = [];
  const p = copyDetails('x', { hostCopy: (t) => { calls.push(['host', t]); return Promise.resolve({ copied: true }); }, clipboardWrite: () => { calls.push(['clip']); return Promise.resolve(); } });
  assert.deepEqual(calls, [['host', 'x']]);
  assert.equal(await p, 'copied');
  assert.deepEqual(calls, [['host', 'x']]);
});

test('a host without the call falls through to the clipboard', async () => {
  const unknown = Object.assign(new Error('x'), { code: 'unknown_method' });
  assert.equal(await copyDetails('x', { hostCopy: () => Promise.reject(unknown), clipboardWrite: async () => {} }), 'copied');
  assert.equal(await copyDetails('x', { clipboardWrite: async () => {} }), 'copied');
});

test('when neither copies, the text is selected (also when a means throws)', async () => {
  assert.equal(await copyDetails('x', { hostCopy: () => { throw new Error('a'); }, clipboardWrite: () => Promise.reject(new Error('b')) }), 'selected');
  assert.equal(await copyDetails('x'), 'selected');
});
