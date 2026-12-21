import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NODE_PACKS, requiredClasses } from './nodePacks.mjs';

const workflow = (name) => readFileSync(new URL(`../../workflows/${name}`, import.meta.url), 'utf8');

test('the packs a standalone user needs, by node class', () => {
  assert.deepEqual(NODE_PACKS, {
    'Power Lora Loader (rgthree)': 'rgthree-comfy',
    GetImageSizeAndCount: 'ComfyUI-KJNodes',
  });
});

test('people needs the lora loader and the size node, and not the optional VRAM node', () => {
  const classes = requiredClasses({ reclaimVramBeforeSampling: true }, workflow('video_simplijutsu_people.json'));
  for (const c of ['Power Lora Loader (rgthree)', 'GetImageSizeAndCount']) assert.ok(classes.includes(c), c);
  assert.ok(!classes.includes('VRAM_Debug'));
  assert.equal(new Set(classes).size, classes.length);
});

test('the VRAM flags add no class: workflow-core adds VRAM_Debug only when ComfyUI has it', () => {
  const text = '{"1": {"class_type": "A", "inputs": {}}}';
  assert.deepEqual(requiredClasses({}, text), ['A']);
  assert.deepEqual(requiredClasses({ reclaimVramBeforeDecode: true }, text), ['A']);
  assert.deepEqual(requiredClasses({ reclaimVramBeforeSampling: true }, text), ['A']);
});
