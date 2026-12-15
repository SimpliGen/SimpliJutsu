// Which candidate runs which case, and filling a candidate's API workflow with a case's values.
import path from 'node:path';

/**
 * One run per case and candidate whose modes include the case's mode, skipping outputs that already exist.
 * @returns {{case: string, candidate: string, out: string}[]}
 */
export function planRuns(cases, candidates, { outRoot, only, exists = () => false } = {}) {
  const runs = [];
  for (const c of cases) {
    if (only && !c.id.startsWith(only)) continue;
    for (const cand of candidates) {
      if (!cand.modes.includes(c.mode)) continue;
      if (cand.cases && !cand.cases.includes(c.id)) continue;
      if (c.skip && c.skip.includes(cand.id)) continue;
      const out = path.join(outRoot, cand.id, `${c.id}.mp4`);
      if (exists(out)) continue;
      runs.push({ case: c.id, candidate: cand.id, out });
    }
  }
  return runs;
}

const WHOLE = /^\{\{(\w+)\}\}$/;
const ANY = /\{\{(\w+)\}\}/g;

/**
 * Every `{{name}}` in the workflow's string values replaced by `values[name]`. A string that is only a placeholder
 * takes the value as it is (a number stays a number); a placeholder with no value throws, naming it.
 */
export function substitute(workflow, values) {
  const take = (name) => {
    if (!(name in values) || values[name] === undefined) throw new Error(`missing value for {{${name}}}`);
    return values[name];
  };
  const walk = (v) => {
    if (typeof v === 'string') {
      const whole = WHOLE.exec(v);
      if (whole) return take(whole[1]);
      return v.replace(ANY, (_, name) => String(take(name)));
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(workflow);
}
