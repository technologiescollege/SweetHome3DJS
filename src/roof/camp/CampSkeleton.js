/*
 * Weighted straight skeleton used to raise roof faces.
 * Ported from org.twak.camp (GenerateRoof 5.3.1, Apache 2.0).
 */
import {
  collidePlaneLine,
  collidePlanes,
  collideRay,
  dist,
  planeClone,
  planeFromNormal,
  planeHasNaN,
  planePointDistance,
  projectParam,
  pt,
  vAngle,
  vDot,
  vEquals,
  vNeg,
  vNorm,
  vSub,
} from "./CampGeom.js";
import { CampLoop } from "./CampLoop.js";
import {
  Corner,
  Edge,
  Machine,
  collideCornerHeight,
  replaceCorner,
} from "./CampModel.js";
import { CampOutput } from "./CampOutput.js";

function collisionKey(ec) {
  const ids = [ec.a.id, ec.b.id, ec.c.id].sort((x, y) => x - y);
  return ids[0] + ":" + ids[1] + ":" + ids[2];
}

class BinaryHeap {
  constructor() {
    this.items = [];
  }
  get length() {
    return this.items.length;
  }
  peek() {
    return this.items[0] || null;
  }
  push(item) {
    this.items.push(item);
    let i = this.items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.items[p].height <= this.items[i].height) break;
      const tmp = this.items[p];
      this.items[p] = this.items[i];
      this.items[i] = tmp;
      i = p;
    }
  }
  poll() {
    if (!this.items.length) return null;
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length) {
      this.items[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let s = i;
        if (l < this.items.length && this.items[l].height < this.items[s].height) s = l;
        if (r < this.items.length && this.items[r].height < this.items[s].height) s = r;
        if (s === i) break;
        const tmp = this.items[i];
        this.items[i] = this.items[s];
        this.items[s] = tmp;
        i = s;
      }
    }
    return top;
  }
  clear() {
    this.items = [];
  }
}

export class CampSkeleton {
  constructor(loops) {
    this.preserveParallel = true;
    this.volumeMaximising = true;
    this.liveCorners = new Set();
    this.liveEdges = new Set();
    this.seen = new Set();
    this.seenKeys = new Set();
    this.height = 0;
    this.refindFaceEvents = true;
    this.output = new CampOutput(this);
    this.qu = null;
    this.setupForEdges(loops);
  }

  parent() {}

  setupForEdges(input) {
    const corners = [];
    for (let li = 0; li < input.length; li++) {
      const loop = new CampLoop();
      corners.push(loop);
      const edges = input[li];
      for (let i = 0; i < edges.length; i++) {
        loop.append(edges[i].start);
        edges[i].start.nextL = edges[i];
        edges[i].end.prevL = edges[i];
        edges[i].start.nextC = edges[i].end;
        edges[i].end.prevC = edges[i].start;
      }
    }
    this.setup(corners);
  }

  setup(input) {
    this.height = 0;
    this.liveCorners.clear();
    this.liveEdges.clear();
    const allEdges = new Map();
    for (let i = 0; i < input.length; i++) {
      for (const corner of input[i].values()) {
        let list = allEdges.get(corner.nextL);
        if (!list) {
          list = [];
          allEdges.set(corner.nextL, list);
        }
        list.push(corner);
      }
    }
    for (const [edge, list] of allEdges.entries()) {
      edge.currentCorners.clear();
      const first = list[0];
      this.output.newEdge(first.nextL);
      for (let i = 1; i < list.length; i++) {
        this.output.merge(first, list[i]);
      }
      this.liveEdges.add(edge);
    }
    for (let i = 0; i < input.length; i++) {
      for (const c of input[i].values()) {
        if (c.nextL == null || c.prevL == null) {
          throw new Error("Error in input");
        }
        this.output.newDefiningSegment(c);
        this.liveCorners.add(c);
        c.nextL.currentCorners.add(c);
        c.prevL.currentCorners.add(c);
      }
    }
    this.qu = new CollisionQ(this);
    for (const edge of allEdges.keys()) {
      edge.machine.addEdge(edge, this);
    }
    this.refindFaceEventsIfNeeded();
  }

