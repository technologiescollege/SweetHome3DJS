/*
 * Face graph built while the CAMP skeleton rises.
 * Ported from org.twak.camp.Output (GenerateRoof 5.3.1, Apache 2.0).
 */
import { clonePt, ptKey, ptsEqual, vAngle, vCross, vLen, vNorm, vSub } from "./CampGeom.js";
import { CampLoop } from "./CampLoop.js";
import { Corner, Edge } from "./CampModel.js";

function undirectedKey(a, b) {
  const ka = ptKey(a);
  const kb = ptKey(b);
  return ka < kb ? ka + "|" + kb : kb + "|" + ka;
}

export class CampOutput {
  constructor(skeleton) {
    this.skeleton = skeleton;
    this.faces = new Map();
    this.edges = new Map();
  }

  newEdge(edge) {
    const face = new Face();
    face.edge = edge;
    edge.start.nextL = edge;
    edge.end.prevL = edge;
    this.faces.set(edge.start, face);
  }

  newDefiningSegment(leadingCorner) {
    const face = this.faces.get(leadingCorner.nextL.start);
    const shared = this.createEdge(leadingCorner, leadingCorner.nextC);
    face.definingSE.add(shared);
    shared.setLeft(leadingCorner, null, face);
    face.results.add(shared.start, shared.end);
    face.definingCorners.add(leadingCorner);
  }

  addOutputSideTo(a, b, edges, isTop) {
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i];
      const face = this.faces.get(edge.start);
      if (!face) {
        continue;
      }
      if (isTop) {
        face.topSE.add(this.createEdge(a, b));
      }
      face.results.add(clonePt(a), clonePt(b));
    }
  }

  setParent(neu, old) {
    const nF = this.faces.get(neu);
    const oF = this.faces.get(old);
    if (!nF || !oF) {
      return;
    }
    if (this.skeleton) {
      this.skeleton.parent(nF, oF);
    }
    nF.parent = oF;
  }

  merge(toKeep, toGo) {
    const toGoFace = this.faces.get(toGo.nextL.start);
    const toKeepFace = this.faces.get(toKeep.nextL.start);
    if (!toGoFace) {
      return;
    }
    for (const se of toGoFace.definingSE) {
      toKeepFace.definingSE.add(se);
    }
    toKeepFace.results.addEntriesFrom(toGoFace.results);
    for (const c of toGoFace.definingCorners) {
      toKeepFace.definingCorners.add(c);
    }
    this.faces.set(toGo, toKeepFace);
  }

  createEdge(start, end) {
    const key = undirectedKey(start, end);
    const existing = this.edges.get(key);
    if (existing) {
      return existing;
    }
    const shared = new SharedEdge(clonePt(start), clonePt(end));
    this.edges.set(key, shared);
    return shared;
  }

  calculate() {
    const faces = [];
    const seenFaces = new Set();
    for (const face of this.faces.values()) {
      if (seenFaces.has(face)) {
        continue;
      }
      seenFaces.add(face);
      faces.push(face);
    }
    for (const face of faces) {
      const notVisited = new Set(face.results.map.keys());
      const faceWithHoles = [];
      face.points = faceWithHoles;
      try {
        const edgeStart = face.definingSE.values().next().value.getStart(face);
        let loopGuard = 0;
        while (notVisited.size && loopGuard++ < 200) {
          const before = notVisited.size;
          const poly = new CampLoop();
          const isOuter = notVisited.has(edgeStart) || hasCoord(notVisited, edgeStart);
          let start = isOuter ? findCoord(notVisited, edgeStart) || edgeStart : notVisited.values().next().value;
          let pos = start;
          const neighbors = face.results.get(start);
          let last = neighbors ? neighbors[0] : start;
          let first = null;
          let lastAdded = null;
          const angles = new AngleAccumulator(isOuter, face.edge.getPlaneNormal());
          let count = 0;
          let guard = true;
          while (guard) {
            const choice = face.results.get(pos) || [];
            let advanced = false;
            for (let i = 0; i < choice.length; i++) {
              const c = choice[i];
              if (count++ > 1000) {
                face.points = [];
                guard = false;
                advanced = true;
                break;
              }
              if (!ptsEqual(last, c) && !ptsEqual(pos, c)) {
                if (first == null) {
                  first = c;
                }
                deleteCoord(notVisited, c);
                if ((lastAdded == null || dist3(lastAdded, c) > 0.01) && (first === c || dist3(first, c) > 0.01)) {
                  poly.append(c);
                  angles.add(c);
                  lastAdded = c;
                }
                last = pos;
                pos = c;
                advanced = true;
                break;
              }
            }
            if (!advanced) {
              face.points = [];
              guard = false;
              break;
            }
            if (ptsEqual(pos, start)) {
              guard = false;
            }
          }
          if (!face.points) {
            break;
          }
          if (!angles.correctAngle()) {
            poly.reverse();
          }
          removeStraights(poly);
          if (poly.count() >= 3) {
            faceWithHoles.push(poly.values());
          }
          if (notVisited.size >= before) {
            break;
          }
        }
      } catch (err) {
        face.points = face.points || [];
      }
    }
  }
}

