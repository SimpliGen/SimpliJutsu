import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN_SIMPLIGEN, MIN_COMFYUI, versionAtLeast } from './versions.mjs';

test('versionAtLeast compares numerically and reads a leading v', () => {
  assert.equal(versionAtLeast('1.103.0', MIN_SIMPLIGEN), true);
  assert.equal(versionAtLeast('1.99.12', MIN_SIMPLIGEN), false);
  assert.equal(versionAtLeast('v0.48.2', MIN_COMFYUI), true);
  assert.equal(versionAtLeast('0.41.9', MIN_COMFYUI), false);
  assert.equal(versionAtLeast('0.42.0-rc1', MIN_COMFYUI), true);
  assert.equal(versionAtLeast('', MIN_COMFYUI), null);
  assert.equal(versionAtLeast(undefined, MIN_COMFYUI), null);
});

test('versionAtLeast gives null for text that is not x.y.z', () => {
  assert.equal(versionAtLeast('nightly', MIN_COMFYUI), null);
  assert.equal(versionAtLeast('1.2', MIN_COMFYUI), null);
  assert.equal(versionAtLeast(null, MIN_COMFYUI), null);
});

test('the minimums are the ones the plan names', () => {
  assert.equal(MIN_SIMPLIGEN, '1.103.0');
  assert.equal(MIN_COMFYUI, '0.42.0');
});
