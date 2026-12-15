// LTX's IC-LoRA starts from a picture of the first frame in its new look: for each case with `ltxEdit`, the clip's
// first frame (Picture 1) is edited with Qwen Image 2.1 using the case's reference (Picture 2) into
// inputs/firstframes/<case>.png, which the case names as its `firstFrame`.
//   node make-first-frames.mjs
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, stage } from './lib/comfy.mjs';
import { execute } from './lib/execute.mjs';

const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));
const inputs = (p) => path.join(ROOT, 'inputs', p);
for (const c of cases) {
  if (!c.ltxEdit || !c.firstFrame) continue;
  const out = inputs(c.firstFrame);
  if (existsSync(out)) continue;
  try {
    const { seconds } = await execute('qwen21-edit', {
      picture_1: await stage(inputs(`frames/${c.id}.png`)),
      picture_2: await stage(inputs(c.references[0])),
      prompt: c.ltxEdit,
      seed: 42,
    }, out);
    console.log(`${c.id}: ${seconds.toFixed(1)} s`);
  } catch (e) {
    console.log(`${c.id}: FAILED ${e.message}`);
  }
}
