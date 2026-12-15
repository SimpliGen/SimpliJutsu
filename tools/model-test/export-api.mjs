// Turns ComfyUI workflows saved from the editor (subgraphs and all) into the API format /prompt takes, by loading each
// one into ComfyUI's own frontend and asking it (app.graphToPrompt). Needs a running ComfyUI (COMFY, default
// http://127.0.0.1:8288) and the repo's Playwright Chromium.
//   node export-api.mjs <workflow.json> <out.api.json> [<workflow.json> <out.api.json> ...]
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire('D:/Developerment/SimpliGen/package.json');
const { chromium } = require('playwright');
const COMFY = process.env.COMFY || 'http://127.0.0.1:8288';

const args = process.argv.slice(2);
if (args.length === 0 || args.length % 2) throw new Error('usage: export-api.mjs <workflow.json> <out.api.json> ...');

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.warn('page error:', e.message));
  await page.goto(COMFY, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.app && window.app.graph && typeof window.app.graphToPrompt === 'function', null, { timeout: 120000 });
  for (let i = 0; i < args.length; i += 2) {
    const [src, out] = [args[i], args[i + 1]];
    const graph = JSON.parse(readFileSync(src, 'utf8'));
    const prompt = await page.evaluate(async (g) => {
      await window.app.loadGraphData(g, true, true, null);
      const p = await window.app.graphToPrompt();
      return p.output;
    }, graph);
    writeFileSync(out, JSON.stringify(prompt, null, 1));
    console.log(`${src} -> ${out}: ${Object.keys(prompt).length} nodes`);
  }
} finally {
  await browser.close();
}
