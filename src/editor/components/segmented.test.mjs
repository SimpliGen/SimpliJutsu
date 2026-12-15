import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { nextIndex } from './segmentedKeys.mjs';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

test('nextIndex moves with the arrow keys and wraps both ways', () => {
  assert.equal(nextIndex(3, 0, 'ArrowRight'), 1);
  assert.equal(nextIndex(3, 2, 'ArrowRight'), 0);
  assert.equal(nextIndex(3, 0, 'ArrowLeft'), 2);
  assert.equal(nextIndex(3, 2, 'ArrowDown'), 0);
  assert.equal(nextIndex(3, 0, 'ArrowUp'), 2);
  assert.equal(nextIndex(3, 1, 'Enter'), null);
  assert.equal(nextIndex(0, 0, 'ArrowRight'), null);
});

test('Segmented is a radiogroup of radios with a roving tabindex', () => {
  const src = read('./Segmented.jsx');
  assert.match(src, /role="radiogroup"/);
  assert.match(src, /role="radio"/);
  assert.match(src, /aria-checked=/);
  assert.match(src, /tabIndex=/);
  assert.match(src, /nextIndex/);
});

test('the mode switch and the settings choices are built on Segmented', () => {
  assert.match(read('./ModeSwitch.jsx'), /Segmented/);
  assert.match(read('./SettingsFold.jsx'), /Segmented/);
  assert.match(read('../screen/Stage.jsx'), /Segmented/);
});

test('Button has the four weights of the cleanup design and no old kinds', () => {
  const src = read('./Button.jsx');
  assert.match(src, /\['main', 'secondary', 'quiet', 'icon'\]/);
  assert.doesNotMatch(src, /primary|'link'/);
});
