import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const files = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : [p];
});
const sources = files(src).filter((p) => /\.(css|jsx?|mjs)$/.test(p));
const used = new Set(sources.flatMap((p) => [...readFileSync(p, 'utf8').matchAll(/var\((--sg2-[a-z0-9-]+)/g)].map((m) => m[1])));

// SimpliGen's tokens-v2.css (App 1.99.0): the only --sg2 names that exist.
const SIMPLIGEN = new Set([
  '--sg2-bg-rail', '--sg2-bg-surface', '--sg2-bg-canvas', '--sg2-bg-raised', '--sg2-border', '--sg2-border-subtle',
  '--sg2-border-strong', '--sg2-text-primary', '--sg2-text-secondary', '--sg2-text-muted', '--sg2-text-accent',
  '--sg2-accent', '--sg2-accent-2', '--sg2-accent-gradient', '--sg2-accent-glow', '--sg2-focus-ring', '--sg2-success',
  '--sg2-warning', '--sg2-error', '--sg2-font', '--sg2-text-title', '--sg2-text-section', '--sg2-text-ui',
  '--sg2-text-caption', '--sg2-text-micro', '--sg2-radius', '--sg2-radius-lg',
]);

const defaults = (() => {
  const css = readFileSync(join(src, 'editor', 'tokens.css'), 'utf8');
  return new Map([...css.matchAll(/(--sg2-[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
})();

test('every SimpliGen token the plugin uses is one SimpliGen has', () => {
  assert.ok(used.size > 10);
  for (const name of used) assert.ok(SIMPLIGEN.has(name), `${name} is not a SimpliGen token`);
});

// SimpliGen 1.99.0 hands over colours only; the type scale and a few colours arrive in a later
// App. Until then the page's own defaults stand, and the host's theme overrides them.
test('the page carries a default for every SimpliGen token it uses', () => {
  for (const name of used) assert.ok(defaults.has(name), `${name} has no default in tokens.css`);
  assert.equal(defaults.get('--sg2-text-ui'), '11px');
  assert.equal(defaults.get('--sg2-text-caption'), '9.5px');
});
