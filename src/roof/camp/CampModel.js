/*
 * Corners, edges and slope machines for the CAMP skeleton.
 * Ported from org.twak.camp (GenerateRoof 5.3.1, Apache 2.0).
 */
import {
  collidePlanes,
  collideRay,
  dist,
  planeClone,
  planeFromNormal,
  planeHasNaN,
  planeNormal,
  pt,
  vAngle,
  vCross,
  vNorm,
  vScale,
  vSub,
} from "./CampGeom.js";

let cornerSeq = 1;
let edgeSeq = 1;

export class Corner {
  constructor(x, y, z) {
    if (x && typeof x === "object") {
      this.x = x.x;
      this.y = x.y;
      this.z = x.z;
    } else {
      this.x = x;
      this.y = y;
      this.z = z;
    }
    this.id = cornerSeq++;
    this.nextL = null;
    this.prevL = null;
    this.nextC = null;
    this.prevC = null;
  }
}

export class Edge {
  constructor(start, end, angle) {
    this.id = edgeSeq++;
    this.start = start instanceof Corner ? start : new Corner(start);
    this.end = end instanceof Corner ? end : new Corner(end);
    this.angle = angle == null ? Math.PI / 4 : angle;
    this.uphill = null;
    this.edge3DPlane = null;
    this.currentCorners = new Set();
    this.machine = null;
    this.calculateEdge3DPlane();
  }

  direction() {
    return vSub(this.end, this.start);
  }

  getAngle() {
    return this.angle;
  }

  setAngle(angle) {
    this.angle = angle;
    this.calculateEdge3DPlane();
  }

  calculateUphill() {
    let vec = this.direction();
    vec = { x: -vec.y, y: vec.x, z: 0 };
    vec = vNorm(vec);
    vec = vScale(vec, Math.sin(this.getAngle()));
    this.uphill = { x: vec.x, y: vec.y, z: vec.z + Math.cos(this.getAngle()) };
  }

  calculateEdge3DPlane() {
    this.calculateUphill();
    const norm = this.getPlaneNormal();
    this.edge3DPlane = planeFromNormal(norm, this.start);
  }

  getPlaneNormal() {
    const a = vNorm(this.direction());
    return vCross(a, this.uphill);
  }

  sameDirectedLine(nextL) {
    return vAngle(nextL.direction(), this.direction()) < 0.01 && Math.abs(this.getAngle() - nextL.getAngle()) < 0.01;
  }

  isCollisionNearHoriz(other) {
    const line = collidePlaneLineSafe(this.edge3DPlane, other.edge3DPlane);
    if (!line) {
      return false;
    }
    return Math.abs(line.direction.z) < 0.001;
  }
}

function collidePlaneLineSafe(a, b) {
  const spec = vCross(planeNormal(a), planeNormal(b));
  if (spec.x === 0 && spec.y === 0 && spec.z === 0) {
    return null;
  }
  // Direction only is needed by isCollisionNearHoriz.
  return { direction: spec };
}

export class Machine {
  constructor(initial) {
    this.currentAngle = initial == null ? Math.PI / 4 : initial;
    this.events = [{ kind: "direction", height: 0, newAngle: this.currentAngle, machine: this }];
    this.heightEvent = null;
    this.currentDirection = -1;
  }

  addEdge(edge, skel) {
    if (this.heightEvent == null) {
      this.findNextHeight(skel);
    }
    edge.setAngle(this.currentAngle);
  }

  findNextHeight(skel) {
    if (!this.events.length) {
      throw new Error("machine needs height events");
    }
    this.currentDirection++;
    if (this.currentDirection === 0) {
      const first = this.events[0];
      if (first.kind === "direction") {
        this.currentAngle = first.newAngle;
        this.heightEvent = first;
        this.currentDirection++;
      } else {
        throw new Error("first machine event must set the angle");
      }
    }
    if (this.currentDirection >= this.events.length) {
      return;
    }
    this.heightEvent = this.events[this.currentDirection];
    skel.qu.add(this.heightEvent);
  }
}

/**
 * Raise a corner to a height by colliding its two face planes with the ceiling.
 * @param {Corner} a
 * @param {number} height
 */
export function collideCornerHeight(a, height) {
  const ceiling = { A: 0, B: 0, C: 1, D: -height };
  if (planeHasNaN(a.prevL.edge3DPlane) || planeHasNaN(a.nextL.edge3DPlane)) {
    throw new Error("plane nan");
  }
  try {
    const hit = collidePlanes(ceiling, a.prevL.edge3DPlane, a.nextL.edge3DPlane);
    if (!hit) {
      throw new Error("parallel");
    }
    return hit;
  } catch (err) {
    const dir = vNorm(a.prevL.uphill);
    const scaled = vScale(dir, height - a.z);
    return { x: a.x + scaled.x, y: a.y + scaled.y, z: height };
  }
}

export function replaceCorner(oldCorner, neu, skel) {
  oldCorner.prevL.currentCorners.delete(oldCorner);
  oldCorner.nextL.currentCorners.delete(oldCorner);
  oldCorner.nextC.prevC = neu;
  oldCorner.prevC.nextC = neu;
  neu.prevC = oldCorner.prevC;
  neu.nextC = oldCorner.nextC;
  neu.nextL = oldCorner.nextL;
  neu.prevL = oldCorner.prevL;
  neu.prevL.currentCorners.add(neu);
  neu.nextL.currentCorners.add(neu);
  skel.liveCorners.delete(oldCorner);
  skel.liveCorners.add(neu);
}

export function planeRayHit(plane, origin, direction) {
  return collideRay(plane, origin, direction);
}

export { dist, planeClone, pt };
