import React from 'react';
import SimpliJutsuEditor from '../editor/SimpliJutsuEditor.jsx';
import GuidePanel from '../shared/page/GuidePanel.jsx';
import PageErrorBoundary from '../shared/page/PageErrorBoundary.jsx';
import VersionNotice from '../shared/page/VersionNotice.jsx';
import { MIN_SIMPLIGEN, versionAtLeast } from '../shared/versions.mjs';
import { followLanguage } from './pageWiring.mjs';
import { hostInLanguage } from '../shared/page/pageParts.mjs';

/**
 * The plugin page: the editor with SimpliGen's host and slots, and the guide panel.
 * The host is made once and never again (it holds the runs, the recipes and the
 * session); a language change gives the editor a new host object whose `t` reads the
 * moved translator (pageParts.hostInLanguage), which the editor reads as a language
 * change. SimpliGen is told the page is ready after the first render (`ready`, once),
 * and also when the studio fails to render, which then shows one plain line.
 * @param {{sg: object, host: object, slots: object, translator: object, guidePanel: ReturnType<import('../shared/page/pageParts.mjs').createGuidePanel>, ready: () => void, simpligenVersion?: string}} props
 * `simpligenVersion` is what SimpliGen reported about itself; the notice shows only when it
 * is readable and older than SimpliJutsu supports (an unreadable one shows nothing).
 */
export default function SimpliJutsuPage({ sg, host, slots, translator, guidePanel, ready, simpligenVersion }) {
  const [language, setLanguage] = React.useState(() => translator.language());

  React.useEffect(() => followLanguage({ sg, translator, onChange: setLanguage }), [sg, translator]);

  // `language` is the reason for a new object, not an input to it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pageHost = React.useMemo(() => hostInLanguage(host, translator), [host, translator, language]);

  const guide = React.useSyncExternalStore(guidePanel.subscribe, guidePanel.getSnapshot, guidePanel.getSnapshot);

  React.useEffect(() => { ready(); }, [ready]);

  const tooOld = versionAtLeast(simpligenVersion, MIN_SIMPLIGEN) === false;

  return (
    <>
      {tooOld ? <VersionNotice kind="simpligen" version={simpligenVersion} t={pageHost.t} /> : null}
      <PageErrorBoundary t={pageHost.t} onFail={ready}>
        <SimpliJutsuEditor host={pageHost} slots={slots} />
      </PageErrorBoundary>
      {guide ? <GuidePanel text={guide} onClose={guidePanel.close} t={pageHost.t} /> : null}
    </>
  );
}
