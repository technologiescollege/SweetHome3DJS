/*
 * Editable terrain state ported from TerrainPreviewComponent:
 * influence falloff, row modification, reset, undo snapshots, room properties.
 */

import {
  TERRAIN_ELEVATION_KEY_PREFIX,
  TERRAIN_GRID_SIZE_KEY,
  exportTerrainMesh,
  formatElevation,
  getVertexElevationKey,
  loadCellElevations,
  pointInPolygon,
  readGridSize,
  subdivideRoom,
} from "./TerrainMesh.js";

/**
 * @param {*[]} rooms selected Room instances
 * @returns {{ rooms: object[], gridSize: number }}
 */
export function createTerrainModel(rooms) {
  const gridSize = readGridSize(rooms);
  const polygons = rooms.map((room) =>
    (room.getPoints() || []).map((p) => [p[0], p[1]])
  );
  const modelRooms = rooms.map((room, index) => {
    const later = polygons.slice(index + 1);
    const points = polygons[index];
    const subdivided = subdivideRoom(points, gridSize, later);
    return {
      sourceRoom: room,
      area: subdivided.area,
      cells: subdivided.cells,
      elevations: loadCellElevations(room, subdivided.cells),
      floorColor:
        typeof room.getFloorColor === "function" ? room.getFloorColor() : null,
      gridSize,
    };
  });
  return { rooms: modelRooms, gridSize };
}

/**
 * @param {{ rooms: object[] }} model
 * @returns {number[][][]}
 */
export function copyElevations(model) {
  return model.rooms.map((room) => room.elevations.map((row) => row.slice()));
}

/**
 * @param {{ rooms: object[] }} model
 * @param {number[][][]} snapshot
 */
export function restoreElevations(model, snapshot) {
  model.rooms.forEach((room, i) => {
    const source = snapshot[i] || [];
    room.elevations = source.map((row) => row.slice());
  });
}

/**
 * @param {{ rooms: object[] }} model
 */
export function resetElevations(model) {
  for (const room of model.rooms) {
    room.elevations = room.cells.map((cell) => cell.map(() => 0));
  }
}

/**
 * Nearest mesh vertex to a plan point.
 * @param {{ rooms: object[] }} model
 * @param {number} x
 * @param {number} z
 * @param {number} [maxDistance=1e9]
 * @returns {{ x: number, z: number, y: number }|null}
 */
export function findVertex(model, x, z, maxDistance) {
  let best = null;
  let bestDist = maxDistance == null ? Infinity : maxDistance;
  for (const room of model.rooms) {
    for (let i = 0; i < room.cells.length; i++) {
      const cell = room.cells[i];
      const elevations = room.elevations[i];
      for (let k = 0; k < cell.length; k++) {
        const dist = Math.hypot(cell[k][0] - x, cell[k][1] - z);
        if (dist < bestDist) {
          bestDist = dist;
          best = { x: cell[k][0], z: cell[k][1], y: elevations[k] || 0 };
        }
      }
    }
  }
  return best;
}

/**
 * Apply the Java influence rule around a picked vertex.
 * @param {{ rooms: object[] }} model
 * @param {{ x: number, z: number }} picked
 * @param {number[][][]} previous
 * @param {number} elevationDelta
 * @param {{ multiplePoints: boolean, rowModification: boolean, influenceRadius: number, viewYaw: number }} opts
 * @returns {{ x: number, z: number, y: number }|null} updated picked vertex
 */
export function applyElevationDelta(model, picked, previous, elevationDelta, opts) {
  if (!picked || !elevationDelta) {
    return picked;
  }
  const multiple = !!(opts && opts.multiplePoints);
  const row = !!(opts && opts.rowModification) && multiple;
  const influenceRadius = Math.max(1, (opts && opts.influenceRadius) || 500);
  const yaw = (opts && opts.viewYaw) || 0;
  const deviationSquare = (influenceRadius / 10) * (influenceRadius / 10) * 6;
  let updatedPicked = null;

  model.rooms.forEach((room, roomIndex) => {
    const previousRoom = previous[roomIndex] || [];
    for (let j = 0; j < room.cells.length; j++) {
      const cell = room.cells[j];
      const previousElevations = previousRoom[j] || cell.map(() => 0);
      for (let k = 0; k < cell.length; k++) {
        const point = cell[k];
        const distance = row
          ? distanceToRow(picked, yaw, point[0], point[1])
          : Math.hypot(picked.x - point[0], picked.z - point[1]);
        const vertexDelta = normalDistribution(distance, deviationSquare) * elevationDelta;
        let elevation = previousElevations[k] || 0;
        const sameVertex = distance < 1e-3;
        if ((!multiple && sameVertex) || (multiple && Math.abs(vertexDelta) >= 1)) {
          elevation = Math.max(0, elevation + vertexDelta);
        }
        room.elevations[j][k] = elevation;
        if (sameVertex) {
          updatedPicked = { x: point[0], z: point[1], y: elevation };
        }
      }
    }
  });
  return updatedPicked || findVertex(model, picked.x, picked.z, 1e-3);
}