  skeleton() {
    let guard = 0;
    let he;
    const started = Date.now();
    while ((he = this.qu.poll()) != null) {
      if (guard++ > 8000 || Date.now() - started > 4000) {
        break;
      }
      try {
        if (he.process(this)) {
          this.height = he.getHeight();
        }
        this.refindFaceEventsIfNeeded();
      } catch (err) {
        // Java prints and continues; a failed event must not abort the roof.
      }
    }
    this.output.calculate();
  }

  refindAllFaceEventsLater() {
    this.refindFaceEvents = true;
  }

  refindFaceEventsIfNeeded() {
    if (!this.refindFaceEvents) {
      return;
    }
    const context = new HeightCollision();
    const snapshot = Array.from(this.liveCorners);
    for (let i = 0; i < snapshot.length; i++) {
      if (this.liveCorners.has(snapshot[i])) {
        this.qu.addCorner(snapshot[i], context, true);
      }
    }
    context.processHoriz(this);
    this.refindFaceEvents = false;
  }

  getHorizontalComparator() {
    const maximising = this.volumeMaximising;
    return function (o1, o2) {
      return maximising ? o1.getAngle() - o2.getAngle() : o2.getAngle() - o1.getAngle();
    };
  }
}

class CollisionQ {
  constructor(skel) {
    this.skel = skel;
    this.faceEvents = new BinaryHeap();
    this.miscEvents = new BinaryHeap();
    this.seen = new Set();
    this.hold = false;
    this.removes = [];
  }

  add(he) {
    if (he.kind === "edge") {
      this.faceEvents.push(he);
    } else {
      this.miscEvents.push(he);
    }
  }

  nextEvent() {
    let ec = null;
    for (;;) {
      ec = this.faceEvents.poll();
      if (ec == null) break;
      if (!this.skel.seenKeys.has(collisionKey(ec)) && ec.loc.z - this.skel.height > -0.001) {
        break;
      }
    }
    const he = this.miscEvents.peek();
    if (ec == null) {
      return this.miscEvents.poll();
    }
    if (he == null) {
      this.skel.seenKeys.add(collisionKey(ec));
      return ec;
    }
    if (he.getHeight() <= ec.getHeight()) {
      this.faceEvents.push(ec);
      return this.miscEvents.poll();
    }
    this.skel.seenKeys.add(collisionKey(ec));
    return ec;
  }

  poll() {
    const next = this.nextEvent();
    if (next && next.kind === "edge") {
      const coHeighted = [next];
      let height = next.getHeight();
      for (;;) {
        const higher = this.faceEvents.peek();
        if (higher == null) break;
        if (higher.getHeight() - height < 0.00001) {
          this.faceEvents.poll();
          if (this.skel.seenKeys.has(collisionKey(higher))) {
            continue;
          }
          height = higher.getHeight();
          this.skel.seenKeys.add(collisionKey(higher));
          coHeighted.push(higher);
        } else {
          break;
        }
      }
      return new HeightCollision(coHeighted);
    }
    return next;
  }

  addCorner(toAdd, postProcess, useCache) {
    if (!this.skel.preserveParallel && toAdd.prevL.sameDirectedLine(toAdd.nextL)) {
      this.removeCorner(toAdd);
      return;
    }
    if (toAdd.prevL === toAdd.nextC.nextL) {
      this.skel.output.addOutputSideTo(toAdd, toAdd.nextC, [toAdd.prevL, toAdd.nextL]);
      toAdd.nextL.currentCorners.delete(toAdd);
      toAdd.nextL.currentCorners.delete(toAdd.nextC);
      toAdd.prevL.currentCorners.delete(toAdd);
      toAdd.prevL.currentCorners.delete(toAdd.nextC);
      if (toAdd.nextL.currentCorners.size === 0) this.skel.liveEdges.delete(toAdd.nextL);
      if (toAdd.prevL.currentCorners.size === 0) this.skel.liveEdges.delete(toAdd.prevL);
      this.skel.liveCorners.delete(toAdd);
      this.skel.liveCorners.delete(toAdd.nextC);
      return;
    }
    if (!this.skel.preserveParallel && toAdd.prevL.isCollisionNearHoriz(toAdd.nextL)) {
      if (vAngle(toAdd.nextL.direction(), toAdd.prevL.direction()) < 0.01) {
        postProcess.newHoriz(toAdd);
      }
      return;
    }
    for (const edge of this.skel.liveEdges) {
      const probe = { a: toAdd.prevL, b: toAdd.nextL, c: edge };
      const key = collisionKey(probe);
      if (!useCache || !this.seen.has(key)) {
        this.seen.add(key);
        this.cornerEdgeCollision(toAdd, edge);
      }
    }
  }

