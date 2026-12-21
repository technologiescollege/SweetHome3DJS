/*
 * Scratchomised host client (browser side).
 *
 * Connects to the local Node WebSocket bridge (scripts/scratchomised-bridge.mjs)
 * with subprotocol "scratchomised-host", then:
 *   - receives define_property / client_ready from Scratch
 *   - pushes update_objects / update_observer_position to Scratch
 *
 * Furniture listeners stay attached even when the bridge is stopped so that
 * electroBlockly (window.SweetHome3DJS.plugins.scratchomised) still sees a
 * live furniture list.
 *
 * Protocol: compatible with https://github.com/LyceeLivet/Scratchomised (MIT).
 */

import { CollectionEvent, HomeLight, HomePieceOfFurniture } from "../SweetHome3D";
import {
  furnitureIdentity,
  listSerializedFurniture,
  setDecorativePower,
} from "./furnitureSerializer.js";
import {
  coerceHingeOpen,
  DEFAULT_OPEN_ANGLE_RAD,
  setHingeOpeningAngle,
} from "./hingedOpening.js";
import { statusText as scratchomisedStatusText } from "./i18n.js";

const DEFAULT_URL = "ws://127.0.0.1:55125";
const HOST_PROTOCOL = "scratchomised-host";
const LOG_PREFIX = "[Scratchomised] ";
const RECONNECT_DELAY_MS = 2000;
/** Stop hammering a missing Scratch bridge (common under electroBlockly). */
const MAX_RECONNECT_ATTEMPTS = 5;

/**
 * True when SH3D runs inside electroBlockly (`?host=electroBlockly`).
 * In that mode furniture is driven by postMessage — no Scratch WebSocket.
 * @returns {boolean}
 */
export function isElectroBlocklyEmbed() {
  try {
    const host = new URLSearchParams(window.location.search).get("host");
    if (host === "electroBlockly") return true;
  } catch (_) {
    /* ignore */
  }
  try {
    return !!(window.parent && window.parent !== window);
  } catch (_) {
    return true;
  }
}

// ---------------------------------------------------------------------------
// Value helpers
// ---------------------------------------------------------------------------

/**
 * @param {string} propertyName
 * @returns {string}
 */
function setterName(propertyName) {
  return "set" + propertyName.charAt(0).toUpperCase() + propertyName.slice(1);
}

/**
 * Coerce a Scratch string value to a JS type suitable for a SH3D setter.
 *
 * @param {*} valueStr
 * @param {'int'|'float'|'boolean'|'string'|'nullable-int'|'nullable-float'} kind
 * @returns {*}
 */
