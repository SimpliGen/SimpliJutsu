import { takeDirs } from './handles.mjs';

// workflow-core's RunMedia for the page: the media work runs in ComfyUI's Python side
// (PyAV), one POST per step. Core decides what to cut; each step names its folder here:
// the run's working folder under input, and for join the take's folder under output.

/** @param {{ api: (path: string, body: object) => Promise<{result: any}>, takeId: string }} deps */
export function createComfyRunMedia({ api, takeId }) {
  const { work, out } = takeDirs(takeId);
  const step = async (op, args, dir = work) => {
    const answer = await api(`/simplijutsu/api/media/${op}`, { args, dir });
    return answer?.result ?? null;
  };
  return {
    probe: (file) => step('probe', [file]),
    cutWindow: (source, window, name) => step('cutWindow', [source, window, name]),
    cutSound: (source, window, name) => step('cutSound', [source, window, name]),
    lastFrames: (source, tail, name) => step('lastFrames', [source, tail, name]),
    lastPicture: (source, name) => step('lastPicture', [source, name]),
    join: (scenes, plan, name) => step('join', [[...scenes], plan, name], out),
  };
}
