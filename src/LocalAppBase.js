/*
 * LocalAppBase.js
 *
 * Fork-only: resolve the app base URL under Vite (BASE_URL) or location.pathname.
 * Used by ZIPTools.getScriptFolder() so URLContent.js stays closer to upstream.
 */

/**
 * Returns the application base path ending with `/`
 * (e.g. `/`, `/SweetHome3DJS/`, or `/plugins/sweethome3djs/`).
 * Prefers the live page URL so a production build with Vite `base: '/SweetHome3DJS/'`
 * still resolves `lib/` correctly when hosted under electroBlockly.
 * @returns {string}
 */
export function getAppBasePath() {
  let basePath = "/";
  try {
    if (typeof window !== "undefined" && window.location) {
      let path = window.location.pathname || "/";
      if (/\.html?$/i.test(path)) {
        // File URL → keep the directory that contains the HTML.
        path = path.substring(0, path.lastIndexOf("/") + 1);
      } else if (!path.endsWith("/")) {
        // SPA / plugin mount without trailing slash (e.g. /plugins/sweethome3djs):
        // keep the last segment — do NOT strip it (that broke catalog URLs).
        path = path + "/";
      }
      basePath = path;
    } else if (
      typeof import.meta !== "undefined" &&
      import.meta.env &&
      import.meta.env.BASE_URL
    ) {
      basePath = String(import.meta.env.BASE_URL);
    }
  } catch (_) {
    basePath = "/";
  }
  if (!basePath.endsWith("/")) {
    basePath += "/";
  }
  return basePath;
}

/**
 * Absolute URL to the static `lib/` folder (resources, catalogs, icons).
 * @returns {string}
 */
export function getLibFolderUrl() {
  const origin =
    typeof window !== "undefined" && window.location && window.location.origin
      ? window.location.origin
      : "http://localhost";
  return new URL(getAppBasePath() + "lib/", origin).toString();
}
