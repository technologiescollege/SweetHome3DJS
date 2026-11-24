/**
 * Archives de meubles .sh3f : lecture/écriture des fichiers
 * PluginFurnitureCatalog*.properties et réécriture des chemins vers
 * les entrées du ZIP. Aucun accès au DOM ni à IndexedDB.
 */

/** Clés du catalogue qui pointent vers un fichier de l'archive. */
const CONTENT_KEYS = new Set([
  "icon",
  "planIcon",
  "model",
  "iconDigest",
  "planIconDigest",
  "modelDigest",
]);

/**
 * Copie exacte d'un Uint8Array dans un ArrayBuffer autonome.
 * @param {Uint8Array} bytes
 * @return {ArrayBuffer}
 */
export function toArrayBuffer(bytes) {
  const view =
    bytes instanceof Uint8Array
      ? bytes
      : new Uint8Array(/** @type {ArrayBufferLike} */ (bytes));
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

export function slugifyLibraryName(value) {
  return (
    String(value || "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .replace(/\.(sh3f|zip)$/i, "") || "furniture-library"
  );
}

export function normalizeZipPath(path) {
  return String(path || "")
    .replace(/^\/+/, "")
    .replace(/\\/g, "/");
}

export function findZipEntry(files, requestedPath) {
  const wanted = normalizeZipPath(requestedPath);
  if (!wanted) return null;
  if (files[wanted] && !files[wanted].dir) return wanted;
  const lower = wanted.toLowerCase();
  for (const name of Object.keys(files)) {
    if (files[name].dir) continue;
    if (name.toLowerCase() === lower) return name;
    if (name.toLowerCase().endsWith("/" + lower)) return name;
  }
  const base = wanted.split("/").pop();
  const matches = Object.keys(files).filter(
    (n) => !files[n].dir && n.split("/").pop().toLowerCase() === base.toLowerCase()
  );
  return matches.length === 1 ? matches[0] : null;
}

export function parseProperties(text) {
  const result = {};
  let pendingKey = null;
  let pendingValue = "";

  const flush = () => {
    if (pendingKey != null) {
      result[pendingKey] = decodePropertiesValue(pendingValue);
      pendingKey = null;
      pendingValue = "";
    }
  };

  for (let rawLine of text.split(/\r?\n/)) {
    if (pendingKey != null) {
      const cont = rawLine.replace(/\\$/, "");
      pendingValue += cont;
      if (!rawLine.endsWith("\\")) flush();
      continue;
    }

    const line = rawLine.replace(/^\uFEFF/, "");
    if (!line.trim() || line.trimStart().startsWith("#") || line.trimStart().startsWith("!")) {
      continue;
    }

    let sep = -1;
    let escaped = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (c === "\\") {
        escaped = true;
        continue;
      }
      if (c === "=" || c === ":") {
        sep = i;
        break;
      }
      if ((c === " " || c === "\t") && sep < 0) {
        let j = i;
        while (j < line.length && (line[j] === " " || line[j] === "\t")) j++;
        if (j < line.length && (line[j] === "=" || line[j] === ":")) j++;
        while (j < line.length && (line[j] === " " || line[j] === "\t")) j++;
        pendingKey = decodePropertiesValue(line.slice(0, i).trimEnd());
        pendingValue = line.slice(j).replace(/\\$/, "");
        if (!line.endsWith("\\")) flush();
        sep = -2;
        break;
      }
    }
    if (sep === -2) continue;
    if (sep < 0) {
      pendingKey = decodePropertiesValue(line.trim());
      pendingValue = "";
      flush();
      continue;
    }
    pendingKey = decodePropertiesValue(line.slice(0, sep).trimEnd());
    let valueStart = sep + 1;
    while (valueStart < line.length && (line[valueStart] === " " || line[valueStart] === "\t")) {
      valueStart++;
    }
    pendingValue = line.slice(valueStart).replace(/\\$/, "");
    if (!line.endsWith("\\")) flush();
  }
  flush();
  return result;
}

export function decodePropertiesValue(value) {
  return value
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\([\\=:#!tnrf])/g, (_, c) => {
      switch (c) {
        case "t": return "\t";
        case "n": return "\n";
        case "r": return "\r";
        case "f": return "\f";
        default: return c;
      }
    });
}

export function escapePropertiesValue(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")
    .replace(/([=:#!])/g, "\\$1")
    .replace(/[^\x20-\x7E]/g, (ch) => {
      const code = ch.charCodeAt(0);
      return "\\u" + code.toString(16).padStart(4, "0");
    });
}

export async function readPropertiesText(zipFile) {
  const bytes = await zipFile.async("uint8array");
  return new TextDecoder("latin1").decode(bytes);
}

export function listPropertyFiles(zip) {
  return Object.keys(zip.files)
    .filter((n) => !zip.files[n].dir)
    .filter((n) => /(^|\/)PluginFurnitureCatalog(_[a-zA-Z0-9_]+)?\.properties$/i.test(n));
}

export function listFileNames(zip) {
  return Object.keys(zip.files).filter((n) => !zip.files[n].dir);
}

export function hasFurnitureCatalog(zip) {
  return listFileNames(zip).some((n) =>
    /(^|\/)PluginFurnitureCatalog\.properties$/i.test(n)
  );
}

export function listObjEntries(zip) {
  return listFileNames(zip).filter((n) => /\.obj$/i.test(n));
}

/**
 * Réécrit les chemins vers `archiveRef!/entry` (archiveRef = blob URL ou nom logique).
 */
export function rewriteCatalogPaths(props, zipFiles, archiveRef) {
  const out = { ...props };
  let rewritten = 0;
  let missing = 0;
  for (const [key, value] of Object.entries(props)) {
    const baseKey = key.includes("#") ? key.slice(0, key.indexOf("#")) : key;
    if (!CONTENT_KEYS.has(baseKey)) continue;
    if (baseKey.endsWith("Digest")) continue;
    if (!value || String(value).includes("!/")) continue;

    const entry = findZipEntry(zipFiles, value);
    if (!entry) {
      missing++;
      continue;
    }
    out[key] = `${archiveRef}!/${entry}`;
    rewritten++;
  }
  return { props: out, rewritten, missing };
}

/**
 * Stocke les chemins sous forme relative `!entry` pour réécriture au chargement.
 */
export function rewriteCatalogPathsRelative(props, zipFiles) {
  const out = { ...props };
  for (const [key, value] of Object.entries(props)) {
    const baseKey = key.includes("#") ? key.slice(0, key.indexOf("#")) : key;
    if (!CONTENT_KEYS.has(baseKey) || baseKey.endsWith("Digest")) continue;
    if (!value || String(value).includes("!/")) continue;
    const entry = findZipEntry(zipFiles, value);
    if (entry) {
      out[key] = "!/" + entry;
    }
  }
  return sanitizeCatalogProperties(out);
}

/**
 * Corrige / neutralise des clés souvent invalides dans les .sh3f tiers
 * (ex. shelfBoxes avec un nombre de valeurs non multiple de 6).
 * @param {Object} props
 * @return {Object}
 */
export function sanitizeCatalogProperties(props) {
  const out = { ...props };
  for (const [key, value] of Object.entries(props)) {
    if (!/^shelfBoxes#\d+$/i.test(key) || value == null) continue;
    const values = String(value).trim().split(/\s+/).filter((v) => v.length > 0);
    if (values.length === 0) {
      delete out[key];
      continue;
    }
    if (values.length % 6 !== 0) {
      const usable = values.length - (values.length % 6);
      if (usable === 0) {
        delete out[key];
      } else {
        out[key] = values.slice(0, usable).join(" ");
      }
    }
  }
  return out;
}

export function bindArchiveUrls(props, sh3fObjectUrl) {
  const out = { ...props };
  for (const [key, value] of Object.entries(props)) {
    if (typeof value === "string" && value.indexOf("!/") === 0) {
      out[key] = sh3fObjectUrl + value;
    } else if (typeof value === "string" && value.includes("!/")) {
      const entry = value.slice(value.indexOf("!/"));
      out[key] = sh3fObjectUrl + entry;
    }
  }
  return out;
}

/**
 * Reconstruit un fichier properties à partir d'un objet déjà parsé (ordre approximatif).
 * @param {Object} props
 * @return {string}
 */
export function buildCatalogPropertiesTextFromProps(props) {
  const headerKeys = ["id", "name", "description", "version", "license", "provider"];
  const lines = ["# Generated by SweetHome3DJS local import"];
  for (const key of headerKeys) {
    if (props[key] != null) {
      lines.push(key + "=" + escapePropertiesValue(props[key]));
    }
  }
  lines.push("");
  const indices = Object.keys(props)
    .filter((k) => /^name#\d+$/.test(k))
    .map((k) => parseInt(k.slice(5), 10))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  const pieceKeys = [
    "id",
    "name",
    "category",
    "icon",
    "model",
    "multiPartModel",
    "width",
    "depth",
    "height",
    "movable",
    "doorOrWindow",
    "creator",
  ];
  for (const n of indices) {
    for (const key of pieceKeys) {
      const full = key + "#" + n;
      if (props[full] != null) {
        lines.push(full + "=" + escapePropertiesValue(props[full]));
      }
    }
    lines.push("");
  }
  return lines.join("\n");
}
