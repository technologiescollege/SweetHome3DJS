/*
 * Build a thick roof mesh and OBJ from CAMP faces (GenerateRoof 5.3.1).
 */
import { computeRoofFaces } from "./camp/CampSkeleton.js";
import { triangulatePolygon } from "../terrain/TerrainMesh.js";
import { allEdges } from "./RoofParm.js";
import { roofWindowCut, windowOnFace } from "./RoofWindow.js";

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function norm(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function faceNormal(contour) {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < contour.length; i++) {
    const a = contour[i];
    const b = contour[(i + 1) % contour.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const n = norm([nx, ny, nz]);
  return n[2] < 0 ? [-n[0], -n[1], -n[2]] : n;
}

function project2d(contour, normal) {
  const ax = Math.abs(normal[0]);
  const ay = Math.abs(normal[1]);
  const az = Math.abs(normal[2]);
  return contour.map((p) => {
    if (az >= ax && az >= ay) return [p[0], p[1]];
    if (ax >= ay) return [p[1], p[2]];
    return [p[0], p[2]];
  });
}

function addTri(mesh, material, a, b, c, edgeIndexes) {
  const base = mesh.vertices.length;
  mesh.vertices.push(a, b, c);
  const face = { material: material, indices: [base, base + 1, base + 2] };
  if (edgeIndexes && edgeIndexes.length) {
    face.edgeIndexes = edgeIndexes;
  }
  mesh.faces.push(face);
}

function emitPolygon(mesh, material, contour, reverse, edgeIndexes) {
  if (!contour || contour.length < 3) {
    return;
  }
  const normal = faceNormal(contour);
  const flat = project2d(contour, normal);
  let tris = triangulatePolygon(flat);
  if (!tris.length && contour.length === 3) {
    tris = [[0, 1, 2]];
  }
  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    const a = contour[t[0]];
    const b = contour[t[1]];
    const c = contour[t[2]];
    if (reverse) {
      addTri(mesh, material, a, c, b, edgeIndexes);
    } else {
      addTri(mesh, material, a, b, c, edgeIndexes);
    }
  }
}

function faceVisible(face) {
  if (!face.generatingEdges.length) {
    return true;
  }
  return face.generatingEdges.every((edge) => edge.visible !== false);
}

function signedArea2(points) {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

function orient2(points, ccw) {
  const copy = points.map((p) => p.slice());
  if ((ccw && signedArea2(copy) < 0) || (!ccw && signedArea2(copy) > 0)) {
    copy.reverse();
  }
  return copy;
}

function pointInTri(p, a, b, c) {
  const s1 = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  const s2 = (c[0] - b[0]) * (p[1] - b[1]) - (c[1] - b[1]) * (p[0] - b[0]);
  const s3 = (a[0] - c[0]) * (p[1] - c[1]) - (a[1] - c[1]) * (p[0] - c[0]);
  const hasNeg = s1 < -1e-8 || s2 < -1e-8 || s3 < -1e-8;
  const hasPos = s1 > 1e-8 || s2 > 1e-8 || s3 > 1e-8;
  return !(hasNeg && hasPos);
}

/** Merge one hole into the outer ring with a zero-width bridge. */
function bridgeHole(outer, hole) {
  let hi = 0;
  for (let i = 1; i < hole.length; i++) {
    if (hole[i][0] > hole[hi][0] || (hole[i][0] === hole[hi][0] && hole[i][1] > hole[hi][1])) {
      hi = i;
    }
  }
  const m = hole[hi];
  let hit = null;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i];
    const b = outer[(i + 1) % outer.length];
    if (a[1] > m[1] === b[1] > m[1]) {
      continue;
    }
    const t = (m[1] - a[1]) / (b[1] - a[1]);
    const x = a[0] + t * (b[0] - a[0]);
    if (x + 1e-8 < m[0]) {
      continue;
    }
    if (!hit || x < hit.x) {
      hit = { x: x, i: i, t: t, a: a, b: b };
    }
  }
  if (!hit) {
    return null;
  }
  let vi = hit.a[0] >= hit.b[0] ? hit.i : (hit.i + 1) % outer.length;
  if (hit.t <= 1e-8) {
    vi = hit.i;
  } else if (hit.t >= 1 - 1e-8) {
    vi = (hit.i + 1) % outer.length;
  } else {
    const candidate = outer[vi];
    const intersection = [hit.x, m[1]];
    let best = Infinity;
    for (let i = 0; i < outer.length; i++) {
      if (!pointInTri(outer[i], m, intersection, candidate)) {
        continue;
      }
      const ang = Math.abs(Math.atan2(outer[i][1] - m[1], outer[i][0] - m[0]));
      if (ang < best) {
        best = ang;
        vi = i;
      }
    }
  }
  const merged = [];
  for (let i = 0; i <= vi; i++) {
    merged.push(outer[i]);
  }
  for (let k = 0; k <= hole.length; k++) {
    merged.push(hole[(hi + k) % hole.length]);
  }
  merged.push(outer[vi]);
  for (let i = vi + 1; i < outer.length; i++) {
    merged.push(outer[i]);
  }
  return merged;
}

