/*
 * Room selection, hole detection and built-in roof samples (GenerateRoof 5.3.1).
 */
import { Room } from "../SweetHome3D";
import { ROOF_MODEL } from "./RoofParm.js";

export const ROOF_EXAMPLES = [
  { id: "SIMPLE_SHAPE", name: "Toit simple", polygons: [[[0, 0], [400, 0], [400, 800], [0, 800]]] },
  { id: "L_SHAPE", name: "Toit en L", polygons: [[[500, 0], [1100, 0], [1100, 300], [900, 300], [900, 800], [500, 800]]] },
  { id: "C_SHAPE", name: "Toit en C", polygons: [[[0, 900], [601, 900], [601, 1200], [401, 1200], [401, 1482], [516, 1482], [516, 1700], [0, 1700]]] },
  { id: "D_SHAPE", name: "Toit en D", polygons: [
    [[1887, 901], [2123, 1105], [2123, 1478], [1887, 1700], [1400, 1700], [1400, 901]],
    [[1600, 1450], [1852, 1450], [1852, 1151], [1600, 1151]],
  ] },
  { id: "F_SHAPE", name: "Toit en F", polygons: [[[704, 900], [1304, 900], [1304, 1200], [1100, 1200], [1100, 1438], [1000, 1438], [1000, 1700], [704, 1700]]] },
  { id: "S_SHAPE", name: "Toit en S", polygons: [[[2000, 0], [2500, 0], [2500, 350], [2700, 350], [2700, 800], [2200, 800], [2200, 400], [2000, 400]]] },
  { id: "T_SHAPE", name: "Toit en T", polygons: [[[1200, 0], [1900, 0], [1900, 300], [1700, 300], [1700, 800], [1350, 800], [1350, 400], [1200, 400]]] },
];

function signedArea(points) {
  let area = 0;
  for (let i = 1; i < points.length; i++) {
    area += points[i][0] * points[i - 1][1];
    area -= points[i][1] * points[i - 1][0];
  }
  area += points[0][0] * points[points.length - 1][1];
  area -= points[0][1] * points[points.length - 1][0];
  return area / 2;
}

function copyPoints(points) {
  return points.map((p) => [p[0], p[1]]);
}

function pointInPolygon(points, x, y) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const xi = points[i][0];
    const yi = points[i][1];
    const xj = points[j][0];
    const yj = points[j][1];
    const hit = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 0.0) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

/**
 * Largest room is the outer contour. Rooms fully inside become holes.
 * Outer contour is clockwise in Sweet Home 3D, holes are counter-clockwise.
 * @param {Array<{points:number[][], area:number}>} rooms
 */
export function prepareRoomPolygons(rooms) {
  if (!rooms.length) {
    return [];
  }
  const sorted = rooms.slice().sort((a, b) => b.area - a.area);
  const main = copyPoints(sorted[0].points);
  if (signedArea(main) >= 0) {
    main.reverse();
  }
  const polygons = [main];
  for (let i = 1; i < sorted.length; i++) {
    const hole = copyPoints(sorted[i].points);
    const inside = hole.every((p) => pointInPolygon(main, p[0], p[1]));
    if (!inside) {
      continue;
    }
    if (signedArea(hole) < 0) {
      hole.reverse();
    }
    polygons.push(hole);
  }
  return polygons;
}

export function getSelectedRooms(home) {
  const selected = home.getSelectedItems() || [];
  const rooms = [];
  for (let i = 0; i < selected.length; i++) {
    if (selected[i] instanceof Room) {
      rooms.push(selected[i]);
    }
  }
  return rooms;
}

export function roomRecords(rooms) {
  return rooms.map((room) => ({
    points: room.getPoints(),
    area: typeof room.getArea === "function" ? room.getArea() : 0,
    level: typeof room.getLevel === "function" ? room.getLevel() : null,
  }));
}

export function getSelectedRoof(home) {
  const selected = home.getSelectedItems() || [];
  const furniture = [];
  for (let i = 0; i < selected.length; i++) {
    const item = selected[i];
    if (item && typeof item.getProperty === "function" && item.getProperty(ROOF_MODEL)) {
      furniture.push(item);
    }
  }
  return furniture.length === 1 ? furniture[0] : null;
}

function isRoofLevel(level) {
  return !!(level && typeof level.getProperty === "function" && level.getProperty("ROOF_LEVEL"));
}

/**
 * Level that carries the walls. The roof level itself is ignored.
 * @param {*} home
 */
export function baseRoofLevel(home) {
  const selected = home.getSelectedLevel ? home.getSelectedLevel() : null;
  if (selected && !isRoofLevel(selected)) {
    return selected;
  }
  const levels = home.getLevels ? home.getLevels() : [];
  for (let i = 0; i < levels.length; i++) {
    if (!isRoofLevel(levels[i])) {
      return levels[i];
    }
  }
  return null;
}

function itemOnLevel(item, level) {
  const itemLevel = item && typeof item.getLevel === "function" ? item.getLevel() : null;
  if (!level) {
    return itemLevel == null || !isRoofLevel(itemLevel);
  }
  if (itemLevel === level) {
    return true;
  }
  if (itemLevel == null) {
    return (level.getElevation ? level.getElevation() : 0) === 0;
  }
  return false;
}

function pointKey(x, y) {
  return Math.round(x) + ":" + Math.round(y);
}

