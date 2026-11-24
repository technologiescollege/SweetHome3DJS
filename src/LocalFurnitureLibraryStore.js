/**
 * Stockage IndexedDB des bibliothèques de meubles importées localement (.sh3f).
 *
 * Partage la base `SweetHome3DJS` avec HomeRecorder / Cache : le store
 * `FurnitureLibs` peut manquer si la DB a été créée avant cet ajout.
 * Une migration sérialisée crée le store avant toute transaction.
 */

const DB_NAME = "SweetHome3DJS";
const STORE = "FurnitureLibs";

/** @type {Promise<void>|null} */
let migrateInFlight = null;

/**
 * @return {Promise<IDBDatabase>}
 */
function openRaw(version) {
  return new Promise((resolve, reject) => {
    const request =
      version == null
        ? indexedDB.open(DB_NAME)
        : indexedDB.open(DB_NAME, version);
    request.onerror = () =>
      reject(request.error || new Error("IndexedDB open failed"));
    request.onblocked = () =>
      reject(
        new Error(
          "IndexedDB upgrade blocked — fermez les autres onglets SweetHome3DJS",
        ),
      );
    request.onupgradeneeded = (ev) => {
      const db = /** @type {IDBOpenDBRequest} */ (ev.target).result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "name" });
      }
    };
    request.onsuccess = (ev) => {
      resolve(/** @type {IDBOpenDBRequest} */ (ev.target).result);
    };
  });
}

/**
 * Create FurnitureLibs if missing (single-flight across callers).
 * @return {Promise<void>}
 */
function ensureFurnitureStoreMigrated() {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("indexedDB unavailable"));
  }
  if (migrateInFlight) {
    return migrateInFlight;
  }
  migrateInFlight = (async () => {
    const db = await openRaw();
    if (db.objectStoreNames.contains(STORE)) {
      db.close();
      return;
    }
    const nextVersion = db.version + 1;
    db.close();
    const upgraded = await openRaw(nextVersion);
    const ok = upgraded.objectStoreNames.contains(STORE);
    upgraded.close();
    if (!ok) {
      migrateInFlight = null;
      throw new Error(`IndexedDB store "${STORE}" still missing after upgrade`);
    }
  })().catch((err) => {
    migrateInFlight = null;
    throw err;
  });
  return migrateInFlight;
}

/**
 * Open a private connection with FurnitureLibs present.
 * @return {Promise<IDBDatabase>}
 */
async function openDb() {
  await ensureFurnitureStoreMigrated();
  const db = await openRaw();
  if (!db.objectStoreNames.contains(STORE)) {
    // Rare: another tab wiped version; retry migration once.
    db.close();
    migrateInFlight = null;
    await ensureFurnitureStoreMigrated();
    const retry = await openRaw();
    if (!retry.objectStoreNames.contains(STORE)) {
      retry.close();
      throw new Error(`IndexedDB object store "${STORE}" not found`);
    }
    return retry;
  }
  return db;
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
