/**
 * Fusion des bibliothèques importées (IndexedDB) dans le catalogue de
 * meubles actif, avec dédoublonnage des meubles et des catégories.
 */
import { listFurnitureLibraries } from "./LocalFurnitureLibraryStore.js";
import { bindArchiveUrls, slugifyLibraryName } from "./LocalFurnitureSh3fArchive.js";

/** Chargement différé : évite de tirer tout le graphe SH3D pour la synthèse OBJ/ZIP. */
async function loadDefaultFurnitureCatalog() {
  const mod = await import("./DefaultFurnitureCatalog.js");
  return mod.DefaultFurnitureCatalog;
}

/** @type {Map<string, string>} slug → object URL du .sh3f */
const activeSh3fUrls = new Map();

/**
 * Collecte les IDs déjà présents dans le catalogue.
 * @param {FurnitureCatalog} furnitureCatalog
 * @return {string[]}
 */
function collectIdentifiedFurniture(furnitureCatalog) {
  const ids = [];
  if (furnitureCatalog == null) {
    return ids;
  }
  const categories = furnitureCatalog.getCategories();
  for (let i = 0; i < categories.length; i++) {
    const cat = categories[i];
    const furniture = cat.getFurniture();
    for (let j = 0; j < furniture.length; j++) {
      const piece = furniture[j];
      if (piece.getId && piece.getId() != null) {
        ids.push(piece.getId());
      }
    }
  }
  return ids;
}

/**
 * Prefer UI language labels (category/name/…) from PluginFurnitureCatalog_xx.properties.
 * Avoids English BEDROOM alongside French CHAMBRE when the app language is fr.
 * @param {Object} baseCatalog
 * @param {Record<string, Object>|null|undefined} locales
 * @param {string|null|undefined} language
 * @returns {Object}
 */
function applyFurnitureLocaleOverlay(baseCatalog, locales, language) {
  if (!baseCatalog || !locales || !language) {
    return baseCatalog;
  }
  const raw = String(language).trim();
  const underscored = raw.replace(/-/g, "_");
  const langOnly = underscored.split("_")[0];
  const loc =
    locales[underscored] ||
    locales[raw] ||
    locales[langOnly] ||
    null;
  if (!loc) {
    return baseCatalog;
  }
  const out = { ...baseCatalog };
  for (const [key, value] of Object.entries(loc)) {
    if (
      value != null &&
      /^(name|category|description|information|license|creator)#\d+$/i.test(key)
    ) {
      out[key] = value;
    }
  }
  return out;
}

/** Slugs successfully merged into the live catalog this page session. */
const mergedLibrarySlugsThisSession = new Set();

/**
 * Forget session merge marks (call before a deliberate catalog rebuild).
 * @returns {void}
 */
export function clearMergedFurnitureLibrarySession() {
  mergedLibrarySlugsThisSession.clear();
}

/**
 * Fusionne un enregistrement bibliothèque dans le catalogue des préférences.
 * @param {UserPreferences} preferences
 * @param {object} record
 * @return {{pieceCount: number, slug: string, displayName: string}}
 */
