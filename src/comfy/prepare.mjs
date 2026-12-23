// The graph work of a run on ComfyUI: the editor's run input as workflow-core's plain
// job inputs, one pass rendered from the preset's workflow template into the prompt
// ComfyUI takes, and the take's file read back from ComfyUI's history. runs.mjs
// drives these; nothing here queues, waits or keeps state.
//
// Every file a run names is already a file ComfyUI holds (an input handle: the clip,
// the pictures, cut-outs, trims and media results all live under input/simplijutsu/),
// so a pass "uploads" a file by naming it the way ComfyUI's loader nodes read it.

import { prepareRun, referenceClipEntry } from '@simpligen/workflow-core';
import { runOptions } from '../shared/recipes.mjs';
import { handleFromComfy, uploadNameOf } from './handles.mjs';

/** The workflow template's file name, as GET /simplijutsu/api/workflow/<name> serves it. */
export function workflowNameOf(video) {
  return String(video?.workflow ?? '').split('/').pop();
}

/**
 * The preset's media config as jobDataFor reads it. The prompt template (`sentence`) sits on
 * the preset, not in its video block: without it the wording around the sentence would be
 * read as a style and the instruction would come out garbled.
 */
export function mediaConfigOf(preset) {
  return preset?.template ? { ...preset.video, template: preset.template } : preset?.video;
}

/** Where scene `index` of a take saves (a single pass is scene 0). */
export function scenePrefix(takeId, index) {
  return `simplijutsu/${takeId}/scene_${index}`;
}

/**
 * The editor's run input as workflow-core's JobInputs. `input.clip.path` and each
 * picture's path are the files the run sends (a trimmed clip, cut-out pictures).
 * @param {import('../editor/hostContract.mjs').RunInput} input
 * @param {object} recipe   the recipe (shared/recipes.mjs)
 * @param {{ownTrack: {path: string, durationSeconds?: number}|null}} options
 *   the clip's own sound, or null for a silent clip (its soundtrack then falls to none)
 */
export function jobInputsFor(input, recipe, { ownTrack }) {
  const options = runOptions(input, recipe);
  const wantsQuality = Array.isArray(recipe.qualities) && recipe.qualities.length > 0 && input.quality != null;
  const clip = referenceClipEntry({
    path: input.clip.path,
    soundtrackMode: recipe.sound === 'kept' ? 'own' : 'none',
    durationSeconds: input.clip.seconds,
  }, ownTrack);
  return {
    prompt: input.sentence,
    switches: input.switches ?? {},
    ...(wantsQuality ? { quality: input.quality } : {}),
    referenceImages: (input.pictures ?? []).map((p) => ({ path: p.path })),
    referenceVideos: [clip.entry],
    sizeStep: options.resolution,
    aspectRatio: options.aspectRatio,
    durationSeconds: options.durationSeconds,
    ...('seed' in options ? { seed: options.seed } : {}),
  };
}

/**
 * The take's video in a history entry: the output ComfyUI marks animated (SaveVideo
 * answers `{images: [...], animated: [true]}`), as a handle; null when there is none.
 */
export function savedVideoOf(entry) {
  for (const output of Object.values(entry?.outputs ?? {})) {
    if (!Array.isArray(output?.animated) || output.animated[0] !== true) continue;
    const file = (output.images ?? []).find((i) => i?.type === 'output' && i.filename);
    if (file) return handleFromComfy(file);
  }
  return null;
}

/**
 * One pass rendered into the prompt ComfyUI takes, saving under `prefix` (workflow-core
 * sets it on every save node of the rendered graph).
 * @param {{presetId: string, mediaConfig: object, request: object, prompt: string,
 *          workflowJson: string, classes: Set<string>, prefix: string}} pass
 */
export async function renderPass({ presetId, mediaConfig, request, prompt, workflowJson, classes, prefix }) {
  const run = await prepareRun({
    presetId,
    mediaType: 'video',
    mediaConfig,
    request,
    prompt,
    workflowJson,
    upload: ({ path }) => uploadNameOf(path),
    hasNodeClass: (name) => classes.has(name),
    outputPrefix: prefix,
  });
  return run.workflow;
}
