/**
 * Import navigateur de meubles / bibliothèques :
 * - .sh3f (ou ZIP contenant un .sh3f)
 * - ZIP contenant des modèles OBJ + MTL (+ textures)
 * - ensemble de fichiers (.obj / .mtl / images / plusieurs ZIP)
 * → IndexedDB + fusion dans le catalogue meubles actif.
 *
 * Façade : le format .sh3f vit dans LocalFurnitureSh3fArchive.js, la
 * synthèse OBJ dans LocalFurnitureObjSynthesis.js et la fusion dans le
 * catalogue dans LocalFurnitureCatalogMerge.js.
 */
import JSZip from "./JSZipShim.js";
import {
  furnitureLibraryExists,
  getFurnitureLibrary,
  saveFurnitureLibrary,
} from "./LocalFurnitureLibraryStore.js";
import {
  bindArchiveUrls,
  hasFurnitureCatalog,
  listFileNames,
  listObjEntries,
  listPropertyFiles,
  parseProperties,
  readPropertiesText,
  rewriteCatalogPaths,
  rewriteCatalogPathsRelative,
  slugifyLibraryName,
  toArrayBuffer,
} from "./LocalFurnitureSh3fArchive.js";
import {
  discoverObjModels,
  estimateDimensionsFromObj,
  mergeObjArchivesToSh3f,
  packLooseModelFiles,
  synthesizeSh3fFromObjZip,
} from "./LocalFurnitureObjSynthesis.js";
import { mergeFurnitureLibraryIntoPreferences } from "./LocalFurnitureCatalogMerge.js";

export { slugifyLibraryName } from "./LocalFurnitureSh3fArchive.js";
export {
  discoverObjModels,
  enrichSh3fWithModelIcons,
  estimateDimensionsFromObj,
  mergeObjArchivesToSh3f,
  packLooseModelFiles,
  synthesizeSh3fFromObjZip,
} from "./LocalFurnitureObjSynthesis.js";
export {
  cancelUserFurnitureLibrariesLoad,
  clearMergedFurnitureLibrarySession,
  consolidateFurnitureCategoriesByName,
  dedupeFurnitureCatalogById,
  loadUserFurnitureLibraries,
  mergeFurnitureLibraryIntoPreferences,
} from "./LocalFurnitureCatalogMerge.js";

const LOOSE_MODEL_EXT = /\.(obj|mtl|png|jpe?g|gif|bmp|webp)$/i;
const ARCHIVE_EXT = /\.(sh3f|zip)$/i;

/**
 * Normalise un ArrayBuffer en .sh3f utilisable (catalogue présent).
 * @param {ArrayBuffer} arrayBuffer
 * @param {{displayName?: string}} [meta]
 * @return {Promise<ArrayBuffer>}
 */
async function ensureSh3fBuffer(arrayBuffer, meta = {}) {
  const zip = await JSZip.loadAsync(arrayBuffer);
  if (hasFurnitureCatalog(zip)) {
    return arrayBuffer;
  }

  const names = listFileNames(zip);
  const sh3fEntries = names.filter((n) => /\.sh3f$/i.test(n));
  if (sh3fEntries.length > 0) {
    const entry = sh3fEntries[0];
    const file = zip.file(entry);
    const bytes = await file.async("uint8array");
    const nested = toArrayBuffer(bytes);
    return ensureSh3fBuffer(nested, meta);
  }

  if (listObjEntries(zip).length > 0) {
    return synthesizeSh3fFromObjZip(zip, {
      displayName: meta.displayName || "Meubles importés",
    });
  }

  throw new Error(
    "Format non reconnu : fournissez un .sh3f, ou un ZIP / fichiers contenant des modèles OBJ+MTL"
  );
}

/**
 * Parse un File .sh3f / .zip / (après synthèse OBJ) → enregistrement IndexedDB.
 * @param {File|Blob} file
 * @param {{slug?: string, replace?: boolean, displayName?: string}} [options]
 */
