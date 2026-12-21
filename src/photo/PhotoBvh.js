/*
 * PhotoBvh.js
 *
 * Copyright 2026 ASTUCE (Sébastien Canet) / SweetHome3DJS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Builds a bounding volume hierarchy for photo triangles.
 * @param {Array<object>} triangles
 * @returns {object}
 */
export function buildBvh(triangles) {
  const items = triangles.map((triangle, index) => ({ triangle, index, box: triangleBox(triangle) }));
  return buildNode(items);
}

/**
 * Returns the closest triangle hit along a ray.
 * @param {object} node
 * @param {number[]} origin
 * @param {number[]} direction
 * @param {number} tMin
 * @param {number} tMax
 * @returns {object|null}
 */
export function intersectBvh(node, origin, direction, tMin, tMax) {
  if (node == null || !hitBox(node.box, origin, direction, tMin, tMax)) {
    return null;
  }
  if (node.items) {
    let best = null;
    for (let i = 0; i < node.items.length; i++) {
      const hit = intersectTriangle(node.items[i].triangle, origin, direction, tMin, best ? best.t : tMax);
      if (hit != null) {
        best = hit;
      }
    }
    return best;
  }
  const left = intersectBvh(node.left, origin, direction, tMin, tMax);
  const right = intersectBvh(node.right, origin, direction, tMin, left ? left.t : tMax);
  if (left == null) {
    return right;
  }
  if (right == null || left.t < right.t) {
    return left;
  }
  return right;
}

function buildNode(items) {
  const box = unionBoxes(items);
  if (items.length <= 8) {
    return { box, items };
  }
  let axis = 0;
  const extent = [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]];
  if (extent[1] > extent[axis]) axis = 1;
  if (extent[2] > extent[axis]) axis = 2;
  items.sort((a, b) => center(a.box, axis) - center(b.box, axis));
  const mid = items.length >> 1;
  return {
    box,
    left: buildNode(items.slice(0, mid)),
    right: buildNode(items.slice(mid)),
  };
}

function intersectTriangle(triangle, origin, direction, tMin, tMax) {
  const e1x = triangle.bx - triangle.ax;
  const e1y = triangle.by - triangle.ay;
  const e1z = triangle.bz - triangle.az;
  const e2x = triangle.cx - triangle.ax;
  const e2y = triangle.cy - triangle.ay;
  const e2z = triangle.cz - triangle.az;
  const px = direction[1] * e2z - direction[2] * e2y;
  const py = direction[2] * e2x - direction[0] * e2z;
  const pz = direction[0] * e2y - direction[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-8) {
    return null;
  }
  const inv = 1 / det;
  const tx = origin[0] - triangle.ax;
  const ty = origin[1] - triangle.ay;
  const tz = origin[2] - triangle.az;
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < 0 || u > 1) {
    return null;
  }
  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;
  const v = (direction[0] * qx + direction[1] * qy + direction[2] * qz) * inv;
  if (v < 0 || u + v > 1) {
    return null;
  }
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  if (t < tMin || t > tMax) {
    return null;
  }
  let nx = e1y * e2z - e1z * e2y;
  let ny = e1z * e2x - e1x * e2z;
  let nz = e1x * e2y - e1y * e2x;
  const length = Math.hypot(nx, ny, nz) || 1;
  nx /= length;
  ny /= length;
  nz /= length;
  if (nx * direction[0] + ny * direction[1] + nz * direction[2] > 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  return {
    t,
    u,
    v,
    w: 1 - u - v,
    triangle,
    point: [origin[0] + direction[0] * t, origin[1] + direction[1] * t, origin[2] + direction[2] * t],
    normal: [nx, ny, nz],
  };
}

function triangleBox(triangle) {
  return {
    min: [
      Math.min(triangle.ax, triangle.bx, triangle.cx),
      Math.min(triangle.ay, triangle.by, triangle.cy),
      Math.min(triangle.az, triangle.bz, triangle.cz),
    ],
    max: [
      Math.max(triangle.ax, triangle.bx, triangle.cx),
      Math.max(triangle.ay, triangle.by, triangle.cy),
      Math.max(triangle.az, triangle.bz, triangle.cz),
    ],
  };
}

function unionBoxes(items) {
  const box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (let i = 0; i < items.length; i++) {
    for (let a = 0; a < 3; a++) {
      box.min[a] = Math.min(box.min[a], items[i].box.min[a]);
      box.max[a] = Math.max(box.max[a], items[i].box.max[a]);
    }
  }
  return box;
}

function hitBox(box, origin, direction, tMin, tMax) {
  for (let a = 0; a < 3; a++) {
    const inv = 1 / (direction[a] || 1e-12);
    let t0 = (box.min[a] - origin[a]) * inv;
    let t1 = (box.max[a] - origin[a]) * inv;
    if (inv < 0) {
      const tmp = t0;
      t0 = t1;
      t1 = tmp;
    }
    tMin = Math.max(tMin, t0);
    tMax = Math.min(tMax, t1);
    if (tMax < tMin) {
      return false;
    }
  }
  return true;
}

function center(box, axis) {
  return (box.min[axis] + box.max[axis]) * 0.5;
}
