// The bundle entry of the page ComfyUI serves (web/main.js): the prompting guides
// (inlined by the bundler) and the ComfyUI host.
import { GUIDES } from '../copy/guides.mjs';
import { startComfyStudio } from './start.jsx';

// A start that fails has already shown its one line.
startComfyStudio({ container: document.getElementById('root'), guides: GUIDES })
  .catch((error) => console.error('SimpliJutsu: the page could not start', error));