export async function parseFurnitureLibraryFile(file, options = {}) {
  if (file == null) {
    throw new Error("Aucun fichier");
  }
  const displayName = options.displayName || file.name || "library.sh3f";
  const slug = slugifyLibraryName(options.slug || displayName);
  const buffer = await file.arrayBuffer();
  const sh3fBuffer = await ensureSh3fBuffer(buffer, { displayName });
  const zip = await JSZip.loadAsync(sh3fBuffer);
  const propertyFiles = listPropertyFiles(zip);
  if (propertyFiles.length === 0) {
    throw new Error("Aucun PluginFurnitureCatalog*.properties trouvé dans le .sh3f");
  }

  let catalog = null;
  const locales = {};
  let pieceCount = 0;

  for (const propPath of propertyFiles) {
    const text = await readPropertiesText(zip.file(propPath));
    const parsed = parseProperties(text);
    const relative = rewriteCatalogPathsRelative(parsed, zip.files);
    const localeMatch = propPath.match(/PluginFurnitureCatalog(_[a-zA-Z0-9_]+)?\.properties$/i);
    const localeSuffix = localeMatch && localeMatch[1] ? localeMatch[1] : "";
    if (!localeSuffix) {
      catalog = relative;
    } else {
      locales[localeSuffix.replace(/^_/, "")] = relative;
    }
    const names = Object.keys(relative).filter((k) => /^name#\d+$/.test(k));
    pieceCount = Math.max(pieceCount, names.length);
  }

  if (catalog == null) {
    throw new Error("PluginFurnitureCatalog.properties (sans locale) introuvable");
  }

  const exists = await furnitureLibraryExists(slug);
  if (exists && !options.replace) {
    const err = new Error("LIBRARY_EXISTS");
    err.slug = slug;
    err.displayName = displayName;
    throw err;
  }

  const sh3fBlob = new Blob([sh3fBuffer], { type: "application/zip" });
  const record = {
    name: slug,
    displayName,
    sh3f: sh3fBlob,
    catalog,
    locales,
    pieceCount,
    importedAt: Date.now(),
  };
  await saveFurnitureLibrary(record);
  return record;
}

/**
 * Détecte le type d'une archive.
 * @param {ArrayBuffer} buffer
 * @return {"sh3f"|"obj"|"unknown"}
 */
export async function detectFurnitureArchiveKind(buffer) {
  try {
    const zip = await JSZip.loadAsync(buffer);
    if (hasFurnitureCatalog(zip)) return "sh3f";
    if (listFileNames(zip).some((n) => /\.sh3f$/i.test(n))) return "sh3f";
    if (listObjEntries(zip).length > 0) return "obj";
  } catch (_) {
    return "unknown";
  }
  return "unknown";
}

/**
 * Importe une sélection (multi-fichiers) : .sh3f, ZIP OBJ+MTL, .obj+.mtl+textures.
 * @param {File[]|FileList} files
 * @param {{slug?: string, replace?: boolean, confirmReplace?: function(string): boolean}} [options]
 * @return {Promise<object[]>}
 */
export async function parseFurnitureImportSelection(files, options = {}) {
  const list = Array.from(files || []).filter(Boolean);
  if (list.length === 0) {
    throw new Error("Aucun fichier");
  }

  const loose = [];
  const archiveFiles = [];
  for (const file of list) {
    const name = file.name || "";
    if (ARCHIVE_EXT.test(name)) {
      archiveFiles.push(file);
    } else if (LOOSE_MODEL_EXT.test(name)) {
      loose.push(file);
    } else {
      throw new Error("Type de fichier non supporté : " + name);
    }
  }

  /** @type {{name: string, buffer: ArrayBuffer, kind: string}[]} */
  const objArchives = [];
  /** @type {{name: string, buffer: ArrayBuffer}[]} */
  const sh3fArchives = [];

  for (const file of archiveFiles) {
    const buffer = await file.arrayBuffer();
    const kind = await detectFurnitureArchiveKind(buffer);
    if (kind === "obj") {
      objArchives.push({ name: file.name, buffer, kind });
    } else if (kind === "sh3f") {
      sh3fArchives.push({ name: file.name, buffer });
    } else {
      throw new Error("Archive non reconnue : " + file.name);
    }
  }

  if (loose.length) {
    const packed = await packLooseModelFiles(loose);
    objArchives.push({ name: "selection-obj.zip", buffer: packed, kind: "obj" });
  }

  const records = [];

  const saveWithReplace = async (fileLike, opts) => {
    try {
      return await parseFurnitureLibraryFile(fileLike, { ...opts, replace: false });
    } catch (ex) {
      if (ex && ex.message === "LIBRARY_EXISTS") {
        const replace =
          opts.replace === true ||
          (typeof options.confirmReplace === "function"
            ? options.confirmReplace(ex.slug || fileLike.name)
            : false);
        if (!replace) {
          return null;
        }
        return parseFurnitureLibraryFile(fileLike, {
          ...opts,
          slug: ex.slug,
          replace: true,
        });
      }
      throw ex;
    }
  };

  if (objArchives.length === 1) {
    const a = objArchives[0];
    const sh3fBuf = await ensureSh3fBuffer(a.buffer, { displayName: a.name });
    const blob = new Blob([sh3fBuf], { type: "application/zip" });
    const fileLike = new File([blob], slugifyLibraryName(a.name) + ".sh3f", {
      type: "application/zip",
    });
    const rec = await saveWithReplace(fileLike, {
      slug: options.slug || slugifyLibraryName(a.name),
      displayName: a.name,
      replace: options.replace,
    });
    if (rec) records.push(rec);
  } else if (objArchives.length > 1) {
    const merged = await mergeObjArchivesToSh3f(objArchives, {
      displayName: options.displayName || "Meubles importés",
    });
    const blob = new Blob([merged], { type: "application/zip" });
    const slug = options.slug || "meubles-importes";
    const fileLike = new File([blob], slug + ".sh3f", { type: "application/zip" });
    const rec = await saveWithReplace(fileLike, {
      slug,
      displayName: options.displayName || "Meubles importés",
      replace: options.replace,
    });
    if (rec) records.push(rec);
  }

  for (const a of sh3fArchives) {
    const blob = new Blob([a.buffer], { type: "application/zip" });
    const fileLike = new File([blob], a.name, { type: "application/zip" });
    const rec = await saveWithReplace(fileLike, {
      slug: slugifyLibraryName(a.name),
      displayName: a.name,
      replace: options.replace,
    });
    if (rec) records.push(rec);
  }

  if (records.length === 0) {
    throw new Error("Aucun meuble importé");
  }
  return records;
}

/**
 * Import UI : sélecteur multi-fichiers (.sh3f, ZIP OBJ+MTL, .obj/.mtl) + fusion.
 * @param {UserPreferences} preferences
 * @param {{showMessage?: function, showError?: function, confirmReplace?: function(string): boolean}} [ui]
 * @return {Promise<object|null>}
 */
export function pickAndImportFurnitureLibrary(preferences, ui = {}) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = ".sh3f,.zip,.obj,.mtl,.png,.jpg,.jpeg,application/zip";
    input.style.display = "none";
    document.body.appendChild(input);
    input.addEventListener("change", async () => {
      document.body.removeChild(input);
      const files = input.files ? Array.from(input.files) : [];
      if (files.length === 0) {
        resolve(null);
        return;
      }
      try {
        const records = await parseFurnitureImportSelection(files, {
          confirmReplace: ui.confirmReplace,
        });
        let pieceCount = 0;
        const names = [];
        for (const record of records) {
          const result = await mergeFurnitureLibraryIntoPreferences(preferences, record);
          pieceCount += result.pieceCount;
          names.push(result.displayName || result.slug);
        }
        const summary = {
          pieceCount,
          slug: records.map((r) => r.name).join(", "),
          displayName: names.join(", "),
          libraries: records.length,
        };
        if (typeof ui.showMessage === "function") {
          ui.showMessage(summary);
        }
        resolve(summary);
      } catch (ex) {
        console.error(ex);
        if (typeof ui.showError === "function") {
          ui.showError(ex);
        }
        resolve(null);
      }
    });
    input.click();
  });
}

// Réexport utile pour tests
export const __test__ = {
  parseProperties,
  rewriteCatalogPaths,
  slugifyLibraryName,
  bindArchiveUrls,
  getFurnitureLibrary,
  estimateDimensionsFromObj,
  discoverObjModels,
  detectFurnitureArchiveKind,
};
