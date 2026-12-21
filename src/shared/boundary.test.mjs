import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// The folders a host-neutral module may not reach into. src/shared serves both hosts
// (SimpliGen and a standalone ComfyUI), so it knows neither; src/comfy is the standalone
// side and knows neither the toolkit nor the SimpliGen adapter.
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

const sourcesIn = (dir) => {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourcesIn(path));
    else if (/\.(mjs|jsx)$/.test(entry.name) && !/\.test\.mjs$/.test(entry.name)) out.push(path);
  }
  return out;
};

const offenders = (dir, needles) => sourcesIn(dir)
  .filter((file) => {
    const text = readFileSync(file, 'utf8');
    return needles.some((needle) => text.includes(needle));
  })
  .map((file) => file.slice(SRC.length + 1));

test('src/shared imports neither the toolkit, src/host nor src/comfy', () => {
  const files = sourcesIn(join(SRC, 'shared'));
  assert.ok(files.length > 0, 'src/shared holds modules');
  assert.deepEqual(offenders(join(SRC, 'shared'), [
    '@simpligen/plugin-toolkit', "'../host/", "'../../host/", "'../comfy/", "'../../comfy/",
  ]), []);
});

test('src/comfy imports neither the toolkit nor src/host', () => {
  assert.deepEqual(offenders(join(SRC, 'comfy'), ['@simpligen/plugin-toolkit', '/host/']), []);
});
