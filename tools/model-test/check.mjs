// Prints the candidates' model files missing from every model folder the test server reads.
//   node check.mjs
import { existsSync, readFileSync } from 'node:fs';
import { missingFiles } from './lib/files.mjs';

const DIRS = ['M:/ComfyUI_Models/models', 'M:/SimpliGen/models', 'M:/Test Image Models', 'M:/Test Image Models - Copy'];
const candidates = JSON.parse(readFileSync(new URL('./candidates.json', import.meta.url), 'utf8'));
const missing = missingFiles(candidates, DIRS, existsSync);
for (const m of missing) console.log(`${m.candidate}: ${m.folder}/${m.name}  ${m.url}`);
console.log(`${missing.length} missing`);
