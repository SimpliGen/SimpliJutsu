// Blind pages from the runs' outputs: each case is a group of clips, with the source clip and the references shown
// above it. Every clip of a group is cut to the group's shortest length, so a player's time names no model.
//   node pages.mjs [--round r1]                      one page per mode: every candidate of that round
//   node pages.mjs --compare r1/h3-swap,r2/h3-swap-full --mode people --name r2-people-h3
//                                                    one page comparing named round/candidate outputs
// Writes M:/simplijutsu-test/pages/<name>.html and <name>.mapping.json (labels <round>/<candidate>/<case>.mp4).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/comfy.mjs';

const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const read = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
const cases = read('./cases.json');
const inputs = (p) => path.join(ROOT, 'inputs', p);
const pages = path.join(ROOT, 'pages');
mkdirSync(pages, { recursive: true });
const PY = 'M:/SimpliGen/engine/python/python.exe';
const SCRIPT = path.resolve(new URL('../../Engine/reference/scripts/ab_page.py', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
const duration = (f) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString().trim());
const TITLES = { people: 'Swap a person', things: 'Swap a thing', motion: 'Motion transfer' };

/** One page: `sources` are {round, candidate}; a case joins when at least two of them have its clip. */
function buildPage(name, title, mode, sources) {
  const groups = [];
  const context = {};
  for (const c of cases.filter((x) => x.mode === mode)) {
    const made = sources
      .map((s) => ({ ...s, file: path.join(ROOT, 'out', s.round, s.candidate, `${c.id}.mp4`) }))
      .filter((s) => existsSync(s.file));
    if (made.length < 2) continue;
    const seconds = Math.min(...made.map((s) => duration(s.file)));
    const clips = made.map((s) => {
      const cut = path.join(pages, 'clips', `${seconds.toFixed(2)}s`, s.round, s.candidate, `${c.id}.mp4`);
      if (!existsSync(cut)) {
        mkdirSync(path.dirname(cut), { recursive: true });
        execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', s.file, '-t', seconds.toFixed(3), '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', '-an', cut]);
      }
      return cut;
    });
    groups.push(['--group', c.id, ...clips]);
    const refs = [{ kind: 'video', file: inputs(c.clip), label: 'Source clip' }];
    c.references.forEach((r, i) => refs.push({ kind: 'image', file: inputs(r), label: `Picture ${i + 1}` }));
    context[c.id] = { prompt: c.who ? `Who to replace: ${c.who}` : c.prompt, references: refs };
  }
  if (!groups.length) return;
  const ctxFile = path.join(pages, `${name}.context.json`);
  writeFileSync(ctxFile, JSON.stringify(context, null, 1));
  const out = path.join(pages, `${name}.html`);
  execFileSync(PY, [SCRIPT, '--out', out, '--seed', String(name.length * 7919), '--title', title, '--context', ctxFile, ...groups.flat()], { stdio: 'inherit' });
}

const compare = arg('compare', null);
if (compare) {
  const mode = arg('mode');
  const sources = compare.split(',').map((s) => {
    const [round, candidate] = s.split('/');
    return { round, candidate };
  });
  buildPage(arg('name'), `${TITLES[mode]}: ${arg('title', 'fast or full settings')}`, mode, sources);
} else {
  const round = arg('round', 'r1');
  const candidates = read('./candidates.json');
  for (const mode of ['people', 'things', 'motion']) {
    buildPage(`${round}-${mode}`, `${TITLES[mode]} (${round})`, mode, candidates.map((c) => ({ round, candidate: c.id })));
  }
}
