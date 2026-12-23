// The page entry: the guides reach the real bundle, and only the host touches the toolkit.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '../scripts/build-zip.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const full = join(dir, name);
  return statSync(full).isDirectory() ? walk(full) : [full];
});

test('the real bundle carries both prompting guides as text', async () => {
  const outdir = mkdtempSync(join(tmpdir(), 'simplijutsu-page-'));
  dirs.push(outdir);
  await bundle({ entry: join(root, 'src/main.jsx'), outdir });
  const js = readFileSync(join(outdir, 'main.js'), 'utf8');
  assert.ok(js.includes('# Swap a thing prompting guide'), 'things guide');
  assert.ok(js.includes('# Restyle a clip prompting guide'), 'restyle guide');
  assert.ok(js.includes('# Motion transfer prompting guide'), 'motion guide');
  assert.ok(js.includes('simpligen-install-button'), 'install button');
});

test('the ComfyUI bundle carries both prompting guides and nothing of the SimpliGen toolkit', async () => {
  const outdir = mkdtempSync(join(tmpdir(), 'simplijutsu-comfy-page-'));
  dirs.push(outdir);
  await bundle({ entry: join(root, 'src/comfy/main.jsx'), outdir });
  const js = readFileSync(join(outdir, 'main.js'), 'utf8');
  assert.ok(js.includes('# Swap a thing prompting guide'), 'things guide');
  assert.ok(js.includes('# Restyle a clip prompting guide'), 'restyle guide');
  assert.ok(js.includes('# Motion transfer prompting guide'), 'motion guide');
  assert.ok(!js.includes('simpligen-install-button'), 'no install button');
});

test('the ComfyUI entry passes the guides to the ComfyUI start', () => {
  const main = readFileSync(join(root, 'src/comfy/main.jsx'), 'utf8');
  assert.match(main, /import \{ GUIDES \} from '\.\.\/copy\/guides\.mjs'/);
  assert.match(main, /guides: GUIDES/);
});

test('the entry passes the guides to the host start', () => {
  const main = readFileSync(join(root, 'src/main.jsx'), 'utf8');
  assert.match(main, /import \{ GUIDES \} from '\.\/copy\/guides\.mjs'/);
  assert.match(main, /guides: GUIDES/);
});

test('only src/host imports the toolkit', () => {
  const offenders = walk(join(root, 'src'))
    .filter((file) => /\.(mjs|js|jsx)$/.test(file) && !file.endsWith('.test.mjs'))
    .filter((file) => readFileSync(file, 'utf8').includes('@simpligen/plugin-toolkit'))
    .map((file) => relative(root, file).split(sep).join('/'))
    .filter((file) => !file.startsWith('src/host/'));
  assert.deepEqual(offenders, []);
});
