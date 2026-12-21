import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NODE_PACKS, requiredClasses } from './nodePacks.mjs';

const workflow = (name) => readFileSync(new URL(`../../workflows/${name}`, import.meta.url), 'utf8');

test('the packs a standalone user needs, by node class', () => {
  assert.deepEqual(NODE_PACKS, {
    'Power Lora Loader (rgthree)': 'rgthree-comfy',
    GetImageSizeAndCount: 'ComfyUI-KJNodes',
    VRAM_Debug: 'ComfyUI-KJNodes',
  });
});

test('people needs the lora loader, the size node and the VRAM node', () => {
  const classes = requiredClasses({ reclaimVramBeforeSampling: true }, workflow('video_simplijutsu_people.json'));
  for (const c of ['Power Lora Loader (rgthree)', 'GetImageSizeAndCount', 'VRAM_Debug']) assert.ok(classes.includes(c), c);
  assert.equal(new Set(classes).size, classes.length);
});

test('VRAM_Debug comes from the preset flags even when the graph has none', () => {
  const text = '{"1": {"class_type": "A", "inputs": {}}}';
  assert.deepEqual(requiredClasses({}, text), ['A']);
  assert.deepEqual(requiredClasses({ reclaimVramBeforeDecode: true }, text), ['A', 'VRAM_Debug']);
  assert.deepEqual(requiredClasses({ reclaimVramBeforeSampling: true }, text), ['A', 'VRAM_Debug']);
});
