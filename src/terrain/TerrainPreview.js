/*
 * Canvas preview for the terrain editor.
 * Drag a vertex up/down, orbit empty space, right-click to copy an elevation.
 */

import { isBorderEdge, rgbFromInt, triangulatePolygon } from "./TerrainMesh.js";
import {
  applyElevationDelta,
  copyElevations,
  elevateInsidePolygon,
  findVertex,
  restoreElevations,
  setElevationAt,
} from "./TerrainModel.js";

const PICK_RADIUS_PX = 14;

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} model
 * @param {object} home
 * @param {object} callbacks
 * @returns {{ redraw: function, dispose: function, getViewYaw: function, setHomeVisible: function }}
 */
export function mountTerrainPreview(canvas, model, home, callbacks) {
  const state = {
    yaw: 0,
    pitch: -Math.PI / 4,
    scale: 1,
    homeVisible: true,
    picked: null,
    dragging: false,
    orbiting: false,
    rightCopy: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    moved: false,
    previous: null,
    elevatedPoints: [],
    escapeSnapshot: null,
  };

  const ctx = canvas.getContext("2d");
  const resizeObserver =
    typeof ResizeObserver === "function" ? new ResizeObserver(() => redraw()) : null;
  if (resizeObserver) {
    resizeObserver.observe(canvas);
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function worldBounds() {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let maxY = 1;
    for (const room of model.rooms) {
      for (const point of room.area) {
        minX = Math.min(minX, point[0]);
        maxX = Math.max(maxX, point[0]);
        minZ = Math.min(minZ, point[1]);
        maxZ = Math.max(maxZ, point[1]);
      }
      for (const row of room.elevations) {
        for (const y of row) {
          maxY = Math.max(maxY, y || 0);
        }
      }
    }
    return {
      cx: (minX + maxX) / 2,
      cz: (minZ + maxZ) / 2,
      span: Math.max(maxX - minX, maxZ - minZ, maxY, 100),
    };
  }

  function project(x, y, z) {
    const bounds = worldBounds();
    const rect = canvas.getBoundingClientRect();
    const px = x - bounds.cx;
    const py = y;
    const pz = z - bounds.cz;
    const cosY = Math.cos(state.yaw);
    const sinY = Math.sin(state.yaw);
    const rx = px * cosY - pz * sinY;
    const rz = px * sinY + pz * cosY;
    const cosP = Math.cos(state.pitch);
    const sinP = Math.sin(state.pitch);
    const ry = py * cosP - rz * sinP;
    const depth = py * sinP + rz * cosP;
    const fit = (Math.min(rect.width, rect.height) * 0.72 * state.scale) / bounds.span;
    return {
      x: rect.width / 2 + rx * fit,
      y: rect.height / 2 - ry * fit,
      depth,
    };
  }

  function redraw() {
    resize();
    const rect = canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.fillStyle = "#d0d4d8";
    ctx.fillRect(0, 0, rect.width, rect.height);

    if (state.homeVisible && home) {
      drawHomeWireframe();
    }

    const faces = [];
    const areas = model.rooms
      .map((room) => room.area)
      .filter((area) => area && area.length > 2);
    for (const room of model.rooms) {
      const color = rgbFromInt(room.floorColor);
      for (let i = 0; i < room.cells.length; i++) {
        const cell = room.cells[i];
        const elevations = room.elevations[i];
        for (const tri of triangulatePolygon(cell)) {
          faces.push(makeFace(
            [cell[tri[0]], elevations[tri[0]] || 0],
            [cell[tri[1]], elevations[tri[1]] || 0],
            [cell[tri[2]], elevations[tri[2]] || 0],
            color
          ));
        }
        for (let j = 0; j < cell.length; j++) {
          const next = (j + 1) % cell.length;
          if (!isBorderEdge(cell[j], cell[next], areas)) {
            continue;
          }
          if ((elevations[j] || 0) <= 0 && (elevations[next] || 0) <= 0) {
            continue;
          }
          faces.push(makeFace(
            [cell[j], elevations[j] || 0],
            [cell[j], 0],
            [cell[next], 0],
            color.map((c) => c * 0.75)
          ));
          faces.push(makeFace(
            [cell[j], elevations[j] || 0],
            [cell[next], 0],
            [cell[next], elevations[next] || 0],
            color.map((c) => c * 0.75)
          ));
        }
      }
    }
    faces.sort((a, b) => a.depth - b.depth);
    for (const face of faces) {
      ctx.beginPath();
      ctx.moveTo(face.pts[0].x, face.pts[0].y);
      ctx.lineTo(face.pts[1].x, face.pts[1].y);
      ctx.lineTo(face.pts[2].x, face.pts[2].y);
      ctx.closePath();
      ctx.fillStyle = face.fill;
      ctx.fill();
      ctx.strokeStyle = "rgba(40,40,40,0.35)";
      ctx.stroke();
    }

    drawVertices();
  }

  function makeFace(a, b, c, color) {
    const p0 = project(a[0][0], a[1], a[0][1]);
    const p1 = project(b[0][0], b[1], b[0][1]);
    const p2 = project(c[0][0], c[1], c[0][1]);
    return {
      pts: [p0, p1, p2],
      depth: (p0.depth + p1.depth + p2.depth) / 3,
      fill:
        "rgb(" +
        Math.round(color[0] * 255) +
        "," +
        Math.round(color[1] * 255) +
        "," +
        Math.round(color[2] * 255) +
        ")",
    };
  }

  function drawVertices() {
    const seen = new Set();
    for (const room of model.rooms) {
      for (let i = 0; i < room.cells.length; i++) {
        const cell = room.cells[i];
        for (let k = 0; k < cell.length; k++) {
          const key = cell[k][0] + "," + cell[k][1];
          if (seen.has(key)) {
            continue;
          }
          seen.add(key);
          const p = project(cell[k][0], room.elevations[i][k] || 0, cell[k][1]);
          const picked =
            state.picked &&
            Math.hypot(state.picked.x - cell[k][0], state.picked.z - cell[k][1]) < 1e-3;
          ctx.beginPath();
          ctx.arc(p.x, p.y, picked ? 5 : 3, 0, Math.PI * 2);
          ctx.fillStyle = picked ? "#c0392b" : "#1f4e79";
          ctx.fill();
        }
      }
    }
  }

  function drawHomeWireframe() {
    ctx.save();
    ctx.strokeStyle = "rgba(60,60,60,0.45)";
    ctx.lineWidth = 1;
    const rooms = (home.getRooms && home.getRooms()) || [];
    for (const room of rooms) {
      const points = room.getPoints && room.getPoints();
      if (!points || points.length < 2) {
        continue;
      }
      ctx.beginPath();
      const first = project(points[0][0], 0, points[0][1]);
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < points.length; i++) {
        const p = project(points[i][0], 0, points[i][1]);
        ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.stroke();
    }
    const walls = (home.getWalls && home.getWalls()) || [];
    for (const wall of walls) {
      if (typeof wall.getXStart !== "function") {
        continue;
      }
      const a = project(wall.getXStart(), 0, wall.getYStart());
      const b = project(wall.getXEnd(), 0, wall.getYEnd());
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function pickAt(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best = null;
    let bestDist = PICK_RADIUS_PX;
    const seen = new Set();
    for (const room of model.rooms) {
      for (let i = 0; i < room.cells.length; i++) {
        const cell = room.cells[i];
        for (let k = 0; k < cell.length; k++) {
          const key = cell[k][0] + "," + cell[k][1];
          if (seen.has(key)) {
            continue;
          }
          seen.add(key);
          const p = project(cell[k][0], room.elevations[i][k] || 0, cell[k][1]);
          const dist = Math.hypot(p.x - x, p.y - y);
          if (dist < bestDist) {
            bestDist = dist;
            best = {
              x: cell[k][0],
              z: cell[k][1],
              y: room.elevations[i][k] || 0,
            };
          }
        }
      }
    }
    return best;
  }

  function elevationDeltaFromDrag(dy) {
    const bounds = worldBounds();
    const rect = canvas.getBoundingClientRect();
    const fit = (Math.min(rect.width, rect.height) * 0.72 * state.scale) / bounds.span;
    return -dy / Math.max(fit, 0.05);
  }

  function onPointerDown(ev) {
    try {
      canvas.setPointerCapture(ev.pointerId);
    } catch (_) {
      /* capture can fail if the pointer is already released */
    }
    state.pointerId = ev.pointerId;
    state.startX = ev.clientX;
    state.startY = ev.clientY;
    state.lastX = ev.clientX;
    state.lastY = ev.clientY;
    state.moved = false;
    state.elevatedPoints = [];
    const hit = pickAt(ev.clientX, ev.clientY);
    if (hit && (ev.button === 0 || ev.button === 2)) {
      state.picked = hit;
      state.previous = copyElevations(model);
      state.escapeSnapshot = state.previous;
      state.dragging = ev.button === 0;
      state.rightCopy = ev.button === 2;
      state.orbiting = false;
      if (state.rightCopy) {
        const elevation = callbacks.getCopyElevation && callbacks.getCopyElevation();
        if (elevation != null) {
          setElevationAt(model, hit.x, hit.z, elevation);
          state.picked = findVertex(model, hit.x, hit.z, 1e-3) || hit;
          state.elevatedPoints.push({ x: hit.x, z: hit.z });
        }
      }
      callbacks.onPick && callbacks.onPick(state.picked);
      redraw();
    } else if (ev.button === 0) {
      state.orbiting = true;
      state.dragging = false;
      state.picked = null;
      callbacks.onPick && callbacks.onPick(null);
      redraw();
    }
  }

  function onPointerMove(ev) {
    if (state.pointerId !== ev.pointerId) {
      return;
    }
    const dx = ev.clientX - state.lastX;
    const dy = ev.clientY - state.lastY;
    if (Math.hypot(ev.clientX - state.startX, ev.clientY - state.startY) > 2) {
      state.moved = true;
    }
    if (state.dragging && state.picked && state.previous) {
      const delta = elevationDeltaFromDrag(ev.clientY - state.startY);
      const opts = callbacks.getEditOptions ? callbacks.getEditOptions() : {};
      opts.viewYaw = state.yaw;
      state.picked =
        applyElevationDelta(model, state.picked, state.previous, delta, opts) ||
        state.picked;
      callbacks.onPick && callbacks.onPick(state.picked);
      redraw();
    } else if (state.rightCopy && state.moved) {
      const hit = pickAt(ev.clientX, ev.clientY);
      const elevation = callbacks.getCopyElevation && callbacks.getCopyElevation();
      if (hit && elevation != null) {
        setElevationAt(model, hit.x, hit.z, elevation);
        state.picked = findVertex(model, hit.x, hit.z, 1e-3) || hit;
        const last = state.elevatedPoints[state.elevatedPoints.length - 1];
        if (!last || last.x !== hit.x || last.z !== hit.z) {
          state.elevatedPoints.push({ x: hit.x, z: hit.z });
        }
        callbacks.onPick && callbacks.onPick(state.picked);
        redraw();
      }
    } else if (state.orbiting) {
      if (ev.altKey) {
        state.scale = Math.max(0.4, Math.min(3, state.scale * Math.exp(-dy * 0.01)));
      } else {
        state.yaw += dx * 0.02;
        state.pitch = Math.max(-Math.PI / 2, Math.min(0, state.pitch - dy * 0.02));
      }
      redraw();
    }
    state.lastX = ev.clientX;
    state.lastY = ev.clientY;
  }

  function onPointerUp(ev) {
    if (state.pointerId !== ev.pointerId) {
      return;
    }
    if ((state.dragging || state.rightCopy) && state.moved && state.previous) {
      callbacks.onCommit && callbacks.onCommit(state.previous);
      const first = state.elevatedPoints[0];
      const last = state.elevatedPoints[state.elevatedPoints.length - 1];
      const closed =
        first &&
        last &&
        state.elevatedPoints.length > 2 &&
        Math.hypot(first.x - last.x, first.z - last.z) < 1e-3;
      if (state.rightCopy && closed) {
        const elevation = callbacks.getCopyElevation && callbacks.getCopyElevation();
        const contour = state.elevatedPoints;
        if (
          elevation != null &&
          callbacks.confirmPolygon &&
          callbacks.confirmPolygon()
        ) {
          const before = copyElevations(model);
          if (elevateInsidePolygon(model, contour, elevation)) {
            callbacks.onCommit && callbacks.onCommit(before);
          }
        }
      }
    }
    state.dragging = false;
    state.orbiting = false;
    state.rightCopy = false;
    state.pointerId = null;
    state.previous = null;
    redraw();
  }

  function onWheel(ev) {
    ev.preventDefault();
    state.scale = Math.max(
      0.4,
      Math.min(3, state.scale * Math.exp(-ev.deltaY * 0.0015))
    );
    redraw();
  }

  function onKeyDown(ev) {
    if (ev.key === "Escape" && state.escapeSnapshot) {
      restoreElevations(model, state.escapeSnapshot);
      state.dragging = false;
      state.rightCopy = false;
      callbacks.onPick && callbacks.onPick(state.picked);
      redraw();
      ev.preventDefault();
    }
  }

  function onContextMenu(ev) {
    ev.preventDefault();
  }

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("keydown", onKeyDown);
  canvas.addEventListener("contextmenu", onContextMenu);
  window.addEventListener("resize", redraw);

  redraw();

  return {
    redraw,
    getViewYaw: () => state.yaw,
    setHomeVisible(visible) {
      state.homeVisible = !!visible;
      redraw();
    },
    getPicked: () => state.picked,
    setPickedElevation(elevation) {
      if (!state.picked) {
        return;
      }
      const previous = copyElevations(model);
      const opts = callbacks.getEditOptions ? callbacks.getEditOptions() : {};
      opts.viewYaw = state.yaw;
      const delta = elevation - state.picked.y;
      state.picked =
        applyElevationDelta(model, state.picked, previous, delta, opts) ||
        state.picked;
      callbacks.onCommit && callbacks.onCommit(previous);
      callbacks.onPick && callbacks.onPick(state.picked);
      redraw();
    },
    dispose() {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("keydown", onKeyDown);
      canvas.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("resize", redraw);
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
    },
  };
}
