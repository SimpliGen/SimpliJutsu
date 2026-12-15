import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { missingFiles } from './files.mjs';

const C = [
  { id: 'a', files: [{ name: 'one.safetensors', folder: 'loras', url: 'u1' }, { name: 'two.safetensors', folder: 'loras', url: 'u2' }] },
  { id: 'b', files: [{ name: 'enc.safetensors', folder: 'text_encoders', url: 'u3' }, { name: 'two.safetensors', folder: 'loras', url: 'u2' }] },
];

test('missingFiles lists every file of every candidate absent from all model folders, once', () => {
  const have = new Set([path.join('/second', 'loras', 'one.safetensors'), path.join('/first', 'text_encoders', 'enc.safetensors')]);
  const out = missingFiles(C, ['/first', '/second'], (p) => have.has(p));
  assert.deepEqual(out, [{ candidate: 'a', name: 'two.safetensors', folder: 'loras', url: 'u2' }]);
});

test('a file found under the other ComfyUI folder name counts as present', () => {
  const have = new Set([path.join('/m', 'clip', 'enc.safetensors'), path.join('/m', 'loras', 'one.safetensors'), path.join('/m', 'loras', 'two.safetensors')]);
  assert.deepEqual(missingFiles(C, ['/m'], (p) => have.has(p)), []);
});
