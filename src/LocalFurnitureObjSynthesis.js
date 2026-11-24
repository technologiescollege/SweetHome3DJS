/**
 * Synthèse d'une bibliothèque .sh3f à partir de modèles OBJ/MTL
 * (ZIP ou fichiers lâches) : dimensions, vignettes, catalogue généré.
 */
import JSZip from "./JSZipShim.js";
import {
  buildCatalogPropertiesTextFromProps,
  escapePropertiesValue,
  listFileNames,
  listObjEntries,
  listPropertyFiles,
  normalizeZipPath,
  parseProperties,
  readPropertiesText,
  slugifyLibraryName,
  toArrayBuffer,
} from "./LocalFurnitureSh3fArchive.js";

const IMAGE_EXT = /\.(png|jpe?g|gif|bmp|webp)$/i;

/** PNG 1×1 gris clair (fallback hors navigateur). */
const FALLBACK_PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
  ),
  (c) => c.charCodeAt(0)
);

function prettyModelName(objPath) {
  const base = normalizeZipPath(objPath).split("/").pop() || "meuble";
  const stem = base.replace(/\.obj$/i, "");
  return stem
    .replace(/[_\-.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase()) || "Meuble";
}

function parentDir(path) {
  const n = normalizeZipPath(path);
  const i = n.lastIndexOf("/");
  return i >= 0 ? n.slice(0, i) : "";
}

function findIconNear(zip, objPath) {
  const names = listFileNames(zip);
  const dir = parentDir(objPath);
  const stem = (objPath.split("/").pop() || "").replace(/\.obj$/i, "").toLowerCase();
  const candidates = names.filter((n) => IMAGE_EXT.test(n));
  const sameStem = candidates.find((n) => {
    const base = n.split("/").pop().toLowerCase();
    return base.startsWith(stem + ".") && parentDir(n) === dir;
  });
  if (sameStem) return sameStem;
  const inParent = candidates.find((n) => parentDir(n) === parentDir(dir) && n.split("/").pop().toLowerCase().startsWith(stem));
  if (inParent) return inParent;
  const inDir = candidates.find((n) => parentDir(n) === dir);
  return inDir || null;
}

/**
 * Estime largeur / profondeur / hauteur (cm) depuis les sommets OBJ.
 */
export function estimateDimensionsFromObj(objText) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let count = 0;
  const lines = String(objText || "").split(/\r?\n/);
  for (const line of lines) {
    if (line.length < 5 || line.charAt(0) !== "v" || line.charAt(1) !== " ") continue;
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4) continue;
    const x = parseFloat(parts[1]);
    const y = parseFloat(parts[2]);
    const z = parseFloat(parts[3]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
    count++;
  }
  if (count === 0) {
    return { width: 100, depth: 100, height: 100 };
  }
  let width = Math.abs(maxX - minX);
  let height = Math.abs(maxY - minY);
  let depth = Math.abs(maxZ - minZ);
  const maxDim = Math.max(width, height, depth);
  // OBJ souvent en mètres → cm ; si déjà en cm, ne pas multiplier.
  if (maxDim > 0 && maxDim < 20) {
    width *= 100;
    height *= 100;
    depth *= 100;
  }
  const clamp = (v) => Math.max(1, Math.round(v * 10) / 10);
  return {
    width: clamp(width || 100),
    depth: clamp(depth || 100),
    height: clamp(height || 100),
  };
}

function createPlaceholderIconBytes(label) {
  if (typeof document !== "undefined") {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 128;
      canvas.height = 128;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ced4da";
        ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = "#495057";
        ctx.font = "bold 52px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(label || "?").charAt(0).toUpperCase(), 64, 68);
        const dataUrl = canvas.toDataURL("image/png");
        const b64 = dataUrl.split(",")[1];
        const bin = atob(b64);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
      }
    } catch (_) {
      /* fallback */
    }
  }
  return FALLBACK_PNG;
}

/**
 * Liste les modèles OBJ d'un ZIP (un meuble par .obj).
 * @param {JSZip} zip
 * @return {{objPath: string, name: string, iconPath: string|null, dims: {width:number,depth:number,height:number}}[]}
 */
export async function discoverObjModels(zip) {
  const objs = listObjEntries(zip);
  const result = [];
  for (const objPath of objs) {
    const entry = zip.file(objPath);
    const text = entry
      ? new TextDecoder("utf-8").decode(await entry.async("uint8array"))
      : "";
    result.push({
      objPath,
      name: prettyModelName(objPath),
      iconPath: findIconNear(zip, objPath),
      dims: estimateDimensionsFromObj(text),
    });
  }
  return result;
}

