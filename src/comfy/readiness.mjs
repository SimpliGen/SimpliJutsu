import { MIN_COMFYUI, versionAtLeast } from '../shared/versions.mjs';
import { NODE_PACKS, requiredClasses } from './nodePacks.mjs';

/**
 * Whether this ComfyUI can run a recipe, and what is missing when it cannot.
 * @param {{
 *   video: object,
 *   workflowText: string,
 *   objectInfo: Set<string>,
 *   comfyVersion: string|null|undefined,
 *   models: {files: Array<{folder: string, filename: string, url?: string|null, bytes?: number|null, present: boolean}>, ready: boolean},
 * }} input
 * @returns {{
 *   ready: boolean,
 *   comfyOld: boolean,
 *   missingPacks: Array<{name: string, url: string|null}>,
 *   missingClasses: string[],
 *   missingFiles: Array<{folder: string, filename: string, bytes: number|null}>,
 *   installable: boolean,
 * }}
 */
export function readinessOf({ video, workflowText, objectInfo, comfyVersion, models }) {
  // An unreadable version is not "old": a notice for a guess would only worry people.
  const comfyOld = versionAtLeast(comfyVersion, MIN_COMFYUI) === false;
  const extensions = Array.isArray(video?.extensions) ? video.extensions : [];

  const missingPacks = [];
  const missingClasses = [];
  for (const cls of requiredClasses(video, workflowText)) {
    if (objectInfo.has(cls)) continue;
    const name = NODE_PACKS[cls];
    if (!name) missingClasses.push(cls);
    else if (!missingPacks.some((p) => p.name === name)) {
      missingPacks.push({ name, url: extensions.find((e) => e?.name === name)?.url ?? null });
    }
  }

  const absent = (models?.files ?? []).filter((f) => !f.present);
  const missingFiles = absent.map((f) => ({ folder: f.folder, filename: f.filename, bytes: Number.isFinite(f.bytes) ? f.bytes : null }));
  const installable = absent.length > 0 && absent.every((f) => typeof f.url === 'string' && f.url !== '');

  const ready = !comfyOld && missingPacks.length === 0 && missingClasses.length === 0 && missingFiles.length === 0;
  return { ready, comfyOld, missingPacks, missingClasses, missingFiles, installable };
}
