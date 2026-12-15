// Makes the reference pictures in refs.json with Qwen Image 2.1 into M:/simplijutsu-test/inputs/refs/<id>.png.
// Skips pictures that already exist.   node make-refs.mjs [--only <id prefix>]
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/comfy.mjs';
import { execute } from './lib/execute.mjs';

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const refs = JSON.parse(readFileSync(new URL('./refs.json', import.meta.url), 'utf8'));
for (const r of refs) {
  if (only && !r.id.startsWith(only)) continue;
  const out = path.join(ROOT, 'inputs', 'refs', `${r.id}.png`);
  if (existsSync(out)) continue;
  try {
    const { seconds } = await execute('qwen21-t2i', { prompt: r.prompt, width: r.width, height: r.height, seed: 42 }, out);
    console.log(`${r.id}: ${seconds.toFixed(1)} s`);
  } catch (e) {
    console.log(`${r.id}: FAILED ${e.message}`);
  }
}
