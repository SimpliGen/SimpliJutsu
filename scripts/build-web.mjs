// Builds web/, the page ComfyUI serves at /simplijutsu: src/comfy/main.jsx bundled into
// web/main.js and web/style.css, src/comfy/index.html copied beside them, and
// web/build-info.json with the hash of the sources it was built from. web/ is committed
// (a ComfyUI custom node is installed from git, with no build step), and
// tests/web.test.mjs checks that hash against the sources as they are.
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from './build-zip.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const full = join(dir, name);
  return statSync(full).isDirectory() ? walk(full) : [full];
});

const inFolder = (base, folder, ext) => readdirSync(join(base, folder))
  .filter((name) => name.endsWith(ext))
  .map((name) => `${folder}/${name}`);

/** What the page is built from, as sorted paths from the repo root (tests and fixtures left out). */
export function sourceFiles(base = root) {
  const src = walk(join(base, 'src'))
    .map((file) => relative(base, file).split(sep).join('/'))
    .filter((file) => !/\.test\.mjs$/.test(file) && !/\.fixture\./.test(file));
  return [
    ...src,
    ...inFolder(base, 'locales', '.json'),
    ...inFolder(base, 'packs', '.json'),
    ...inFolder(base, 'workflows', '.json'),
    ...inFolder(base, 'guides', '.md'),
    'package-lock.json',
  ].sort();
}

/** sha256 over each source's path and content; CRLF is read as LF, so a Windows checkout hashes the same. */
export function sourcesHash(base = root) {
  const hash = createHash('sha256');
  for (const file of sourceFiles(base)) {
    hash.update(`${file}\0`);
    hash.update(readFileSync(join(base, file), 'utf8').replace(/\r\n/g, '\n'));
    hash.update('\0');
  }
  return hash.digest('hex');
}

export async function buildWeb(base = root) {
  const outdir = join(base, 'web');
  mkdirSync(outdir, { recursive: true });
  await bundle({ entry: join(base, 'src/comfy/main.jsx'), outdir });
  copyFileSync(join(base, 'src/comfy/index.html'), join(outdir, 'index.html'));
  writeFileSync(join(outdir, 'build-info.json'), `${JSON.stringify({ sourcesHash: sourcesHash(base) }, null, 2)}\n`);
  return outdir;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(`wrote ${await buildWeb()}`);
}
