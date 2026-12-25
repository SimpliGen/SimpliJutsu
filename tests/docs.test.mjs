// The repository's own pages: what a visitor reads on GitHub before installing anything.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MIN_COMFYUI } from '../src/shared/versions.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => readFileSync(`${root}${file}`, 'utf8');

export const DOC_FILES = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', '.github/ISSUE_TEMPLATE/bug.yml', '.github/ISSUE_TEMPLATE/idea.yml'];
const DESCRIPTION = 'Swap people and things, restyle a clip, or bring a picture to life. Open source, runs locally inside ComfyUI.';

test('no doc uses em dashes, en dashes or double-dash asides', () => {
  for (const file of DOC_FILES) {
    const text = read(file);
    assert.doesNotMatch(text, /\u2014/, `${file} has an em dash`);
    assert.doesNotMatch(text, /\u2013/, `${file} has an en dash`);
    assert.doesNotMatch(text, / -- /, `${file} has a double-dash aside`);
  }
});

test('descriptions say standalone first', () => {
  assert.equal(JSON.parse(read('package.json')).description, DESCRIPTION);
  const line = read('pyproject.toml').split(/\r?\n/).find((l) => l.startsWith('description'));
  assert.equal(line, `description = "${DESCRIPTION}"`);
});

// The README: what a visitor on GitHub sees first.
const readme = () => read('README.md');
const tracked = () => new Set(execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean));
const MB = 1024 * 1024;

test('every local link in the README names a tracked file with exact case', () => {
  const text = readme();
  const targets = [
    ...[...text.matchAll(/\ssrc="([^"]+)"/g)].map((m) => m[1]),
    ...[...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]),
    ...[...text.matchAll(/\shref="([^"]+)"/g)].map((m) => m[1]),
  ].filter((t) => !/^(https?:|#|mailto:)/.test(t));
  assert.ok(targets.length >= 6, 'the logo, four loops and the screenshot at least');
  const files = tracked();
  for (const t of targets) assert.ok(files.has(t.replace(/^\.\//, '')), `${t} is not a tracked file (letter case counts on GitHub)`);
});

test('readme shows the logo tile, not the bare icon', () => {
  assert.match(readme(), /docs\/media\/logo\.png/);
  assert.doesNotMatch(readme(), /icon\.png/);
});

test('the README shows all four cards, People first', () => {
  const text = readme();
  const at = (s) => text.indexOf(s);
  for (const gif of ['people', 'things', 'restyle', 'motion']) assert.ok(at(`docs/media/${gif}.gif`) > 0, gif);
  assert.ok(at('docs/media/people.gif') < at('docs/media/things.gif'), 'People is the hero');
  assert.ok(at('docs/media/motion.gif') < at('## Install'), 'every loop shows before the install');
  assert.match(text, /docs\/media\/studio\.png/);
  assert.match(text, /Both people here are AI-made/);
  assert.doesNotMatch(text, /user-attachments\/assets|<!-- launch:/, 'the GIFs carry the page: no video, no placeholder for one');
  for (const card of ['Swap a Person', 'Swap a Thing', 'Restyle a Clip', 'Motion Transfer']) assert.match(text, new RegExp(card), card);
  assert.doesNotMatch(text, /three (modes|cards)/i);
});

test('media stays within budget', () => {
  const dir = `${root}docs/media`;
  let total = 0;
  for (const name of readdirSync(dir)) {
    const { size } = statSync(`${dir}/${name}`);
    assert.ok(size <= 6 * MB, `${name} is ${(size / MB).toFixed(1)} MB`);
    total += size;
  }
  assert.ok(total <= 20 * MB, `docs/media is ${(total / MB).toFixed(1)} MB`);
});

test('the ComfyUI badge matches MIN_COMFYUI', () => {
  const [major, minor] = MIN_COMFYUI.split('.');
  const text = readme();
  assert.ok(text.includes(`ComfyUI-v${major}.${minor}%2B`), 'the badge image');
  assert.ok(text.includes(`alt="ComfyUI v${major}.${minor}+"`), 'the badge text');
});

test('the sections come in order', () => {
  const text = readme();
  const order = ['## Install', '## What you need', '## How it works', '## Inside SimpliGen', '## Only swap people who agreed', '## FAQ'];
  const at = order.map((h) => text.search(new RegExp(`^${h}\\s*$`, 'm')));
  for (const [i, h] of order.entries()) assert.ok(at[i] >= 0, `${h} is missing`);
  assert.deepEqual([...at].sort((a, b) => a - b), at);
});

test('the README keeps the details it had', () => {
  const text = readme();
  for (const s of ['--max-upload-size', 'output/simplijutsu/', 'input/simplijutsu/', 'X-SimpliJutsu', 'git clone https://github.com/SimpliGen/SimpliJutsu']) assert.ok(text.includes(s), s);
  const plugins = text.indexOf('Settings, Plugins');
  assert.ok(plugins > 0 && text.indexOf('https://github.com/SimpliGen/SimpliJutsu', plugins) > plugins, 'the repository link after Settings, Plugins');
});

test('the README names the node packs and the model licences', () => {
  const text = readme();
  assert.match(text, /ComfyUI-KJNodes/);
  assert.match(text, /rgthree-comfy/);
  assert.match(text, /Alissonerdx/);
  assert.match(text, /BFS Motion Transfer Community License 1\.0/);
  assert.match(text, /MiniMax H3 Community License/);
  assert.match(text, /Apache License 2\.0/);
});

test('security policy points at private reporting', () => {
  assert.match(read('SECURITY.md'), /https:\/\/github\.com\/SimpliGen\/SimpliJutsu\/security\/advisories\/new/);
});

test('SimpliGen\'s plugin list shows the four-card line', () => {
  const manifest = JSON.parse(read('simpligen-plugin.json'));
  assert.ok(manifest.description.startsWith('Swap people and things, restyle a clip, or bring a picture to life.'));
});

test('the README does not promise a long Motion Transfer runs as one pass without the guide node', () => {
  const line = read('README.md').split('\n').find((l) => l.includes('MiniMax H3 guide node'));
  assert.match(line, /Motion Transfer needs it/);
});
