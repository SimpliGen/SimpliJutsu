// The page ComfyUI serves is the committed web/ folder: it must be built from the sources
// as they are, and its index.html must load only files (no inline script or handler).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourcesHash } from '../scripts/build-web.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const web = (name) => join(root, 'web', name);

test('web/ is built from the sources as they are', () => {
  assert.ok(existsSync(web('build-info.json')), 'web/build-info.json is missing: run `npm run build` and commit web/');
  const info = JSON.parse(readFileSync(web('build-info.json'), 'utf8'));
  assert.equal(info.sourcesHash, sourcesHash(root), 'web/ is older than the sources: run `npm run build` and commit web/');
  for (const name of ['index.html', 'main.js', 'style.css']) assert.ok(existsSync(web(name)), `web/${name}`);
});

test('web/index.html is the source copy', () => {
  const lf = (name) => readFileSync(name, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(lf(web('index.html')), lf(join(root, 'src/comfy/index.html')));
});

test('web/index.html has no inline script or handler, and loads its files from /simplijutsu/', () => {
  const html = readFileSync(web('index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length > 0);
  for (const [, attrs, body] of scripts) {
    assert.match(attrs, /\bsrc="\/simplijutsu\/main\.js"/);
    assert.equal(body.trim(), '', 'no inline script');
  }
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'no inline handler');
  assert.doesNotMatch(html, /javascript:/i);
  // The page is served at /simplijutsu (no trailing slash): a relative URL would resolve to ComfyUI's root.
  assert.match(html, /<link rel="stylesheet" href="\/simplijutsu\/style\.css">/);
});

test('the sources hash reads CRLF as LF and leaves tests out', async () => {
  const { sourceFiles } = await import('../scripts/build-web.mjs');
  const files = sourceFiles(root);
  assert.ok(files.includes('src/comfy/main.jsx'));
  assert.ok(files.includes('locales/en.json'));
  assert.ok(files.includes('guides/restyle.md'));
  assert.ok(files.includes('guides/motion.md'));
  assert.ok(files.includes('package-lock.json'));
  assert.ok(!files.some((f) => f.endsWith('.test.mjs') || f.includes('.fixture.')));
  assert.deepEqual(files, [...files].sort());
});