function hasCoord(set, point) {
  return findCoord(set, point) != null;
}

function findCoord(set, point) {
  for (const item of set) {
    if (ptsEqual(item, point)) {
      return item;
    }
  }
  return null;
}

function deleteCoord(set, point) {
  for (const item of set) {
    if (ptsEqual(item, point)) {
      set.delete(item);
      return;
    }
  }
}

function dist3(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function removeStraights(poly) {
  if (poly.count() < 3) {
    return;
  }
  const nodes = poly.nodes();
  const togo = [];
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[(i + nodes.length - 1) % nodes.length];
    const b = nodes[i];
    const c = nodes[(i + 1) % nodes.length];
    const ab = vSub(b.me, a.me);
    const bc = vSub(c.me, b.me);
    const angle = vAngle(ab, bc);
    if (angle < 0.001 || angle > Math.PI - 0.001) {
      togo.push(b);
    }
  }
  for (let i = 0; i < togo.length; i++) {
    if (poly.count() > 0) {
      poly.remove(togo[i]);
    }
  }
}

class GraphMap {
  constructor() {
    this.map = new Map();
    this.byKey = new Map();
  }

  canonical(point) {
    const key = ptKey(point);
    const existing = this.byKey.get(key);
    if (existing) {
      return existing;
    }
    const copy = clonePt(point);
    this.byKey.set(key, copy);
    return copy;
  }

  add(a, b) {
    this.addEntry(a, b);
    this.addEntry(b, a);
  }

  addEntry(a, b) {
    const ca = this.canonical(a);
    const cb = this.canonical(b);
    let list = this.map.get(ca);
    if (!list) {
      list = [];
      this.map.set(ca, list);
    }
    if (!list.some((item) => ptsEqual(item, cb))) {
      list.push(cb);
    }
  }

  get(point) {
    const ca = this.byKey.get(ptKey(point));
    return ca ? this.map.get(ca) : undefined;
  }

  addEntriesFrom(other) {
    if (other === this) {
      return;
    }
    for (const [key, list] of other.map.entries()) {
      for (let i = 0; i < list.length; i++) {
        this.addEntry(key, list[i]);
      }
    }
  }
}

class Face {
  constructor() {
    this.points = null;
    this.definingSE = new Set();
    this.topSE = new Set();
    this.parent = null;
    this.results = new GraphMap();
    this.edge = null;
    this.definingCorners = new Set();
  }
}

class SharedEdge {
  constructor(start, end) {
    this.start = start;
    this.end = end;
    this.left = null;
    this.right = null;
  }

  getStart(face) {
    if (face === this.left) return this.end;
    if (face === this.right) return this.start;
    return null;
  }

  setLeft(start, ctxLeft, left) {
    if (ptsEqual(this.start, start)) {
      this.left = left;
    } else if (ptsEqual(this.end, start)) {
      this.right = left;
    } else {
      throw new Error("shared edge mismatch");
    }
  }
}

class AngleAccumulator {
  constructor(positive, normal) {
    this.normal = normal;
    this.targetPositive = positive;
    this.angle = 0;
    this.firstPoint = null;
    this.lastPoint = null;
    this.firstVector = null;
    this.lastVector = null;
  }

  add(point) {
    if (this.lastPoint == null) {
      this.firstPoint = this.lastPoint = point;
      return;
    }
    this.addVector(vSub(point, this.lastPoint));
    this.lastPoint = point;
  }

  addVector(v) {
    if (this.lastVector != null) {
      let dA = vAngle(v, this.lastVector);
      const cross = vCross(this.lastVector, v);
      if (vLen(cross) >= 0.01 && vAngle(cross, this.normal) > Math.PI / 2) {
        dA = -dA;
      }
      this.angle += dA;
    } else {
      this.firstVector = v;
    }
    this.lastVector = v;
  }

  correctAngle() {
    if (this.firstVector != null) {
      this.add(this.firstPoint);
      this.addVector(this.firstVector);
      this.firstVector = null;
    }
    if (this.targetPositive) {
      return Math.abs(this.angle - Math.PI * 2) < 0.1;
    }
    return Math.abs(this.angle + Math.PI * 2) < 0.1;
  }
}

export { Face };
