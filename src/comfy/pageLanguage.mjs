// The page's language in ComfyUI, where no host says which one: the first of the browser's
// languages SimpliJutsu ships, else English.

const SIMPLIFIED_CHINESE = /^zh(?:-(?:hans|cn|sg)(?:-.*)?)?$/i;

/**
 * @param {Array<string|undefined>} wanted  navigator.languages (or [navigator.language])
 * @param {string[]} shipped                 the translator's languages (Object.keys(BUNDLES))
 */
export function pageLanguage(wanted, shipped) {
  const byLower = new Map(shipped.map((lang) => [lang.toLowerCase(), lang]));
  for (const tag of wanted ?? []) {
    if (typeof tag !== 'string' || !tag) continue;
    const lower = tag.toLowerCase();
    if (byLower.has(lower)) return byLower.get(lower);
    if (SIMPLIFIED_CHINESE.test(tag) && byLower.has('zh-cn')) return byLower.get('zh-cn');
    const base = lower.split('-')[0];
    if (base !== 'zh' && byLower.has(base)) return byLower.get(base);
  }
  return 'en';
}
