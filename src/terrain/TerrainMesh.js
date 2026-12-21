/*
 * TerrainMesh.js
 *
 * Geometry port of RoomsTerrainGeneratorPlugin Terrain3D
 * (TerrainGenerator 1.2.2, Space Mushrooms, GPL):
 * computeTerrainPoints / computeTerrainPartGeometry / computeTerrainBorderGeometry.
 *
 * Elevations come from per-vertex room properties, not from preset shapes.
 * Units: centimeters. Axes: x/z plan, y up.
 */

export const DEFAULT_GRID_SIZE = 50;
export const TERRAIN_ELEVATION_KEY_PREFIX = "terrainElevationAt";
export const TERRAIN_GRID_SIZE_KEY = "terrainGridSize";
/** Thin base so elevation-0 faces sit above the room floor instead of z-fighting it. */
export const TERRAIN_BASE_THICKNESS = 1;

const DEFAULT_FLOOR = [0.72, 0.62, 0.42];
const SIDE_SHADE = 0.82;

/**
 * Property key used by the Java plug-in for one vertex elevation.
 * @param {number} x
 * @param {number} z
 * @returns {string}
 */
export function getVertexElevationKey(x, z) {
  return (
    TERRAIN_ELEVATION_KEY_PREFIX +
    "(" +
    formatCoord(x) +
    "," +
    formatCoord(z) +
    ")"
  );
}

/**
 * @param {number} n
 * @returns {string}
 */
export function formatCoord(n) {
  // Java DecimalFormat(".00", Locale.US) omits a leading zero: 0 → ".00".
  const rounded = Math.round(n * 100) / 100;
  const sign = rounded < 0 ? "-" : "";
  return sign + Math.abs(rounded).toFixed(2).replace(/^0/, "");
}

/**
 * Snap a plan coordinate to the 0.01 cm grid used by property keys.
 * @param {number} n
 * @returns {number}
 */
export function snapCoord(n) {
  return Math.round(n * 100) / 100;
}

/**
 * @param {number} n
 * @returns {string}
 */
export function formatElevation(n) {
  const rounded = Math.round(n * 1000) / 1000;
  return String(rounded);
}

/**
 * Grid size stored on the first room that has the property, else 50 cm.
 * @param {Array<{getProperty?: function(string): (string|null)}>} rooms
 * @returns {number}
 */
export function readGridSize(rooms) {
  for (const room of rooms || []) {
    const raw = room && typeof room.getProperty === "function"
      ? room.getProperty(TERRAIN_GRID_SIZE_KEY)
      : null;
    const value = raw != null ? parseFloat(raw) : NaN;
    if (Number.isFinite(value) && value > 0) {
      return value;
    }
  }
  return DEFAULT_GRID_SIZE;
}

/**
 * Subdivide one room polygon into grid cells, optionally dropping cells
 * whose centroid lies inside a later selected room (Java Area.subtract).
 * @param {number[][]} points
 * @param {number} gridSize
 * @param {number[][][]} [laterRoomPolygons]
 * @returns {{ cells: number[][][], area: number[][] }}
 */