function triangulateWithHoles(outer3, holes3, normal) {
  const outer2 = orient2(project2d(outer3, normal), true);
  let ring = outer2;
  const source = outer3.slice();
  for (let h = 0; h < holes3.length; h++) {
    const hole3 = holes3[h];
    const hole2 = orient2(project2d(hole3, normal), false);
    const merged = bridgeHole(ring, hole2);
    if (!merged) {
      return null;
    }
    ring = merged;
    for (let i = 0; i < hole3.length; i++) {
      source.push(hole3[i]);
    }
  }
  const tris = triangulatePolygon(ring);
  if (!tris.length) {
    return null;
  }
  // Map 2D bridged vertices back to the nearest source point.
  const mapped = ring.map((p) => {
    let best = source[0];
    let bestD = Infinity;
    for (let i = 0; i < source.length; i++) {
      const q = project2d([source[i]], normal)[0];
      const d = (q[0] - p[0]) * (q[0] - p[0]) + (q[1] - p[1]) * (q[1] - p[1]);
      if (d < bestD) {
        bestD = d;
        best = source[i];
      }
    }
    return best;
  });
  return tris.map((t) => [mapped[t[0]], mapped[t[1]], mapped[t[2]]]);
}

function emitFace(mesh, material, outer, holes, reverse, edgeIndexes) {
  if (!holes.length) {
    emitPolygon(mesh, material, outer, reverse, edgeIndexes);
    return;
  }
  const normal = faceNormal(outer);
  const tris = triangulateWithHoles(outer, holes, normal);
  if (!tris) {
    emitPolygon(mesh, material, outer, reverse, edgeIndexes);
    return;
  }
  for (let i = 0; i < tris.length; i++) {
    const a = tris[i][0];
    const b = tris[i][1];
    const c = tris[i][2];
    if (reverse) {
      addTri(mesh, material, a, c, b, edgeIndexes);
    } else {
      addTri(mesh, material, a, b, c, edgeIndexes);
    }
  }
}

function generatingIndexes(face, parm) {
  const edges = allEdges(parm);
  const indexes = [];
  for (let i = 0; i < face.generatingEdges.length; i++) {
    const gen = face.generatingEdges[i];
    for (let j = 0; j < edges.length; j++) {
      if (edges[j].loop === gen.loop && edges[j].edge === gen.edge && indexes.indexOf(j) < 0) {
        indexes.push(j);
      }
    }
  }
  return indexes;
}

function matchGeneratingEdge(face, parm) {
  const edges = allEdges(parm);
  for (let i = 0; i < face.generatingEdges.length; i++) {
    const gen = face.generatingEdges[i];
    for (let j = 0; j < edges.length; j++) {
      if (edges[j].loop === gen.loop && edges[j].edge === gen.edge) {
        return edges[j];
      }
    }
  }
  return face.generatingEdges[0] || null;
}

function shiftContour(contour, delta) {
  return contour.map((p) => [p[0] + delta[0], p[1] + delta[1], p[2] + delta[2]]);
}

/**
 * @param {object} parm
 * @param {{thickness?:number, border?:string, reverseFaces?:boolean, windows?:*[], poseContext?:object}} options
 */
