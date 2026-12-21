// The repository's own pages: what a visitor reads on GitHub before installing anything.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => readFileSync(`${root}${file}`, 'utf8');

export const DOC_FILES = ['CONTRIBUTING.md', 'SECURITY.md', '.github/ISSUE_TEMPLATE/bug.yml', '.github/ISSUE_TEMPLATE/idea.yml'];
const DESCRIPTION = 'Swap people, things and motion in your videos. Open source, runs locally inside ComfyUI.';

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

test('security policy points at private reporting', () => {
  assert.match(read('SECURITY.md'), /https:\/\/github\.com\/SimpliGen\/SimpliJutsu\/security\/advisories\/new/);
});
