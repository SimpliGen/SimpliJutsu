import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILES, buildZip, bundle } from '../scripts/build-zip.mjs';
import { MIN_COMFYUI } from '../src/shared/versions.mjs';

const here = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));

/** Entry names from the zip's central directory. */
function entryNames(zip) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(end + 10);
  let pos = zip.readUInt32LE(end + 16);
  const names = [];
  for (let i = 0; i < count; i++) {
    const nameLen = zip.readUInt16LE(pos + 28);
    const extraLen = zip.readUInt16LE(pos + 30);
    const commentLen = zip.readUInt16LE(pos + 32);
    names.push(zip.toString('utf8', pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

test('the zip carries the manifest at the root and every listed file', async () => {
  const out = await buildZip();
  assert.deepEqual(entryNames(readFileSync(out)), FILES);
  assert.equal(FILES[0], 'simpligen-plugin.json');
});

test('the manifest is what SimpliGen expects', () => {
  const m = JSON.parse(readFileSync(here('simpligen-plugin.json'), 'utf8'));
  assert.equal(m.id, 'simplijutsu');
  assert.equal(m.name, 'SimpliJutsu');
  assert.equal(m.version, JSON.parse(readFileSync(here('package.json'), 'utf8')).version);
  assert.equal(m.author, 'SimpliGen');
  assert.equal(m.toolkit, '^1.0.0');
  assert.equal(m.entry, 'index.html');
  assert.deepEqual(m.permissions, ['files', 'gallery', 'presets', 'run', 'media', 'characters']);
  assert.deepEqual(m.sendTo, [{ accepts: 'video', label: 'Open in SimpliJutsu' }]);
  assert.deepEqual(m.packs, ['packs/simplijutsu-pack.json']);
  assert.equal(m.homepage, 'https://github.com/SimpliGen/SimpliJutsu');
});

const tempDirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'simplijutsu-')); tempDirs.push(d); return d; };
after(() => { for (const d of tempDirs) rmSync(d, { recursive: true, force: true }); });

const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

test('imported CSS lands as style.css and no main.css is left', async () => {
  const outdir = tempDir();
  await bundle({ entry: fixture('with-css.js'), outdir });
  assert.match(readFileSync(join(outdir, 'style.css'), 'utf8'), /color:\s*red/);
  assert.equal(existsSync(join(outdir, 'main.css')), false);
  assert.equal(existsSync(join(outdir, 'main.js')), true);
});

test('a build with no CSS overwrites a stale style.css with an empty one', async () => {
  const outdir = tempDir();
  writeFileSync(join(outdir, 'style.css'), 'stale { }');
  await bundle({ entry: fixture('no-css.js'), outdir });
  assert.equal(readFileSync(join(outdir, 'style.css'), 'utf8'), '');
});

test('a CSS-free rebuild into the same folder drops the earlier stylesheet', async () => {
  const outdir = tempDir();
  await bundle({ entry: fixture('with-css.js'), outdir });
  await bundle({ entry: fixture('no-css.js'), outdir });
  assert.equal(readFileSync(join(outdir, 'style.css'), 'utf8'), '');
  assert.equal(existsSync(join(outdir, 'main.css')), false);
});

// SimpliGen reads every path a pack names (workflow, extendChunk.template) from the plugin's root folder,
// not from the pack's own folder (App installer: pluginPacks.check resolves refs inside the plugin dir).
test('every workflow a pack names is a file at that path from the plugin root, and ships in the zip', () => {
  const manifest = JSON.parse(readFileSync(here('simpligen-plugin.json'), 'utf8'));
  const refs = [];
  for (const rel of manifest.packs) {
    const pack = JSON.parse(readFileSync(here(rel), 'utf8'));
    for (const preset of pack.presets) {
      for (const config of [preset.image, preset.video].filter(Boolean)) {
        if (config.workflow) refs.push(config.workflow);
        if (config.extendChunk?.template) refs.push(config.extendChunk.template);
      }
    }
  }
  assert.ok(refs.length > 0);
  for (const ref of refs) {
    assert.ok(existsSync(here(ref)), `${ref} is not a file from the plugin root`);
    assert.ok(FILES.includes(ref), `${ref} is not in the zip`);
  }
});

test('pyproject.toml carries the same version as package.json', () => {
  const pkg = JSON.parse(readFileSync(here('package.json'), 'utf8'));
  const toml = readFileSync(here('pyproject.toml'), 'utf8');
  assert.equal(/^version = "([^"]+)"/m.exec(toml)?.[1], pkg.version);
});

test('pyproject.toml asks for the same ComfyUI the page checks for (MIN_COMFYUI)', () => {
  const toml = readFileSync(here('pyproject.toml'), 'utf8');
  assert.equal(/^requires-comfyui = "([^"]+)"/m.exec(toml)?.[1], `>=${MIN_COMFYUI}`);
});
