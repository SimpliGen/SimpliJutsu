// The graph work of a run on ComfyUI: the editor's run input as workflow-core's plain
// job inputs, one pass rendered from the preset's workflow template into the prompt
// ComfyUI takes, and the take's file read back from ComfyUI's history. runs.mjs
// drives these; nothing here queues, waits or keeps state.
//
// Every file a run names is already a file ComfyUI holds (an input handle: the clip,
// the pictures, cut-outs, trims and media results all live under input/simplijutsu/),
// so a pass "uploads" a file by naming it the way ComfyUI's loader nodes read it.

import {
  H3_HANDOFF_CLASSES, h3TakeFactsFromHeader, h3TakeFit, injectH3Handoff, prepareRun, referenceClipEntry,
} from '@simpligen/workflow-core';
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

/** Whether ComfyUI has the four hand-off nodes a long run holds each part from the part before with. */
export function holdsTakes(classes) {
  return H3_HANDOFF_CLASSES.every((name) => classes.has(name));
}

/**
 * The take latent a finished scene saved, in its history entry: SimpliGenH3SaveTake reports
 * it the way Save Latent does (`latents: [{filename, subfolder, type}]`). Null when none.
 */
export function savedTakeOf(entry) {
  for (const output of Object.values(entry?.outputs ?? {})) {
    const item = (Array.isArray(output?.latents) ? output.latents : [])
      .find((it) => it && typeof it.filename === 'string' && it.filename && (!it.type || it.type === 'output'));
    if (item) return { filename: item.filename, subfolder: String(item.subfolder ?? '').replaceAll('\\', '/'), type: item.type ?? 'output' };
  }
  return null;
}

/**
 * The take stage of one scene of a chain (renderRun's `takeStage`): it saves the scene's take
 * when the chain asks to keep it (`keepTake`), and holds the scene from the take before
 * (`handoff`) when that take fits this render; otherwise the scene is handed the tail as
 * pictures, which renderRun then pins.
 * @param {object} request  the scene's request
 * @param {(file: string) => object|null} headerOf  a held take's header, by its name
 */
export function sceneTakeStage(request, headerOf) {
  return (workflow, info) => {
    const handoff = request.handoff;
    let from = null;
    if (handoff?.path) {
      const fit = h3TakeFit(h3TakeFactsFromHeader(headerOf(handoff.path)), {
        width: info.width, height: info.height, startFrame: handoff.startFrame, soundFrames: handoff.soundFrames,
      });
      if (fit.ok) {
        from = {
          file: handoff.path, startFrame: fit.startFrame, soundFrames: fit.soundFrames,
          ...(handoff.pictureRelease ? { pictureRelease: handoff.pictureRelease } : {}),
        };
      }
    }
    return { continues: injectH3Handoff(workflow, { save: request.keepTake === true, from }).continues };
  };
}

/**
 * One pass rendered into the prompt ComfyUI takes, saving under `prefix` (workflow-core
 * sets it on every save node of the rendered graph, a saved take's too).
 * @param {{presetId: string, mediaConfig: object, request: object, prompt: string,
 *          workflowJson: string, classes: Set<string>, prefix: string,
 *          takeStage?: Function}} pass
 */
export async function renderPass({ presetId, mediaConfig, request, prompt, workflowJson, classes, prefix, takeStage }) {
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
    ...(takeStage ? { takeStage } : {}),
  });
  return run.workflow;
}
