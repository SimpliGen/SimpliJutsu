// The bundle entry: the prompting guides (inlined by the bundler) and the SimpliGen host.
import { GUIDES } from './copy/guides.mjs';
import { startSimpliJutsu } from './host/start.jsx';

startSimpliJutsu({ container: document.getElementById('root'), guides: GUIDES })
  .catch((error) => console.error('SimpliJutsu: the page could not start', error));