  isParallel(a, b) {
    return vAngle(a.uphill, b.uphill) < 0.0001 && vAngle(a.direction(), b.direction()) < 0.0001;
  }

  cornerEdgeCollision(corner, edge) {
    if (this.skel.preserveParallel) {
      if (this.isParallel(edge, corner.prevL) && this.isParallel(edge, corner.nextL)) return;
      if (corner.nextL === edge || corner.prevL === edge) return;
    } else if (this.isParallel(edge, corner.prevL) || this.isParallel(edge, corner.nextL)) {
      return;
    }
    let res = null;
    try {
      if (
        planeHasNaN(corner.prevL.edge3DPlane) ||
        planeHasNaN(corner.nextL.edge3DPlane) ||
        planeHasNaN(edge.edge3DPlane)
      ) {
        throw new Error("nan");
      }
      if (this.skel.preserveParallel && this.isParallel(corner.nextL, corner.prevL)) {
        const fake = planeFromNormal(corner.nextL.direction(), corner);
        res = collidePlanes(edge.edge3DPlane, fake, corner.prevL.edge3DPlane);
      } else {
        res = collidePlanes(edge.edge3DPlane, corner.prevL.edge3DPlane, corner.nextL.edge3DPlane);
      }
      if (!res) throw new Error("singular");
    } catch (err) {
      if (this.skel.preserveParallel) {
        if (vEquals(corner.prevL.uphill, edge.uphill) && corner.prevC.prevL === edge) {
          res = collideRay(corner.nextL.edge3DPlane, corner.prevC, corner.prevL.uphill);
        } else if (vEquals(corner.nextL.uphill, edge.uphill) && corner.nextC.nextL === edge) {
          res = collideRay(corner.prevL.edge3DPlane, corner.nextC, corner.nextL.uphill);
        } else if (vEquals(corner.nextL.uphill, corner.prevL.uphill)) {
          res = collideRay(edge.edge3DPlane, corner, corner.nextL.uphill);
        }
      }
    }
    if (res) {
      if (res.z < corner.z || res.z < edge.start.z) {
        return;
      }
      const ec = new EdgeCollision(pt(res.x, res.y, res.z), corner.prevL, corner.nextL, edge);
      if (!this.skel.seenKeys.has(collisionKey(ec))) {
        this.faceEvents.push(ec);
      }
    }
  }

  holdRemoves() {
    this.removes = [];
    this.hold = true;
  }

  resumeRemoves() {
    this.hold = false;
    for (let i = 0; i < this.removes.length; i++) {
      if (this.skel.liveCorners.has(this.removes[i])) {
        this.removeCorner(this.removes[i]);
      }
    }
    this.removes = [];
  }

  removeCorner(toAdd) {
    if (this.hold) {
      this.removes.push(toAdd);
      return;
    }
    toAdd.prevC.nextC = toAdd.nextC;
    toAdd.nextC.prevC = toAdd.prevC;
    toAdd.nextC.prevL = toAdd.prevL;
    this.skel.liveCorners.delete(toAdd);
    for (const lc of this.skel.liveCorners) {
      if (lc.nextL === toAdd.nextL) lc.nextL = toAdd.prevL;
      if (lc.prevL === toAdd.nextL) lc.prevL = toAdd.prevL;
    }
    if (toAdd.prevL !== toAdd.nextL) {
      this.skel.liveEdges.delete(toAdd.nextL);
      for (const c of toAdd.nextL.currentCorners) {
        toAdd.prevL.currentCorners.add(c);
      }
      this.skel.output.merge(toAdd.prevC, toAdd);
      this.skel.refindAllFaceEventsLater();
    }
    toAdd.prevL.currentCorners.delete(toAdd);
  }

