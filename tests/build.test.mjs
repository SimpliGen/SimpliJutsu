import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FILES, buildZip } from '../scripts/build-zip.mjs';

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
  assert.equal(m.id, 'simjutsu');
  assert.equal(m.name, 'SimJutsu');
  assert.equal(m.version, '0.1.0');
  assert.equal(m.author, 'SimpliGen');
  assert.equal(m.toolkit, '^1.0.0');
  assert.equal(m.entry, 'index.html');
  assert.deepEqual(m.permissions, ['files', 'gallery', 'presets', 'run', 'media', 'characters']);
  assert.deepEqual(m.sendTo, [{ accepts: 'video', label: 'Open in SimJutsu' }]);
  assert.deepEqual(m.packs, ['packs/simjutsu-pack.json']);
  assert.equal(m.homepage, 'https://github.com/SimpliGen/SimJutsu');
});