export function subdivideRoom(points, gridSize, laterRoomPolygons) {
  const ring = ensureCcw(points);
  let xMin = Infinity;
  let xMax = -Infinity;
  let zMin = Infinity;
  let zMax = -Infinity;
  for (const p of ring) {
    xMin = Math.min(xMin, p[0]);
    xMax = Math.max(xMax, p[0]);
    zMin = Math.min(zMin, p[1]);
    zMax = Math.max(zMax, p[1]);
  }
  xMin -= xMin < 0 ? (xMin % gridSize) + gridSize : xMin % gridSize;
  zMin -= zMin < 0 ? (zMin % gridSize) + gridSize : zMin % gridSize;

  const cells = [];
  for (let xSquare = xMin; xSquare < xMax; xSquare += gridSize) {
    for (let zSquare = zMin; zSquare < zMax; zSquare += gridSize) {
      const square = [
        [xSquare, zSquare],
        [xSquare + gridSize, zSquare],
        [xSquare + gridSize, zSquare + gridSize],
        [xSquare, zSquare + gridSize],
      ];
      const clipped = clipPolygon(ring, square);
      if (clipped.length < 3 || Math.abs(signedArea(clipped)) <= 1e-3) {
        continue;
      }
      const cell = dedupeRing(ensureCcw(clipped).map((p) => [snapCoord(p[0]), snapCoord(p[1])]));
      if (cell.length < 3 || Math.abs(signedArea(cell)) <= 1e-3) {
        continue;
      }
      if (laterRoomPolygons && laterRoomPolygons.length) {
        const c = cellCentroid(cell);
        let covered = false;
        for (const other of laterRoomPolygons) {
          if (pointInPolygon(c[0], c[1], other)) {
            covered = true;
            break;
          }
        }
        if (covered) {
          continue;
        }
      }
      cells.push(cell);
    }
  }
  return { cells, area: ring };
}

/**
 * Elevations for each cell vertex, read from room properties.
 * @param {*} room
 * @param {number[][][]} cells
 * @returns {number[][]}
 */
export function loadCellElevations(room, cells) {
  return cells.map((cell) =>
    cell.map((point) => {
      if (!room || typeof room.getProperty !== "function") {
        return 0;
      }
      const raw =
        room.getProperty(getVertexElevationKey(point[0], point[1])) ||
        room.getProperty(
          TERRAIN_ELEVATION_KEY_PREFIX +
            "(" +
            point[0].toFixed(2) +
            "," +
            point[1].toFixed(2) +
            ")"
        );
      const value = raw != null ? parseFloat(raw) : NaN;
      return Number.isFinite(value) ? value : 0;
    })
  );
}

/**
 * Build OBJ/MTL from an edited terrain model.
 * @param {{ rooms: Array<{ cells: number[][][], elevations: number[][], area: number[][], floorColor?: number|null }> }} model
 * @returns {{ objText: string, mtlText: string, bounds: object, center: {x:number,z:number}, cutOutShape: null }}
 */
