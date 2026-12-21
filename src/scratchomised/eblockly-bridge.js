/*
 * electroBlockly ↔ SweetHome3DJS postMessage bridge (same-origin iframe).
 *
 * Parent (electroBlockly) sends `{ source: "electroBlockly", type, ... }`:
 *   eb-sh3d-ensure                 handshake (no Scratch WebSocket needed)
 *   eb-sh3d-list-furniture         → eb-sh3d-furniture { items, rooms }
 *   eb-sh3d-list-rooms             → eb-sh3d-rooms { rooms }
 *   eb-sh3d-get-observer           → eb-sh3d-observer { x, y, inRooms }
 *   eb-sh3d-set-property { objectId, property, value } → eb-sh3d-ack { ok, message, property }
 *   eb-sh3d-get-property { objectId, property }        → eb-sh3d-property { value }
 *   eb-sh3d-restore-defaults, eb-sh3d-ensure-official-libraries, eb-sh3d-ping,
 *   eb-sh3d-start, eb-sh3d-stop    → eb-sh3d-ack
 *
 * Child pushes without request `{ source: "sweethome3d", type, ... }`:
 *   eb-sh3d-observer               visitor moved in the 3D view
 *   eb-sh3d-rooms                  room created / renamed / deleted
 *   eb-sh3d-furniture-clicked { item }
 *
 * Block definitions live in electroBlockly (src/plugins/sweethome3d/).
 */

import { installScratchomisedPlugin } from "./ScratchomisedPlugin.js";
import { serializeFurniturePiece } from "./furnitureSerializer.js";

export const EB_SH3D_SOURCE = "sweethome3d";
export const EB_PARENT_SOURCE = "electroBlockly";

/** @type {(() => void)|null} */
let furnitureClickRelayCleanup = null;

/**
 * Notify the parent page that a furniture piece was selected (click in plan/3D).
 * @param {*} piece - HomePieceOfFurniture
 */
function broadcastFurnitureClick(piece) {
  if (!piece || typeof piece.getName !== "function") {
    return;
  }
  let item;
  try {
    item = serializeFurniturePiece(piece);
  } catch (err) {
    console.warn("[eb-sh3d] serialize click failed", err);
    return;
  }
  if (window.parent && window.parent !== window) {
    reply(window.parent, {
      type: "eb-sh3d-furniture-clicked",
      item,
    });
  }
}

/**
 * Duck-type HomePieceOfFurniture.
 * @param {*} item
 * @returns {boolean}
 */
function isFurniturePiece(item) {
  return !!(
    item &&
    typeof item.getName === "function" &&
    (typeof item.getCatalogId === "function" ||
      typeof item.getWidth === "function")
  );
}

/**
 * Stable-ish key for click de-dupe (same piece in a short window).
 * @param {*} piece
 * @returns {string}
 */
function furnitureClickKey(piece) {
  try {
    const id =
      (typeof piece.getCatalogId === "function" && piece.getCatalogId()) ||
      (typeof piece.getId === "function" && piece.getId()) ||
      "";
    const name = typeof piece.getName === "function" ? piece.getName() : "";
    const x = typeof piece.getX === "function" ? piece.getX() : "";
    const y = typeof piece.getY === "function" ? piece.getY() : "";
    return `${id}|${name}|${x}|${y}`;
  } catch (_) {
    return String(piece?.getName?.() || Math.random());
  }
}

/**
 * Pick furniture under the pointer in the 3D view (observer / aerial).
 * In observer mode SH3D often keeps the camera selected, so selection listeners
 * never see the wall switch — we must ray-pick ourselves.
 * @param {() => *|null|undefined} getView3D
 * @param {number} clientX
 * @param {number} clientY
 * @returns {*|null}
 */
function pickFurnitureAtClient(getView3D, clientX, clientY) {
  if (typeof getView3D !== "function") return null;
  let view3D = null;
  try {
    view3D = getView3D();
  } catch (_) {
    return null;
  }
  if (!view3D) return null;
  try {
    if (typeof view3D.getClosestItemAt === "function") {
      const item = view3D.getClosestItemAt(clientX, clientY);
      return isFurniturePiece(item) ? item : null;
    }
    if (typeof view3D.getClosestSelectableItemAt === "function") {
      const canvas =
        (view3D.canvas3D &&
          typeof view3D.canvas3D.getHTMLElement === "function" &&
          view3D.canvas3D.getHTMLElement()) ||
        (typeof view3D.getHTMLElement === "function" && view3D.getHTMLElement()) ||
        null;
      if (!canvas || typeof canvas.getBoundingClientRect !== "function") {
        return null;
      }
      const rect = canvas.getBoundingClientRect();
      if (
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      ) {
        return null;
      }
      const item = view3D.getClosestSelectableItemAt(
        clientX - rect.left,
        clientY - rect.top,
      );
      return isFurniturePiece(item) ? item : null;
    }
  } catch (err) {
    console.warn("[eb-sh3d] 3D pick failed", err);
  }
  return null;
}

