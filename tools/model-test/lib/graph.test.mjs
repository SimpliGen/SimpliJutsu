import assert from 'node:assert/strict';
import test from 'node:test';
import { prune } from './graph.mjs';

const wf = {
  1: { class_type: 'LoadVideo', inputs: { file: 'a.mp4' } },
  2: { class_type: 'CLIPLoader', inputs: { clip_name: 'missing.safetensors' } },
  3: { class_type: 'TextGenerate', inputs: { clip: ['2', 0] } },
  4: { class_type: 'Encode', inputs: { text: 'direct prompt', video: ['1', 0] } },
  5: { class_type: 'SaveVideo', inputs: { video: ['4', 0] } },
};

test('prune keeps what the outputs need and drops a rewriter nothing reads', () => {
  assert.deepEqual(Object.keys(prune(wf, ['5'])).sort(), ['1', '4', '5']);
});

test('prune throws on a link to a node that is not there', () => {
  assert.throws(() => prune({ 5: { inputs: { v: ['9', 0] } } }, ['5']), /node 9 is linked but missing/);
});
