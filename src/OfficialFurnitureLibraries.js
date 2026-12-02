/**
 * Download + import official Sweet Home 3D contributor furniture libraries (.sh3f).
 * Files are cached in IndexedDB (FurnitureLibs) then merged into the furniture catalog.
 */

import {
  parseFurnitureLibraryFile,
  loadUserFurnitureLibraries,
  slugifyLibraryName,
} from "./LocalFurnitureLibraryImport.js";
import { furnitureLibraryExists } from "./LocalFurnitureLibraryStore.js";

/** Catalog release folder on SourceForge. */
export const OFFICIAL_MODELS_VERSION = "1.9.3";

/**
 * Official SH3F packs (ZIP wrappers) from SweetHome3D-models.
 * @type {{ id: string, fileName: string, displayName: string, approxMb: number }[]}
 */
export const OFFICIAL_FURNITURE_LIBRARIES = [
  {
    id: "Contributions",
    fileName: `3DModels-Contributions-${OFFICIAL_MODELS_VERSION}.zip`,
    displayName: "Contributions",
    approxMb: 29,
  },
  {
    id: "LucaPresidente",
    fileName: `3DModels-LucaPresidente-${OFFICIAL_MODELS_VERSION}.zip`,
    displayName: "Luca Presidente",
    approxMb: 4,
  },
  {
    id: "Trees",
    fileName: `3DModels-Trees-${OFFICIAL_MODELS_VERSION}.zip`,
    displayName: "Trees",
    approxMb: 7,
  },
  {
    id: "KatorLegaz",
    fileName: `3DModels-KatorLegaz-${OFFICIAL_MODELS_VERSION}.zip`,
    displayName: "Kator Legaz",
    approxMb: 9,
  },
  {
    id: "Reallusion",
    fileName: `3DModels-Reallusion-${OFFICIAL_MODELS_VERSION}.zip`,
    displayName: "Reallusion",
    approxMb: 11,
  },
  {
    id: "BlendSwap-CC-0",
    fileName: `3DModels-BlendSwap-CC-0-${OFFICIAL_MODELS_VERSION}.zip`,
    displayName: "BlendSwap CC-0",
    approxMb: 24,
  },
  {
    id: "BlendSwap-CC-BY",
    fileName: `3DModels-BlendSwap-CC-BY-${OFFICIAL_MODELS_VERSION}.zip`,
    displayName: "BlendSwap CC-BY",
    approxMb: 24,
  },
  {
    id: "Scopia",
    fileName: `3DModels-Scopia-${OFFICIAL_MODELS_VERSION}.zip`,
    displayName: "Scopia",
    approxMb: 70,
  },
];

/**
 * Resolve fetch URL for one library (same-origin proxy first, then local mirror).
 * @param {{ id: string, fileName: string }} lib
 * @returns {string[]}
 */
export function furnitureLibraryFetchUrls(lib) {
  const id = encodeURIComponent(lib.id);
  const file = encodeURIComponent(lib.fileName);
  return [
    /* Bundled via `npm run import-official-furniture` (static .sh3f). */
    `./lib/furniture/${id}.sh3f`,
    `/lib/furniture/${id}.sh3f`,
    /* electroBlockly / webpack-dev-server proxy (avoids SourceForge CORS). */
    `/api/eb-sh3d-furniture-libs/download?id=${id}`,
    /* Optional mirrored ZIP assets next to the SH3D plugin dist. */
    `./lib/furniture-libs/${file}`,
    `/plugins/sweethome3djs/lib/furniture-libs/${file}`,
  ];
}

/**
 * True when the library was shipped under public/lib/furniture/ (static catalog).
 * @param {{ id: string }} lib
 * @returns {Promise<boolean>}
 */
async function isBundledFurnitureLibrary(lib) {
  const urls = [
    `./lib/furniture/${encodeURIComponent(lib.id)}.sh3f`,
    `/lib/furniture/${encodeURIComponent(lib.id)}.sh3f`,
  ];
  for (const url of urls) {
    try {
      const head = await fetch(url, { method: "HEAD", cache: "force-cache" });
      if (head.ok) {
        return true;
      }
      /* Some hosts reject HEAD — fall back to a tiny ranged GET. */
      const get = await fetch(url, {
        method: "GET",
        headers: { Range: "bytes=0-0" },
        cache: "force-cache",
      });
      if (get.ok || get.status === 206) {
        return true;
      }
    } catch (_) {
      /* try next */
    }
  }
  return false;
}

