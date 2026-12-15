// Times LTX's first step (a Qwen Image 2.1 edit of the clip's first frame) on the server COMFY points at, for one case,
// writing the edited frame to M:/simplijutsu-test/out/<round>/qwen21-edit/<case>.png.
//   COMFY_REMOTE=1 COMFY=http://127.0.0.1:18188 REMOTE_SSH="..." node remote/time-first-frame.mjs <case> [round]
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, stage } from '../lib/comfy.mjs';
import { execute } from '../lib/execute.mjs';

const [id, round = 'g12'] = process.argv.slice(2);
const c = JSON.parse(readFileSync(new URL('../cases.json', import.meta.url), 'utf8')).find((x) => x.id === id);
const inputs = (p) => path.join(ROOT, 'inputs', p);
const r = await execute('qwen21-edit', {
  picture_1: await stage(inputs(`frames/${c.id}.png`)),
  picture_2: await stage(inputs(c.references[0])),
  prompt: c.ltxEdit,
  seed: 42,
}, path.join(ROOT, 'out', round, 'qwen21-edit', `${c.id}.png`));
console.log(`qwen21-edit ${id}: ${Math.round(r.seconds)} s, ${(r.peakVramMiB / 1024).toFixed(1)} GB GPU, ${(r.peakRamMiB / 1024).toFixed(1)} GB RAM`);
