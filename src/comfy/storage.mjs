// The browser's storage, read safely. With site data blocked, merely reading
// localStorage or sessionStorage throws a SecurityError; the page must still run, so
// such a storage reads as null (nothing is kept, everything else works).

/** globalThis[name] (localStorage or sessionStorage), or null when the browser refuses it. */
export function browserStorage(name) {
  try {
    return globalThis[name] ?? null;
  } catch {
    return null;
  }
}