  clearFaceEvents() {
    this.faceEvents.clear();
  }

  clearOtherEvents() {
    this.miscEvents.clear();
  }
}

class EdgeCollision {
  constructor(loc, a, b, c) {
    this.kind = "edge";
    this.loc = loc;
    this.a = a;
    this.b = b;
    this.c = c;
    this.height = loc ? loc.z : 0;
  }
  getHeight() {
    return this.loc.z;
  }
  process() {
    throw new Error("edge collision");
  }
}

function bisectorsBound(first, collision) {
  let prev = first.prevL.edge3DPlane;
  let next = first.nextC.nextL.edge3DPlane;
  let pDist = planePointDistance(prev, collision);
  let nDist = planePointDistance(next, collision);
  const prevDot = vDot(planeNormalOf(prev), first.nextL.direction());
  const nextDot = vDot(planeNormalOf(next), first.nextL.direction());
  if (prevDot < 0) pDist = -pDist;
  if (nextDot > 0) nDist = -nDist;
  if (vEquals(first.nextC.nextL.uphill, first.nextL.uphill)) {
    const dir = vNeg(vNorm(first.nextL.direction()));
    next = planeFromNormal(dir, first.nextC);
    nDist = planePointDistance(next, collision);
  }
  if (vEquals(first.prevL.uphill, first.nextL.uphill)) {
    const dir = vNorm(first.prevL.direction());
    prev = planeFromNormal(dir, first);
    pDist = planePointDistance(prev, collision);
  }
  return pDist >= -0.0001 && nDist >= -0.0001;
}

function planeNormalOf(p) {
  return { x: p.A, y: p.B, z: p.C };
}

function findCorner(edge, collision, skel) {
  for (const lc of edge.currentCorners) {
    if (lc.nextL !== edge) continue;
    let prev = planeClone(lc.prevC.nextL.edge3DPlane);
    let next = planeClone(lc.nextC.nextL.edge3DPlane);
    let pDist = planePointDistance(prev, collision);
    let nDist = planePointDistance(next, collision);
    const prevDot = vDot(planeNormalOf(prev), edge.direction());
    const nextDot = vDot(planeNormalOf(next), edge.direction());
    if (prevDot < 0) pDist = -pDist;
    if (nextDot > 0) nDist = -nDist;
    if (pDist >= -0.0001 && nDist >= -0.0001) {
      return lc;
    }
  }
  return null;
}

function processConsecutive(loc, a, b, skel) {
  skel.output.addOutputSideTo(b, loc, [b.prevL, b.nextL]);
  a.nextL.currentCorners.delete(b);
  b.nextL.currentCorners.delete(b);
  skel.liveCorners.delete(b);
}

function processJump(loc, a, an, b, skel, hc) {
  const ab = new Corner(loc.x, loc.y, loc.z);
  ab.prevL = b.nextL;
  ab.prevL.currentCorners.add(ab);
  ab.nextL = a.nextL;
  ab.nextL.currentCorners.add(ab);
  an.prevC = ab;
  b.nextC = ab;
  ab.prevC = b;
  ab.nextC = an;
  skel.liveCorners.add(ab);
  skel.qu.addCorner(ab, hc);
}

class HeightCollision {
  constructor(coHeighted) {
    this.coHeighted = coHeighted || [];
    this.height = coHeighted && coHeighted.length ? coHeighted[0].getHeight() : 0;
    this.newHoriz = new Set();
  }
  getHeight() {
    return this.height;
  }
  process(skel) {
    let changed = false;
    const coSited = [];
    for (let i = 0; i < this.coHeighted.length; i++) {
      const ec = this.coHeighted[i];
      let placed = false;
      for (let j = 0; j < coSited.length; j++) {
        if (dist(ec.loc, coSited[j].loc) < 0.01) {
          coSited[j].edges.push(ec);
          placed = true;
          break;
        }
      }
      if (!placed) {
        coSited.push(new CoSitedCollision(ec.loc, ec, this));
      }
    }
    for (let i = coSited.length - 1; i >= 0; i--) {
      if (!coSited[i].findChains(skel)) {
        coSited.splice(i, 1);
      }
    }
    skel.qu.holdRemoves();
    for (let i = 0; i < coSited.length; i++) {
      coSited[i].validateChains(skel);
      changed = coSited[i].processChains(skel) || changed;
    }
    skel.qu.resumeRemoves();
    this.processHoriz(skel);
    return changed;
  }