export function exportTerrainMesh(model) {
  const rooms = (model && model.rooms) || [];
  const areas = rooms.map((room) => room.area).filter((area) => area && area.length > 2);
  if (!areas.length) {
    throw new Error("Empty terrain");
  }

  const topVerts = [];
  const topFaces = [];
  const sideVerts = [];
  const sideFaces = [];
  const mtlParts = [];
  let materialIndex = 0;

  for (const room of rooms) {
    const color = rgbFromInt(room.floorColor);
    const topName = "Terrain" + materialIndex;
    const sideName = "TerrainSide" + materialIndex;
    materialIndex += 1;
    mtlParts.push(
      "newmtl " + topName + "\nKd " + color.join(" ") + "\n" +
      "newmtl " + sideName + "\nKd " +
        color.map((c) => round3(c * SIDE_SHADE)).join(" ") +
        "\n"
    );

    const roomTopStart = topVerts.length;
    const roomSideStart = sideVerts.length;
    const roomTopFaces = [];
    const roomSideFaces = [];

    for (let i = 0; i < room.cells.length; i++) {
      const cell = room.cells[i];
      const elevations = room.elevations[i] || cell.map(() => 0);
      const base = topVerts.length;
      for (let k = 0; k < cell.length; k++) {
        topVerts.push({ x: cell[k][0], y: elevations[k] || 0, z: cell[k][1] });
      }
      for (const tri of triangulatePolygon(cell)) {
        // Plan CCW becomes clockwise once plan Y is mapped to 3D Z (Y up).
        // Reverse so generated normals point up and back-face culling keeps the surface.
        roomTopFaces.push([base + tri[0], base + tri[2], base + tri[1]]);
      }
      for (let j = 0; j < cell.length; j++) {
        const next = j < cell.length - 1 ? j + 1 : 0;
        if (!isBorderEdge(cell[j], cell[next], areas)) {
          continue;
        }
        // Always close the outline: the base drops below y=0 so ModelManager
        // lifts flat faces above the coplanar room floor.
        const s = sideVerts.length;
        const baseY = -TERRAIN_BASE_THICKNESS;
        sideVerts.push(
          { x: cell[j][0], y: elevations[j] || 0, z: cell[j][1] },
          { x: cell[j][0], y: baseY, z: cell[j][1] },
          { x: cell[next][0], y: baseY, z: cell[next][1] },
          { x: cell[next][0], y: elevations[next] || 0, z: cell[next][1] }
        );
        roomSideFaces.push([s, s + 2, s + 1], [s, s + 3, s + 2]);
      }
    }

    topFaces.push({ name: topName, faces: roomTopFaces, start: roomTopStart });
    sideFaces.push({ name: sideName, faces: roomSideFaces, start: roomSideStart });
  }

  if (!topVerts.length) {
    throw new Error("Empty terrain");
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const all = topVerts.concat(sideVerts);
  for (const v of all) {
    minX = Math.min(minX, v.x);
    maxX = Math.max(maxX, v.x);
    minY = Math.min(minY, v.y);
    maxY = Math.max(maxY, v.y);
    minZ = Math.min(minZ, v.z);
    maxZ = Math.max(maxZ, v.z);
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  for (const v of all) {
    v.x -= cx;
    v.z -= cz;
  }

  const lines = ["mtllib terrain.mtl", "o Terrain"];
  for (const v of topVerts) {
    lines.push(fmtV(v));
  }
  for (const v of sideVerts) {
    lines.push(fmtV(v));
  }
  for (const group of topFaces) {
    lines.push("usemtl " + group.name);
    for (const f of group.faces) {
      lines.push("f " + (f[0] + 1) + " " + (f[1] + 1) + " " + (f[2] + 1));
    }
  }
  const sideOffset = topVerts.length;
  for (const group of sideFaces) {
    lines.push("usemtl " + group.name);
    for (const f of group.faces) {
      lines.push(
        "f " +
          (sideOffset + f[0] + 1) +
          " " +
          (sideOffset + f[1] + 1) +
          " " +
          (sideOffset + f[2] + 1)
      );
    }
  }

  return {
    objText: lines.join("\n") + "\n",
    mtlText: mtlParts.join(""),
    bounds: {
      width: Math.max(0.01, maxX - minX),
      depth: Math.max(0.01, maxZ - minZ),
      height: Math.max(0.01, maxY - minY),
      minX: minX - cx,
      maxX: maxX - cx,
      minZ: minZ - cz,
      maxZ: maxZ - cz,
    },
    cutOutShape: null,
    center: { x: cx, z: cz },
  };
}

/**
 * @param {number|null|undefined} color
 * @returns {number[]}
 */
export function rgbFromInt(color) {
  if (color == null || !Number.isFinite(color)) {
    return DEFAULT_FLOOR.slice();
  }
  const n = color >>> 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 0.0) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function fmtV(v) {
  return "v " + round3(v.x) + " " + round3(v.y) + " " + round3(v.z);
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function ensureCcw(points) {
  const pts = points.map((p) => [p[0], p[1]]);
  if (signedArea(pts) < 0) {
    pts.reverse();
  }
  return pts;
}

function signedArea(points) {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    a += points[i][0] * points[j][1] - points[j][0] * points[i][1];
  }
  return a / 2;
}

function cellCentroid(cell) {
  let x = 0;
  let y = 0;
  for (const p of cell) {
    x += p[0];
    y += p[1];
  }
  return [x / cell.length, y / cell.length];
}

function clipPolygon(subject, clip) {
  let output = subject.map((p) => [p[0], p[1]]);
  for (let i = 0; i < clip.length; i++) {
    const a = clip[i];
    const b = clip[(i + 1) % clip.length];
    const input = output;
    output = [];
    if (!input.length) {
      break;
    }
    let prev = input[input.length - 1];
    for (const cur of input) {
      const curIn = isLeft(a, b, cur) >= -1e-9;
      const prevIn = isLeft(a, b, prev) >= -1e-9;
      if (curIn) {
        if (!prevIn) {
          const hit = lineIntersect(prev, cur, a, b);
          if (hit) {
            output.push(hit);
          }
        }
        output.push(cur);
      } else if (prevIn) {
        const hit = lineIntersect(prev, cur, a, b);
        if (hit) {
          output.push(hit);
        }
      }
      prev = cur;
    }
  }
  return dedupeRing(output);
}

function isLeft(a, b, p) {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
}

function lineIntersect(p1, p2, a, b) {
  const d = (p2[0] - p1[0]) * (b[1] - a[1]) - (p2[1] - p1[1]) * (b[0] - a[0]);
  if (Math.abs(d) < 1e-12) {
    return null;
  }
  const t =
    ((a[0] - p1[0]) * (b[1] - a[1]) - (a[1] - p1[1]) * (b[0] - a[0])) / d;
  return [p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])];
}