/**
 * Set every occurrence of a plan vertex to an absolute elevation.
 * @param {{ rooms: object[] }} model
 * @param {number} x
 * @param {number} z
 * @param {number} elevation
 * @returns {boolean}
 */
export function setElevationAt(model, x, z, elevation) {
  let updated = false;
  const value = Math.max(0, elevation);
  for (const room of model.rooms) {
    for (let j = 0; j < room.cells.length; j++) {
      const cell = room.cells[j];
      for (let k = 0; k < cell.length; k++) {
        if (
          Math.hypot(cell[k][0] - x, cell[k][1] - z) < 1e-3 &&
          room.elevations[j][k] !== value
        ) {
          room.elevations[j][k] = value;
          updated = true;
        }
      }
    }
  }
  return updated;
}

/**
 * Raise every vertex inside a closed contour.
 * @param {{ rooms: object[] }} model
 * @param {Array<{x:number,z:number}>} contour
 * @param {number} elevation
 * @returns {boolean}
 */
export function elevateInsidePolygon(model, contour, elevation) {
  if (!contour || contour.length < 4) {
    return false;
  }
  const first = contour[0];
  const last = contour[contour.length - 1];
  if (Math.hypot(first.x - last.x, first.z - last.z) > 1e-3) {
    return false;
  }
  const ring = contour.map((p) => [p.x, p.z]);
  const value = Math.max(0, elevation);
  let updated = false;
  for (const room of model.rooms) {
    for (let j = 0; j < room.cells.length; j++) {
      const cell = room.cells[j];
      for (let k = 0; k < cell.length; k++) {
        if (
          pointInPolygon(cell[k][0], cell[k][1], ring) &&
          room.elevations[j][k] !== value
        ) {
          room.elevations[j][k] = value;
          updated = true;
        }
      }
    }
  }
  return updated;
}

/**
 * Write edited elevations onto the real rooms (positive values only, like Java).
 * @param {*[]} rooms
 * @param {{ rooms: object[], gridSize: number }} model
 */
export function writeElevationsToRooms(rooms, model) {
  rooms.forEach((room, index) => {
    clearTerrainProperties(room);
    const edited = model.rooms[index];
    if (!edited) {
      return;
    }
    let wrote = false;
    for (let j = 0; j < edited.cells.length; j++) {
      const cell = edited.cells[j];
      for (let k = 0; k < cell.length; k++) {
        const elevation = edited.elevations[j][k] || 0;
        if (elevation > 0) {
          room.setProperty(
            getVertexElevationKey(cell[k][0], cell[k][1]),
            formatElevation(elevation)
          );
          wrote = true;
        }
      }
    }
    if (wrote) {
      room.setProperty(TERRAIN_GRID_SIZE_KEY, String(model.gridSize));
    }
  });
}

/**
 * @param {*} room
 */
export function clearTerrainProperties(room) {
  const names = (room.getPropertyNames && room.getPropertyNames()) || [];
  for (const name of names.slice()) {
    if (
      name.indexOf(TERRAIN_ELEVATION_KEY_PREFIX) === 0 ||
      name === TERRAIN_GRID_SIZE_KEY
    ) {
      room.setProperty(name, null);
    }
  }
}

/**
 * @param {{ rooms: object[] }} model
 * @returns {ReturnType<typeof exportTerrainMesh>}
 */
export function exportModelMesh(model) {
  return exportTerrainMesh(model);
}

/**
 * Bounds of selected room polygons, used to place the furniture piece.
 * @param {*[]} rooms
 * @returns {{ x: number, y: number }}
 */
export function roomsCenter(rooms) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const room of rooms) {
    for (const point of room.getPoints() || []) {
      minX = Math.min(minX, point[0]);
      maxX = Math.max(maxX, point[0]);
      minY = Math.min(minY, point[1]);
      maxY = Math.max(maxY, point[1]);
    }
  }
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
}

function normalDistribution(distance, deviationSquare) {
  return Math.exp((-distance * distance) / 2 / deviationSquare);
}

function distanceToRow(picked, yaw, x, z) {
  const x2 = picked.x + Math.cos(yaw);
  const z2 = picked.z - Math.sin(yaw);
  const dx = x2 - picked.x;
  const dz = z2 - picked.z;
  const length = Math.hypot(dx, dz) || 1;
  return Math.abs((x - picked.x) * dz - (z - picked.z) * dx) / length;
}