  newHoriz(corner) {
    this.newHoriz.add(corner);
  }

  processHoriz(skel) {
    const chains = [];
    while (this.newHoriz.size) {
      const start = this.newHoriz.values().next().value;
      chains.push(buildChain2(start, this.newHoriz));
    }
    if (!chains.length) {
      return;
    }
    const intraface = new Set();
    const hComp = skel.getHorizontalComparator();
    for (let ci = 0; ci < chains.length; ci++) {
      const chain = chains[ci];
      const priority = [];
      for (let i = 0; i < chain.chain.length; i++) {
        priority.push(chain.chain[i].nextL);
        priority.push(chain.chain[i].prevL);
      }
      priority.sort(hComp);
      const winners = new Set();
      const winner = priority.shift();
      winners.add(winner);
      while (priority.length && hComp(winner, priority[0]) === 0) {
        winners.add(priority.shift());
      }
      let first = chain.chain[0];
      if (!winners.has(first.prevL)) {
        if (!intraface.has(first.prevC)) {
          const hit = collideCornerHeight(first.prevC, first.z);
          const newFirst = new Corner(hit);
          skel.output.addOutputSideTo(first.prevC, newFirst, [first.prevL, first.prevC.prevL]);
          replaceCorner(first.prevC, newFirst, skel);
          chain.chain.unshift(newFirst);
          intraface.add(newFirst);
          first = newFirst;
        } else {
          chain.chain.unshift(first.prevC);
        }
      } else {
        first = first.prevC;
        chain.chain.unshift(first);
      }
      let last = chain.chain[chain.chain.length - 1];
      if (!winners.has(last.nextL)) {
        if (!intraface.has(last.nextC)) {
          const hit = collideCornerHeight(last.nextC, last.z);
          const newLast = new Corner(hit);
          skel.output.addOutputSideTo(last.nextC, newLast, [last.nextL, last.nextC.nextL]);
          replaceCorner(last.nextC, newLast, skel);
          chain.chain.push(newLast);
          intraface.add(newLast);
          last = newLast;
        } else {
          chain.chain.push(last.nextC);
        }
      } else {
        last = last.nextC;
        chain.chain.push(last);
      }
      for (let i = 0; i < chain.chain.length - 1; i++) {
        const s = chain.chain[i];
        const e = chain.chain[i + 1];
        if (winners.has(s.nextL)) {
          if (s.nextL !== winner) {
            skel.output.merge(winner.start, s);
          }
          s.nextL.currentCorners.delete(e);
          s.nextL.currentCorners.delete(s);
        } else {
          s.nextL.currentCorners.delete(s);
          s.nextL.currentCorners.delete(e);
          skel.output.addOutputSideTo(s, e, [s.nextL, winner], true);
        }
        skel.liveCorners.delete(s);
        skel.liveCorners.delete(e);
      }
      skel.liveCorners.add(first);
      skel.liveCorners.add(last);
      winner.currentCorners.add(first);
      winner.currentCorners.add(last);
      first.nextC = last;
      last.prevC = first;
      first.nextL = winner;
      last.prevL = winner;
      for (let i = 0; i < chain.chain.length; i++) {
        if (chain.chain[i].nextL.currentCorners.size === 0) {
          skel.liveEdges.delete(chain.chain[i].nextL);
        }
      }
    }
    skel.qu.clearFaceEvents();
    const snapshot = Array.from(skel.liveCorners);
    for (let i = 0; i < snapshot.length; i++) {
      if (skel.liveCorners.has(snapshot[i])) {
        skel.qu.addCorner(snapshot[i], this);
      }
    }
  }
}

class Chain {
  constructor(chain, loop) {
    this.chain = chain;
    this.loop = loop == null ? chain[chain.length - 1].nextC === chain[0] : loop;
  }