function buildCatalogPropertiesText(pieces, meta = {}) {
  const lines = [
    "# Generated by SweetHome3DJS local import",
    "id=" + escapePropertiesValue(meta.id || "Local#ImportedFurniture"),
    "name=" + escapePropertiesValue(meta.name || "Imported furniture"),
    "description=" + escapePropertiesValue(meta.description || "Meubles importés (OBJ/MTL)"),
    "version=1.0",
    "provider=SweetHome3DJS",
    "",
  ];
  pieces.forEach((piece, i) => {
    const n = i + 1;
    lines.push("id#" + n + "=" + escapePropertiesValue(piece.id || "Local#piece-" + n));
    lines.push("name#" + n + "=" + escapePropertiesValue(piece.name));
    lines.push("category#" + n + "=" + escapePropertiesValue(piece.category || "Importés"));
    lines.push("icon#" + n + "=" + escapePropertiesValue(piece.iconPath));
    lines.push("model#" + n + "=" + escapePropertiesValue(piece.objPath));
    lines.push("multiPartModel#" + n + "=true");
    lines.push("width#" + n + "=" + piece.dims.width);
    lines.push("depth#" + n + "=" + piece.dims.depth);
    lines.push("height#" + n + "=" + piece.dims.height);
    lines.push("movable#" + n + "=true");
    lines.push("doorOrWindow#" + n + "=false");
    lines.push("creator#" + n + "=" + escapePropertiesValue(piece.creator || "Import local"));
    lines.push("");
  });
  return lines.join("\n");
}

/**
 * Copie les entrées d'un ZIP source sous un préfixe dans le ZIP cible.
 */
async function copyZipEntries(targetZip, sourceZip, prefix) {
  const map = new Map();
  for (const name of listFileNames(sourceZip)) {
    const dest = normalizeZipPath(prefix ? prefix + "/" + name : name);
    const file = sourceZip.file(name);
    if (!file) continue;
    targetZip.file(dest, await file.async("uint8array"));
    map.set(name, dest);
  }
  return map;
}

function ensurePieceIcons(targetZip, pieces) {
  return pieces.map((piece, i) => {
    if (piece.iconPath && targetZip.file(piece.iconPath)) {
      return piece;
    }
    const iconPath = "icons/piece-" + (i + 1) + ".png";
    targetZip.file(iconPath, createPlaceholderIconBytes(piece.name));
    return { ...piece, iconPath };
  });
}

/**
 * Remplace les icônes placeholder par une vignette 3D WebGL (navigateur uniquement).
 * Conserve les PNG déjà présents à côté des modèles.
 * @param {ArrayBuffer} sh3fBuffer
 * @return {Promise<ArrayBuffer>}
 */
export async function enrichSh3fWithModelIcons(sh3fBuffer) {
  let canRender = false;
  let renderFurnitureModelIcon = null;
  try {
    const mod = await import("./LocalFurnitureIconRenderer.js");
    canRender = mod.canRenderFurnitureIcons();
    renderFurnitureModelIcon = mod.renderFurnitureModelIcon;
  } catch (ex) {
    console.warn("Rendu vignettes meubles indisponible:", ex);
    return sh3fBuffer;
  }
  if (!canRender || typeof renderFurnitureModelIcon !== "function") {
    return sh3fBuffer;
  }

  const zip = await JSZip.loadAsync(sh3fBuffer);
  const propPath = listPropertyFiles(zip).find((n) =>
    /(^|\/)PluginFurnitureCatalog\.properties$/i.test(n)
  );
  if (!propPath) {
    return sh3fBuffer;
  }
  const props = parseProperties(await readPropertiesText(zip.file(propPath)));
  const indices = Object.keys(props)
    .filter((k) => /^model#\d+$/.test(k))
    .map((k) => parseInt(k.slice(k.indexOf("#") + 1), 10))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);

  if (indices.length === 0) {
    return sh3fBuffer;
  }

  const blobUrl = URL.createObjectURL(new Blob([sh3fBuffer], { type: "application/zip" }));
  let updated = false;
  /** Limite les rendus WebGL pour éviter de faire planter l'onglet sur de gros lots OBJ. */
  const MAX_RENDERED_ICONS = 24;
  let rendered = 0;
  try {
    for (const index of indices) {
      if (rendered >= MAX_RENDERED_ICONS) {
        break;
      }
      const modelPath = normalizeZipPath(props["model#" + index] || "").replace(/^\/+/, "");
      let iconPath = normalizeZipPath(props["icon#" + index] || "").replace(/^\/+/, "");
      if (!modelPath) continue;

      // Ne pas écraser une vraie vignette fournie avec le modèle
      const existingIcon = iconPath ? zip.file(iconPath) || zip.file("/" + iconPath) : null;
      const isPlaceholder =
        !iconPath ||
        /^icons\/piece-\d+\.png$/i.test(iconPath) ||
        !existingIcon;
      if (!isPlaceholder) {
        continue;
      }
      if (!iconPath || !/^icons\/piece-\d+\.png$/i.test(iconPath)) {
        iconPath = "icons/piece-" + index + ".png";
        props["icon#" + index] = "/" + iconPath;
        updated = true;
      }

      try {
        const png = await renderFurnitureModelIcon(blobUrl, modelPath, {
          iconSize: 128,
        });
        zip.file(iconPath, png);
        updated = true;
        rendered++;
        // Laisse respirer le main thread entre deux rendus WebGL
        await new Promise((r) => setTimeout(r, 0));
      } catch (ex) {
        console.warn("Vignette 3D impossible pour", modelPath, ex);
      }
    }
  } finally {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch (_) {
      /* ignore */
    }
  }

  if (!updated) {
    return sh3fBuffer;
  }

  // Réécrit les propriétés si des chemins d'icônes ont été ajoutés
  zip.file(propPath, buildCatalogPropertiesTextFromProps(props));

  const bytes = await zip.generateAsync({ type: "uint8array" });
  return toArrayBuffer(bytes);
}

