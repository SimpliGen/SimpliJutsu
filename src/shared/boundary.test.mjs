import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// The folders a host-neutral module may not reach into. src/shared serves both hosts
// (SimpliGen and a standalone ComfyUI), so it knows neither; src/comfy is the standalone
// side and knows neither the toolkit nor the SimpliGen adapter.
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The module specifiers a source names: static import and export-from, and dynamic
 * import(), in single or double quotes.
 * @param {string} text
 */
export function specifiersOf(text) {
  const found = [];
  const patterns = [
    /\b(?:import|export)\s[^'"`;]*?\bfrom\s*(['"])([^'"]+)\1/g,
    /\bimport\s*(['"])([^'"]+)\1/g,
    /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
  ];
  for (const re of patterns) for (const m of text.matchAll(re)) found.push(m[2]);
  return found;
}

/** Whether a specifier reaches the toolkit or one of the named folders, at any depth. */
export const reaches = (specifier, folders) => specifier.includes('@simpligen/plugin-toolkit')
  || folders.some((folder) => specifier.split('/').includes(folder));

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

const offenders = (dir, folders) => sourcesIn(dir)
  .filter((file) => specifiersOf(readFileSync(file, 'utf8')).some((s) => reaches(s, folders)))
  .map((file) => file.slice(SRC.length + 1));

test('the matcher catches single and double quoted, static and dynamic specifiers at any depth', () => {
  const folders = ['host', 'comfy'];
  assert.ok(specifiersOf('import { a } from "../../host/x.mjs";').some((s) => reaches(s, folders)));
  assert.ok(specifiersOf("export { a } from '../comfy/y.mjs';").some((s) => reaches(s, folders)));
  assert.ok(specifiersOf('const m = await import("../../../host/z.mjs");').some((s) => reaches(s, folders)));
  assert.ok(specifiersOf('import "@simpligen/plugin-toolkit";').some((s) => reaches(s, folders)));
  assert.ok(!specifiersOf("import { a } from './hostile.mjs';").some((s) => reaches(s, folders)));
});

test('src/shared imports neither the toolkit, src/host nor src/comfy', () => {
  assert.ok(sourcesIn(join(SRC, 'shared')).length > 0, 'src/shared holds modules');
  assert.deepEqual(offenders(join(SRC, 'shared'), ['host', 'comfy']), []);
});

test('src/comfy imports neither the toolkit nor src/host', () => {
  assert.ok(sourcesIn(join(SRC, 'comfy')).length > 0, 'src/comfy holds modules');
  assert.deepEqual(offenders(join(SRC, 'comfy'), ['host']), []);
});