export async function mergeFurnitureLibraryIntoPreferences(preferences, record) {
  if (preferences == null || record == null) {
    throw new Error("Préférences ou bibliothèque manquantes");
  }
  const slug = record.name || slugifyLibraryName(record.displayName || "lib");
  if (mergedLibrarySlugsThisSession.has(slug)) {
    return { pieceCount: 0, slug, displayName: record.displayName, skipped: true };
  }
  /* Reuse the live blob URL — revoking breaks icons/models still bound to jar:blob:… */
  let sh3fUrl = activeSh3fUrls.get(record.name);
  if (!sh3fUrl) {
    sh3fUrl = URL.createObjectURL(record.sh3f);
    activeSh3fUrls.set(record.name, sh3fUrl);
  }

  const DefaultFurnitureCatalog = await loadDefaultFurnitureCatalog();
  const language =
    typeof preferences.getLanguage === "function"
      ? preferences.getLanguage()
      : null;
  const localized = applyFurnitureLocaleOverlay(
    record.catalog,
    record.locales,
    language,
  );
  const props = bindArchiveUrls(localized, sh3fUrl);
  const identified = collectIdentifiedFurniture(preferences.getFurnitureCatalog());
  const temp = new DefaultFurnitureCatalog([], null);
  temp.readFurniture([props], null, null, identified);

  // Laisse le navigateur peindre avant d'injecter des centaines de meubles (évite freeze / crash onglet)
  await new Promise((r) => setTimeout(r, 0));

  const target = preferences.getFurnitureCatalog();
  let added = 0;
  const categories = temp.getCategories();
  for (let i = 0; i < categories.length; i++) {
    const category = categories[i];
    const furniture = category.getFurniture();
    for (let j = 0; j < furniture.length; j++) {
      target.add(category, furniture[j]);
      added++;
      if (added % 80 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  }
  /* Mark even when 0 added (all ids already present) so a later pass skips. */
  mergedLibrarySlugsThisSession.add(slug);
  return { pieceCount: added, slug: record.name, displayName: record.displayName };
}

/** @type {Promise<{loaded: number, pieces: number, cancelled?: boolean}>|null} */
let userLibrariesLoadInFlight = null;
/** @type {number} */
let userLibrariesLoadGeneration = 0;

/**
 * Remove duplicate catalog pieces that share the same id (left from aborted merges).
 * @param {*} furnitureCatalog
 * @returns {number} Number of pieces removed.
 */
export function dedupeFurnitureCatalogById(furnitureCatalog) {
  if (!furnitureCatalog || typeof furnitureCatalog.getCategories !== "function") {
    return 0;
  }
  const seen = new Set();
  let removed = 0;
  const categories = furnitureCatalog.getCategories().slice();
  for (let i = 0; i < categories.length; i++) {
    const cat = categories[i];
    const furniture = cat.getFurniture ? cat.getFurniture().slice() : [];
    for (let j = 0; j < furniture.length; j++) {
      const piece = furniture[j];
      const id =
        piece && typeof piece.getId === "function" ? piece.getId() : null;
      if (id == null || id === "") {
        continue;
      }
      const key = String(id);
      if (seen.has(key)) {
        try {
          furnitureCatalog["delete"](piece);
          removed += 1;
        } catch (err) {
          console.warn("[SH3D] dedupe piece failed", err);
        }
      } else {
        seen.add(key);
      }
    }
  }
  return removed;
}

/**
 * Merge furniture categories that share the same display name (case-insensitive).
 * Prevents duplicated headers (SALON×3) after concurrent / repeated SH3F imports.
 * @param {*} furnitureCatalog
 * @returns {number} Number of categories removed by merge.
 */
export function consolidateFurnitureCategoriesByName(furnitureCatalog) {
  if (!furnitureCatalog || typeof furnitureCatalog.getCategories !== "function") {
    return 0;
  }
  const categories = furnitureCatalog.getCategories().slice();
  /** @type {Map<string, *>} */
  const byName = new Map();
  let removed = 0;
  for (let i = 0; i < categories.length; i++) {
    const cat = categories[i];
    const name = cat && cat.getName ? String(cat.getName() || "").trim() : "";
    const key = name.toLocaleLowerCase();
    if (!key) {
      continue;
    }
    if (!byName.has(key)) {
      byName.set(key, cat);
      continue;
    }
    const target = byName.get(key);
    const furniture = cat.getFurniture ? cat.getFurniture().slice() : [];
    for (let j = 0; j < furniture.length; j++) {
      const piece = furniture[j];
      try {
        furnitureCatalog["delete"](piece);
        furnitureCatalog.add(target, piece);
      } catch (err) {
        console.warn("[SH3D] consolidate category piece failed", err);
      }
    }
    removed += 1;
  }
  return removed;
}

/**
 * Charge toutes les bibliothèques IndexedDB dans le catalogue courant.
 * Concurrent callers share one run; a newer updateDefaultCatalogs bumps the generation.
 * @param {UserPreferences} preferences
 * @return {Promise<{loaded: number, pieces: number, cancelled?: boolean}>}
 */
export async function loadUserFurnitureLibraries(preferences) {
  if (userLibrariesLoadInFlight) {
    return userLibrariesLoadInFlight;
  }
  const generation = ++userLibrariesLoadGeneration;
  const run = (async () => {
    const list = await listFurnitureLibraries();
    let pieces = 0;
    for (const record of list) {
      if (generation !== userLibrariesLoadGeneration) {
        return { loaded: 0, pieces: 0, cancelled: true };
      }
      try {
        const result = await mergeFurnitureLibraryIntoPreferences(preferences, record);
        pieces += result.pieceCount;
      } catch (ex) {
        console.warn("Impossible de charger la bibliothèque", record && record.name, ex);
      }
    }
    try {
      const catalog =
        preferences && typeof preferences.getFurnitureCatalog === "function"
          ? preferences.getFurnitureCatalog()
          : null;
      consolidateFurnitureCategoriesByName(catalog);
      const removed = dedupeFurnitureCatalogById(catalog);
      if (removed > 0) {
        console.info(`[SH3D] catalogue : ${removed} meuble(s) en double retirés`);
      }
    } catch (err) {
      console.warn("[SH3D] consolidateFurnitureCategoriesByName failed", err);
    }
    return { loaded: list.length, pieces };
  })();
  userLibrariesLoadInFlight = run;
  try {
    return await run;
  } finally {
    if (userLibrariesLoadInFlight === run) {
      userLibrariesLoadInFlight = null;
    }
  }
}

/**
 * Invalidate an in-flight IndexedDB→catalog merge (call before clearing catalogs).
 * @returns {void}
 */
export function cancelUserFurnitureLibrariesLoad() {
  userLibrariesLoadGeneration += 1;
  /* Allow updateDefaultCatalogs to start a fresh merge immediately. */
  userLibrariesLoadInFlight = null;
}