function dedupeRing(pts) {
  const out = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(last[0] - p[0], last[1] - p[1]) > 1e-6) {
      out.push(p);
    }
  }
  if (out.length > 1) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-6) {
      out.pop();
    }
  }
  return out;
}

/**
 * True when a cell edge lies on the terrain outline.
 * @param {number[]} p1
 * @param {number[]} p2
 * @param {number[][][]} areas
 * @returns {boolean}
 */
export function isBorderEdge(p1, p2, areas) {
  const mx = (p1[0] + p2[0]) / 2;
  const my = (p1[1] + p2[1]) / 2;
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * 1e-2;
  const ny = (dx / len) * 1e-2;
  const outsideA = !pointInAny([mx + nx, my + ny], areas);
  const outsideB = !pointInAny([mx - nx, my - ny], areas);
  return outsideA || outsideB;
}

function pointInAny(p, areas) {
  for (const poly of areas) {
    if (pointInPolygon(p[0], p[1], poly)) {
      return true;
    }
  }
  return false;
}

/**
 * Ear-clip a simple plan polygon into triangles.
 * @param {number[][]} points
 * @returns {number[][]}
 */
export function triangulatePolygon(points) {
  const n = points.length;
  if (n < 3) {
    return [];
  }
  if (n === 3) {
    return [[0, 1, 2]];
  }
  const idx = [];
  for (let i = 0; i < n; i++) {
    idx.push(i);
  }
  const faces = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < n * n) {
    let earFound = false;
    for (let i = 0; i < idx.length; i++) {
      const i0 = idx[(i + idx.length - 1) % idx.length];
      const i1 = idx[i];
      const i2 = idx[(i + 1) % idx.length];
      const a = points[i0];
      const b = points[i1];
      const c = points[i2];
      if (isLeft(a, b, c) <= 0) {
        continue;
      }
      let hasPoint = false;
      for (let k = 0; k < idx.length; k++) {
        const ik = idx[k];
        if (ik === i0 || ik === i1 || ik === i2) {
          continue;
        }
        if (pointInTriangle(points[ik], a, b, c)) {
          hasPoint = true;
          break;
        }
      }
      if (hasPoint) {
        continue;
      }
      faces.push([i0, i1, i2]);
      idx.splice(i, 1);
      earFound = true;
      break;
    }
    if (!earFound) {
      for (let i = 1; i < idx.length - 1; i++) {
        faces.push([idx[0], idx[i], idx[i + 1]]);
      }
      break;
    }
  }
  if (idx.length === 3) {
    faces.push([idx[0], idx[1], idx[2]]);
  }
  return faces;
}

function pointInTriangle(p, a, b, c) {
  const b1 = isLeft(a, b, p) >= -1e-9;
  const b2 = isLeft(b, c, p) >= -1e-9;
  const b3 = isLeft(c, a, p) >= -1e-9;
  return b1 === b2 && b2 === b3;
}
