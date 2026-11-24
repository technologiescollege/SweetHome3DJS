/*
 * workerWindowPolyfill.js — alias `window` → globalThis for WriteHomeWorker.
 */
if (typeof globalThis.window === "undefined") {
  globalThis.window = globalThis;
}