/**
 * @param {{ id: string, fileName: string }} lib
 * @returns {Promise<ArrayBuffer>}
 */
async function downloadFurnitureLibraryZip(lib) {
  const urls = furnitureLibraryFetchUrls(lib);
  let lastErr = null;
  for (const url of urls) {
    try {
      const res = await fetch(url, { redirect: "follow" });
      if (!res.ok) {
        lastErr = new Error(`${url} → HTTP ${res.status}`);
        continue;
      }
      return await res.arrayBuffer();
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastErr || new Error(`Téléchargement impossible : ${lib.fileName}`);
}

/**
 * Import one official pack into IndexedDB if missing.
 * @param {{ id: string, fileName: string, displayName: string }} lib
 * @returns {Promise<{slug: string, status: "skipped"|"imported"|"error", error?: string, pieceCount?: number}>}
 */
export async function ensureOneOfficialFurnitureLibrary(lib) {
  const slug = slugifyLibraryName(lib.fileName.replace(/\.zip$/i, ".sh3f"));
  /* Already in furnitureCatalogURLs after import-official-furniture — no IDB copy. */
  if (await isBundledFurnitureLibrary(lib)) {
    return { slug, status: "skipped" };
  }
  if (await furnitureLibraryExists(slug)) {
    return { slug, status: "skipped" };
  }
  try {
    const buffer = await downloadFurnitureLibraryZip(lib);
    const file = new File([buffer], lib.fileName, { type: "application/zip" });
    const record = await parseFurnitureLibraryFile(file, {
      slug,
      displayName: lib.displayName,
      replace: false,
    });
    return {
      slug,
      status: "imported",
      pieceCount: record.pieceCount || 0,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === "LIBRARY_EXISTS") {
      return { slug, status: "skipped" };
    }
    console.warn("[SH3D] official furniture lib failed", lib.id, err);
    return { slug, status: "error", error: msg };
  }
}

/** @type {Promise<{ imported: number, skipped: number, errors: number, pieces: number, results: object[] }>|null} */
let officialLibrariesInFlight = null;

/**
 * Download missing official libraries, then merge them into the furniture catalog.
 * Concurrent callers share one in-flight run (embed + reconnect + restore-defaults).
 * @param {import('./UserPreferences/UserPreferences.js').UserPreferences|null|undefined} preferences
 * @param {{ onProgress?: (ev: { index: number, total: number, lib: object, result: object }) => void }} [options]
 * @returns {Promise<{ imported: number, skipped: number, errors: number, pieces: number, results: object[] }>}
 */
export async function ensureOfficialFurnitureLibraries(preferences, options = {}) {
  if (officialLibrariesInFlight) {
    return officialLibrariesInFlight;
  }
  officialLibrariesInFlight = (async () => {
    const results = [];
    let imported = 0;
    let skipped = 0;
    let errors = 0;
    const total = OFFICIAL_FURNITURE_LIBRARIES.length;

    for (let i = 0; i < total; i++) {
      const lib = OFFICIAL_FURNITURE_LIBRARIES[i];
      const result = await ensureOneOfficialFurnitureLibrary(lib);
      results.push({ ...result, id: lib.id, displayName: lib.displayName });
      if (result.status === "imported") {
        imported += 1;
      } else if (result.status === "skipped") {
        skipped += 1;
      } else {
        errors += 1;
      }
      if (typeof options.onProgress === "function") {
        try {
          options.onProgress({ index: i + 1, total, lib, result });
        } catch (_) {
          /* ignore UI errors */
        }
      }
    }

    let pieces = 0;
    /* Only rebuild catalogs when something new landed in IndexedDB.
     * A no-op skip + updateDefaultCatalogs cancels an in-flight merge and
     * re-imports SH3F pieces → duplicate categories / Uncaught icon storms. */
    if (imported > 0 && preferences) {
      if (typeof preferences.updateDefaultCatalogs === "function") {
        preferences.updateDefaultCatalogs();
      } else {
        const loaded = await loadUserFurnitureLibraries(preferences);
        pieces = loaded.pieces || 0;
      }
    }

    return { imported, skipped, errors, pieces, results };
  })().finally(() => {
    officialLibrariesInFlight = null;
  });

  return officialLibrariesInFlight;
}
