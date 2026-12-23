// Makes the README's media: looping GIFs of the demos, the logo tile and the social preview card.
// Each builder is pure and returns the tool and its arguments, so a loop can be made again the same way.
//   node scripts/media.mjs loop --input a.mp4 --output docs/media/x.gif --start 1 --seconds 3 --width 640
//   node scripts/media.mjs pair --left a.mp4 --right b.mp4 --output docs/media/x.gif --start 0 --seconds 4 --width 960
//   node scripts/media.mjs pair --left clip.mp4 --middle picture.png --right take.mp4 --output docs/media/x.gif --start 0 --seconds 4 --width 960 --height 180
//   node scripts/media.mjs tile --icon icon.png --output docs/media/logo.png
//   node scripts/media.mjs card --tile docs/media/logo.png --frame frame.png --output docs/media/social.png
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const VIOLET = '#7c3aed';
const CYAN = '#0e7490';
const CANVAS = '#0d1117';
const TEXT = '#e6edf3';
const STILL = /\.(png|jpe?g|webp)$/i;

function need(value, name) {
  if (typeof value !== 'string' || value === '') throw new Error(`${name} is required`);
  return value;
}

// One palette per GIF, made from the frames themselves, keeps skin and gradients clean at 256 colours.
const PALETTE = 'split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a';

function source(file, start, seconds) {
  // A still picture is held for the length of the loop; a clip is cut to it.
  return STILL.test(file)
    ? ['-loop', '1', '-t', String(seconds), '-i', file]
    : ['-ss', String(start), '-t', String(seconds), '-i', file];
}

export function loopArgs({ input, output, start, seconds, width, fps = 12 }) {
  need(input, 'input');
  need(output, 'output');
  const filter = `[0:v]fps=${fps},scale=${width}:-2:flags=lanczos,${PALETTE}`;
  return { tool: 'ffmpeg', args: ['-y', ...source(input, start, seconds), '-filter_complex', filter, '-loop', '0', output] };
}

/**
 * Two clips (or a picture and a clip) side by side, with an optional `middle` between them
 * (the picture a Motion Transfer take brings to life). All are scaled to one height so each
 * keeps its own shape: a take often differs a little from its source (960x544 in, 864x480 out).
 * `height` defaults to a 16:9 half of `width`; pass it for clips of another shape.
 */
export function pairArgs({ left, middle, right, output, start, seconds, width, height, fps = 12 }) {
  need(left, 'left');
  need(right, 'right');
  need(output, 'output');
  const files = middle ? [left, middle, right] : [left, right];
  const h = height ?? 2 * Math.round((width / 2) * (9 / 16) / 2);
  const side = (i) => `[${i}:v]fps=${fps},scale=-2:${h}:flags=lanczos,setsar=1[v${i}]`;
  const labels = files.map((_, i) => `[v${i}]`).join('');
  const filter = `${files.map((_, i) => side(i)).join(';')};${labels}hstack=inputs=${files.length},${PALETTE}`;
  return {
    tool: 'ffmpeg',
    args: ['-y', ...files.flatMap((f) => source(f, start, seconds)), '-filter_complex', filter, '-loop', '0', output],
  };
}

/** The white logo on a rounded violet to cyan tile, so it shows on GitHub's light and dark themes. */
export function tileArgs({ icon, output, size = 128 }) {
  need(icon, 'icon');
  need(output, 'output');
  const box = `${size}x${size}`;
  const radius = Math.round(size * 0.22);
  const inner = Math.round(size * 0.7);
  return {
    tool: 'magick',
    args: [
      '-size', box, '-define', 'gradient:direction=SouthEast', `gradient:${VIOLET}-${CYAN}`, '-alpha', 'set',
      '(', '-size', box, 'xc:none', '-fill', 'white', '-draw', `roundrectangle 0,0,${size - 1},${size - 1},${radius},${radius}`, ')',
      '-compose', 'DstIn', '-composite',
      '(', icon, '-resize', `${inner}x${inner}`, ')', '-gravity', 'center', '-compose', 'Over', '-composite',
      `PNG32:${output}`,
    ],
  };
}

/** GitHub's social preview: 1280x640, the name on the left, a frame of the People demo on the right. */
export function cardArgs({ tile, frame, output, bold = 'C:/Windows/Fonts/segoeuib.ttf', regular = 'C:/Windows/Fonts/segoeui.ttf' }) {
  need(tile, 'tile');
  need(frame, 'frame');
  need(output, 'output');
  return {
    tool: 'magick',
    args: [
      '-size', '1280x640', `xc:${CANVAS}`,
      '(', frame, '-resize', '640x640^', '-gravity', 'center', '-extent', '640x640', ')',
      '-gravity', 'east', '-composite',
      '(', tile, '-resize', '120x120', ')', '-gravity', 'northwest', '-geometry', '+72+150', '-composite',
      '-fill', TEXT, '-font', bold, '-pointsize', '68', '-annotate', '+72+300', 'SimpliJutsu',
      '-font', regular, '-pointsize', '30', '-annotate', '+72+410', 'Swap people and things, restyle a clip,\nor bring a picture to life.',
      '-pointsize', '24', '-fill', '#8b949e', '-annotate', '+72+520', 'Open source. Runs on your own GPU in ComfyUI.',
      '-depth', '8', output,
    ],
  };
}

const BUILDERS = { loop: loopArgs, pair: pairArgs, tile: tileArgs, card: cardArgs };

function parseFlags(list) {
  const out = {};
  for (let i = 0; i < list.length; i += 2) {
    if (!list[i].startsWith('--')) throw new Error(`expected a --flag, got ${list[i]}`);
    const raw = list[i + 1];
    out[list[i].slice(2)] = raw !== undefined && raw !== '' && !Number.isNaN(Number(raw)) ? Number(raw) : raw;
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [kind, ...rest] = process.argv.slice(2);
  const build = BUILDERS[kind];
  if (!build) {
    console.error(`usage: node scripts/media.mjs <${Object.keys(BUILDERS).join('|')}> --flag value ...`);
    process.exit(2);
  }
  const { tool, args } = build(parseFlags(rest));
  try {
    execFileSync(tool, args, { stdio: 'inherit' });
  } catch {
    process.exit(1);
  }
}