  split(index) {
    if (this.loop) {
      this.chain = this.chain.slice(index).concat(this.chain.slice(0, index));
      this.loop = false;
      return "DELOOP";
    }
    if (index === 0) {
      return null;
    }
    const head = new Chain(this.chain.slice(0, index), false);
    this.chain = this.chain.slice(index);
    return head;
  }

  removeCornersWithoutEdges(liveEdges) {
    const newChains = [];
    for (;;) {
      let changed = false;
      for (let i = 0; i < this.chain.length; i++) {
        const c = this.chain[i];
        if (!liveEdges.has(c.nextL)) {
          const n = this.split(i);
          this.chain.shift();
          if (n === "DELOOP") {
            return newChains.concat(this.removeCornersWithoutEdges(liveEdges));
          }
          if (n) newChains.push(n);
          i = -1;
          changed = true;
        }
      }
      if (!changed) break;
      break;
    }
    return newChains;
  }
}

function buildChain2(start, input) {
  const chain = [];
  let a = start;
  let guard = 0;
  while (a && input.has(a) && guard++ < 10000) {
    chain.unshift(a);
    input.delete(a);
    a = a.prevC;
  }
  a = start.nextC;
  guard = 0;
  while (a && input.has(a) && guard++ < 10000) {
    chain.push(a);
    input.delete(a);
    a = a.nextC;
  }
  return new Chain(chain);
}

class CoSitedCollision {
  constructor(loc, ec, parent) {
    this.loc = loc;
    this.parent = parent;
    this.edges = [ec];
    this.chains = [];
  }

  findChains(skel) {
    this.chains = [];
    const allEdges = new Set();
    for (let i = 0; i < this.edges.length; i++) {
      allEdges.add(this.edges[i].a);
      allEdges.add(this.edges[i].b);
      allEdges.add(this.edges[i].c);
    }
    for (const edge of Array.from(allEdges)) {
      if (!skel.liveEdges.has(edge)) allEdges.delete(edge);
    }
    if (allEdges.size < 3) return false;
    const edgeStarts = new Set();
    for (const edge of allEdges) {
      for (const c of edge.currentCorners) {
        if (c.nextL === edge && (!skel.preserveParallel || bisectorsBound(c, this.loc))) {
          edgeStarts.add(c);
        }
      }
    }
    let chainGuard = 0;
    while (edgeStarts.size && chainGuard++ < 10000) {
      const start = edgeStarts.values().next().value;
      this.chains.push(buildChain2(start, edgeStarts));
    }
    const multi = new Set();
    for (let i = 0; i < this.chains.length; i++) {
      if (this.chains[i].chain.length > 1) {
        for (let j = 0; j < this.chains[i].chain.length; j++) {
          multi.add(this.chains[i].chain[j]);
        }
      }
    }
    this.chains = this.chains.filter((chain) => {
      if (chain.chain.length !== 1) return true;
      const s = chain.chain[0];
      const found = findCorner(s.nextL, this.loc, skel);
      return found === s && !multi.has(found);
    });
    if (this.chains.length > 1) {
      const loc = this.loc;
      this.chains.sort((o1, o2) => {
        const p1 = collideCornerHeight(o1.chain[0], loc.z);
        const p2 = collideCornerHeight(o2.chain[0], loc.z);
        return Math.atan2(p1.y - loc.y, p1.x - loc.x) - Math.atan2(p2.y - loc.y, p2.x - loc.x);
      });
    }
    return true;
  }

