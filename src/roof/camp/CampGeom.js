/*
 * 3D helpers used by the CAMP straight skeleton.
 * Ported from org.twak.camp / org.twak.utils (GenerateRoof 5.3.1, Apache 2.0).
 */

export function pt(x, y, z) {
  return { x: x, y: y, z: z };
}

export function clonePt(p) {
  return { x: p.x, y: p.y, z: p.z };
}

export function ptKey(p) {
  return p.x + "|" + p.y + "|" + p.z;
}

export function ptsEqual(a, b) {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

export function dist(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function vLen(v) {
  return Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
}

export function vNorm(v) {
  const len = vLen(v);
  if (len === 0) {
    return { x: 0, y: 0, z: 0 };
  }
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function vDot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vCross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function vSub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vAdd(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vScale(v, s) {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function vNeg(v) {
  return { x: -v.x, y: -v.y, z: -v.z };
}

export function vEquals(a, b) {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

/** javax.vecmath.Vector3d.angle */
export function vAngle(a, b) {
  const la = vLen(a);
  const lb = vLen(b);
  if (la === 0 || lb === 0) {
    return 0;
  }
  let d = vDot(a, b) / (la * lb);
  if (d < -1) d = -1;
  if (d > 1) d = 1;
  return Math.acos(d);
}

/**
 * Plane Ax + By + Cz + D = 0.
 * @param {number} A
 * @param {number} B
 * @param {number} C
 * @param {number} D
 */
export function plane(A, B, C, D) {
  return { A: A, B: B, C: C, D: D };
}

export function planeFromNormal(normal, offset) {
  return plane(normal.x, normal.y, normal.z, -vDot(normal, offset));
}

export function planeNormal(p) {
  return { x: p.A, y: p.B, z: p.C };
}

export function planeClone(p) {
  return plane(p.A, p.B, p.C, p.D);
}

export function planeHasNaN(p) {
  return Number.isNaN(p.A) || Number.isNaN(p.B) || Number.isNaN(p.C) || Number.isNaN(p.D);
}

export function planePointDistance(p, point) {
  const den = Math.sqrt(p.A * p.A + p.B * p.B + p.C * p.C);
  if (den === 0) {
    throw new Error("not a plane");
  }
  return (p.A * point.x + p.B * point.y + p.C * point.z + p.D) / den;
}

/** Intersection point of three planes, or null when singular. */
export function collidePlanes(a, b, c) {
  if (planeHasNaN(a) || planeHasNaN(b) || planeHasNaN(c)) {
    throw new Error("plane nan");
  }
  return solve3(
    [
      [a.A, a.B, a.C],
      [b.A, b.B, b.C],
      [c.A, c.B, c.C],
    ],
    [-a.D, -b.D, -c.D]
  );
}

/** Line of two planes. Direction is the un-normalized normal cross product. */
export function collidePlaneLine(a, b) {
  const spec = vCross(planeNormal(a), planeNormal(b));
  if (vLen(spec) === 0) {
    return null;
  }
  const origin = solve3(
    [
      [a.A, a.B, a.C],
      [b.A, b.B, b.C],
      [spec.x, spec.y, spec.z],
    ],
    [-a.D, -b.D, 0]
  );
  if (!origin) {
    return null;
  }
  return { origin: origin, direction: spec };
}

/** Ray / plane. Returns null when parallel and not coincident. */
export function collideRay(pl, origin, direction) {
  const den = pl.A * direction.x + pl.B * direction.y + pl.C * direction.z;
  if (den === 0) {
    return null;
  }
  const n = (-pl.D - pl.A * origin.x - pl.B * origin.y - pl.C * origin.z) / den;
  return {
    x: origin.x + direction.x * n,
    y: origin.y + direction.y * n,
    z: origin.z + direction.z * n,
  };
}

export function projectParam(origin, direction, point) {
  const b = vSub(point, origin);
  return vDot(direction, b) / vDot(direction, direction);
}

function solve3(m, b) {
  const a = [
    [m[0][0], m[0][1], m[0][2], b[0]],
    [m[1][0], m[1][1], m[1][2], b[1]],
    [m[2][0], m[2][1], m[2][2], b[2]],
  ];
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) {
        pivot = row;
      }
    }
    if (Math.abs(a[pivot][col]) < 1e-12) {
      return null;
    }
    if (pivot !== col) {
      const tmp = a[col];
      a[col] = a[pivot];
      a[pivot] = tmp;
    }
    const div = a[col][col];
    for (let k = col; k < 4; k++) {
      a[col][k] /= div;
    }
    for (let row = 0; row < 3; row++) {
      if (row === col) continue;
      const f = a[row][col];
      for (let k = col; k < 4; k++) {
        a[row][k] -= f * a[col][k];
      }
    }
  }
  return { x: a[0][3], y: a[1][3], z: a[2][3] };
}
