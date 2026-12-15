// Temporary entry: later tasks replace this with the editor.
import { createRoot } from 'react-dom/client';
import { simpligen } from '@simpligen/plugin-toolkit';

createRoot(document.getElementById('root')).render(<h1>SimpliJutsu</h1>);
simpligen.app.ready().catch((error) => console.error('SimpliJutsu: app.ready failed', error));
