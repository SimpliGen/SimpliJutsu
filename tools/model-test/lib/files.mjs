// Which of the candidates' model files are on this PC. A type folder counts under either of its ComfyUI names, as the
// App's model folders do (text_encoders and clip, diffusion_models and unet).
import path from 'node:path';

const ALIASES = { text_encoders: ['text_encoders', 'clip'], clip: ['clip', 'text_encoders'], diffusion_models: ['diffusion_models', 'unet'], unet: ['unet', 'diffusion_models'] };

/** Folders a file of `folder` may sit in. */
export function folderNames(folder) {
  return ALIASES[folder] || [folder];
}

/**
 * Every file of every candidate that none of `modelDirs` holds.
 * @param {{id: string, files: {name: string, folder: string, url: string}[]}[]} candidates
 * @param {string[]} modelDirs
 * @param {(p: string) => boolean} exists
 */
export function missingFiles(candidates, modelDirs, exists) {
  const missing = [];
  const seen = new Set();
  for (const c of candidates) {
    for (const f of c.files) {
      const found = modelDirs.some((dir) => folderNames(f.folder).some((sub) => exists(path.join(dir, sub, f.name))));
      const key = `${f.folder}/${f.name}`;
      if (!found && !seen.has(key)) {
        seen.add(key);
        missing.push({ candidate: c.id, name: f.name, folder: f.folder, url: f.url });
      }
    }
  }
  return missing;
}