export function buildRoofMesh(parm, options) {
  const thickness = options && options.thickness != null ? options.thickness : 7.62;
  const vertical = !options || options.border !== "orthogonal";
  const reverseFaces = !!(options && options.reverseFaces);
  const windows = (options && options.windows) || [];
  const poseContext = options && options.poseContext ? options.poseContext : null;
  const faces = computeRoofFaces(parm.loops);
  const mesh = { vertices: [], faces: [], bounds: null, area: 0, faceCount: faces.length, windowPoses: [] };
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  function track(p) {
    minX = Math.min(minX, p[0]);
    minY = Math.min(minY, p[1]);
    minZ = Math.min(minZ, p[2]);
    maxX = Math.max(maxX, p[0]);
    maxY = Math.max(maxY, p[1]);
    maxZ = Math.max(maxZ, p[2]);
  }

  for (let fi = 0; fi < faces.length; fi++) {
    const face = faces[fi];
    if (!faceVisible(face)) {
      continue;
    }
    const contour = face.contours[0];
    if (!contour || contour.length < 3) {
      continue;
    }
    const normal = faceNormal(contour);
    const slope = Math.acos(Math.max(-1, Math.min(1, normal[2])));
    const direction = vertical ? [0, 0, thickness] : [normal[0] * thickness, normal[1] * thickness, normal[2] * thickness];
    const orthoThick = vertical ? Math.cos(slope) * thickness : thickness;
    const ortho = [normal[0] * orthoThick, normal[1] * orthoThick, normal[2] * orthoThick];
    const outer = shiftContour(contour, direction);
    const holes = [];
    const outerHoles = [];
    const edge = matchGeneratingEdge(face, parm);
    if (edge && windows.length) {
      for (let wi = 0; wi < windows.length; wi++) {
        if (!windowOnFace(contour, windows[wi])) {
          continue;
        }
        const cut = roofWindowCut(edge, normal, thickness, windows[wi], poseContext);
        if (!cut) {
          continue;
        }
        holes.push(cut.contour);
        outerHoles.push(shiftContour(cut.contour, vertical ? ortho : direction));
        if (cut.pose) {
          mesh.windowPoses.push(cut.pose);
        }
      }
    }
    const faceName = String(fi + 1);
    const edgeIndexes = generatingIndexes(face, parm);
    emitFace(mesh, reverseFaces ? faceName : "inner", contour, holes, reverseFaces, edgeIndexes);
    emitFace(mesh, reverseFaces ? "inner" : faceName, outer, outerHoles, !reverseFaces, edgeIndexes);
    const rings = [[contour, outer]].concat(holes.map((hole, index) => [hole, outerHoles[index]]));
    for (let r = 0; r < rings.length; r++) {
      const innerRing = rings[r][0];
      const outerRing = rings[r][1];
      for (let k = 0; k < innerRing.length; k++) {
        const n = (k + 1) % innerRing.length;
        const quad = [innerRing[k], outerRing[k], outerRing[n], innerRing[n]];
        emitPolygon(mesh, "border", quad, false);
        quad.forEach(track);
      }
      innerRing.forEach(track);
      outerRing.forEach(track);
    }
    mesh.area += polygonArea(outer);
  }

  if (!Number.isFinite(minX)) {
    throw new Error("Toit vide");
  }
  mesh.bounds = {
    minX: minX,
    minY: minY,
    minZ: minZ,
    maxX: maxX,
    maxY: maxY,
    maxZ: maxZ,
    width: Math.max(1, maxX - minX),
    depth: Math.max(1, maxY - minY),
    height: Math.max(1, maxZ - minZ),
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
  };
  mesh.roofFaces = faces;
  return mesh;
}

function polygonArea(contour) {
  let area = 0;
  for (let i = 1; i < contour.length - 1; i++) {
    const a = sub(contour[i], contour[0]);
    const b = sub(contour[i + 1], contour[0]);
    const c = cross(a, b);
    area += Math.hypot(c[0], c[1], c[2]) / 2;
  }
  return area;
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

/**
 * OBJ uses Sweet Home 3D axes: X, height, plan Y.
 * ModelManager recenters the model on the furniture origin.
 */
export function roofMeshToObj(mesh) {
  const lines = ["mtllib roof.mtl", "o Roof"];
  for (let i = 0; i < mesh.vertices.length; i++) {
    const v = mesh.vertices[i];
    lines.push("v " + round3(v[0]) + " " + round3(v[2]) + " " + round3(v[1]));
  }
  let current = null;
  for (let i = 0; i < mesh.faces.length; i++) {
    const face = mesh.faces[i];
    if (face.material !== current) {
      current = face.material;
      lines.push("usemtl " + current);
    }
    const idx = face.indices;
    lines.push("f " + (idx[0] + 1) + " " + (idx[1] + 1) + " " + (idx[2] + 1));
  }
  const materials = {};
  for (let i = 0; i < mesh.faces.length; i++) {
    materials[mesh.faces[i].material] = true;
  }
  let mtl = "";
  Object.keys(materials).forEach((name) => {
    const color = name === "inner" ? "0.45 0.28 0.18" : name === "border" ? "0.55 0.32 0.16" : "0.62 0.22 0.14";
    mtl += "newmtl " + name + "\nKd " + color + "\n";
  });
  return { objText: lines.join("\n") + "\n", mtlText: mtl };
}

export function roofSurface(parm) {
  const faces = computeRoofFaces(parm.loops);
  let area = 0;
  for (let i = 0; i < faces.length; i++) {
    if (!faceVisible(faces[i])) continue;
    const contour = faces[i].contours[0] || [];
    area += polygonArea(contour);
  }
  return { area: area, faces: faces };
}