function wallLoops(walls) {
  const nodes = new Map();
  function node(x, y) {
    const key = pointKey(x, y);
    if (!nodes.has(key)) {
      nodes.set(key, { x: x, y: y, edges: [] });
    }
    return nodes.get(key);
  }
  for (let i = 0; i < walls.length; i++) {
    const wall = walls[i];
    const a = node(wall.getXStart(), wall.getYStart());
    const b = node(wall.getXEnd(), wall.getYEnd());
    a.edges.push({ to: b, wall: wall, used: false });
    b.edges.push({ to: a, wall: wall, used: false });
  }
  const loops = [];
  nodes.forEach((start) => {
    for (let e = 0; e < start.edges.length; e++) {
      const first = start.edges[e];
      if (first.used) {
        continue;
      }
      const points = [[start.x, start.y]];
      let current = start;
      let edge = first;
      let guard = 0;
      while (edge && !edge.used && guard++ < walls.length + 2) {
        edge.used = true;
        const reverse = edge.to.edges.find((candidate) => candidate.wall === edge.wall);
        if (reverse) {
          reverse.used = true;
        }
        current = edge.to;
        if (current === start) {
          break;
        }
        points.push([current.x, current.y]);
        edge = current.edges.find((candidate) => !candidate.used) || null;
      }
      if (current === start && points.length >= 3) {
        loops.push(points);
      }
    }
  });
  return loops;
}

function offsetPolygon(points, distance) {
  if (!distance || points.length < 3) {
    return points;
  }
  const clockwise = signedArea(points) < 0;
  const shifted = [];
  for (let i = 0; i < points.length; i++) {
    const prev = points[(i + points.length - 1) % points.length];
    const curr = points[i];
    const next = points[(i + 1) % points.length];
    const e1x = curr[0] - prev[0];
    const e1y = curr[1] - prev[1];
    const e2x = next[0] - curr[0];
    const e2y = next[1] - curr[1];
    const len1 = Math.hypot(e1x, e1y) || 1;
    const len2 = Math.hypot(e2x, e2y) || 1;
    const sign = clockwise ? -1 : 1;
    const n1x = (sign * -e1y) / len1;
    const n1y = (sign * e1x) / len1;
    const n2x = (sign * -e2y) / len2;
    const n2y = (sign * e2x) / len2;
    const p1x = curr[0] + n1x * distance;
    const p1y = curr[1] + n1y * distance;
    const p2x = curr[0] + n2x * distance;
    const p2y = curr[1] + n2y * distance;
    const denom = e1x * e2y - e1y * e2x;
    if (Math.abs(denom) < 1e-6) {
      shifted.push([p1x, p1y]);
      continue;
    }
    const t = ((p2x - p1x) * e2y - (p2y - p1y) * e2x) / denom;
    shifted.push([p1x + e1x * t, p1y + e1y * t]);
  }
  return shifted;
}

function wallBoundsPolygon(walls) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let expand = 0;
  for (let i = 0; i < walls.length; i++) {
    const wall = walls[i];
    const half = (wall.getThickness ? wall.getThickness() : 0) / 2;
    expand = Math.max(expand, half);
    minX = Math.min(minX, wall.getXStart(), wall.getXEnd());
    minY = Math.min(minY, wall.getYStart(), wall.getYEnd());
    maxX = Math.max(maxX, wall.getXStart(), wall.getXEnd());
    maxY = Math.max(maxY, wall.getYStart(), wall.getYEnd());
  }
  if (!Number.isFinite(minX)) {
    return null;
  }
  return [
    [minX - expand, minY - expand],
    [maxX + expand, minY - expand],
    [maxX + expand, maxY + expand],
    [minX - expand, maxY + expand],
  ];
}

/**
 * Roof footprint from rooms, otherwise from closed walls, on the base level.
 * @param {*} home
 * @returns {number[][][]}
 */
export function houseRoofPolygons(home) {
  const level = baseRoofLevel(home);
  const rooms = (home.getRooms ? home.getRooms() : []).filter((room) => itemOnLevel(room, level));
  if (rooms.length) {
    return prepareRoomPolygons(roomRecords(rooms));
  }
  const walls = (home.getWalls ? home.getWalls() : []).filter((wall) => itemOnLevel(wall, level));
  if (!walls.length) {
    return [];
  }
  let expand = 0;
  for (let i = 0; i < walls.length; i++) {
    expand = Math.max(expand, (walls[i].getThickness ? walls[i].getThickness() : 0) / 2);
  }
  const loops = wallLoops(walls).map((points) => offsetPolygon(points, expand));
  if (loops.length) {
    return prepareRoomPolygons(loops.map((points) => ({
      points: points,
      area: Math.abs(signedArea(points)),
    })));
  }
  const bounds = wallBoundsPolygon(walls);
  return bounds ? [bounds] : [];
}

export function roofElevationForLevel(home, level) {
  let wallsHeight = 0;
  const levelElevation = level && typeof level.getElevation === "function" ? level.getElevation() : 0;
  const walls = home.getWalls ? home.getWalls() : [];
  for (let i = 0; i < walls.length; i++) {
    const wall = walls[i];
    const wallLevel = typeof wall.getLevel === "function" ? wall.getLevel() : null;
    const wallElevation = wallLevel && wallLevel.getElevation ? wallLevel.getElevation() : 0;
    if (wallLevel === level || wallElevation === levelElevation) {
      wallsHeight = Math.max(wallsHeight, wall.getHeight ? wall.getHeight() : 0);
      if (typeof wall.getHeightAtEnd === "function" && wall.getHeightAtEnd() != null) {
        wallsHeight = Math.max(wallsHeight, wall.getHeightAtEnd());
      }
    }
  }
  return levelElevation + wallsHeight;
}
