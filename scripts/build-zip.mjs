// Bundles src/main.jsx into main.js (and its CSS into style.css), then writes dist/simpligen-plugin.zip with the manifest at the root.
// The zip is what a GitHub release carries as the asset named simpligen-plugin.zip.
import { build } from 'esbuild';
import { deflateRawSync, crc32 } from 'node:zlib';
import { existsSync, mkdirSync, renameSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// The files the plugin ships, as zip entry names. Every path a pack names is read from the plugin root, so workflows sit in workflows/ there.
export const FILES = [
  'simpligen-plugin.json', 'index.html', 'main.js', 'style.css', 'icon.png',
  'packs/simplijutsu-pack.json',
  'workflows/video_simplijutsu_people.json',
  'workflows/video_simplijutsu_things.json',
  'workflows/video_simplijutsu_restyle.json',
  'workflows/video_simplijutsu_motion.json',
];

const DOS_TIME = 0;
const DOS_DATE = (2026 - 1980) * 512 + 1 * 32 + 1;

/** A zip of { name, data } entries, every one deflated. No zip64, no descriptors. */
export function zipEntries(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const packed = deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(0x800, 8);
    head.writeUInt16LE(8, 10);
    head.writeUInt16LE(DOS_TIME, 12);
    head.writeUInt16LE(DOS_DATE, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(packed.length, 20);
    head.writeUInt32LE(data.length, 24);
    head.writeUInt16LE(nameBytes.length, 28);
    head.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    central.push(head, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

/** Bundles entry into outdir/main.js and outdir/style.css. style.css is always rewritten (empty when no CSS is imported). */
export async function bundle({ entry, outdir }) {
  // esbuild never deletes earlier outputs, so clear a stale main.css before deciding from this build.
  rmSync(join(outdir, 'main.css'), { force: true });
  await build({
    entryPoints: { main: entry },
    outdir,
    bundle: true,
    format: 'esm',
    jsx: 'automatic',
    loader: { '.css': 'css', '.md': 'text' },
    target: 'es2022',
    minify: true,
    logLevel: 'warning',
  });
  // esbuild names the CSS after the entry (main.css); the plugin page loads style.css.
  const emitted = join(outdir, 'main.css');
  const css = join(outdir, 'style.css');
  if (existsSync(emitted)) renameSync(emitted, css);
  else writeFileSync(css, '');
}

export async function buildZip() {
  await bundle({ entry: join(root, 'src/main.jsx'), outdir: root });
  const zip = zipEntries(FILES.map((name) => ({ name, data: readFileSync(join(root, name)) })));
  const out = join(root, 'dist', 'simpligen-plugin.zip');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, zip);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(`wrote ${await buildZip()}`);
}
