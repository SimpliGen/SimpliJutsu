import React from 'react';
import { MIN_SIMPLIGEN, MIN_COMFYUI } from '../versions.mjs';

const COPY = {
  simpligen: {
    key: 'version.simpligenOld',
    fallback: 'SimpliJutsu needs SimpliGen {{min}} or later. You have {{version}}. Update SimpliGen from its About page.',
    min: MIN_SIMPLIGEN,
  },
  comfyui: {
    key: 'version.comfyOld',
    fallback: 'SimpliJutsu needs ComfyUI {{min}} or later. You have {{version}}. Update ComfyUI, then restart it.',
    min: MIN_COMFYUI,
  },
};

/**
 * A warning line above the editor when the host is older than SimpliJutsu supports.
 * Uses the editor's own banner look. The caller decides when to show it.
 * @param {{kind: 'simpligen'|'comfyui', version: string, t: (key: string, fallback: string, vars?: object) => string}} props
 */
export default function VersionNotice({ kind, version, t }) {
  const copy = COPY[kind];
  return (
    <div className="sj-banner sj-banner--warning" role="status">
      <p className="sj-banner__title sj-banner__text">{t(copy.key, copy.fallback, { min: copy.min, version })}</p>
    </div>
  );
}