/**
 * Relay furniture clicks for electroBlockly (selection + 3D pick + re-click).
 * Observer camera mode rarely changes furniture selection on click — pick under
 * the cursor is required for wall switches / push buttons in the 3D view.
 * @param {*} home - Sweet Home 3D Home
 * @param {{ getView3D?: () => * }} [options]
 * @returns {() => void} cleanup
 */
export function installFurnitureClickRelay(home, options = {}) {
  if (!home || typeof home.addSelectionListener !== "function") {
    return () => {};
  }
  if (furnitureClickRelayCleanup) {
    try {
      furnitureClickRelayCleanup();
    } catch (_) {
      /* ignore */
    }
    furnitureClickRelayCleanup = null;
  }

  const getView3D =
    typeof options.getView3D === "function" ? options.getView3D : null;

  /** @type {string} */
  let lastEmitKey = "";
  /** @type {number} */
  let lastEmitAt = 0;
  /**
   * Ignore selectionChanged + pointerup double-fire.
   * Must be long enough that selectionChanged after a 3D pick does not
   * toggle the eBlockly switch latch a second time (ON→OFF).
   */
  const DEDUPE_MS = 450;
  /** @type {number} */
  let ignoreSelectionUntil = 0;
  /** @type {{ x: number, y: number }|null} */
  let pointerDown = null;

  /**
   * @param {*} piece
   * @returns {void}
   */
  function emitFurnitureClick(piece) {
    if (!isFurniturePiece(piece)) return;
    const key = furnitureClickKey(piece);
    const now = Date.now();
    if (key === lastEmitKey && now - lastEmitAt < DEDUPE_MS) {
      return;
    }
    lastEmitKey = key;
    lastEmitAt = now;
    broadcastFurnitureClick(piece);
  }

  const listener = {
    selectionChanged() {
      try {
        if (Date.now() < ignoreSelectionUntil) {
          return;
        }
        const selected = home.getSelectedItems() || [];
        for (let i = 0; i < selected.length; i++) {
          emitFurnitureClick(selected[i]);
        }
      } catch (err) {
        console.warn("[eb-sh3d] selection relay failed", err);
      }
    },
  };
  home.addSelectionListener(listener);

  /**
   * @param {PointerEvent} ev
   */
  function onPointerDown(ev) {
    if (ev.button !== 0) return;
    pointerDown = { x: ev.clientX, y: ev.clientY };
  }

  /**
   * Click: prefer 3D pick, then fall back to current furniture selection.
   * @param {PointerEvent} ev
   */
  function onPointerUp(ev) {
    if (ev.button !== 0 || !pointerDown) return;
    const dx = ev.clientX - pointerDown.x;
    const dy = ev.clientY - pointerDown.y;
    pointerDown = null;
    /* Drag / look-around — not a click. */
    if (dx * dx + dy * dy > 64) return;
    try {
      const picked = pickFurnitureAtClient(getView3D, ev.clientX, ev.clientY);
      if (picked) {
        /* Selection listener often fires right after pick — suppress it. */
        ignoreSelectionUntil = Date.now() + DEDUPE_MS;
        emitFurnitureClick(picked);
        return;
      }
      const selected = home.getSelectedItems() || [];
      for (let i = 0; i < selected.length; i++) {
        emitFurnitureClick(selected[i]);
      }
    } catch (err) {
      console.warn("[eb-sh3d] pointer click relay failed", err);
    }
  }

  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointerup", onPointerUp, true);

  furnitureClickRelayCleanup = () => {
    try {
      if (typeof home.removeSelectionListener === "function") {
        home.removeSelectionListener(listener);
      }
    } catch (_) {
      /* ignore */
    }
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("pointerup", onPointerUp, true);
  };
  return furnitureClickRelayCleanup;
}