/**
 * Transforme un ZIP de modèles OBJ/MTL en buffer .sh3f synthétique (+ vignettes 3D si possible).
 * @param {JSZip} zip
 * @param {{displayName?: string, idPrefix?: string, pathPrefix?: string}} [meta]
 * @return {Promise<ArrayBuffer>}
 */
export async function synthesizeSh3fFromObjZip(zip, meta = {}) {
  const discovered = await discoverObjModels(zip);
  if (discovered.length === 0) {
    throw new Error("Aucun fichier .obj trouvé dans l'archive");
  }

  const out = new JSZip();
  const prefix = meta.pathPrefix ? normalizeZipPath(meta.pathPrefix) : "";
  const pathMap = await copyZipEntries(out, zip, prefix);

  let pieces = discovered.map((d, i) => ({
    id: (meta.idPrefix || "Local#import") + "-" + (i + 1),
    name: d.name,
    category: meta.category || "Importés",
    objPath: pathMap.get(d.objPath) || (prefix ? prefix + "/" + d.objPath : d.objPath),
    iconPath: d.iconPath
      ? pathMap.get(d.iconPath) || (prefix ? prefix + "/" + d.iconPath : d.iconPath)
      : null,
    dims: d.dims,
    creator: meta.creator || "Import local",
  }));
  pieces = ensurePieceIcons(out, pieces);

  out.file(
    "PluginFurnitureCatalog.properties",
    buildCatalogPropertiesText(pieces, {
      id: meta.id || "Local#ImportedFurniture",
      name: meta.displayName || "Imported furniture",
      description: meta.description || "Meubles importés (OBJ/MTL)",
    })
  );

  const bytes = await out.generateAsync({ type: "uint8array" });
  const buffer = toArrayBuffer(bytes);
  return enrichSh3fWithModelIcons(buffer);
}

/**
 * Fusionne plusieurs archives OBJ (+ éventuellement fichiers déjà packés) en un seul .sh3f.
 * @param {{name: string, buffer: ArrayBuffer}[]} archives
 * @param {{displayName?: string}} [meta]
 * @return {Promise<ArrayBuffer>}
 */
export async function mergeObjArchivesToSh3f(archives, meta = {}) {
  const out = new JSZip();
  const allPieces = [];
  let pieceCounter = 0;

  for (let archIndex = 0; archIndex < archives.length; archIndex++) {
    const arch = archives[archIndex];
    const src = await JSZip.loadAsync(arch.buffer);
    const models = await discoverObjModels(src);
    if (models.length === 0) continue;
    const prefix = "import/" + slugifyLibraryName(arch.name || "set-" + (archIndex + 1));
    const pathMap = await copyZipEntries(out, src, prefix);
    for (const d of models) {
      pieceCounter++;
      allPieces.push({
        id: "Local#import-" + pieceCounter,
        name: d.name,
        category: "Importés",
        objPath: pathMap.get(d.objPath),
        iconPath: d.iconPath ? pathMap.get(d.iconPath) : null,
        dims: d.dims,
        creator: "Import local",
      });
    }
  }

  if (allPieces.length === 0) {
    throw new Error("Aucun modèle OBJ trouvé dans la sélection");
  }

  const withIcons = ensurePieceIcons(out, allPieces);
  out.file(
    "PluginFurnitureCatalog.properties",
    buildCatalogPropertiesText(withIcons, {
      id: "Local#ImportedFurnitureSet",
      name: meta.displayName || "Meubles importés",
      description: "Ensemble de meubles importés (OBJ/MTL)",
    })
  );

  const bytes = await out.generateAsync({ type: "uint8array" });
  const buffer = toArrayBuffer(bytes);
  return enrichSh3fWithModelIcons(buffer);
}

/**
 * Empaquette des fichiers lâches (.obj, .mtl, textures) en ZIP mémoire.
 * @param {File[]} files
 * @return {Promise<ArrayBuffer>}
 */
export async function packLooseModelFiles(files) {
  const zip = new JSZip();
  let objCount = 0;
  for (const file of files) {
    const name = normalizeZipPath(file.name).split("/").pop();
    if (!name) continue;
    if (/\.obj$/i.test(name)) objCount++;
    const buf = new Uint8Array(await file.arrayBuffer());
    zip.file(name, buf);
  }
  if (objCount === 0) {
    throw new Error("Sélectionnez au moins un fichier .obj (avec ses .mtl / textures)");
  }
  const bytes = await zip.generateAsync({ type: "uint8array" });
  return toArrayBuffer(bytes);
}
