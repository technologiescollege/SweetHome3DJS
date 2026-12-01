/**
 * Stockage IndexedDB des bibliothèques de meubles importées localement (.sh3f).
 *
 * Uses a dedicated database (`SweetHome3DJS_FurnitureLibs`) so version upgrades
 * never race with HomeRecorder / URLContent / Cache, which share the older
 * `SweetHome3DJS` name and keep connections open (GitHub Pages multi-tab
 * "upgrade blocked" errors).
 *
 * One-shot migration copies rows from the legacy shared DB when present.
 */

const DB_NAME = "SweetHome3DJS_FurnitureLibs";
/** Legacy DB shared with HomeRecorder (pre-migration). */
const LEGACY_DB_NAME = "SweetHome3DJS";
const STORE = "FurnitureLibs";
const DB_VERSION = 1;

/** @type {Promise<void>|null} */
let legacyMigrateInFlight = null;

/**
 * Open an IndexedDB with optional soft handling of `blocked`.
 * @param {string} name
 * @param {number|undefined} version
 * @param {{ allowBlockedWait?: boolean }} [opts]
 * @return {Promise<IDBDatabase>}
 */
function openRaw(name, version, opts) {
  const allowBlockedWait = opts?.allowBlockedWait !== false;
  return new Promise((resolve, reject) => {
    const request =
      version == null ? indexedDB.open(name) : indexedDB.open(name, version);
    let settled = false;
    const fail = (err) => {
      if (settled) {
        return;
      }
      settled = true;
      reject(err || new Error("IndexedDB open failed"));
    };
    const ok = (db) => {
      if (settled) {
        try {
          db.close();
        } catch (_) {
          /* ignore */
        }
        return;
      }
      settled = true;
      resolve(db);
    };
    request.onerror = () => fail(request.error);
    request.onblocked = () => {
      console.warn(
        `[LocalFurnitureLibraryStore] IndexedDB open blocked (${name}) — autre onglet ; nouvelle tentative…`,
      );
      if (!allowBlockedWait) {
        fail(
          new Error(
            "IndexedDB upgrade blocked — fermez les autres onglets SweetHome3DJS",
          ),
        );
      }
      /* else: wait for onsuccess once other connections close */
    };
    request.onupgradeneeded = (ev) => {
      const db = /** @type {IDBOpenDBRequest} */ (ev.target).result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "name" });
      }
    };
    request.onsuccess = (ev) => {
      ok(/** @type {IDBOpenDBRequest} */ (ev.target).result);
    };
    if (allowBlockedWait) {
      window.setTimeout(() => {
        if (!settled) {
          try {
            request.result?.close?.();
          } catch (_) {
            /* ignore */
          }
          fail(
            new Error(
              "IndexedDB open timed out (blocked) — fermez les autres onglets SweetHome3DJS",
            ),
          );
        }
      }, 8000);
    }
  });
}

/**
 * Open the dedicated furniture DB (creates FurnitureLibs on first run).
 * @return {Promise<IDBDatabase>}
 */
async function openDb() {
  if (typeof indexedDB === "undefined") {
    throw new Error("indexedDB unavailable");
  }
  await migrateFromLegacySharedDb();
  return openRaw(DB_NAME, DB_VERSION);
}

/**
 * Copy FurnitureLibs rows from the old shared SweetHome3DJS DB once.
 * Soft-fails if the legacy DB is locked or missing the store.
 * @return {Promise<void>}
 */
function migrateFromLegacySharedDb() {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve();
  }
  if (legacyMigrateInFlight) {
    return legacyMigrateInFlight;
  }
  legacyMigrateInFlight = (async () => {
    let legacy;
    try {
      legacy = await openRaw(LEGACY_DB_NAME, undefined, {
        allowBlockedWait: false,
      });
    } catch {
      return;
    }
    try {
      if (!legacy.objectStoreNames.contains(STORE)) {
        return;
      }
      const rows = await new Promise((resolve, reject) => {
        const req = legacy.transaction(STORE, "readonly").objectStore(STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      if (!rows.length) {
        return;
      }
      const dest = await openRaw(DB_NAME, DB_VERSION);
      try {
        await new Promise((resolve, reject) => {
          const tx = dest.transaction(STORE, "readwrite");
          const os = tx.objectStore(STORE);
          for (const row of rows) {
            os.put(row);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        dest.close();
      }
    } catch (err) {
      console.warn(
        "[LocalFurnitureLibraryStore] legacy FurnitureLibs migration skipped:",
        err,
      );
    } finally {
      try {
        legacy.close();
      } catch (_) {
        /* ignore */
      }
    }
  })().catch((err) => {
    legacyMigrateInFlight = null;
    console.warn("[LocalFurnitureLibraryStore] legacy migrate:", err);
  });
  return legacyMigrateInFlight;
}

/**
 * @param {IDBDatabase} db
 * @param {"readonly"|"readwrite"} mode
 * @return {IDBObjectStore}
 */
function store(db, mode) {
  return db.transaction(STORE, mode).objectStore(STORE);
}

/**
 * @return {Promise<Array<{name: string, displayName: string, sh3f: Blob, catalog: object, locales?: object, importedAt: number}>>}
 */
export async function listFurnitureLibraries() {
  if (typeof indexedDB === "undefined") {
    return [];
  }
  let db;
  try {
    db = await openDb();
    return await new Promise((resolve, reject) => {
      const req = store(db, "readonly").getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn("[LocalFurnitureLibraryStore] listFurnitureLibraries:", err);
    return [];
  } finally {
    if (db) {
      try {
        db.close();
      } catch (_) {
        /* ignore */
      }
    }
  }
}

/**
 * @param {string} name
 * @return {Promise<object|null>}
 */
export async function getFurnitureLibrary(name) {
  let db;
  try {
    db = await openDb();
    return await new Promise((resolve, reject) => {
      const req = store(db, "readonly").get(name);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn("[LocalFurnitureLibraryStore] getFurnitureLibrary:", err);
    return null;
  } finally {
    if (db) {
      try {
        db.close();
      } catch (_) {
        /* ignore */
      }
    }
  }
}

/**
 * @param {string} name
 * @return {Promise<boolean>}
 */
export async function furnitureLibraryExists(name) {
  const row = await getFurnitureLibrary(name);
  return row != null;
}

/**
 * @param {{name: string, displayName: string, sh3f: Blob, catalog: object, locales?: object, pieceCount?: number}} record
 * @return {Promise<void>}
 */
export async function saveFurnitureLibrary(record) {
  const db = await openDb();
  try {
    await new Promise((resolve, reject) => {
      const row = {
        ...record,
        importedAt: record.importedAt || Date.now(),
      };
      const req = store(db, "readwrite").put(row);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

/**
 * @param {string} name
 * @return {Promise<void>}
 */
export async function deleteFurnitureLibrary(name) {
  const db = await openDb();
  try {
    await new Promise((resolve, reject) => {
      const req = store(db, "readwrite").delete(name);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}
