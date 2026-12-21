import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createObjectInfoReader } from './objectInfoReader.mjs';

test('read asks ComfyUI once and answers the same list after', async () => {
  let asked = 0;
  const reader = createObjectInfoReader(async () => { asked += 1; return new Set([`A${asked}`]); });
  const [a, b] = await Promise.all([reader.read(), reader.read()]);
  assert.equal(a, b);
  assert.deepEqual([...(await reader.read())], ['A1']);
  assert.equal(asked, 1);
});

test('refresh asks again, and later reads answer the new list', async () => {
  let asked = 0;
  const reader = createObjectInfoReader(async () => { asked += 1; return new Set([`A${asked}`]); });
  await reader.read();
  assert.deepEqual([...(await reader.refresh())], ['A2']);
  assert.deepEqual([...(await reader.read())], ['A2']);
  assert.equal(asked, 2);
});

test('a read that failed is asked again next time', async () => {
  let asked = 0;
  const reader = createObjectInfoReader(async () => {
    asked += 1;
    if (asked === 1) throw new Error('ComfyUI did not answer');
    return new Set(['B']);
  });
  await assert.rejects(reader.read());
  assert.deepEqual([...(await reader.read())], ['B']);
});