function reply(target, payload) {
  if (!target || typeof target.postMessage !== "function") return;
  try {
    target.postMessage(
      { source: EB_SH3D_SOURCE, ...payload },
      window.location.origin,
    );
  } catch (err) {
    console.warn("[SH3D eBlockly] postMessage failed", err);
  }
}

function api() {
  const root = typeof window !== "undefined" ? window : globalThis;
  return (
    root.SweetHome3DJS?.plugins?.scratchomised ||
    root.SweetHome3DJS?.scratchomised ||
    null
  );
}

/**
 * Install parent↔iframe message handlers for electroBlockly.
 * @returns {() => void} cleanup
 */
/**
 * @param {*} plugin
 * @returns {{ x: number, y: number } | null}
 */
function readObserver(plugin) {
  if (!plugin || typeof plugin.getObserverPosition !== "function") {
    return null;
  }
  const pos = plugin.getObserverPosition();
  if (!pos) return null;
  const x = Number(pos.x);
  const y = Number(pos.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

/**
 * @param {*} plugin
 * @returns {object[]}
 */
function readRooms(plugin) {
  if (!plugin || typeof plugin.getRooms !== "function") {
    return [];
  }
  try {
    const rooms = plugin.getRooms();
    return Array.isArray(rooms) ? rooms : [];
  } catch (_) {
    return [];
  }
}

/**
 * Room ids/names that currently contain the observer.
 * @param {*} plugin
 * @returns {string[]}
 */
function readInRooms(plugin) {
  const rooms = readRooms(plugin);
  if (!rooms.length || typeof plugin.isObserverInRoom !== "function") {
    return [];
  }
  const hits = [];
  for (const room of rooms) {
    const token = String(room.id || room.name || room.label || "");
    if (!token) continue;
    try {
      if (plugin.isObserverInRoom(token)) {
        hits.push(token);
        if (room.name && room.name !== token) hits.push(String(room.name));
        if (room.label && room.label !== token) hits.push(String(room.label));
      }
    } catch (_) {
      /* ignore */
    }
  }
  return [...new Set(hits)];
}

/**
 * Push observer pose to the parent (electroBlockly).
 * @param {*} target
 * @param {*} plugin
 */
function pushObserver(target, plugin) {
  const pos = readObserver(plugin);
  if (!pos) return;
  reply(target || window.parent, {
    type: "eb-sh3d-observer",
    x: pos.x,
    y: pos.y,
    inRooms: readInRooms(plugin),
  });
}

export function installEblocklyMessageBridge() {
  const pluginApi = installScratchomisedPlugin();

  /* Live updates when the visitor walks in the 3D view. */
  if (pluginApi && typeof pluginApi.on === "function") {
    pluginApi.on("observer", (ev) => {
      const x = Number(ev && ev.x);
      const y = Number(ev && ev.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (window.parent && window.parent !== window) {
        reply(window.parent, {
          type: "eb-sh3d-observer",
          x,
          y,
          inRooms: readInRooms(pluginApi),
        });
      }
    });
    /* Room create / rename / delete → refresh Blockly ROOM dropdowns. */
    pluginApi.on("rooms", (ev) => {
      if (!window.parent || window.parent === window) return;
      const rooms = Array.isArray(ev && ev.rooms)
        ? ev.rooms
        : readRooms(pluginApi);
      reply(window.parent, { type: "eb-sh3d-rooms", rooms });
    });
  }

  const onMessage = (event) => {
    if (event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.source !== EB_PARENT_SOURCE) return;
    const plugin = api();
    const src = event.source;

    switch (data.type) {
      case "eb-sh3d-list-furniture": {
        const items = plugin ? plugin.getFurniture() : [];
        const rooms = readRooms(plugin);
        reply(src, { type: "eb-sh3d-furniture", items, rooms });
        pushObserver(src, plugin);
        break;
      }
      case "eb-sh3d-list-rooms": {
        reply(src, { type: "eb-sh3d-rooms", rooms: readRooms(plugin) });
        break;
      }
      case "eb-sh3d-get-observer": {
        const pos = readObserver(plugin);
        reply(src, {
          type: "eb-sh3d-observer",
          x: pos ? pos.x : 0,
          y: pos ? pos.y : 0,
          inRooms: readInRooms(plugin),
        });
        break;
      }
      case "eb-sh3d-set-property": {
        // define_property mutates Home directly — no Scratch WebSocket required.
        const ok = plugin
          ? plugin.setProperty(data.objectId, data.property, data.value)
          : false;
        let readBack;
        if (ok && plugin && typeof plugin.getProperty === "function") {
          try {
            readBack = plugin.getProperty(data.objectId, data.property);
          } catch (_) {
            readBack = undefined;
          }
        }
        reply(src, {
          type: "eb-sh3d-ack",
          ok,
          property: data.property,
          value: readBack,
          message: ok
            ? data.property === "power"
              ? `power=${typeof readBack === "number" ? Math.round(readBack * 100) + "%" : readBack}`
              : data.property === "hingeOpen" || data.property === "doorOpen"
                ? data.value
                  ? "porte ouverte"
                  : "porte fermée"
                : undefined
            : plugin
              ? "objet introuvable ou propriété non applicable"
              : "Scratchomised host not ready",
        });
        break;
      }
      case "eb-sh3d-ping": {
        reply(src, {
          type: "eb-sh3d-ack",
          ok: !!plugin,
          message: plugin ? "ready" : "host missing",
        });
        break;
      }
      case "eb-sh3d-ensure": {
        // Arm local (postMessage) bridge; ScratchomisedHost.connect() skips WS in embed.
        let ok = !!plugin;
        if (plugin && typeof plugin.start === "function") {
          try {
            ok = !!plugin.start() || ok;
          } catch (_) {
            /* ignore */
          }
        }
        reply(src, {
          type: "eb-sh3d-ack",
          ok,
        });
        pushObserver(src, plugin);
        break;
      }
      case "eb-sh3d-restore-defaults": {
        let detail = null;
        let ok = false;
        if (plugin && typeof plugin.restoreDefaults === "function") {
          try {
            detail = plugin.restoreDefaults();
            ok = !!detail;
          } catch (err) {
            console.warn("[eb-sh3d] restore-defaults failed", err);
          }
        }
        /* Kick off official SH3F downloads in the background (IndexedDB cache). */
        if (plugin && typeof plugin.ensureOfficialLibraries === "function") {
          void plugin
            .ensureOfficialLibraries()
            .then((libs) => {
              if (libs) {
                console.info(
                  "[eb-sh3d] bibliothèques officielles:",
                  libs.imported,
                  "importée(s),",
                  libs.skipped,
                  "déjà présentes,",
                  libs.errors,
                  "erreur(s)",
                );
              }
            })
            .catch((err) =>
              console.warn("[eb-sh3d] ensureOfficialLibraries failed", err),
            );
        }
        reply(src, {
          type: "eb-sh3d-ack",
          ok,
          message: ok
            ? `catalogues + murs OK (${detail?.catalogs?.furniturePieces ?? "?"} meubles, ${detail?.walls?.walls ?? "?"} murs) — téléchargement bibliothèques externes en cours`
            : "restauration impossible",
          detail,
        });
        break;
      }
      case "eb-sh3d-ensure-official-libraries": {
        if (!plugin || typeof plugin.ensureOfficialLibraries !== "function") {
          reply(src, {
            type: "eb-sh3d-ack",
            ok: false,
            message: "API bibliothèques absente",
          });
          break;
        }
        void plugin
          .ensureOfficialLibraries()
          .then((libs) => {
            reply(src, {
              type: "eb-sh3d-ack",
              ok: !!libs,
              message: libs
                ? `bibliothèques: ${libs.imported} importée(s), ${libs.skipped} déjà là, ${libs.errors} erreur(s)`
                : "échec",
              detail: libs,
            });
          })
          .catch((err) => {
            reply(src, {
              type: "eb-sh3d-ack",
              ok: false,
              message: err instanceof Error ? err.message : String(err),
            });
          });
        break;
      }
      case "eb-sh3d-get-property": {
        const value = plugin
          ? plugin.getProperty(data.objectId, data.property)
          : undefined;
        reply(src, { type: "eb-sh3d-property", value });
        break;
      }
      case "eb-sh3d-start": {
        // Keep for Scratch toolbar; eBlockly should prefer eb-sh3d-ensure.
        const ok = plugin ? plugin.start() : false;
        reply(src, { type: "eb-sh3d-ack", ok });
        break;
      }
      case "eb-sh3d-stop": {
        const ok = plugin ? plugin.stop() : false;
        reply(src, { type: "eb-sh3d-ack", ok });
        break;
      }
      default:
        break;
    }
  };

  window.addEventListener("message", onMessage);
  return () => window.removeEventListener("message", onMessage);
}