function coerceValue(valueStr, kind) {
  if (valueStr == null) {
    return null;
  }
  const raw = String(valueStr);
  if (raw === "" || raw.toLowerCase() === "null") {
    if (kind === "nullable-int" || kind === "nullable-float" || kind === "string") {
      return null;
    }
    throw new Error("Cannot set null for " + kind);
  }
  if (kind === "int" || kind === "nullable-int") {
    if (/^0x/i.test(raw) || raw.startsWith("#")) {
      return parseInt(raw.replace(/^0x/i, "").replace(/^#/, ""), 16);
    }
    return parseInt(raw, 10);
  }
  if (kind === "float" || kind === "nullable-float") {
    return parseFloat(raw);
  }
  if (kind === "boolean") {
    return raw === true || raw === "true" || raw === "1";
  }
  return raw;
}

/**
 * Parse Scratch's "id|label" object token into id and label parts.
 * @param {*} objectToken
 * @returns {{ raw: string, id: string, label: string }}
 */
function parseObjectToken(objectToken) {
  const raw = String(objectToken == null ? "" : objectToken);
  const pipeIdx = raw.indexOf("|");
  if (pipeIdx < 0) {
    return { raw, id: raw, label: raw };
  }
  return {
    raw,
    id: raw.substring(0, pipeIdx),
    label: raw.substring(pipeIdx + 1),
  };
}

/**
 * Bare furniture display name from a Scratch label (`Name(desc)` → `Name`).
 * @param {string} label
 * @returns {string}
 */
function bareNameFromLabel(label) {
  const s = String(label || "");
  const paren = s.indexOf("(");
  return paren > 0 ? s.slice(0, paren) : s;
}

/**
 * True if a Home piece matches a Scratch object token (id, label, or id|label).
 * @param {*} piece
 * @param {{ raw: string, id: string, label: string }} token
 * @param {{ allowNameFallback?: boolean }} [opts]
 * @returns {boolean}
 */
function pieceMatchesToken(piece, token, opts = {}) {
  const identity = furnitureIdentity(piece);
  const name = piece.getName ? String(piece.getName() || "") : "";
  if (
    token.id === identity.id
    || token.raw === identity.id
    || token.label === identity.label
    || token.raw === identity.label
    || token.raw === identity.exportEntry
  ) {
    return true;
  }
  if (!opts.allowNameFallback) {
    return false;
  }
  const wantName = bareNameFromLabel(token.label) || bareNameFromLabel(token.raw);
  return name !== "" && (token.raw === name || token.label === name || wantName === name);
}

/**
 * @param {*} piece
 * @returns {boolean}
 */
function pieceHasPower(piece) {
  return piece instanceof HomeLight || typeof piece?.setPower === "function";
}

/**
 * Light power in 0…1. Scratch / eBlockly often send percents (77 → 0.77).
 * @param {*} valueStr
 * @returns {number}
 */
function powerToUnit(valueStr) {
  const p = coerceValue(valueStr, "float");
  if (typeof p !== "number" || !Number.isFinite(p)) {
    throw new Error("bad power value");
  }
  return Math.max(0, Math.min(1, p > 1 ? p / 100 : p));
}

/**
 * Warm yellow mesh tint for a lamp: WebGL rarely renders a visible light glow,
 * so the lamp body itself shows the power level.
 * @param {number} power01
 * @returns {{ color: number|null, shininess: number }} color null = original materials
 */
function lampTint(power01) {
  if (power01 < 0.02) {
    return { color: null, shininess: 0 };
  }
  const r = Math.round(0x28 + (0xff - 0x28) * power01);
  const g = Math.round(0x1a + (0xcc - 0x1a) * power01);
  return { color: (r << 16) | (g << 8), shininess: 0.25 + 0.55 * power01 };
}

/**
 * Aliases of a room match a token (case-insensitive, exact).
 * @param {string[]} aliases
 * @param {string} token
 * @returns {boolean}
 */
function roomAliasMatches(aliases, token) {
  const t = String(token || "").trim().toLowerCase();
  return t !== "" && aliases.some((a) => String(a).trim().toLowerCase() === t);
}

// ---------------------------------------------------------------------------
// Host
// ---------------------------------------------------------------------------

/**
 * Browser-side Scratchomised host bound to one Home model.
 */
export class ScratchomisedHost {
  /**
   * @param {import('../SweetHome3D').Home} home
   * @param {{ url?: string, autoConnect?: boolean }} [options]
   */
  constructor(home, options = {}) {
    this.home = home;
    this.url = options.url || DEFAULT_URL;

    /** @type {WebSocket|null} */
    this.socket = null;
    /** Scratch sent client_ready / welcome_ack — objects may be pushed. */
    this.clientReady = false;

    /** @private @type {ReturnType<typeof setTimeout>|null} */
    this._reconnectTimer = null;
    /** Consecutive failed reconnect attempts since last successful open. */
    this._reconnectAttempts = 0;
    /** User asked to stay connected (reconnect until disconnect()). */
    this._wanted = false;
    /** Embed mode: active without opening ws://127.0.0.1:55125. */
    this._localOnly = false;

    /** @type {Set<(ev: { type: string, furniture?: object[], rooms?: object[], connected?: boolean }) => void>} */
    this._listeners = new Set();
    /** @type {Set<*>} pieces with a property-change listener attached */
    this._boundPieces = new Set();
    /** @type {Set<*>} rooms with a property-change listener attached */
    this._boundRooms = new Set();

    this._furnitureListener = (ev) => this._onFurnitureCollection(ev);
    this._roomsListener = (ev) => this._onRoomsCollection(ev);
    this._roomPropertyListener = () => this._onRoomPropertyChanged();
    this._propertyListener = () => this._onPiecePropertyChanged();
    this._observerListener = (ev) => this._onObserverMoved(ev);

    // Always watch furniture so the public API stays up to date when stopped.
    this._attachHomeListeners();

    if (options.autoConnect === true) {
      this.connect();
    }
  }

  // ---- Public state -------------------------------------------------------

  /** @returns {boolean} WebSocket OPEN, or local embed bridge armed. */
  isConnected() {
    if (this._localOnly && this._wanted) {
      return true;
    }
    return !!(this.socket && this.socket.readyState === WebSocket.OPEN);
  }

  /**
   * True while the user wants the bridge on (connected or reconnecting).
   * Used by the toolbar to show the "stop" / active icon.
   * @returns {boolean}
   */
  isActive() {
    return this._wanted || this.isConnected();
  }

  /** @returns {boolean} postMessage-only mode (no Scratch WS). */
  isLocalOnly() {
    return !!this._localOnly;
  }

  /**
   * True if connect() was called and disconnect() has not been called since.
   * @returns {boolean}
   */
  wantsConnection() {
    return this._wanted;
  }

  /**
   * Furniture snapshot for Scratch menus / electroBlockly.
   * @returns {object[]}
   */
  getFurniture() {
    return listSerializedFurniture(this.home);
  }

  /**
   * Rooms snapshot (floor polygons in cm) for electroBlockly.
   * @returns {{ id: string, name: string, label: string, points: number[][] }[]}
   */
  getRooms() {
    if (!this.home || typeof this.home.getRooms !== "function") {
      return [];
    }
    const rooms = this.home.getRooms() || [];
    const out = [];
    for (let i = 0; i < rooms.length; i++) {
      const room = rooms[i];
      if (!room) continue;
      let id = "";
      try {
        id = String(
          (typeof room.getId === "function" && room.getId()) ||
            (typeof room.getUniqueId === "function" && room.getUniqueId()) ||
            "",
        );
      } catch (_) {
        id = "";
      }
      let name = "";
      try {
        name = String(
          (typeof room.getName === "function" && room.getName()) || "",
        );
      } catch (_) {
        name = "";
      }
      let points = [];
      try {
        const raw =
          typeof room.getPoints === "function" ? room.getPoints() : null;
        if (Array.isArray(raw)) {
          points = raw.map((p) => [
            Number(p && p[0]),
            Number(p && p[1]),
          ]).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
        }
      } catch (_) {
        points = [];
      }
      if (points.length < 3) continue;
      const label = name || `Pièce ${i + 1}`;
      out.push({
        id: id || `room-${i}`,
        name: name || label,
        label,
        points,
      });
    }
    return out;
  }

  /**
   * Ray-cast point-in-polygon (cm), with optional edge margin.
   * @param {number} x
   * @param {number} y
   * @param {number[][]} points
   * @param {number} margin
   * @returns {boolean}
   * @private
   */
  _pointInPolygon(x, y, points, margin = 0) {
    if (!points || points.length < 3) return false;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const xi = points[i][0];
      const yi = points[i][1];
      const xj = points[j][0];
      const yj = points[j][1];
      if (yi > y !== yj > y) {
        const den = yj - yi;
        if (den !== 0 && x < ((xj - xi) * (y - yi)) / den + xi) {
          inside = !inside;
        }
      }
    }
    if (inside) return true;
    const m = Number(margin) || 0;
    if (m <= 0) return false;
    /* Near an edge counts as inside (stable on room borders). */
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const x1 = points[j][0];
      const y1 = points[j][1];
      const x2 = points[i][0];
      const y2 = points[i][1];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? ((x - x1) * dx + (y - y1) * dy) / len2 : 0;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const px = x1 + t * dx;
      const py = y1 + t * dy;
      const dist = Math.hypot(x - px, y - py);
      if (dist <= m) return true;
    }
    return false;
  }

  /**
   * True when the 3D visitor camera lies on a room floor polygon.
   * @param {string} roomToken - Room id / name / label.
   * @param {number} [margin=30] - Tolerance in cm (border + containsPoint fallback).
   * @returns {boolean}
   */
  isObserverInRoom(roomToken, margin = 30) {
    const pos = this.getObserverWorldPosition();
    if (!pos || !this.home || typeof this.home.getRooms !== "function") {
      return false;
    }
    const token = String(roomToken || "").trim();
    if (!token) return false;
    const rooms = this.home.getRooms() || [];
    const m = Number.isFinite(margin) ? margin : 30;
    for (let i = 0; i < rooms.length; i++) {
      const room = rooms[i];
      if (!room) continue;
      let id = "";
      let name = "";
      try {
        id = String((typeof room.getId === "function" && room.getId()) || "");
      } catch (_) {
        /* ignore */
      }
      try {
        name = String(
          (typeof room.getName === "function" && room.getName()) || "",
        );
      } catch (_) {
        /* ignore */
      }
      const label = name || `Pièce ${i + 1}`;
      if (!roomAliasMatches([id, name, label, `room-${i}`].filter(Boolean), token)) {
        continue;
      }
      let points = [];
      try {
        const raw = typeof room.getPoints === "function" ? room.getPoints() : null;
        if (Array.isArray(raw)) {
          points = raw
            .map((p) => [Number(p && p[0]), Number(p && p[1])])
            .filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
        }
      } catch (_) {
        points = [];
      }
      if (points.length >= 3 && this._pointInPolygon(pos.x, pos.y, points, m)) {
        return true;
      }
      try {
        if (typeof room.containsPoint === "function" && room.containsPoint(pos.x, pos.y, m)) {
          return true;
        }
      } catch (_) {
        /* ignore */
      }
    }
    return false;
  }

  /**
   * @param {import('../UserPreferences/UserPreferences.js').UserPreferences|null|undefined} [preferences]
   * @returns {string}
   */
  getStatusText(preferences) {
    return scratchomisedStatusText(preferences, this);
  }

  // ---- Connection ---------------------------------------------------------

  /**
   * Arm the bridge. Under electroBlockly: local/postMessage only (no Scratch WS).
   * Standalone: open WebSocket to the local Scratch bridge.
   */
  connect() {
    this._wanted = true;
    if (isElectroBlocklyEmbed()) {
      this._localOnly = true;
      this._reconnectAttempts = 0;
      this._clearReconnect();
      if (this.socket) {
        try {
          this.socket.close();
        } catch (_) {
          /* ignore */
        }
        this.socket = null;
      }
      this.clientReady = true;
      this._attachHomeListeners();
      this._emit({ type: "connection", connected: true, furniture: this.getFurniture() });
      if (!ScratchomisedHost._loggedLocalMode) {
        ScratchomisedHost._loggedLocalMode = true;
        console.info(LOG_PREFIX + "electroBlockly mode — no WebSocket (postMessage only)");
      }
      return;
    }

    this._localOnly = false;
    if (this.socket &&
        (this.socket.readyState === WebSocket.OPEN ||
         this.socket.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this._clearReconnect();
    try {
      this.socket = new WebSocket(this.url, HOST_PROTOCOL);
    } catch (err) {
      console.warn(LOG_PREFIX + "WebSocket create failed:", err);
      this._scheduleReconnect();
      return;
    }

    this.socket.addEventListener("open", () => {
      console.info(LOG_PREFIX + "host connected to " + this.url);
      this._reconnectAttempts = 0;
      this._attachHomeListeners();
      this._emit({ type: "connection", connected: true, furniture: this.getFurniture() });
    });

    this.socket.addEventListener("message", (ev) => {
      this._onMessage(ev.data);
    });

    this.socket.addEventListener("close", () => {
      console.info(LOG_PREFIX + "host disconnected");
      this.clientReady = false;
      // Keep furniture listeners so electroBlockly still receives updates.
      this._emit({ type: "connection", connected: false, furniture: this.getFurniture() });
      if (this._wanted && !this._localOnly) {
        this._scheduleReconnect();
      }
    });

    this.socket.addEventListener("error", () => {
      // A close event follows; reconnect is handled there.
    });
  }

  /** Close the WebSocket (if any) and stop auto-reconnect / local mode. */
  disconnect() {
    this._wanted = false;
    this._localOnly = false;
    this._reconnectAttempts = 0;
    this._clearReconnect();
    this.clientReady = false;
    if (this.socket) {
      try {
        this.socket.close();
      } catch (_) {
        /* ignore */
      }
      this.socket = null;
    }
    this._emit({ type: "connection", connected: false, furniture: this.getFurniture() });
  }

  /**
   * Rebind to another Home (e.g. after File → Open).
   * @param {import('../SweetHome3D').Home} home
   */
  setHome(home) {
    this._detachHomeListeners();
    this.home = home;
    this._attachHomeListeners();
    this._emit({ type: "furniture", furniture: this.getFurniture(), connected: this.isConnected() });
    if (this.isConnected() && this.clientReady) {
      this.sendUpdateObjects();
    }
  }

  // ---- Change listeners (UI + electroBlockly) -----------------------------

  /**
   * @param {(ev: { type: string, furniture?: object[], connected?: boolean }) => void} listener
   */
  addChangeListener(listener) {
    if (typeof listener === "function") {
      this._listeners.add(listener);
    }
  }

  /**
   * @param {(ev: { type: string, furniture?: object[], connected?: boolean }) => void} listener
   */
  removeChangeListener(listener) {
    this._listeners.delete(listener);
  }

  /**
   * @param {{ type: string, furniture?: object[], connected?: boolean }} ev
   * @private
   */
  _emit(ev) {
    for (const listener of this._listeners) {
      try {
        listener(ev);
      } catch (err) {
        console.warn(LOG_PREFIX + "listener error", err);
      }
    }
    try {
      window.dispatchEvent(new CustomEvent("sweethome3d:scratchomised", { detail: ev }));
    } catch (_) {
      /* ignore (non-browser) */
    }
  }

  // ---- Home model listeners -----------------------------------------------

  /** @private */
  _scheduleReconnect() {
    this._clearReconnect();
    this._reconnectAttempts += 1;
    if (this._reconnectAttempts > MAX_RECONNECT_ATTEMPTS) {
      console.warn(
        LOG_PREFIX +
          "giving up WebSocket reconnect after " +
          MAX_RECONNECT_ATTEMPTS +
          " attempts (Scratch bridge not required for electroBlockly)",
      );
      this._wanted = false;
      return;
    }
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      if (this._wanted) {
        this.connect();
      }
    }, RECONNECT_DELAY_MS);
  }

  /** @private */
  _clearReconnect() {
    if (this._reconnectTimer != null) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
  }

  /** @private */
  _attachHomeListeners() {
    if (!this.home) {
      return;
    }
    try {
      this.home.addFurnitureListener(this._furnitureListener);
    } catch (err) {
      console.warn(LOG_PREFIX + "addFurnitureListener failed", err);
    }
    try {
      if (typeof this.home.addRoomsListener === "function") {
        this.home.addRoomsListener(this._roomsListener);
      }
    } catch (err) {
      console.warn(LOG_PREFIX + "addRoomsListener failed", err);
    }
    const furniture = this.home.getFurniture() || [];
    for (let i = 0; i < furniture.length; i++) {
      this._watchPiece(furniture[i]);
    }
    const rooms = this.home.getRooms ? this.home.getRooms() || [] : [];
    for (let i = 0; i < rooms.length; i++) {
      this._watchRoom(rooms[i]);
    }
    const observer = this.home.getObserverCamera && this.home.getObserverCamera();
    if (observer && observer.addPropertyChangeListener) {
      try {
        observer.addPropertyChangeListener("X", this._observerListener);
        observer.addPropertyChangeListener("Y", this._observerListener);
        observer.addPropertyChangeListener("YAW", this._observerListener);
      } catch (_) {
        /* ignore */
      }
    }
  }

  /** @private */
  _detachHomeListeners() {
    if (this.home) {
      try {
        this.home.removeFurnitureListener(this._furnitureListener);
      } catch (_) {
        /* ignore */
      }
      try {
        if (typeof this.home.removeRoomsListener === "function") {
          this.home.removeRoomsListener(this._roomsListener);
        }
      } catch (_) {
        /* ignore */
      }
      const observer = this.home.getObserverCamera && this.home.getObserverCamera();
      if (observer && observer.removePropertyChangeListener) {
        try {
          observer.removePropertyChangeListener("X", this._observerListener);
          observer.removePropertyChangeListener("Y", this._observerListener);
          observer.removePropertyChangeListener("YAW", this._observerListener);
        } catch (_) {
          /* ignore */
        }
      }
    }
    for (const piece of this._boundPieces) {
      try {
        piece.removePropertyChangeListener(this._propertyListener);
      } catch (_) {
        /* ignore */
      }
    }
    this._boundPieces.clear();
    for (const room of this._boundRooms) {
      try {
        room.removePropertyChangeListener(this._roomPropertyListener);
      } catch (_) {
        /* ignore */
      }
    }
    this._boundRooms.clear();
  }

  /** @private */
  _watchPiece(piece) {
    if (!piece || this._boundPieces.has(piece)) {
      return;
    }
    try {
      piece.addPropertyChangeListener(this._propertyListener);
      this._boundPieces.add(piece);
    } catch (_) {
      /* ignore */
    }
  }

  /** @private */
  _watchRoom(room) {
    if (!room || this._boundRooms.has(room)) {
      return;
    }
    try {
      room.addPropertyChangeListener(this._roomPropertyListener);
      this._boundRooms.add(room);
    } catch (_) {
      /* ignore */
    }
  }

  /** @private */
  _emitRooms() {
    this._emit({
      type: "rooms",
      rooms: this.getRooms(),
      connected: this.isConnected(),
    });
  }

  /** @private */
  _onFurnitureCollection(ev) {
    try {
      if (ev && ev.getType && ev.getType() === CollectionEvent.Type.ADD && ev.getItem) {
        this._watchPiece(ev.getItem());
      }
    } catch (_) {
      /* ignore */
    }
    this._emit({ type: "furniture", furniture: this.getFurniture(), connected: this.isConnected() });
    if (this.clientReady) {
      this.sendUpdateObjects();
    }
  }

  /** @private */
  _onRoomsCollection(ev) {
    try {
      if (ev && ev.getType && ev.getType() === CollectionEvent.Type.ADD && ev.getItem) {
        this._watchRoom(ev.getItem());
      }
    } catch (_) {
      /* ignore */
    }
    this._emitRooms();
  }

  /** @private */
  _onRoomPropertyChanged() {
    /* NAME / POINTS — refresh Blockly room dropdowns. */
    this._emitRooms();
  }

  /** @private */
  _onPiecePropertyChanged() {
    this._emit({ type: "furniture", furniture: this.getFurniture(), connected: this.isConnected() });
    if (this.clientReady) {
      this.sendUpdateObjects();
    }
  }

  /**
   * World X/Y of the 3D-view visitor camera (cm, floats).
   * @returns {{ x: number, y: number } | null}
   */
  getObserverWorldPosition() {
    if (!this.home) {
      return null;
    }
    const observer =
      this.home.getObserverCamera && this.home.getObserverCamera();
    if (!observer || typeof observer.getX !== "function") {
      return null;
    }
    const x = Number(observer.getX());
    const y = Number(observer.getY());
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return null;
    }
    return { x, y };
  }

  /** @private */
  _onObserverMoved(ev) {
    const name = ev && ev.getPropertyName ? ev.getPropertyName() : null;
    if (name !== "X" && name !== "Y" && name !== "YAW") {
      return;
    }
    /* Always notify local listeners (eBlockly iframe); Scratch WS is optional. */
    const pos = this.getObserverWorldPosition();
    if (pos) {
      this._emit({
        type: "observer",
        x: pos.x,
        y: pos.y,
        connected: this.isConnected(),
      });
    }
    if (this.clientReady) {
      this.sendObserverPosition();
    }
  }

  // ---- Protocol (incoming) ------------------------------------------------

  /** @private */
  _onMessage(raw) {
    let request;
    try {
      request = JSON.parse(raw);
    } catch (_) {
      console.warn(LOG_PREFIX + "bad JSON:", String(raw).slice(0, 120));
      return;
    }
    if (!request || !request.action) {
      return;
    }
    const args = request.args || {};
    switch (request.action) {
      case "client_ready":
        this.clientReady = true;
        this.sendUpdateObjects();
        break;
      case "test_ack":
        break;
      case "welcome_ack":
        // Scratch was already connected before this host; treat as ready.
        this.clientReady = true;
        this.sendUpdateObjects();
        break;
      case "define_property":
        this.defineProperty(args);
        break;
      default:
        // Host ignores Scratch-only / unknown actions.
        break;
    }
  }

  /**
   * Apply a property change requested by Scratch or by the public plugin API.
   * Object token may be id, "name(description)", or "id|name(description)".
   *
   * @param {{ object?: *, property?: *, value?: * }} args
   * @returns {boolean} true if a matching piece was updated
   */
  defineProperty(args) {
    if (!this.home || !args) {
      return false;
    }
    const token = parseObjectToken(args.object);
    const propertyName = String(args.property == null ? "" : args.property);
    const furniture = this.home.getFurniture() || [];
    const needsPower = propertyName === "power" || propertyName === "lightColor";

    /** @type {*[]} */
    const exact = [];
    /** @type {*[]} */
    const byName = [];
    for (let i = 0; i < furniture.length; i++) {
      const piece = furniture[i];
      if (!(piece instanceof HomePieceOfFurniture) && !(piece && piece.getId)) {
        continue;
      }
      if (pieceMatchesToken(piece, token)) {
        exact.push(piece);
      } else if (pieceMatchesToken(piece, token, { allowNameFallback: true })) {
        byName.push(piece);
      }
    }

    let candidates = exact.length > 0 ? exact : byName;
    if (needsPower) {
      const lit = candidates.filter(pieceHasPower);
      /* Prefer real HomeLight; otherwise keep decorative lamps for visual proxy. */
      if (lit.length > 0) {
        candidates = lit;
      }
    }

    for (let i = 0; i < candidates.length; i++) {
      const piece = candidates[i];
      try {
        this.applyProperty(piece, propertyName, args.value);
        this.sendUpdateObjects();
        return true;
      } catch (err) {
        console.warn(LOG_PREFIX + "define_property failed:", err && err.message ? err.message : err);
        return false;
      }
    }
    console.warn(LOG_PREFIX + "no furniture matched object '" + token.raw + "'");
    return false;
  }

  /**
   * Call the SH3D setter for `propertyName` after typed coercion.
   *
   * @param {*} piece
   * @param {string} propertyName
   * @param {*} valueStr
   */
  applyProperty(piece, propertyName, valueStr) {
    /**
     * Apply solid color so textured models actually show the tint in WebGL.
     * @param {number|null} color
     * @param {number} [shininess]
     */
    const paintPiece = (color, shininess) => {
      if (typeof piece.setColor === "function") {
        piece.setColor(color);
      }
      if (color != null && typeof piece.setTexture === "function") {
        try {
          piece.setTexture(null);
        } catch (_) {
          /* ignore */
        }
      }
      if (
        typeof shininess === "number" &&
        typeof piece.setShininess === "function"
      ) {
        piece.setShininess(shininess);
      }
    };

    if (propertyName === "power") {
      const p = powerToUnit(valueStr);
      /* Decorative lamps have no setPower: only the tint shows ON/OFF. */
      if (pieceHasPower(piece)) {
        piece.setPower(p);
      } else {
        setDecorativePower(piece, p);
      }
      const tint = lampTint(p);
      paintPiece(tint.color, tint.shininess);
      return;
    }

    /* Door / hinged furniture: rotate sweethome3d_hinge_1 (leaf), not setAngle. */
    if (propertyName === "hingeOpen" || propertyName === "doorOpen") {
      const open = coerceHingeOpen(valueStr);
      setHingeOpeningAngle(piece, open ? DEFAULT_OPEN_ANGLE_RAD : 0, 1);
      return;
    }

    if (propertyName === "lightColor" && !pieceHasPower(piece)) {
      throw new Error("lightColor only on HomeLight");
    }

    const method = setterName(propertyName);
    if (typeof piece[method] !== "function") {
      throw new Error("No setter " + method);
    }

    let value;
    switch (propertyName) {
      case "x":
      case "y":
      case "elevation":
      case "angle":
      case "width":
      case "depth":
      case "height":
      case "shininess":
        value = coerceValue(valueStr, "nullable-float");
        break;
      case "color":
      case "lightColor":
        value = coerceValue(valueStr, "nullable-int");
        break;
      case "visible":
      case "modelMirrored":
      case "movable":
      case "doorOrWindow":
        value = coerceValue(valueStr, "boolean");
        break;
      case "name":
      case "description":
      case "information":
        value = coerceValue(valueStr, "string");
        break;
      default: {
        // Unknown property: best-effort parse (null → bool → int/hex → float → string).
        const raw = String(valueStr);
        if (raw.toLowerCase() === "null" || raw === "") {
          value = null;
        } else if (raw === "true" || raw === "false") {
          value = raw === "true";
        } else if (/^0x|^#/i.test(raw) || /^-?\d+$/.test(raw)) {
          value = coerceValue(raw, "nullable-int");
        } else if (/^-?\d+(\.\d+)?$/.test(raw)) {
          value = coerceValue(raw, "float");
        } else {
          value = raw;
        }
        break;
      }
    }

    /* Do NOT enable subpartSizeUnderLight here: it subdivides room floors and
     * crashes incomplete rooms (triangulate / this.newRoom spam). */
    piece[method](value);
    if (propertyName === "color") {
      paintPiece(value, undefined);
    }
  }

  // ---- Protocol (outgoing) ------------------------------------------------

  /**
   * @param {string} action
   * @param {object} [args]
   * @private
   */
  _send(action, args = {}) {
    /* Local/postMessage mode has no Scratch socket — never call socket.send. */
    if (this._localOnly || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return;
    }
    try {
      this.socket.send(JSON.stringify({ action, args }));
    } catch (err) {
      console.warn(LOG_PREFIX + "send failed:", err);
    }
  }

  /** Push the full furniture list (+ observer pose) to Scratch / local listeners. */
  sendUpdateObjects() {
    if (!this.home) {
      return;
    }
    const furniture = listSerializedFurniture(this.home);
    this._emit({
      type: "furniture",
      furniture,
      connected: this.isConnected(),
    });
    if (this._localOnly || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return;
    }
    /** @type {Record<string, any>} */
    const args = { objects: furniture };
    const observer = this.home.getObserverCamera && this.home.getObserverCamera();
    if (observer) {
      Object.assign(args, this._observerArgs(observer));
    }
    this._send("update_objects", args);
  }

  /** Push only the virtual visitor pose. */
  sendObserverPosition() {
    if (this._localOnly || !this.home) {
      return;
    }
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return;
    }
    const observer = this.home.getObserverCamera && this.home.getObserverCamera();
    if (!observer) {
      return;
    }
    this._send("update_observer_position", this._observerArgs(observer));
  }

  /**
   * Map observer camera to Scratch SVG coordinates
   * (same defaults as the Java plugin when no export ran).
   *
   * @param {*} observerCamera
   * @returns {object}
   * @private
   */
  _observerArgs(observerCamera) {
    const svgWidth = 480;
    const svgHeight = 360;
    const offsetX = 200;
    const offsetY = 60;
    const scale = Math.min(480 / svgWidth, 360 / svgHeight);
    const padX = (480 - svgWidth * scale) / 2;
    const padY = (360 - svgHeight * scale) / 2;
    const x = observerCamera.getX();
    const y = observerCamera.getY();
    const yaw = observerCamera.getYaw();
    return {
      observerX: -240 + padX + (x + offsetX) * scale,
      observerY: 180 - (padY + (y + offsetY) * scale),
      observerDirection: (yaw * 180 / Math.PI) - 90,
      svgWidth,
      svgHeight,
    };
  }
}

// ---------------------------------------------------------------------------
// Singleton (one host per page)
// ---------------------------------------------------------------------------

/** @type {ScratchomisedHost | null} */
let sharedHost = null;

/**
 * Create or rebind the singleton host to `home`.
 *
 * @param {import('../SweetHome3D').Home} home
 * @param {{ url?: string, autoConnect?: boolean }} [options]
 * @returns {ScratchomisedHost}
 */
export function ensureScratchomisedHost(home, options) {
  if (sharedHost) {
    sharedHost.setHome(home);
    return sharedHost;
  }
  sharedHost = new ScratchomisedHost(home, options);
  return sharedHost;
}

/** @returns {ScratchomisedHost | null} */
export function getScratchomisedHost() {
  return sharedHost;
}