  validateChains(skel) {
    for (let i = 0; i < this.chains.length; i++) {
      const c = this.chains[i];
      if (c.loop) continue;
      if (c.chain.length > 1) {
        c.chain.shift();
        c.chain.unshift(c.chain[0].prevC);
      } else {
        const s = c.chain[0];
        const e = s.nextL;
        try {
          const ceiling = { A: 0, B: 0, C: 1, D: -this.loc.z };
          let start;
          if (vEquals(e.uphill, s.prevL.uphill)) {
            start = collideRay(ceiling, e.start, e.uphill);
          } else {
            start = collidePlanes(e.edge3DPlane, s.prevL.edge3DPlane, ceiling);
          }
          const targetParam = 0;
          let bestPrev = s;
          let bestParam = projectParam(this.loc, e.direction(), start) - 0.001;
          for (const r of e.currentCorners) {
            if (r.nextL !== e) continue;
            const rOnHigh =
              Math.abs(r.z - this.loc.z) < 0.001
                ? r
                : collidePlanes(ceiling, r.prevL.edge3DPlane, r.nextL.edge3DPlane);
            const param = projectParam(this.loc, e.direction(), rOnHigh);
            if (param > bestParam && param <= targetParam) {
              bestPrev = r;
              bestParam = param;
            }
          }
          c.chain.shift();
          c.chain.unshift(bestPrev);
          c.loop = c.chain[c.chain.length - 1].nextC === c.chain[0];
        } catch (err) {
          continue;
        }
      }
    }
    const edgeToCorner = new Map();
    for (let i = 0; i < this.chains.length; i++) {
      for (let j = 0; j < this.chains[i].chain.length; j++) {
        const corner = this.chains[i].chain[j];
        edgeToCorner.set(corner.nextL, corner);
      }
    }
    const validEdges = new Set();
    for (let i = 0; i < this.edges.length; i++) {
      const ec = this.edges[i];
      if (hasAdjacent(edgeToCorner.get(ec.a), edgeToCorner.get(ec.b), edgeToCorner.get(ec.c))) {
        if (skel.liveEdges.has(ec.a) && skel.liveEdges.has(ec.b) && skel.liveEdges.has(ec.c)) {
          validEdges.add(ec.a);
          validEdges.add(ec.b);
          validEdges.add(ec.c);
        }
      }
    }
    const chainOrder = this.chains.slice();
    for (let i = 0; i < chainOrder.length; i++) {
      const cc = chainOrder[i];
      const idx = this.chains.indexOf(cc);
      const extra = cc.removeCornersWithoutEdges(validEdges);
      if (idx >= 0) {
        this.chains.splice(idx, 0, ...extra);
      } else {
        this.chains.push(...extra);
      }
    }
    this.chains = this.chains.filter((chain) => chain.chain.length > 0);
  }

  processChains(skel) {
    if (moreOneSmashEdge(this.chains)) return false;
    const allCorners = new Set();
    for (let i = 0; i < this.chains.length; i++) {
      for (let j = 0; j < this.chains[i].chain.length; j++) {
        allCorners.add(this.chains[i].chain[j]);
      }
    }
    if (allCorners.size < 3) return false;
    for (let i = this.chains.length - 1; i >= 0; i--) {
      const chain = this.chains[i];
      const pairs = consecutivePairs(chain.chain, chain.loop);
      for (let p = 0; p < pairs.length; p++) {
        processConsecutive(this.loc, pairs[p][0], pairs[p][1], skel);
      }
      if (chain.chain.length >= 3) {
        const triples = consecutiveTriples(chain.chain, chain.loop);
        for (let t = 0; t < triples.length; t++) {
          const middle = triples[t][1].nextL;
          if (middle.currentCorners.size === 0) {
            skel.liveEdges.delete(middle);
          }
        }
      }
      if (chain.loop) {
        this.chains.splice(i, 1);
      }
    }
    if (!this.chains.length) return true;
    const aNext = new Map();
    for (let i = 0; i < this.chains.length; i++) {
      const c = this.chains[i].chain[this.chains[i].chain.length - 1];
      aNext.set(c, c.nextC);
    }
    const chainPairs = consecutivePairs(this.chains, true);
    for (let i = 0; i < chainPairs.length; i++) {
      const first = chainPairs[i][0].chain;
      const a = first[first.length - 1];
      const b = chainPairs[i][1].chain[0];
      processJump(this.loc, a, aNext.get(a), b, skel, this.parent);
    }
    return true;
  }
}

function hasAdjacent(a, b, c) {
  if (!a || !b || !c) return false;
  if (a.nextC === b || a.nextC === c) return true;
  if (b.nextC === c || b.nextC === a) return true;
  if (c.nextC === a || c.nextC === b) return true;
  return false;
}

function moreOneSmashEdge(chains) {
  // Java returns false only when more than one length-1 chain exists, after a redundant check.
  let oneCount = 0;
  for (let i = 0; i < chains.length; i++) {
    if (chains[i].chain.length === 1) oneCount++;
  }
  return oneCount > 1;
}

