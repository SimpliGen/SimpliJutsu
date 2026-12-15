// The studio this plugin grew out of must not be named anywhere in the repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const BANNED = new RegExp(['gen' + 'jutsu', 'higgs' + 'field'].join('|'), 'i'); // built from pieces so this file does not trip itself

test('no tracked file names the old studio', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const offenders = [];
  for (const file of files) {
    if (BANNED.test(file)) offenders.push(`${file} (path)`);
    if (file.endsWith('.png')) continue;
    let text;
    try { text = readFileSync(`${root}${file}`, 'utf8'); } catch { continue; }
    if (BANNED.test(text)) offenders.push(`${file} (content)`);
  }
  assert.deepEqual(offenders, [], `offenders: ${offenders.join(', ')}`);
});

const EARLIER = new RegExp(['sim', 'jutsu'].join(''), 'i'); // built from pieces so this file does not trip itself

test('no tracked file uses the earlier plugin name', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const offenders = [];
  for (const file of files) {
    if (EARLIER.test(file)) offenders.push(`${file} (path)`);
    if (file.endsWith('.png')) continue;
    let text;
    try { text = readFileSync(`${root}${file}`, 'utf8'); } catch { continue; }
    if (EARLIER.test(text)) offenders.push(`${file} (content)`);
  }
  assert.deepEqual(offenders, [], `offenders: ${offenders.join(', ')}`);
});
