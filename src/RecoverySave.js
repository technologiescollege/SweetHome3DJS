/*
 * Lets generated furniture ask the auto-recovery recorder to persist the home
 * immediately. Blob model URLs die on refresh, and the normal timer waits 60 s.
 * Texture edits happen after that first save, so later changes must be stored too.
 */

let saver = null;
let saveTimer = null;
let flushInstalled = false;
const watchedHomes = new WeakSet();

/**
 * @param {(() => void) | null} fn
 */
export function setRecoverySaver(fn) {
  saver = typeof fn === "function" ? fn : null;
}

/**
 * Persist modified homes now, when auto-recovery is active.
 */
export function saveHomeForRecovery() {
  if (typeof saver === "function") {
    saver();
  }
}

/**
 * Save shortly after the last edit. The delay lets the undo stack mark the home modified.
 * @param {number} [delayMs]
 */
export function scheduleHomeRecoverySave(delayMs) {
  const delay = typeof delayMs === "number" ? delayMs : 400;
  if (saveTimer != null) {
    clearTimeout(saveTimer);
  }
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveHomeForRecovery();
  }, delay);
}

function flushHomeRecoverySave() {
  if (saveTimer != null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  saveHomeForRecovery();
}

function installRecoveryFlush() {
  if (flushInstalled || typeof window === "undefined") {
    return;
  }
  flushInstalled = true;
  // Start the IndexedDB write while the leave-page dialog is still open.
  window.addEventListener("beforeunload", flushHomeRecoverySave);
  window.addEventListener("pagehide", flushHomeRecoverySave);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushHomeRecoverySave();
    }
  });
}

/**
 * @param {*} object
 * @param {(ev?: *) => void} listener
 */
function listenProperties(object, listener) {
  if (object && typeof object.addPropertyChangeListener === "function") {
    object.addPropertyChangeListener(listener);
  }
}

/**
 * @param {*} piece
 * @param {(ev?: *) => void} listener
 */
function listenFurniture(piece, listener) {
  if (!piece) {
    return;
  }
  if (typeof piece.getFurniture === "function") {
    const children = piece.getFurniture() || [];
    for (let i = 0; i < children.length; i++) {
      listenFurniture(children[i], listener);
    }
    return;
  }
  listenProperties(piece, listener);
}

/**
 * Persist texture and other edits soon after they happen.
 * The recovery timer alone can restore walls and floors while dropping a terrain texture
 * applied after the last save.
 * @param {*} home
 */
export function watchHomeForRecovery(home) {
  if (!home || watchedHomes.has(home)) {
    return;
  }
  watchedHomes.add(home);
  installRecoveryFlush();

  const onEdit = () => {
    scheduleHomeRecoverySave();
  };

  const furniture = typeof home.getFurniture === "function" ? home.getFurniture() || [] : [];
  for (let i = 0; i < furniture.length; i++) {
    listenFurniture(furniture[i], onEdit);
  }
  const rooms = typeof home.getRooms === "function" ? home.getRooms() || [] : [];
  for (let i = 0; i < rooms.length; i++) {
    listenProperties(rooms[i], onEdit);
  }
  const walls = typeof home.getWalls === "function" ? home.getWalls() || [] : [];
  for (let i = 0; i < walls.length; i++) {
    listenProperties(walls[i], onEdit);
  }

  const onAdded = (ev) => {
    const item = ev && typeof ev.getItem === "function" ? ev.getItem() : null;
    const type = ev && typeof ev.getType === "function" ? ev.getType() : null;
    // CollectionEvent.Type.ADD is 0.
    if (item && (type === 0 || type === "ADD")) {
      if (typeof item.getFurniture === "function" || typeof item.isTexturable === "function") {
        listenFurniture(item, onEdit);
      } else {
        listenProperties(item, onEdit);
      }
    }
    onEdit();
  };

  if (typeof home.addFurnitureListener === "function") {
    home.addFurnitureListener(onAdded);
  }
  if (typeof home.addRoomsListener === "function") {
    home.addRoomsListener(onAdded);
  }
  if (typeof home.addWallsListener === "function") {
    home.addWallsListener(onAdded);
  }
  if (typeof home.addPropertyChangeListener === "function") {
    home.addPropertyChangeListener("MODIFIED", onEdit);
  }
}
