// The bundle entry: the prompting guides (inlined by the bundler) and the SimpliGen host.
import { GUIDES } from './copy/guides.mjs';
import { startSimpliJutsu } from './host/start.jsx';

// A start that fails has already shown its one line and lifted SimpliGen's veil.
startSimpliJutsu({ container: document.getElementById('root'), guides: GUIDES })
  .catch((error) => console.error('SimpliJutsu: the page could not start', error));
