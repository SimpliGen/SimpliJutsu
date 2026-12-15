// Raynold's picks from a blind group page, turned into wins per candidate and mode, with times and memory.

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The candidate a mapping label names: everything before the case's file (`<candidate>/<case>.mp4`, or
 * `<round>/<candidate>/<case>.mp4` on a page comparing rounds). */
export const candidateOf = (label) => label.split('/').slice(0, -1).join('/');

/**
 * @param {Record<string, string>} picks   {group: letter | 'same'} as the page copies them
 * @param {Record<string, Record<string, string>>} mapping  {group: {letter: label}}
 * @param {{case: string, candidate: string, ok: boolean, seconds: number, peakVramMiB: number}[]} runs
 * @param {{id: string, mode: string}[]} cases
 */
export function tally(picks, mapping, runs, cases) {
  const modeOf = Object.fromEntries(cases.map((c) => [c.id, c.mode]));
  const rows = new Map();
  const row = (mode, candidate) => {
    const k = `${mode}\u0000${candidate}`;
    if (!rows.has(k)) rows.set(k, { mode, candidate, wins: 0, same: 0, groups: 0, failed: 0, times: [], vram: 0 });
    return rows.get(k);
  };
  for (const r of runs) {
    const mode = modeOf[r.case];
    if (!mode) continue;
    const x = row(mode, r.candidate);
    if (r.ok) {
      x.times.push(r.seconds);
      x.vram = Math.max(x.vram, r.peakVramMiB || 0);
    } else x.failed += 1;
  }
  for (const [group, letters] of Object.entries(mapping)) {
    const mode = modeOf[group];
    const pick = picks[group];
    if (!mode || !pick) continue;
    for (const [letter, label] of Object.entries(letters)) {
      const x = row(mode, candidateOf(label));
      x.groups += 1;
      if (pick === 'same') x.same += 1;
      else if (pick === letter) x.wins += 1;
    }
  }
  return [...rows.values()]
    .map(({ times, vram, ...x }) => ({ ...x, medianSeconds: median(times), peakVramMiB: vram }))
    .sort((a, b) => a.mode.localeCompare(b.mode) || b.wins - a.wins || a.candidate.localeCompare(b.candidate));
}

/** One table per mode. */
export function toMarkdown(rows) {
  const modes = [...new Set(rows.map((r) => r.mode))];
  return modes
    .map((mode) => {
      const lines = rows.filter((r) => r.mode === mode).map((r) =>
        `| ${r.candidate} | ${r.wins} | ${r.same} | ${r.groups} | ${r.medianSeconds == null ? 'none' : `${Math.round(r.medianSeconds)} s`} | ${(r.peakVramMiB / 1024).toFixed(1)} GB | ${r.failed} |`);
      return [`### ${mode}`, '', '| Candidate | Best | About the same | Groups judged | Median time | Peak VRAM | Failed runs |', '|---|---|---|---|---|---|---|', ...lines].join('\n');
    })
    .join('\n\n');
}
