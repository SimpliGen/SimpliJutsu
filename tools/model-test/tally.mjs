// Turns the picks copied from a blind page into tables for the results document.
//   node tally.mjs --round r1 --mode people --picks <picks.json>
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/comfy.mjs';
import { tally, toMarkdown } from './lib/tally.mjs';

const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const round = arg('round', 'r1');
const mode = arg('mode');
const picks = JSON.parse(readFileSync(arg('picks'), 'utf8'));
const mapping = JSON.parse(readFileSync(path.join(ROOT, 'pages', `${round}-${mode}.mapping.json`), 'utf8'));
const runs = readFileSync(path.join(ROOT, `runs-${round}.jsonl`), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));
// The last attempt of each run counts (a rerun after a failure replaces it).
const last = new Map(runs.map((r) => [`${r.candidate}:${r.case}`, r]));
console.log(toMarkdown(tally(picks, mapping, [...last.values()], cases).filter((r) => r.mode === mode)));
