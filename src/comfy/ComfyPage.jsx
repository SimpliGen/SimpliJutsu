import React from 'react';
import SimpliJutsuEditor from '../editor/SimpliJutsuEditor.jsx';
import GuidePanel from '../shared/page/GuidePanel.jsx';
import PageErrorBoundary from '../shared/page/PageErrorBoundary.jsx';
import VersionNotice from '../shared/page/VersionNotice.jsx';
import { MIN_COMFYUI, versionAtLeast } from '../shared/versions.mjs';

const nothing = () => {};

/**
 * The studio page in ComfyUI: the editor with the ComfyUI host and slots, and the guide
 * panel. The language is the browser's, read once at start, so the host is the same
 * object for the page's life. No loading veil to lift here, so a studio that fails to
 * render only shows its one plain line.
 * @param {{host: object, slots: object, guidePanel: ReturnType<import('../shared/page/pageParts.mjs').createGuidePanel>, comfyVersion?: string}} props
 * `comfyVersion` is what /system_stats reported; the notice shows only when it is readable
 * and older than SimpliJutsu supports (an unreadable one shows nothing).
 */
export default function ComfyPage({ host, slots, guidePanel, comfyVersion }) {
  const guide = React.useSyncExternalStore(guidePanel.subscribe, guidePanel.getSnapshot, guidePanel.getSnapshot);
  const tooOld = versionAtLeast(comfyVersion, MIN_COMFYUI) === false;

  return (
    <>
      {tooOld ? <VersionNotice kind="comfyui" version={comfyVersion} t={host.t} /> : null}
      <PageErrorBoundary t={host.t} onFail={nothing}>
        <SimpliJutsuEditor host={host} slots={slots} />
      </PageErrorBoundary>
      {guide ? <GuidePanel text={guide} onClose={guidePanel.close} t={host.t} /> : null}
    </>
  );
}
