// Builds each candidate's runnable API workflow from its exported template (workflows/raw, made by export-api.mjs):
// sets its inputs to {{placeholders}} the runner fills per case, rewires the parts we do not use, and keeps only the
// nodes its outputs need (a prompt rewriter left in a graph names files we do not have, which fails validation).
//   node build-workflows.mjs        writes workflows/<id>.json
import { readFileSync, writeFileSync } from 'node:fs';
import { prune } from './lib/graph.mjs';

const raw = (name) => JSON.parse(readFileSync(new URL(`./workflows/raw/${name}.api.json`, import.meta.url), 'utf8'));

/** Each build: the template, input edits {node: {input: value}}, and the output nodes to keep. */
const BUILDS = {
  // MiniMax H3 Ref2VA + turbo LoRA + akatz-ai Character Swap LoRA: the_frizzy1's v1.1.1 workflow (MIT), passes of
  // 5.2 s chained over the whole clip, the clip's own sound put back.
  'h3-swap': {
    from: 'h3-swap',
    set: {
      1: { file: '{{video}}' },
      2: { image: '{{picture_1}}' },
      '59:3': { value: '{{who}}' },
      '59:5': { value: '{{megapixels}}' },
      '59:6': { value: 0 },
      '59:7': { value: '{{turbo}}' },
      '59:9': { value: '{{seed}}' },
      58: { filename_prefix: 'simplijutsu/{{run}}' },
    },
    outputs: ['58'],
  },
  // The same graph without the swap LoRA and with the case's own prompt: H3's reference mode as it is.
  'h3-ref': {
    from: 'h3-swap',
    set: {
      1: { file: '{{video}}' },
      2: { image: '{{picture_1}}' },
      '59:3': { value: '' },
      '59:4': { string: '{{prompt}}' },
      '59:24': { strength_model: 0 },
      '59:5': { value: '{{megapixels}}' },
      '59:6': { value: 0 },
      '59:7': { value: '{{turbo}}' },
      '59:9': { value: '{{seed}}' },
      58: { filename_prefix: 'simplijutsu/{{run}}' },
    },
    outputs: ['58'],
  },
  // ComfyUI's SCAIL 2 character replacement (Wan 2.1 14B SCAIL 2 int8, SAM 3.1 picks the person from a phrase).
  'scail2-replace': {
    from: 'scail2-replace',
    set: {
      30: { image: '{{picture_1}}' },
      155: { file: '{{video}}' },
      '213:191': { text: '{{who}}' },
      '262:242': { text: '{{who}}' },
      '213:3': { text: '{{prompt}}' },
      '262:258': { text: '{{prompt}}' },
      '213:178': { value: '{{width}}' },
      '213:179': { value: '{{height}}' },
      '262:236': { value: '{{width}}' },
      '262:237': { value: '{{height}}' },
      '213:19': { noise_seed: '{{seed}}' },
      '213:172': { value: '{{distill}}' },
      '262:255': { value: '{{distill}}' },
      '262:227': { noise_seed: '{{seed}}' },
      271: { filename_prefix: 'simplijutsu/{{run}}' },
    },
    outputs: ['271'],
  },
  // ComfyUI's Wan Animate 2 (Move): the character from the picture does the clip's motion in the scene the prompt
  // describes.
  'wan-animate2': {
    from: 'wan-animate2',
    set: {
      189: { image: '{{picture_1}}' },
      240: { file: '{{video}}' },
      '672:582': { text: '{{prompt}}' },
      '672:585': { text: 'The character follows the motion of the video exactly, background stationary' },
      '672:600': { 'resize_type.width': '{{width}}', 'resize_type.height': '{{height}}' },
      '672:597': { noise_seed: '{{seed}}' },
      246: { filename_prefix: 'simplijutsu/{{run}}' },
    },
    outputs: ['246'],
  },
  // ComfyUI's LTX 2.3 IC-LoRA union control: the clip's depth (MoGe) guides every frame, the first frame is the new
  // look (made beforehand from the clip's first frame by qwen21-edit).
  'ltx-v2v': {
    from: 'ltx-v2v',
    set: {
      199: { file: '{{video}}' },
      200: { image: '{{first_frame}}' },
      692: { duration: '{{seconds}}' },
      '129:128': { text: '{{prompt}}' },
      '129:113': { value: '{{width}}' },
      '129:98': { value: '{{height}}' },
      '129:114': { value: 24 },
      '129:704': { seed: '{{seed}}' },
      // How many frames MoGe estimates depth for at once (template: 4); one at a time for a 10 s clip on 12 GB.
      '697:13': { batch_size: '{{moge_batch}}' },
      68: { filename_prefix: 'simplijutsu/{{run}}' },
    },
    outputs: ['68'],
  },
  // Helpers: Qwen Image 2.1 pictures (character sheets) and edits (LTX's first frames), prompt rewriter removed.
  'qwen21-t2i': {
    from: 'qwen21-t2i',
    set: {
      '459:452': { prompt: '{{prompt}}' },
      '459:456': { width: '{{width}}', height: '{{height}}' },
      '459:458': { seed: '{{seed}}' },
      461: { filename_prefix: 'simplijutsu/{{run}}' },
    },
    outputs: ['461'],
  },
  'qwen21-edit': {
    from: 'qwen21-edit-base',
    set: {
      470: { image: '{{picture_1}}' },
      475: { image: '{{picture_2}}' },
      '459:474': { prompt: '{{prompt}}' },
      '459:458': { seed: '{{seed}}' },
      461: { filename_prefix: 'simplijutsu/{{run}}' },
    },
    outputs: ['461'],
  },
};

for (const [id, b] of Object.entries(BUILDS)) {
  const wf = raw(b.from);
  for (const [node, inputs] of Object.entries(b.set)) {
    if (!wf[node]) throw new Error(`${id}: node ${node} not in ${b.from}`);
    Object.assign(wf[node].inputs, inputs);
  }
  const kept = prune(wf, b.outputs);
  writeFileSync(new URL(`./workflows/${id}.json`, import.meta.url), JSON.stringify(kept, null, 1));
  console.log(`${id}: ${Object.keys(kept).length} of ${Object.keys(wf).length} nodes`);
}
