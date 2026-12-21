// The standalone host's slots for the SimpliJutsu editor (editor/hostContract.mjs,
// "Slots"). Here the models area is the whole story of "can this ComfyUI run it": what
// to update, which node packs to add, and the models to download with one click. When a
// recipe is ready it is the editor's run button, as the slot replaces the editor's own.
//
// Only this slot: the cloud slot, the character picker and the take destinations belong to SimpliGen.

import React from 'react';
import { Cpu, Download } from 'lucide-react';
import Button from '../editor/components/Button.jsx';
import { downloadSizeText } from '../editor/model/backgroundRemoval.mjs';
import { INSTALL_WATCH_START, installAnnouncement } from '../shared/installAnnounce.mjs';
import { MIN_COMFYUI } from '../shared/versions.mjs';
import './slots.css';

/** The file number to show: the installer's count can be one high after a cancel, so it never passes the count. */
export const fileNumber = (state) => Math.min((state.done ?? 0) + 1, state.count || 1);

const percentOf = (state) => (state.total > 0 ? Math.min(100, Math.floor((state.received / state.total) * 100)) : null);

function Update({ readiness, t }) {
  if (readiness.comfyOld) return <p className="sj-models__line">{t('comfy.updateOld', 'Update ComfyUI to {{min}} or later, then restart it.', { min: MIN_COMFYUI })}</p>;
  if (readiness.missingClasses.length) {
    return (
      <p className="sj-models__line">
        {t('comfy.updateMissing', 'This ComfyUI does not have these nodes: {{classes}}. Update ComfyUI, then restart it.', { classes: readiness.missingClasses.join(', ') })}
      </p>
    );
  }
  return null;
}

function Packs({ packs, t }) {
  if (!packs.length) return null;
  return (
    <div className="sj-models__packs">
      <ul className="sj-models__list">
        {packs.map((pack) => (
          <li key={pack.name}>
            <span>{t('comfy.packNeeded', 'Node pack needed:')} </span>
            {pack.url
              ? <a href={pack.url} target="_blank" rel="noopener noreferrer">{pack.name}</a>
              : <strong>{pack.name}</strong>}
          </li>
        ))}
      </ul>
      <p className="sj-models__hint">{t('comfy.packHint', 'Add it with ComfyUI Manager or from its page, then restart ComfyUI.')}</p>
    </div>
  );
}

function Files({ readiness, mine, state, install, t }) {
  const files = readiness.missingFiles;
  if (!files.length) return null;
  const sized = files.map((f) => f.bytes);
  const total = sized.every((b) => Number.isFinite(b)) ? sized.reduce((a, b) => a + b, 0) : null;
  const size = downloadSizeText(total);

  if (mine && state.active) {
    const percent = percentOf(state);
    return (
      <div className="sj-models__progress" role="status">
        <span className="sj-models__line">
          {percent === null
            ? t('comfy.installingFile', 'Installing file {{n}} of {{count}}', { n: fileNumber(state), count: state.count })
            : t('comfy.installingPercent', 'Installing file {{n}} of {{count}}, {{percent}}%', { n: fileNumber(state), count: state.count, percent })}
        </span>
        {percent === null ? null : <progress max="100" value={percent} />}
        <Button kind="quiet" onClick={install.cancel}>{t('comfy.cancel', 'Cancel')}</Button>
      </div>
    );
  }
  if (mine && state.error) {
    return (
      <div className="sj-models__error" role="alert">
        <span className="sj-models__line">{t('comfy.installError', 'The install stopped: {{message}}', { message: state.error.message })}</span>
        <Button kind="secondary" onClick={install.retry}>{t('comfy.tryAgain', 'Try again')}</Button>
      </div>
    );
  }
  if (!readiness.installable) {
    return (
      <p className="sj-models__line">
        {t('comfy.byHand', 'Some models cannot be downloaded from here. Put them in ComfyUI\'s models folder by hand: {{names}}.', { names: files.map((f) => f.filename).join(', ') })}
      </p>
    );
  }
  return (
    <Button kind="main" icon={<Download size={16} aria-hidden="true" />} onClick={install.start}>
      {size ? t('comfy.install', 'Install, {{size}}', { size }) : t('comfy.installNoSize', 'Install')}
    </Button>
  );
}

/**
 * The run button once the recipe is ready (disabled while it is still checked), and
 * otherwise what is missing. "Install done" is said in the editor's live region by
 * installAnnounce.mjs's rule. Mounted per recipe (keyed by its id), so nothing carries
 * over from another mode.
 */
function ModelsArea({ recipe, recipes, installs, onRunLocal, runLabel, disabled, announce, t }) {
  const readNow = () => recipes.readinessOf(recipe.id);
  const readiness = React.useSyncExternalStore(recipes.subscribe, readNow, readNow);
  const state = React.useSyncExternalStore(installs.subscribe, installs.getState, installs.getState);
  const mine = installs.activePreset() === recipe.id;
  const watch = React.useRef(INSTALL_WATCH_START);

  React.useEffect(() => {
    const next = installAnnouncement(watch.current, { presetId: recipe.id, known: recipe.checking !== true, ready: recipe.ready === true });
    watch.current = next.watch;
    if (next.announce) announce?.(t('announce.installDone', 'The models are installed. You can run on this PC.'));
  }, [recipe.id, recipe.ready, recipe.checking, announce, t]);

  if (recipe.ready || recipe.checking || !readiness) {
    return (
      <Button kind="main" icon={<Cpu size={16} aria-hidden="true" />} disabled={disabled || !recipe.ready} onClick={onRunLocal}>
        {runLabel}
      </Button>
    );
  }
  if (readiness.checkFailed) {
    return (
      <div className="sj-models" role="alert">
        <p className="sj-models__line">{t('comfy.checkFailed', 'SimpliJutsu could not check this recipe in ComfyUI.')}</p>
        <Button kind="secondary" onClick={() => recipes.refresh(recipe.id)}>{t('comfy.tryAgain', 'Try again')}</Button>
      </div>
    );
  }
  const install = {
    start: () => installs.start(recipe.id),
    retry: () => installs.start(recipe.id),
    cancel: () => installs.cancel(),
  };
  return (
    <div className="sj-models">
      <Update readiness={readiness} t={t} />
      <Packs packs={readiness.missingPacks} t={t} />
      <Files readiness={readiness} mine={mine} state={state} install={install} t={t} />
    </div>
  );
}

/**
 * The standalone slots for `<SimpliJutsuEditor host slots />`. `host` is not used by any
 * slot today; it is taken so every host builds its slots the same way.
 * @param {{host?: object, recipes: object, installs: object, translator: {t: Function}}} deps
 * @returns {import('../editor/hostContract.mjs').Slots}
 */
export function createComfySlots({ recipes, installs, translator }) {
  const t = translator.t;
  return {
    modelsArea: (ctx) => <ModelsArea key={ctx.recipe.id} {...ctx} recipes={recipes} installs={installs} t={t} />,
  };
}

export default createComfySlots;
