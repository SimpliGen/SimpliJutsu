// Loads a .jsx module in a node test: esbuild compiles it (and the files it imports from
// this repo) to one ESM file under node_modules/.cache, keeping every package import
// external, so the test and the module share the same React from node_modules.
// CSS imports become nothing; .md imports become their text, as in the real build.
import { build } from 'esbuild';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const cache = join(root, 'node_modules', '.cache', 'simplijutsu-tests');
let n = 0;

/** @param {string} file  the module's path from the repo root, e.g. 'src/host/slots.jsx' */
export async function importJsx(file) {
  const out = await build({
    entryPoints: [join(root, file)],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    packages: 'external',
    jsx: 'automatic',
    loader: { '.css': 'empty', '.md': 'text' },
    logLevel: 'silent',
  });
  mkdirSync(cache, { recursive: true });
  const target = join(cache, `${file.replace(/[\\/.]/g, '_')}-${process.pid}-${(n += 1)}.mjs`);
  writeFileSync(target, out.outputFiles[0].text);
  try {
    return await import(pathToFileURL(target).href);
  } finally {
    rmSync(target, { force: true });
  }
}
