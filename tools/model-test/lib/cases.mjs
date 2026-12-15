// The test cases: each a source clip cut and normalised to 24 fps, its references and what to change.
import path from 'node:path';

export const MODES = ['people', 'things', 'motion'];

/**
 * Problems with one case; empty when it is ready to run.
 * @param {{id: string, mode: string, source: {seconds: number}, clip: string, references: string[], who?: string, prompt: string}} c
 * @param {(p: string) => boolean} exists  given paths relative to the inputs folder
 */
export function validateCase(c, exists) {
  const problems = [];
  if (!MODES.includes(c.mode)) problems.push(`${c.id}: unknown mode ${c.mode}`);
  if (!c.source || !(c.source.seconds >= 4 && c.source.seconds <= 30)) problems.push(`${c.id}: a clip is 4 to 30 seconds`);
  if (!exists(c.clip)) problems.push(`${c.id}: clip ${c.clip} is missing`);
  for (const r of c.references || []) if (!exists(r)) problems.push(`${c.id}: reference ${r} is missing`);
  if (!c.references || c.references.length === 0) problems.push(`${c.id}: needs at least one reference`);
  if (c.mode === 'people' && !(c.who && c.who.trim())) problems.push(`${c.id}: a people case says who to replace`);
  if (!(c.prompt && c.prompt.trim())) problems.push(`${c.id}: no prompt`);
  return problems;
}

/** ffmpeg arguments that cut `seconds` from `start` and write 24 fps constant frame rate, sound kept when there is any. */
export function ffmpegArgs(src, dst, start, seconds) {
  return [
    '-y', '-ss', String(start), '-t', String(seconds), '-i', src,
    '-map', '0:v:0', '-map', '0:a?',
    '-vf', 'fps=24', '-fps_mode', 'cfr',
    '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k',
    path.normalize(dst),
  ];
}