function consecutivePairs(list, loop) {
  const out = [];
  const size = list.length;
  if (size === 0 || (size === 1 && !loop)) return out;
  let a = 0;
  for (;;) {
    out.push([list[a % size], list[(a + 1) % size]]);
    a++;
    if (!loop && a === size - 1) break;
    if (loop && a === size) break;
  }
  return out;
}

function consecutiveTriples(list, loop) {
  const out = [];
  const size = list.length;
  if (size < 3) return out;
  let a = 0;
  for (;;) {
    out.push([list[a % size], list[(a + 1) % size], list[(a + 2) % size]]);
    a++;
    if (!loop && a === size - 2) break;
    if (loop && a === size) break;
  }
  return out;
}

/**
 * Build CAMP edge loops from roof loops.
 * Each loop item: { start:{x,y,z}, end:{x,y,z}, slope }
 * @param {Array<Array<object>>} roofLoops
 * @returns {Array<Edge[]>}
 */
export function buildCampLoops(roofLoops) {
  const out = [];
  for (let li = 0; li < roofLoops.length; li++) {
    const src = roofLoops[li];
    const edges = [];
    for (let i = 0; i < src.length; i++) {
      const item = src[i];
      const weight = ((90 - item.slope) * Math.PI) / 180;
      const edge = new Edge(
        new Corner(item.start.x, item.start.y, item.start.z),
        new Corner(item.end.x, item.end.y, item.end.z),
        Math.PI / 4
      );
      edge.machine = new Machine(weight);
      edge.roofEdge = item;
      edges.push(edge);
    }
    for (let i = 0; i < edges.length; i++) {
      edges[i].end = edges[(i + 1) % edges.length].start;
    }
    out.push(edges);
  }
  return out;
}

/**
 * Run the skeleton and return faces with 3D contours.
 * @param {Array<Array<object>>} roofLoops
 */
function signedArea(loop) {
  let area = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i].start;
    const b = loop[i].end;
    area += b.x * a.y - b.y * a.x;
  }
  return area / 2;
}

function reverseLoop(loop) {
  return loop
    .slice()
    .reverse()
    .map((edge, index) => ({
      ...edge,
      start: { ...edge.end },
      end: { ...edge.start },
      edge: edge.edge,
      slope: edge.slope,
    }));
}

/** Outer loop uses the same winding as GenerateRoof after PrepareRooms. */
export function orientRoofLoops(roofLoops) {
  return roofLoops.map((loop, index) => {
    const area = signedArea(loop);
    const wantNegative = index === 0;
    if ((wantNegative && area > 0) || (!wantNegative && area < 0)) {
      return reverseLoop(loop);
    }
    return loop;
  });
}

export function computeRoofFaces(roofLoops) {
  const campLoops = buildCampLoops(orientRoofLoops(roofLoops));
  const skel = new CampSkeleton(campLoops);
  skel.skeleton();
  const edgeBySeg = new Map();
  for (let li = 0; li < campLoops.length; li++) {
    for (let i = 0; i < campLoops[li].length; i++) {
      const edge = campLoops[li][i];
      edgeBySeg.set(segKey(edge.roofEdge.start, edge.roofEdge.end), edge.roofEdge);
    }
  }
  const faces = [];
  const seen = new Set();
  for (const face of skel.output.faces.values()) {
    if (seen.has(face) || !face.points || !face.points.length) {
      continue;
    }
    seen.add(face);
    const generating = [];
    for (const se of face.definingSE) {
      const roofEdge = edgeBySeg.get(segKey(se.start, se.end));
      if (roofEdge && generating.indexOf(roofEdge) < 0) {
        generating.push(roofEdge);
      }
    }
    faces.push({
      contours: face.points.map((contour) =>
        contour.map((p) => [p.x, p.y, p.z])
      ),
      generatingEdges: generating,
    });
  }
  return faces;
}

function segKey(a, b) {
  const ka = Math.fround(a.x) + "," + Math.fround(a.y) + "," + Math.fround(a.z);
  const kb = Math.fround(b.x) + "," + Math.fround(b.y) + "," + Math.fround(b.z);
  return ka < kb ? ka + "|" + kb : kb + "|" + ka;
}
