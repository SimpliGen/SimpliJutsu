// Runs every candidate on every case of its modes (round 1), skipping outputs that exist, and logs each run to
// M:/simplijutsu-test/runs.jsonl. A failed run is logged with its error and the next one starts.
//   node run.mjs [--only <case id prefix>] [--candidate <id>] [--megapixels 0.45] [--round r1] [--candidates <file>] [--timeout-min 45] [--cold]
// A candidate may carry `megapixels` and `values` (settings such as turbo or distill) of its own.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { COMFY, probe, ROOT, sizeFor, stage } from './lib/comfy.mjs';
import { execute } from './lib/execute.mjs';
import { planRuns } from './lib/runs.mjs';

const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const only = arg('only', null);
const candidateFilter = arg('candidate', null);
const megapixels = Number(arg('megapixels', '0.45'));
const round = arg('round', 'r1');
const timeoutMs = Number(arg('timeout-min', '45')) * 60 * 1000;
// --cold: unload every model before each run, so each time includes loading (a user's first run) and no model of
// the previous run takes the next one's memory (a 12 GB card ran out with Qwen Image still loaded).
const cold = process.argv.includes('--cold');
const read = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));

const cases = read('./cases.json');
const candidates = read(arg('candidates', './candidates.json')).filter((c) => !candidateFilter || c.id === candidateFilter);
const inputs = (p) => path.join(ROOT, 'inputs', p);
const outRoot = path.join(ROOT, 'out', round);
const log = path.join(ROOT, `runs-${round}.jsonl`);

const usesFirstFrame = (cand) => readFileSync(new URL(`./workflows/${cand.workflow}.json`, import.meta.url), 'utf8').includes('{{first_frame}}');

const runs = planRuns(cases, candidates, { outRoot, only, exists: existsSync });
console.log(`${runs.length} runs to do`);
for (const r of runs) {
  const c = cases.find((x) => x.id === r.case);
  const cand = candidates.find((x) => x.id === r.candidate);
  const at = new Date().toISOString();
  try {
    const clip = inputs(c.clip);
    const info = await probe(clip);
    const mp = cand.megapixels || megapixels;
    const size = sizeFor(info.width, info.height, mp);
    const values = {
      video: await stage(clip),
      picture_1: await stage(inputs(c.references[0])),
      who: c.who || '',
      prompt: (cand.promptKey && c[cand.promptKey]) || c.prompt,
      width: size.width,
      height: size.height,
      seconds: Math.round(info.seconds * 100) / 100,
      megapixels: mp,
      turbo: true,
      distill: true,
      moge_batch: 4,
      seed: 42,
      // Only a workflow that reads a first frame (LTX's) needs one staged; the others run before it exists.
      first_frame: usesFirstFrame(cand) && c.firstFrame ? await stage(inputs(c.firstFrame)) : undefined,
      ...(cand.values || {}),
    };
    if (cold) {
      await fetch(`${COMFY}/free`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unload_models: true, free_memory: true }) });
      await new Promise((ok) => setTimeout(ok, 5000));
    }
    const { seconds, peakVramMiB, peakRamMiB } = await execute(cand.workflow, values, r.out, { timeoutMs });
    appendFileSync(log, JSON.stringify({ case: r.case, candidate: r.candidate, ok: true, seconds, peakVramMiB, peakRamMiB, at }) + '\n');
    console.log(`${r.candidate} ${r.case}: ${Math.round(seconds)} s, ${(peakVramMiB / 1024).toFixed(1)} GB GPU${peakRamMiB ? `, ${(peakRamMiB / 1024).toFixed(1)} GB RAM` : ''}`);
  } catch (e) {
    appendFileSync(log, JSON.stringify({ case: r.case, candidate: r.candidate, ok: false, seconds: 0, peakVramMiB: 0, error: e.message, at }) + '\n');
    console.log(`${r.candidate} ${r.case}: FAILED ${e.message.slice(0, 400)}`);
  }
}
