// Prints the inputs a case would set in an API workflow: loaders, prompts, sizes, lengths, seeds, steps, model files.
import { readFileSync } from 'node:fs';
const wf = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const KEYS = /video|image|file|text|prompt|seed|steps|width|height|length|frames|seconds|megapixel|who|lora_name|unet_name|ckpt_name|clip_name|vae_name|value|duration|fps|strength|cfg|resolution/i;
for (const [id, n] of Object.entries(wf)) {
  const vals = Object.entries(n.inputs || {}).filter(([k, v]) => !Array.isArray(v) && KEYS.test(k)).map(([k, v]) => `${k}=${typeof v === 'string' ? JSON.stringify(v.length > 140 ? v.slice(0, 140) + '...' : v) : v}`);
  if (vals.length) console.log(id, n.class_type, (n._meta && n._meta.title) || '', '|', vals.join(' '));
}
