import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const EDITOR_DIR = dirname(fileURLToPath(import.meta.url));
const PACKAGES = ['react', 'react-dom', 'lucide-react'];

/** Every module specifier a source text imports: static, dynamic, re-export, bare CSS. */
export function importSpecifiers(source) {
  const found = [];
  const patterns = [
    /\bimport\s+(?:[^'"()]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bexport\s+[^'"()]*?\s+from\s+['"]([^'"]+)['"]/g,
  ];
  for (const re of patterns) for (const m of source.matchAll(re)) found.push(m[1]);
  return [...new Set(found)];
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const insideEditor = (file, spec) => {
  const target = resolve(dirname(file), spec);
  return target === EDITOR_DIR || target.startsWith(EDITOR_DIR + sep);
};

function isAllowed(file, spec) {
  if (spec.startsWith('.')) return insideEditor(file, spec);
  if (spec.startsWith('node:')) return file.endsWith('.test.mjs');
  return PACKAGES.includes(spec.split('/')[0]);
}

test('the specifier scanner finds every import form', () => {
  // Built from pieces so this file does not trip the scanner it tests.
  const imp = 'imp' + 'ort';
  const exp = 'exp' + 'ort';
  const sample = [
    `${imp} { useAppStore } from '@/stores/appStore';`,
    `${imp} './editor.css';`,
    `const m = await ${imp}('../../x.js');`,
    `${exp} { a } from '@/lib/a';`,
    `${exp} * from './b.mjs';`,
  ].join('\n');
  assert.deepEqual(importSpecifiers(sample), ['@/stores/appStore', './editor.css', '../../x.js', '@/lib/a', './b.mjs']);
});

test('the editor imports nothing from SimpliGen', () => {
  const bad = [];
  for (const file of walk(EDITOR_DIR).filter((f) => /\.(m?js|jsx)$/.test(f))) {
    for (const spec of importSpecifiers(readFileSync(file, 'utf8'))) {
      if (!isAllowed(file, spec)) bad.push(`${relative(EDITOR_DIR, file)}: ${spec}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('the rule rejects what it should', () => {
  const f = join(EDITOR_DIR, 'views', 'a.jsx');
  assert.equal(isAllowed(f, '@/stores/appStore'), false);
  assert.equal(isAllowed(f, '../../other/x.js'), false);
  assert.equal(isAllowed(f, 'node:fs'), false);
  assert.equal(isAllowed(join(EDITOR_DIR, 'a.test.mjs'), 'node:test'), true);
  assert.equal(isAllowed(f, './editor.css'), true);
  assert.equal(isAllowed(f, 'lucide-react'), true);
});
