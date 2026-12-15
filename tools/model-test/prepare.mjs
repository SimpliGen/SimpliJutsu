// Cuts each case's source clip to its seconds at 24 fps constant frame rate (inputs/clips/<case>.mp4), keeps its first
// frame (inputs/frames/<case>.png) and validates every case. Stops on the first problem.
//   node prepare.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/comfy.mjs';
import { ffmpegArgs, validateCase } from './lib/cases.mjs';

const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));
const inputs = (p) => path.join(ROOT, 'inputs', p);
mkdirSync(inputs('clips'), { recursive: true });
mkdirSync(inputs('frames'), { recursive: true });

for (const c of cases) {
  const clip = inputs(c.clip);
  if (!existsSync(clip)) {
    const src = inputs(c.source.file);
    execFileSync('ffmpeg', ffmpegArgs(src, clip, c.source.start, c.source.seconds), { stdio: 'ignore' });
  }
  const frame = inputs(`frames/${c.id}.png`);
  if (!existsSync(frame)) execFileSync('ffmpeg', ['-y', '-i', clip, '-frames:v', '1', frame], { stdio: 'ignore' });
  const problems = validateCase(c, (p) => existsSync(inputs(p)));
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
}
console.log(`${cases.length} cases ready`);
