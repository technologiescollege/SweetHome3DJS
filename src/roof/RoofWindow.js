/*
 * Roof-window hole and pose, ported from GenerateRoof 5.3.1.
 * Java 3D axes here are X, height, plan Y.
 */
import { collidePlaneLine, planeFromNormal, vAngle } from "./camp/CampGeom.js";


/** Java3D Transform3D.setEuler, angles in radians. */
function eulerMatrix(rx, ry, rz) {
  const sx = Math.sin(rx);
  const sy = Math.sin(ry);
  const sz = Math.sin(rz);
  const cx = Math.cos(rx);
  const cy = Math.cos(ry);
  const cz = Math.cos(rz);
  return [
    [cy * cz, -cx * sz + sx * sy * cz, sx * sz + cx * sy * cz],
    [cy * sz, cx * cz + sx * sy * sz, -sx * cz + cx * sy * sz],
    [-sy, sx * cy, cx * cy],
  ];
}

function transformPoint(m, p) {
  return {
    x: m[0][0] * p.x + m[0][1] * p.y + m[0][2] * p.z,
    y: m[1][0] * p.x + m[1][1] * p.y + m[1][2] * p.z,
    z: m[2][0] * p.x + m[2][1] * p.y + m[2][2] * p.z,
  };
}

/**
 * Hole contour in plan coordinates [x, planY, height], plus the pose to apply on OK.
 * @param {object} edge generating roof edge
 * @param {number[]} normal upward face normal in plan axes [x, planY, height]
 * @param {number} thickness roof thickness in cm
 * @param {*} window roof window piece
 * @param {{oldRoofElevation:number, roofElevation:number}|null} poseContext
 */
export function roofWindowCut(edge, normal, thickness, window, poseContext) {
  const jn = { x: normal[0], y: normal[2], z: normal[1] };
  const ortho = { x: -jn.x * thickness, y: -jn.y * thickness, z: -jn.z * thickness };
  let faceAngle = vAngle(ortho, { x: 0, y: 1, z: 0 });
  if (Math.abs(faceAngle - Math.PI / 2) < 0.1) {
    return null;
  }
  const start = edge.start;
  const facePlane = planeFromNormal(ortho, { x: start.x, y: start.z || 0, z: start.y });
  const flat = planeFromNormal({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 0 });
  const line = collidePlaneLine(facePlane, flat);
  if (!line) {
    return null;
  }
  const angle = Math.atan2(line.direction.z, line.direction.x);
  faceAngle = Math.abs(faceAngle) > Math.PI / 2 ? Math.PI - Math.abs(faceAngle) : Math.abs(faceAngle);
  const slopeTan = Math.tan(faceAngle);
  const shiftX = -ortho.x;
  const shiftY = -ortho.z;
  const x = window.getX() + shiftX;
  const y = window.getY() + shiftY;
  const a = { x: line.origin.x, y: line.origin.z, z: line.origin.y };
  const dir = { x: line.direction.x, y: line.direction.z, z: line.direction.y };
  const b = { x: a.x + dir.x, y: a.y + dir.y, z: a.z + dir.z };
  const edgeDir = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const toWindow = { x: x - a.x, y: y - a.y, z: -a.z };
  const cross = {
    x: edgeDir.y * toWindow.z - edgeDir.z * toWindow.y,
    y: edgeDir.z * toWindow.x - edgeDir.x * toWindow.z,
    z: edgeDir.x * toWindow.y - edgeDir.y * toWindow.x,
  };
  const edgeLen = Math.hypot(edgeDir.x, edgeDir.y, edgeDir.z) || 1;
  const horizontal = Math.hypot(cross.x, cross.y, cross.z) / edgeLen;
  const z = horizontal * slopeTan;
  const w2 = window.getWidth() / 2 - 2;
  const h2 = window.getDepth() / 2 - 2;
  const local = [
    { x: w2, y: -h2, z: 0 },
    { x: w2, y: h2, z: 0 },
    { x: -w2, y: h2, z: 0 },
    { x: -w2, y: -h2, z: 0 },
  ];
  const rot = eulerMatrix(faceAngle, 0, angle);
  const contour = local.map((p) => {
    const r = transformPoint(rot, p);
    return [r.x + x, r.y + y, r.z + z];
  });
  let pose = null;
  if (poseContext) {
    const slopeCos = Math.cos(faceAngle);
    let windowDeep = 0;
    if (window.getProperty("roof_window_over_roof") != null) {
      windowDeep = window.getHeight() - parseFloat(window.getProperty("roof_window_over_roof"));
    } else if (window.getProperty("roof_window_deep") != null) {
      windowDeep = parseFloat(window.getProperty("roof_window_deep"));
    }
    const wOffset = 2 * slopeCos;
    const refElev = contour[3][2];
    const catethB = refElev + poseContext.oldRoofElevation + wOffset;
    const hypotC = thickness > windowDeep ? thickness - windowDeep : windowDeep - thickness;
    const windowElevation =
      thickness > windowDeep ? catethB + hypotC * slopeCos : catethB - hypotC * slopeCos;
    const levelElevation = window.getLevel && window.getLevel() ? window.getLevel().getElevation() : 0;
    const elevation = levelElevation - poseContext.roofElevation + poseContext.oldRoofElevation;
    pose = {
      window: window,
      angle: angle,
      pitch: faceAngle,
      elevation: windowElevation > 0 ? windowElevation - elevation : 0,
    };
  }
  return { contour: contour, pose: pose };
}

function pointInPolygon(points, x, y) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const xi = points[i][0];
    const yi = points[i][1];
    const xj = points[j][0];
    const yj = points[j][1];
    const hit = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi;
    if (hit) {
      inside = !inside;
    }
  }
  return inside;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * True when every window corner lies on the roof face, with a 2 cm margin.
 * @param {number[][]} faceContour
 * @param {*} window
 */
export function windowOnFace(faceContour, window) {
  const plan = faceContour.map((p) => [p[0], p[1]]);
  const points = typeof window.getPoints === "function" ? window.getPoints() : [];
  if (!points.length) {
    return false;
  }
  for (let i = 0; i < points.length; i++) {
    const x = points[i][0];
    const y = points[i][1];
    if (pointInPolygon(plan, x, y)) {
      continue;
    }
    let near = false;
    for (let k = 0; k < plan.length; k++) {
      const a = plan[k];
      const b = plan[(k + 1) % plan.length];
      if (distToSegment(x, y, a[0], a[1], b[0], b[1]) <= 2) {
        near = true;
        break;
      }
    }
    if (!near) {
      return false;
    }
  }
  return true;
}

/**
 * Roof windows, including those inside furniture groups.
 * @param {*} home
 */
export function collectRoofWindows(home) {
  const found = [];
  function walk(piece) {
    if (!piece) {
      return;
    }
    if (typeof piece.getFurniture === "function") {
      const children = piece.getFurniture() || [];
      for (let i = 0; i < children.length; i++) {
        walk(children[i]);
      }
      return;
    }
    if (typeof piece.getProperty === "function" && piece.getProperty("roof_window") === "true") {
      found.push(piece);
    }
  }
  const furniture = home.getFurniture ? home.getFurniture() : [];
  for (let i = 0; i < furniture.length; i++) {
    walk(furniture[i]);
  }
  return found;
}
