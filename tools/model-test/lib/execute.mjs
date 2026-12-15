// One job end to end: a built workflow filled with a job's values, run on the test server, its first output copied to
// `out`, with the wall time and peak GPU memory.
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { runWorkflow, withVramPeak } from './comfy.mjs';
import { substitute } from './runs.mjs';

export function loadWorkflow(id) {
  return JSON.parse(readFileSync(new URL(`../workflows/${id}.json`, import.meta.url), 'utf8'));
}

export async function execute(workflowId, values, out, { timeoutMs } = {}) {
  const run = `${workflowId}__${path.basename(out, path.extname(out))}__${Date.now()}`;
  const wf = substitute(loadWorkflow(workflowId), { ...values, run });
  const t0 = Date.now();
  const { result: files, peakVramMiB, peakRamMiB } = await withVramPeak(() => runWorkflow(wf, run, timeoutMs ? { timeoutMs } : {}));
  const seconds = (Date.now() - t0) / 1000;
  const want = path.extname(out).toLowerCase();
  const file = files.find((f) => path.extname(f).toLowerCase() === want) || files[0];
  if (!file) throw new Error('finished without an output file');
  mkdirSync(path.dirname(out), { recursive: true });
  copyFileSync(file, out);
  return { seconds, peakVramMiB, peakRamMiB };
}
