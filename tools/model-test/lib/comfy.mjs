// A small ComfyUI client for the test server: inputs are copied into its input folder, a job is posted and waited on,
// and its output is found in its output folder by the run's file name prefix.
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const ROOT = process.env.SIMPLIJUTSU_ROOT || 'M:/simplijutsu-test';
export const COMFY = process.env.COMFY || 'http://127.0.0.1:8288';
export const INPUT_DIR = path.join(ROOT, 'comfy-in');
export const OUTPUT_DIR = path.join(ROOT, 'comfy-out', 'simplijutsu');

/** A server on another machine (COMFY_REMOTE=1, e.g. a rented card through an ssh tunnel): inputs are uploaded and
 * outputs downloaded over its HTTP API instead of shared folders. */
export const REMOTE = process.env.COMFY_REMOTE === '1';
const uploaded = new Set();

/** Puts a file where the server reads inputs, under a name that says where it came from; resolves to that name. */
export async function stage(file) {
  if (!existsSync(file)) throw new Error(`input ${file} is missing`);
  const rel = path.relative(path.join(ROOT, 'inputs'), file).split(path.sep).join('__');
  const name = rel.startsWith('..') ? path.basename(file) : rel;
  if (REMOTE) {
    if (!uploaded.has(name)) {
      const form = new FormData();
      form.append('image', new Blob([readFileSync(file)]), name);
      form.append('overwrite', 'true');
      const r = await fetch(`${COMFY}/upload/image`, { method: 'POST', body: form });
      if (!r.ok) throw new Error(`upload of ${name} failed: ${r.status}`);
      uploaded.add(name);
    }
    return name;
  }
  mkdirSync(INPUT_DIR, { recursive: true });
  const dst = path.join(INPUT_DIR, name);
  if (!existsSync(dst) || statSync(dst).size !== statSync(file).size) copyFileSync(file, dst);
  return name;
}

/** Peak GPU memory (and, on a remote machine, system RAM) in MiB while `job` runs, sampled every second or two.
 * Remote: REMOTE_SSH names the ssh arguments, e.g. "-p 31364 root@ssh8.vast.ai". */
export async function withVramPeak(job) {
  let peak = 0;
  let peakRam = 0;
  const ssh = REMOTE && process.env.REMOTE_SSH ? process.env.REMOTE_SSH.split(' ') : null;
  const sample = () => {
    const [cmd, args] = ssh
      ? ['ssh', [...ssh, '-o', 'BatchMode=yes', "nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits; free -m | awk '/Mem:/{print $3}'"]]
      : ['nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits']];
    execFile(cmd, args, (e, out) => {
      if (e) return;
      const [vram, ram] = String(out).trim().split(/\s+/).map((x) => Number.parseInt(x, 10));
      peak = Math.max(peak, vram || 0);
      peakRam = Math.max(peakRam, ram || 0);
    });
  };
  sample();
  const timer = setInterval(sample, ssh ? 2000 : 1000);
  try {
    const result = await job();
    return { result, peakVramMiB: peak, peakRamMiB: peakRam };
  } finally {
    clearInterval(timer);
  }
}

/** Posts a workflow and waits for it; resolves with the output files (absolute paths) whose names start with `prefix`. */
export async function runWorkflow(workflow, prefix, { timeoutMs = 45 * 60 * 1000 } = {}) {
  const res = await fetch(`${COMFY}/prompt`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: workflow, client_id: 'simplijutsu-model-test' }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.prompt_id) throw new Error(`refused: ${JSON.stringify(body.node_errors || body.error || body).slice(0, 1500)}`);
  const id = body.prompt_id;
  const start = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 3000));
    if (Date.now() - start > timeoutMs) {
      await fetch(`${COMFY}/interrupt`, { method: 'POST' }).catch(() => {});
      throw new Error(`timed out after ${Math.round(timeoutMs / 60000)} min`);
    }
    const h = await fetch(`${COMFY}/history/${id}`).then((r) => r.json()).catch(() => null);
    const entry = h && h[id];
    if (!entry) continue;
    const status = entry.status || {};
    if (status.status_str === 'error') {
      const err = (status.messages || []).find((m) => m[0] === 'execution_error');
      throw new Error(`failed: ${err ? `${err[1].node_type}: ${err[1].exception_message}` : 'unknown error'}`.slice(0, 1500));
    }
    if (status.completed) return outputFiles(entry.outputs || {}, prefix);
  }
}

/** The job's output files as local paths: from the output folder, or downloaded from a remote server. */
async function outputFiles(outputs, prefix) {
  const items = Object.values(outputs).flatMap((o) => [...(o.images || []), ...(o.videos || []), ...(o.gifs || [])]).filter((f) => f.type === 'output');
  if (!REMOTE) {
    const files = items.map((f) => path.join(ROOT, 'comfy-out', f.subfolder || '', f.filename)).filter(existsSync);
    return files.length ? files : outputsWithPrefix(prefix);
  }
  const dir = path.join(ROOT, 'remote-out');
  mkdirSync(dir, { recursive: true });
  const files = [];
  for (const f of items) {
    const q = new URLSearchParams({ filename: f.filename, subfolder: f.subfolder || '', type: 'output' });
    const r = await fetch(`${COMFY}/view?${q}`);
    if (!r.ok) continue;
    const local = path.join(dir, f.filename);
    writeFileSync(local, Buffer.from(await r.arrayBuffer()));
    files.push(local);
  }
  return files;
}

export function outputsWithPrefix(prefix) {
  if (!existsSync(OUTPUT_DIR)) return [];
  return readdirSync(OUTPUT_DIR).filter((f) => f.startsWith(prefix)).map((f) => path.join(OUTPUT_DIR, f));
}

/** Width, height, frame rate, duration and audio of a clip, from ffprobe. */
export function probe(file) {
  return new Promise((resolve, reject) => {
    execFile('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate:format=duration', '-of', 'json', file], (e, out) => {
      if (e) return reject(e);
      const j = JSON.parse(out);
      const v = j.streams.find((s) => s.codec_type === 'video');
      const [n, d] = String(v.r_frame_rate).split('/').map(Number);
      resolve({ width: v.width, height: v.height, fps: d ? n / d : n, seconds: Number(j.format.duration), audio: j.streams.some((s) => s.codec_type === 'audio') });
    });
  });
}

/** A size near `megapixels` with the clip's shape, both sides multiples of 32. */
export function sizeFor(width, height, megapixels) {
  const scale = Math.sqrt((megapixels * 1e6) / (width * height));
  const r = (x) => Math.max(256, Math.round((x * scale) / 32) * 32);
  return { width: r(width), height: r(height) };
}
