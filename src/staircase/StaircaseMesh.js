/*
 * StaircaseMesh.js
 *
 * Self-contained JavaScript port (geometry only, no Java3D, no DOM) of the
 * staircase shape generation of the "StaircaseGenerator 1.0.1" plug-in for
 * Sweet Home 3D by Space Mushrooms (GPL), class StaircaseGeneratorPlugin,
 * method createStaircaseShapes and its helpers (extrudeLastFace,
 * extrudeProfileSides, createShape, createVerticalBar, createHandrailBracket,
 * addHandrailProfile).
 *
 * The geometry is emitted as Wavefront OBJ text (+ companion MTL text).
 * Units: centimeters. Axes: x = width (right), y = up, -z = stair direction.
 *
 * Implemented: STRAIGHT, ROUND_SPIRAL, SQUARE_SPIRAL, each with treads, risers,
 * stringers, central pole (spirals), handrails with balusters or brackets, and
 * the "intermediate" variant used to assemble composed staircases.
 *
 * Not implemented: composed staircases (straight with landing, quarter turn,
 * U shaped), cut-out shape computation, Java3D appearance/texture handling.
 *
 * This program is free software; you can redistribute it and/or modify it
 * under the terms of the GNU General Public License as published by the Free
 * Software Foundation; either version 2 of the License, or (at your option)
 * any later version.
 */

export const STAIRCASE_TYPES = {
  STRAIGHT: 'STRAIGHT',
  ROUND_SPIRAL: 'ROUND_SPIRAL',
  SQUARE_SPIRAL: 'SQUARE_SPIRAL'
};

export const HANDRAIL_SUPPORTS = { BALUSTER: 'BALUSTER', BRACKET: 'BRACKET' };

// Same default colors as the Java plug-in (DEFAULT_*_COLOR)
const DEFAULT_BALUSTER_COLOR = [0.9, 0.9, 0.9];
const DEFAULT_TREAD_COLOR = [0.5, 0.35, 0.18];
const DEFAULT_RISER_COLOR = [0.6, 0.45, 0.25];
const DEFAULT_STAIR_DEPTH = 30; // Used to compute a depth independent stringer foot
const DEFAULT_HANDRAIL_ELEVATION = 100;

const BASE_MATERIALS = [
  { name: 'Tread', Kd: DEFAULT_TREAD_COLOR },
  { name: 'Riser', Kd: DEFAULT_RISER_COLOR },
  { name: 'Stringer_left', Kd: DEFAULT_TREAD_COLOR },
  { name: 'Stringer_right', Kd: DEFAULT_TREAD_COLOR },
  { name: 'Pole', Kd: DEFAULT_TREAD_COLOR },
  { name: 'Handrail', Kd: DEFAULT_TREAD_COLOR },
  { name: 'HandrailSupport', Kd: DEFAULT_BALUSTER_COLOR }
];

// ---------------------------------------------------------------------------
// Minimal math helpers (replacement of Java3D Point3f / Transform3D)
// ---------------------------------------------------------------------------

function pt(x, y, z) {
  return { x, y, z };
}

function uv(u, v) {
  return { u, v };
}

/** Affine transform (3x3 matrix + translation) with the Java3D Transform3D semantics we need. */
class Mat {
  constructor() {
    this.setIdentity();
  }

  setIdentity() {
    this.m = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    this.t = [0, 0, 0];
    return this;
  }

  /** Replaces only the translation part. */
  setTranslation(x, y, z) {
    this.t = [x, y, z];
    return this;
  }

  /** Sets the whole transform to a rotation about the y axis (like Transform3D.rotY). */
  rotY(a) {
    const c = Math.cos(a), s = Math.sin(a);
    this.m = [c, 0, s, 0, 1, 0, -s, 0, c];
    this.t = [0, 0, 0];
    return this;
  }

  /** Sets the whole transform to a rotation about the z axis (like Transform3D.rotZ). */
  rotZ(a) {
    const c = Math.cos(a), s = Math.sin(a);
    this.m = [c, -s, 0, s, c, 0, 0, 0, 1];
    this.t = [0, 0, 0];
    return this;
  }

  /** Scales the matrix (used on an identity transform only, as in the Java code). */
  setScale(sx, sy, sz) {
    this.m = [sx, 0, 0, 0, sy, 0, 0, 0, sz];
    return this;
  }

  /** this = this * other */
  mul(o) {
    const a = this.m, b = o.m, r = new Array(9);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
      }
    }
    const t = [
      a[0] * o.t[0] + a[1] * o.t[1] + a[2] * o.t[2] + this.t[0],
      a[3] * o.t[0] + a[4] * o.t[1] + a[5] * o.t[2] + this.t[1],
      a[6] * o.t[0] + a[7] * o.t[1] + a[8] * o.t[2] + this.t[2]
    ];
    this.m = r;
    this.t = t;
    return this;
  }

  /** Returns a new transformed point. */
  apply(p) {
    const m = this.m, t = this.t;
    return pt(
      m[0] * p.x + m[1] * p.y + m[2] * p.z + t[0],
      m[3] * p.x + m[4] * p.y + m[5] * p.z + t[1],
      m[6] * p.x + m[7] * p.y + m[8] * p.z + t[2]);
  }

  /** Transforms the point in place. */
  applyInPlace(p) {
    const q = this.apply(p);
    p.x = q.x; p.y = q.y; p.z = q.z;
    return p;
  }
}

/** Small deterministic PRNG so generated texture offsets are reproducible. */
function createRandom(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function distance2D(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

// ---------------------------------------------------------------------------
// Face building helpers (ports of the Java helpers)
// ---------------------------------------------------------------------------

/**
 * Adds faces extruding the last face added to `vertices` with `mat`
 * (port of extrudeLastFace). `texShift` is a [du, dv] translation or null.
 * Vertex objects are shared between faces, like the Java Point3f instances.
 */
function extrudeLastFace(vertices, texCoords, stripCounts, mat, texShift, ignoredSides) {
  const count = vertices.length;
  const n = stripCounts[stripCounts.length - 1];
  // Opposite face in reverse order
  for (let i = count - 1; i >= count - n; i--) {
    vertices.push(mat.apply(vertices[i]));
    if (texCoords) {
      const c = texCoords[i];
      texCoords.push(texShift ? uv(c.u + texShift[0], c.v + texShift[1]) : c);
    }
  }
  stripCounts.push(n);
  // Joining rectangles
  for (let i = 0; i < n; i++) {
    if (!ignoredSides || ignoredSides.indexOf(i) < 0) {
      const next = (i + 1) % n;
      vertices.push(vertices[count - n + i]);
      vertices.push(vertices[count + n - i - 1]);
      vertices.push(vertices[count + n - next - 1]);
      vertices.push(vertices[count - n + next]);
      if (texCoords) {
        texCoords.push(texCoords[count - n + i]);
        texCoords.push(texCoords[count + n - i - 1]);
        texCoords.push(texCoords[count + n - next - 1]);
        texCoords.push(texCoords[count - n + next]);
      }
      stripCounts.push(4);
    }
  }
}

/**
 * Extrudes the first profile of `vertices` with `mat` and adds the joining sides
 * (port of extrudeProfileSides). `lastProfile` / `lastTexCoords` are updated.
 */
function extrudeProfileSides(vertices, texCoords, stripCounts, mat, texShift, lastProfile, lastTexCoords) {
  const size = stripCounts[0];
  const opposite = [];
  const oppositeTex = [];
  for (let i = 0; i < size; i++) {
    opposite.push(mat.apply(vertices[i]));
    if (texCoords) {
      const c = texCoords[i];
      oppositeTex.push(texShift ? uv(c.u + texShift[0], c.v + texShift[1]) : c);
    }
  }
  for (let j = 0; j < size; j++) {
    const next = (j + 1) % size;
    vertices.push(lastProfile[j]);
    vertices.push(opposite[j]);
    vertices.push(opposite[next]);
    vertices.push(lastProfile[next]);
    if (texCoords) {
      texCoords.push(lastTexCoords[j]);
      texCoords.push(oppositeTex[j]);
      texCoords.push(oppositeTex[next]);
      texCoords.push(lastTexCoords[next]);
    }
    stripCounts.push(4);
  }
  lastProfile.length = 0;
  opposite.forEach(p => lastProfile.push(p));
  if (texCoords) {
    lastTexCoords.length = 0;
    oppositeTex.forEach(c => lastTexCoords.push(c));
  }
}

/** Adds the handrail profile points transformed by `mat` (port of addHandrailProfile). */
function addHandrailProfile(vertices, texCoords, stripCounts, handrailWidth, handrailHeight, mat) {
  const n = vertices.length;
  vertices.push(pt(handrailWidth / 2, 0, 0));
  vertices.push(pt(handrailWidth / 2, handrailHeight - handrailWidth / 4, 0));
  vertices.push(pt(handrailWidth / 4, handrailHeight, 0));
  vertices.push(pt(-handrailWidth / 4, handrailHeight, 0));
  vertices.push(pt(-handrailWidth / 2, handrailHeight - handrailWidth / 4, 0));
  vertices.push(pt(-handrailWidth / 2, 0, 0));
  if (texCoords) {
    for (let i = n; i < vertices.length; i++) {
      texCoords.push(uv(0, vertices[i].y / 100));
    }
  }
  for (let i = n; i < vertices.length; i++) {
    mat.applyInPlace(vertices[i]);
  }
  stripCounts.push(vertices.length - n);
}

/**
 * Collection of shapes (the equivalent of the Java BranchGroup).
 * A shape = { name, creaseAngle, faces: [{ pts: [[x,y,z]...], uvs: [[u,v]...] | null }] }.
 */
class ShapeGroup {
  constructor() {
    this.shapes = [];
    this.barShapes = new Map();
  }

  /** Port of createShape: snapshots the polygon strips. */
  addShape(vertices, stripCounts, texCoords, creaseAngle, name) {
    const hasUV = texCoords && texCoords.length >= vertices.length;
    const faces = [];
    let index = 0;
    for (const count of stripCounts) {
      if (count >= 3) {
        const pts = [], uvs = hasUV ? [] : null;
        for (let k = 0; k < count; k++) {
          const v = vertices[index + k];
          pts.push([v.x, v.y, v.z]);
          if (hasUV) {
            uvs.push([texCoords[index + k].u, texCoords[index + k].v]);
          }
        }
        faces.push({ pts, uvs });
      }
      index += count;
    }
    this.shapes.push({ name, creaseAngle, faces });
  }

  /** Adds a face list to the (merged per material) shape of bars / brackets. */
  addToMerged(name, creaseAngle, faces) {
    let shape = this.barShapes.get(name);
    if (!shape) {
      shape = { name, creaseAngle, faces: [] };
      this.barShapes.set(name, shape);
      this.shapes.push(shape);
    }
    faces.forEach(f => shape.faces.push(f));
  }

  /**
   * Port of createVerticalBar: a box (4 points) or a prism / cylinder centered
   * horizontally on bottomPoint (or on the origin), then transformed by `mat`.
   */
  addVerticalBar(name, width, depth, height, bottomPoint, profilePointCount, mat) {
    const cx = bottomPoint ? bottomPoint.x : 0;
    const cy = (bottomPoint ? bottomPoint.y : 0) + height / 2;
    const cz = bottomPoint ? bottomPoint.z : 0;
    const hx = width / 2, hy = height / 2, hz = depth / 2;
    const polygons = [];
    if (profilePointCount === 4) {
      polygons.push(
        [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]],
        [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]],
        [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]],
        [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]],
        [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]],
        [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]]);
    } else {
      const n = profilePointCount;
      const top = [], bottom = [];
      for (let k = 0; k < n; k++) {
        const a = 2 * Math.PI * k / n;
        const x = hx * Math.cos(a), z = -hz * Math.sin(a);
        top.push([x, hy, z]);
        bottom.push([x, -hy, z]);
      }
      for (let k = 0; k < n; k++) {
        const next = (k + 1) % n;
        polygons.push([bottom[k], bottom[next], top[next], top[k]]);
      }
      polygons.push(top.slice());
      polygons.push(bottom.slice().reverse());
    }
    const faces = polygons.map(poly => ({
      pts: poly.map(p => {
        const q = { x: p[0] + cx, y: p[1] + cy, z: p[2] + cz };
        if (mat) { mat.applyInPlace(q); }
        return [q.x, q.y, q.z];
      }),
      uvs: null
    }));
    // 70 degrees: smooth cylinder sides, sharp box edges and caps
    this.addToMerged(name, 70 * Math.PI / 180, faces);
  }

  /** Port of createHandrailBracket. */
  addHandrailBracket(name, width, diameter, height, mat) {
    const vertices = [];
    const stripCounts = [];
    const cos60 = Math.cos(Math.PI / 3);
    const sin60 = Math.sin(Math.PI / 3);
    vertices.push(pt(-diameter / 2, 0, 0));
    vertices.push(pt(-cos60 * diameter / 2, 0, sin60 * diameter / 2));
    vertices.push(pt(cos60 * diameter / 2, 0, sin60 * diameter / 2));
    vertices.push(pt(diameter / 2, 0, 0));
    vertices.push(pt(cos60 * diameter / 2, 0, -sin60 * diameter / 2));
    vertices.push(pt(-cos60 * diameter / 2, 0, -sin60 * diameter / 2));
    stripCounts.push(vertices.length);

    const profile = vertices.slice();
    const ext = new Mat();
    ext.setTranslation(0, diameter - height, 0);
    extrudeProfileSides(vertices, null, stripCounts, ext, null, profile, null);

    const translation = new Mat().setTranslation(diameter / 2, 0, 0);
    ext.rotZ(-Math.PI / 4);
    ext.setTranslation(-diameter / 2, diameter - height, 0);
    ext.mul(translation);
    extrudeProfileSides(vertices, null, stripCounts, ext, null, profile, null);
    ext.rotZ(-Math.PI / 2);
    ext.setTranslation(-diameter / 2, diameter - height, 0);
    ext.mul(translation);
    extrudeProfileSides(vertices, null, stripCounts, ext, null, profile, null);

    ext.rotZ(-Math.PI / 2);
    ext.setTranslation(diameter / 2 - width, diameter - height, 0);
    ext.mul(translation);
    extrudeProfileSides(vertices, null, stripCounts, ext, null, profile, null);

    profile.reverse();
    profile.forEach(p => vertices.push(p));
    stripCounts.push(profile.length);

    // Apply the bracket placement transform once on each shared point
    const unique = new Set(vertices);
    unique.forEach(p => mat.applyInPlace(p));
    const tmp = new ShapeGroup();
    tmp.addShape(vertices, stripCounts, null, Math.PI / 2, name);
    this.addToMerged(name, Math.PI / 2, tmp.shapes[0].faces);
  }
}

// ---------------------------------------------------------------------------
// Port of createStaircaseShapes
// ---------------------------------------------------------------------------

function createStaircaseShapes(params) {
  const staircaseType = params.staircaseType;
  const intermediateShape = params.intermediateShape;
  const addLeftRightSuffix = params.addLeftRightSuffix;
  let stairCount = params.stairCount;
  const { stairWidth, stairDepth, stairHeight, treadThickness, treadOffset, lastTreadVisible,
    riserThickness, leftStringerThickness, additionalPoleHeight, rightStringerThickness,
    stringerFootDepth, handrailElevation, handrailWidth, handrailHeight, distanceBetweenBallusterBars,
    leftHandrailSupport, leftHandrailOffset, ignoreFirstLeftHandrailBar, ignoreLastLeftHandrailBar,
    rightHandrailSupport, rightHandrailOffset, ignoreFirstRightHandrailBar, ignoreLastRightHandrailBar } = params;
  let spiralStairInnerRadius = params.spiralStairInnerRadius;
  const random = params.random;

  if (stairCount < 0 || stairCount === 0 && staircaseType === STAIRCASE_TYPES.ROUND_SPIRAL) {
    throw new Error('Invalid stair count ' + stairCount);
  }
  if (stairHeight < treadThickness) {
    throw new Error('Stair height smaller than tread thickness');
  }
  const STRAIGHT = staircaseType === STAIRCASE_TYPES.STRAIGHT;
  const SQUARE = staircaseType === STAIRCASE_TYPES.SQUARE_SPIRAL;
  const ROUND = staircaseType === STAIRCASE_TYPES.ROUND_SPIRAL;

  const curvePrecision = 4;
  const poleWidth = leftStringerThickness;
  const balusterProfilePointCount = 6;
  const balusterBarWidth = STRAIGHT
    ? (leftStringerThickness !== 0 || rightStringerThickness !== 0 ? 0.85 * Math.max(leftStringerThickness, rightStringerThickness) : 1)
    : (rightStringerThickness !== 0 ? 0.85 * rightStringerThickness : 1);
  const handrailBracketDiameter = 0.8;
  const handrailBracketHeight = 4;
  const variableTextureCoords = true;
  const treadName = 'Tread';
  const riserName = 'Riser';
  const stringerName = 'Stringer';
  const poleName = 'Pole';
  const handrailSupportName = 'HandrailSupport';
  const handrailName = 'Handrail';
  const leftSuffix = '_left';
  const rightSuffix = '_right';
  const horizontalHandrail = stairCount === 0 && !ROUND;
  if (horizontalHandrail) {
    stairCount = 1;
  }
  if (spiralStairInnerRadius <= poleWidth / 2) {
    spiralStairInnerRadius = 0;
  }
  const half = Math.floor(stairCount / 2); // Java integer division stairCount / 2

  const spiralStairWidth = stairWidth + poleWidth / 2;
  const spiralStairOuterRadius = ROUND
    ? Math.max(spiralStairWidth, spiralStairInnerRadius + stairWidth)
    : spiralStairWidth;
  const spiralStairOuterTriangleHeight = Math.sqrt(spiralStairOuterRadius * spiralStairOuterRadius - stairDepth * stairDepth / 4);
  const spiralTreadOuterOffsetAngle = Math.atan(treadOffset / spiralStairOuterRadius);
  const spiralStairAngle = SQUARE
    ? Math.PI / 2 / stairCount
    : 2 * Math.atan((stairDepth - treadOffset) / (2 * spiralStairOuterTriangleHeight));
  // Note: the Java code computes cosSpiralStairAngle with sin(); only used for texture coordinates
  const cosSpiralStairAngle = Math.cos(spiralStairAngle);
  const sinSpiralStairAngle = Math.sin(spiralStairAngle);
  const root = new ShapeGroup();

  // Treads (horizontal parts)
  const vertices = [];
  const stripCounts = [];
  const textureCoords = [];
  const clearLists = () => { vertices.length = 0; stripCounts.length = 0; textureCoords.length = 0; };
  const topFrontTreadVertices = [];
  const extrusionTransform = new Mat();
  extrusionTransform.setTranslation(0, -treadThickness, 0);
  const treadCount = lastTreadVisible || SQUARE ? stairCount : stairCount - 1;
  if (treadCount > 0) {
    for (let i = 1; i <= treadCount; i++) {
      // Top face
      const top = stairHeight * i;
      const dX = variableTextureCoords ? random() : 0;
      const dY = variableTextureCoords ? random() : 0;
      let stripCount = 4;
      if (STRAIGHT) {
        const front = (stairDepth - treadOffset) * (i - 1) - treadOffset;
        const back = (stairDepth - treadOffset) * i;
        vertices.push(pt(0, top, -front));
        textureCoords.push(uv(dX, dY));
        vertices.push(pt(stairWidth, top, -front));
        textureCoords.push(uv(dX + stairWidth / 100, dY));
        vertices.push(pt(stairWidth, top, -back));
        textureCoords.push(uv(dX + stairWidth / 100, dY + stairDepth / 100));
        vertices.push(pt(0, top, -back));
        textureCoords.push(uv(dX, dY + stairDepth / 100));
      } else if (SQUARE) {
        const startAngle = spiralStairAngle * (i - 1);
        const cosStart = Math.cos(startAngle);
        const sinStart = Math.sin(startAngle);
        const cotanStart = 1 / Math.tan(startAngle);
        const tanStart = Math.tan(startAngle);
        const frontLeftX = treadOffset * sinStart;
        const frontLeftZ = treadOffset * cosStart;
        let frontRightX, frontRightZ;
        if (i - 1 > half) {
          frontRightX = spiralStairWidth * cotanStart + treadOffset / cosStart;
          frontRightZ = -spiralStairWidth;
        } else {
          frontRightX = spiralStairWidth;
          frontRightZ = -spiralStairWidth * tanStart + treadOffset / cosStart;
        }
        const endAngle = startAngle + spiralStairAngle;
        const cotanEnd = 1 / Math.tan(endAngle);
        const tanEnd = Math.tan(endAngle);
        const backRightX = spiralStairWidth * (i > half ? cotanEnd : 1);
        const backRightZ = -spiralStairWidth * (i > half ? 1 : tanEnd);
        const frontLength = distance2D(frontLeftX, frontLeftZ, frontRightX, frontRightZ) / 100;
        const sideLength = distance2D(frontRightX, frontRightZ, backRightX, backRightZ) / 100;
        let middleLength = 0;

        vertices.push(pt(frontLeftX, top, frontLeftZ));
        textureCoords.push(uv(dX, dY));
        vertices.push(pt(frontRightX, top, frontRightZ));
        textureCoords.push(uv(dX + frontLength, dY));
        topFrontTreadVertices.push(vertices[vertices.length - 1]);
        if (i - 1 === half) {
          vertices.push(pt(spiralStairWidth, top, -spiralStairWidth));
          middleLength = distance2D(frontRightX, frontRightZ, spiralStairWidth, -spiralStairWidth) / 100;
          textureCoords.push(uv(dX + frontLength + middleLength * sinStart, dY + middleLength * cosStart));
          stripCount++;
        }
        vertices.push(pt(backRightX, top, backRightZ));
        if (i - 1 < half) {
          textureCoords.push(uv(dX + frontLength + sideLength * sinStart, dY + sideLength * cosStart));
        } else if (stairCount % 2 === 1 && i - 1 === half) {
          if (stairCount === 1) {
            textureCoords.push(uv(dX, dY + middleLength));
          } else {
            textureCoords.push(uv(dX + frontLength, dY + sideLength));
          }
        } else {
          textureCoords.push(uv(dX + frontLength - sideLength * cosStart, dY + sideLength * sinStart));
        }
        vertices.push(pt(0, top, 0));
        textureCoords.push(uv(dX - treadOffset * sinSpiralStairAngle / 100, dY + treadOffset * cosSpiralStairAngle / 100));
      } else if (ROUND) {
        const startAngle = spiralStairAngle * (i - 1);
        const cosStart = Math.cos(startAngle);
        const sinStart = Math.sin(startAngle);
        const frontLeftX = spiralStairInnerRadius * cosStart + treadOffset * sinStart;
        const frontLeftZ = -spiralStairInnerRadius * sinStart + treadOffset * cosStart;
        const frontRightX = spiralStairOuterRadius * cosStart + treadOffset * sinStart;
        const frontRightZ = -spiralStairOuterRadius * sinStart + treadOffset * cosStart;
        const treadAngle = 2 * Math.atan(stairDepth / (2 * spiralStairOuterTriangleHeight));

        vertices.push(pt(frontLeftX, top, frontLeftZ));
        textureCoords.push(uv(dX + spiralStairInnerRadius / 100, dY));
        vertices.push(pt(frontRightX, top, frontRightZ));
        textureCoords.push(uv(dX + spiralStairOuterRadius / 100, dY));
        for (let j = 1; j <= curvePrecision; j++) {
          const anglePrecision = treadAngle / curvePrecision * j;
          const intermediateAngle = startAngle + anglePrecision;
          const x = spiralStairOuterRadius * Math.cos(intermediateAngle - spiralTreadOuterOffsetAngle);
          const z = -spiralStairOuterRadius * Math.sin(intermediateAngle - spiralTreadOuterOffsetAngle);
          vertices.push(pt(x, top, z));
          textureCoords.push(uv(dX + spiralStairOuterRadius * Math.cos(anglePrecision) / 100,
            dY + spiralStairOuterRadius * Math.sin(anglePrecision) / 100));
        }
        if (spiralStairInnerRadius > 0) {
          for (let j = curvePrecision; j >= 1; j--) {
            const anglePrecision = treadAngle / curvePrecision * j;
            const intermediateAngle = startAngle + anglePrecision;
            const x = spiralStairInnerRadius * Math.cos(intermediateAngle - spiralTreadOuterOffsetAngle);
            const z = -spiralStairInnerRadius * Math.sin(intermediateAngle - spiralTreadOuterOffsetAngle);
            vertices.push(pt(x, top, z));
            textureCoords.push(uv(dX + spiralStairInnerRadius * Math.cos(anglePrecision) / 100,
              dY + spiralStairInnerRadius * Math.sin(anglePrecision) / 100));
          }
          stripCount = 2 + 2 * curvePrecision;
        } else {
          vertices.push(pt(0, top, 0));
          textureCoords.push(uv(dX - treadOffset * sinSpiralStairAngle, dY + treadOffset * cosSpiralStairAngle));
          stripCount = 3 + curvePrecision;
        }
      }

      stripCounts.push(stripCount);
      // Extrude points towards bottom
      extrudeLastFace(vertices, textureCoords, stripCounts, extrusionTransform, null, null);
    }
    root.addShape(vertices, stripCounts, textureCoords, Math.PI / 2, treadName);
  }

  // Risers (vertical parts)
  const bottomBackRiserVertices = [];
  if (stairHeight > treadThickness) {
    clearLists();
    const lastIndex = stairCount + (intermediateShape ? 1 : 0);
    for (let i = 1; i <= lastIndex; i++) {
      // Top face
      const top = i <= stairCount ? stairHeight * i - treadThickness : stairHeight * stairCount;
      let dX = 0;
      let dY = 0;
      if (variableTextureCoords && i > 2 && i <= stairCount) {
        // Don't randomize first and last stairs when shape is intermediate
        // so texture coordinates are synchronized
        dX = random();
        dY = random();
      } else if (i > stairCount) {
        dY = (-stairHeight + treadThickness) / 100;
      }
      if (STRAIGHT) {
        const front = (stairDepth - treadOffset) * (i - 1);
        const back = front + riserThickness;
        vertices.push(pt(0, top, -front));
        textureCoords.push(uv(dX, dY));
        vertices.push(pt(stairWidth, top, -front));
        textureCoords.push(uv(dX + stairWidth / 100, dY));
        vertices.push(pt(stairWidth, top, -back));
        textureCoords.push(uv(dX + stairWidth / 100, dY));
        vertices.push(pt(0, top, -back));
        textureCoords.push(uv(dX, dY));
        stripCounts.push(4);
      } else if (SQUARE) {
        const startAngle = spiralStairAngle * (i - 1);
        const cosStart = Math.cos(startAngle);
        const sinStart = Math.sin(startAngle);
        const cotanStart = 1 / Math.tan(startAngle);
        const tanStart = Math.tan(startAngle);
        const frontRightX = spiralStairWidth * (i - 1 > half ? cotanStart : 1);
        const frontRightZ = -spiralStairWidth * (i - 1 > half ? 1 : tanStart);
        const backLeftX = -riserThickness * sinStart;
        const backLeftZ = -riserThickness * cosStart;
        let backRightX, backRightZ;
        if (i <= Math.floor((stairCount + 1) / 2)) {
          backRightX = spiralStairWidth;
          backRightZ = -spiralStairWidth * tanStart - riserThickness / cosStart;
        } else {
          backRightX = spiralStairWidth * cotanStart - riserThickness / sinStart;
          backRightZ = -spiralStairWidth;
        }
        const frontLength = Math.sqrt(frontRightX * frontRightX + frontRightZ * frontRightZ) / 100;

        vertices.push(pt(0, top, 0));
        textureCoords.push(uv(dX, dY));
        vertices.push(pt(frontRightX, top, frontRightZ));
        textureCoords.push(uv(dX + frontLength, dY));
        vertices.push(pt(backRightX, top, backRightZ));
        textureCoords.push(uv(dX + frontLength, dY));
        vertices.push(pt(backLeftX, top, backLeftZ));
        textureCoords.push(uv(dX, dY));
        stripCounts.push(4);
        if (i <= stairCount) {
          bottomBackRiserVertices.push(pt(backRightX, Math.max(0, top - stairHeight), backRightZ));
        }
      } else if (ROUND) {
        const startAngle = spiralStairAngle * (i - 1);
        const cosStart = Math.cos(startAngle);
        const sinStart = Math.sin(startAngle);
        const frontLeftX = spiralStairInnerRadius * cosStart;
        const frontLeftZ = -spiralStairInnerRadius * sinStart;
        const backLeftX = frontLeftX - riserThickness * sinStart;
        const backLeftZ = frontLeftZ - riserThickness * cosStart;
        const frontRightX = spiralStairOuterRadius * cosStart;
        const frontRightZ = -spiralStairOuterRadius * sinStart;
        const backRightX = frontRightX - riserThickness * sinStart;
        const backRightZ = frontRightZ - riserThickness * cosStart;
        vertices.push(pt(frontLeftX, top, frontLeftZ));
        textureCoords.push(uv(dX + spiralStairInnerRadius / 100, dY));
        vertices.push(pt(frontRightX, top, frontRightZ));
        textureCoords.push(uv(dX + spiralStairOuterRadius / 100, dY));
        vertices.push(pt(backRightX, top, backRightZ));
        textureCoords.push(uv(dX + spiralStairOuterRadius / 100, dY));
        vertices.push(pt(backLeftX, top, backLeftZ));
        textureCoords.push(uv(dX + spiralStairInnerRadius / 100, dY));
        stripCounts.push(4);
      }
      // Extrude points towards bottom
      const riserHeight = i > stairCount ? treadThickness : stairHeight - (i === 1 ? treadThickness : 0);
      extrusionTransform.setTranslation(0, -riserHeight, 0);
      extrudeLastFace(vertices, textureCoords, stripCounts, extrusionTransform, [0, -riserHeight / 100], null);

      if (i === stairCount) {
        root.addShape(vertices, stripCounts, textureCoords, 0, riserName);
        clearLists();
      }
    }
    if (vertices.length > 0) {
      // Last riser of intermediate staircase in a different shape
      root.addShape(vertices, stripCounts, textureCoords, 0, riserName);
    }
  }

  const stairSlope = SQUARE
    ? (stairHeight * (1 + stairCount / 2)) / stairWidth
    : (horizontalHandrail ? 0 : stairHeight / (stairDepth - treadOffset));
  const staircaseHeight = stairHeight * stairCount;
  const stairInnerDepth = spiralStairAngle * spiralStairInnerRadius;
  const stairInnerSlope = horizontalHandrail ? 0 : stairHeight / (stairInnerDepth - treadOffset);
  const spiralTreadInnerOffsetAngle = Math.atan(treadOffset / spiralStairInnerRadius);
  let squareSpiralHandrailFirstSlopeLength = 0;
  let squareSpiralHandrailSecondSlopeLength = 0;
  let squareSpiralHandrailFirstSlopeHeight = 0;
  let squareSpiralHandrailSecondSlopeHeight = 0;
  if (SQUARE) {
    squareSpiralHandrailFirstSlopeLength = spiralStairWidth + treadOffset + rightHandrailOffset;
    squareSpiralHandrailSecondSlopeLength = intermediateShape
      ? spiralStairWidth + rightHandrailOffset - treadOffset
      : spiralStairWidth + rightHandrailOffset - topFrontTreadVertices[topFrontTreadVertices.length - 1].x;
    if (!horizontalHandrail) {
      squareSpiralHandrailFirstSlopeHeight = staircaseHeight * squareSpiralHandrailFirstSlopeLength / (2 * spiralStairWidth + rightHandrailOffset * 2);
      squareSpiralHandrailSecondSlopeHeight = staircaseHeight - (intermediateShape ? 0 : stairHeight) - squareSpiralHandrailFirstSlopeHeight;
    }
  }

  // Stringers (vertical parts at left and right side)
  const stringerFootOffset = stringerFootDepth - treadOffset;
  if (STRAIGHT) {
    let stringerTexCoords = null;
    for (let side = 0; side < 2; side++) {
      const stringerThickness = side === 0 ? leftStringerThickness : rightStringerThickness;
      if (stringerThickness > 0) {
        clearLists();
        const right = side === 0 ? 0 : stairWidth + stringerThickness;
        // Right face
        vertices.push(pt(right, stairHeight, treadOffset));
        vertices.push(pt(right, 0, treadOffset));
        if (horizontalHandrail) {
          vertices.push(pt(right, 0, -stairDepth + treadOffset));
        } else {
          vertices.push(pt(right, 0, -stringerFootOffset));
          if (stairCount > 1) {
            vertices.push(pt(right, stairHeight - treadThickness, -stairDepth - riserThickness + treadOffset));
            vertices.push(pt(right, stairHeight * (stairCount - 1) - treadThickness, -(stairDepth - treadOffset) * (stairCount - 1) - riserThickness));
          }
          if (!intermediateShape) {
            if (lastTreadVisible) {
              vertices.push(pt(right, staircaseHeight - treadThickness, -(stairDepth - treadOffset) * stairCount));
            } else {
              vertices.push(pt(right, staircaseHeight, -(stairDepth - treadOffset) * (stairCount - 1) - riserThickness));
            }
          }
        }
        if (lastTreadVisible) {
          if (intermediateShape) {
            if (horizontalHandrail) {
              vertices.push(pt(right, 0, -(stairDepth - treadOffset) * stairCount - riserThickness));
              vertices.push(pt(right, staircaseHeight, -(stairDepth - treadOffset) * stairCount - riserThickness));
            } else {
              vertices.push(pt(right, staircaseHeight - treadThickness, -(stairDepth - treadOffset) * stairCount - riserThickness));
              vertices.push(pt(right, staircaseHeight, -(stairDepth - treadOffset) * stairCount - stringerFootOffset));
              vertices.push(pt(right, staircaseHeight, -(stairDepth - treadOffset) * stairCount - riserThickness));
              vertices.push(pt(right, staircaseHeight, -(stairDepth - treadOffset) * stairCount + treadOffset));
              vertices.push(pt(right, staircaseHeight + stairHeight, -(stairDepth - treadOffset) * stairCount + treadOffset));
            }
          } else {
            vertices.push(pt(right, staircaseHeight, -(stairDepth - treadOffset) * stairCount));
          }
        }
        vertices.push(pt(right, staircaseHeight, -(stairDepth - treadOffset) * stairCount + stairDepth));
        if (!stringerTexCoords) {
          // Use twice the same texture coordinates
          const stairSlopeAngle = Math.atan(stairSlope);
          const cosSlope = Math.cos(stairSlopeAngle);
          const sinSlope = Math.sin(stairSlopeAngle);
          stringerTexCoords = vertices.map(v =>
            uv((-v.z * cosSlope + v.y * sinSlope) / 100, (v.z * sinSlope + v.y * cosSlope) / 100));
        }
        stringerTexCoords.forEach(c => textureCoords.push(c));
        stripCounts.push(vertices.length);
        // Extrude face to the left
        extrusionTransform.setTranslation(-stringerThickness, 0, 0);
        extrudeLastFace(vertices, textureCoords, stripCounts, extrusionTransform, null, null);
        root.addShape(vertices, stripCounts, textureCoords, 0, stringerName + (side === 0 ? leftSuffix : rightSuffix));
      }
    }
  } else if (SQUARE) {
    if (rightStringerThickness > 0) {
      clearLists();

      // Join topFrontTreadVertices at top and bottomBackRiserVertices at bottom
      for (let i = 0, n = Math.floor(topFrontTreadVertices.length / 2); i <= n; i++) {
        vertices.push(topFrontTreadVertices[i]);
      }
      // Add corner
      const stringerHeight = stairHeight + (stairCount > 1 ? treadThickness : 0);
      const topMiddlePointY = horizontalHandrail || stairCount === 1 && !intermediateShape
        ? stairHeight
        : staircaseHeight / 2 + stairHeight;
      const topMiddlePoint = pt(spiralStairWidth, topMiddlePointY, -spiralStairWidth);
      const bottomMiddlePoint = pt(spiralStairWidth, topMiddlePointY - stringerHeight, -spiralStairWidth);
      vertices.push(topMiddlePoint);
      vertices.push(pt(spiralStairWidth, topMiddlePointY, -spiralStairWidth - rightStringerThickness));
      vertices.push(pt(spiralStairWidth, topMiddlePointY - stringerHeight, -spiralStairWidth - rightStringerThickness));
      vertices.push(bottomMiddlePoint);
      if (stairHeight > treadThickness) {
        for (let i = Math.floor((bottomBackRiserVertices.length - 1) / 2); i > 0; i--) {
          vertices.push(bottomBackRiserVertices[i]);
        }
      }
      vertices.push(pt(spiralStairWidth, 0, -stringerFootOffset));
      vertices.push(pt(spiralStairWidth, 0, treadOffset));
      const stripCount = vertices.length;
      let stringerSlope = Math.atan(squareSpiralHandrailFirstSlopeHeight / squareSpiralHandrailFirstSlopeLength);
      let cosStringerSlope = Math.cos(stringerSlope);
      let sinStringerSlope = Math.sin(stringerSlope);
      for (let i = 0; i < stripCount; i++) {
        const v = vertices[i];
        textureCoords.push(uv((-v.z * cosStringerSlope + v.y * sinStringerSlope) / 100,
          (v.z * sinStringerSlope + v.y * cosStringerSlope) / 100));
      }
      stripCounts.push(stripCount);
      // Extrude face to the right
      extrusionTransform.setTranslation(rightStringerThickness, 0, 0);
      extrudeLastFace(vertices, textureCoords, stripCounts, extrusionTransform, null, null);

      const vertexCount = vertices.length;
      if (intermediateShape) {
        if (!horizontalHandrail) {
          vertices.push(pt(treadOffset, staircaseHeight + stairHeight, -spiralStairWidth));
          vertices.push(pt(treadOffset, staircaseHeight, -spiralStairWidth));
        }
        vertices.push(pt(-stringerFootOffset, staircaseHeight, -spiralStairWidth));
        vertices.push(pt(-riserThickness, staircaseHeight - treadThickness, -spiralStairWidth));
      } else {
        vertices.push(pt(0, staircaseHeight, -spiralStairWidth));
      }
      if (!intermediateShape) {
        vertices.push(pt(0, staircaseHeight - treadThickness, -spiralStairWidth));
      }
      if (horizontalHandrail) {
        vertices.push(pt(0, 0, -spiralStairWidth));
      } else if (stairHeight > treadThickness) {
        for (let i = bottomBackRiserVertices.length - 1, n = Math.floor((bottomBackRiserVertices.length + 1) / 2); i >= n; i--) {
          vertices.push(bottomBackRiserVertices[i]);
        }
      }
      vertices.push(bottomMiddlePoint);
      vertices.push(topMiddlePoint);
      for (let i = Math.floor(topFrontTreadVertices.length / 2) + 1; i < topFrontTreadVertices.length; i++) {
        vertices.push(topFrontTreadVertices[i]);
      }

      stringerSlope = Math.atan(squareSpiralHandrailSecondSlopeHeight / squareSpiralHandrailSecondSlopeLength);
      cosStringerSlope = Math.cos(stringerSlope);
      sinStringerSlope = Math.sin(stringerSlope);
      for (let i = vertexCount; i < vertices.length; i++) {
        const v = vertices[i];
        textureCoords.push(uv((-v.x * cosStringerSlope + v.y * sinStringerSlope) / 100,
          (v.x * sinStringerSlope + v.y * cosStringerSlope) / 100));
      }
      stripCounts.push(vertices.length - vertexCount);
      // Extrude face backwards
      extrusionTransform.setTranslation(0, 0, -rightStringerThickness);
      extrudeLastFace(vertices, textureCoords, stripCounts, extrusionTransform, null, null);
      root.addShape(vertices, stripCounts, textureCoords, Math.PI / 2,
        stringerName + (addLeftRightSuffix ? rightSuffix : ''));
    }

    if (poleWidth > 0) {
      // Add pole at center
      root.addVerticalBar(poleName, poleWidth, poleWidth, staircaseHeight + additionalPoleHeight, null, 4, null);
    }
  } else if (ROUND) {
    const spiralStairInnerTriangleHeight = Math.sqrt(spiralStairInnerRadius * spiralStairInnerRadius - stairInnerDepth * stairInnerDepth / 4);
    for (let side = spiralStairInnerRadius > 0 ? 0 : 1; side < 2; side++) {
      const stringerThickness = side === 0 ? leftStringerThickness : rightStringerThickness;
      const radius = side === 0 ? spiralStairInnerRadius - leftStringerThickness : spiralStairOuterRadius;
      const slope = side === 0 ? stairInnerSlope : stairSlope;
      const spiralStairTriangleHeight = side === 0 ? spiralStairInnerTriangleHeight : spiralStairOuterTriangleHeight;
      const spiralTreadOffsetAngle = side === 0 ? spiralTreadInnerOffsetAngle : spiralTreadOuterOffsetAngle;
      if (stringerThickness > 0) {
        clearLists();
        const factor = (radius + stringerThickness) / radius;
        extrusionTransform.setIdentity(); // setScale doesn't reset translation in Java3D
        extrusionTransform.setScale(factor, 1, factor);
        const stringerHeight = stairHeight + treadThickness + (riserThickness + treadOffset) * slope;
        const riserThicknessAngle = 2 * Math.atan(riserThickness / (2 * spiralStairTriangleHeight));
        let stringerFootOffsetAngle = 2 * Math.atan(stringerFootOffset / (2 * spiralStairTriangleHeight));
        const footBeforeFirstLoop = stringerFootOffsetAngle < spiralStairAngle / curvePrecision - spiralTreadOffsetAngle;
        let x = radius * Math.cos(-spiralTreadOffsetAngle);
        let z = -radius * Math.sin(-spiralTreadOffsetAngle);
        let nextAngle = footBeforeFirstLoop ? stringerFootOffsetAngle : 0;
        let nextX = radius * Math.cos(nextAngle);
        let nextZ = -radius * Math.sin(nextAngle);
        const firstStringerHeight = stairCount > 1 ? stringerHeight : stairHeight;
        const cosSlope = Math.cos(Math.atan(slope));
        const distanceFactor = radius / 100;
        let textureCoordY = firstStringerHeight * cosSlope / 100;
        let bottomPoint = pt(x, 0, z);
        let topPoint = pt(x, stairHeight, z);
        let nextTopPoint = pt(nextX, firstStringerHeight, nextZ);
        let nextBottomPoint = pt(nextX, 0, nextZ);
        if (footBeforeFirstLoop) {
          // First stringer part which bottom is at 0
          vertices.push(bottomPoint);
          vertices.push(topPoint);
          vertices.push(nextTopPoint);
          vertices.push(nextBottomPoint);
          textureCoords.push(uv(distanceFactor * -spiralTreadOffsetAngle, textureCoordY - stairHeight * cosSlope / 100));
          textureCoords.push(uv(distanceFactor * -spiralTreadOffsetAngle, textureCoordY));
          textureCoords.push(uv(distanceFactor * nextAngle, textureCoordY));
          textureCoords.push(uv(distanceFactor * nextAngle, 0));
          stripCounts.push(4);
          extrudeLastFace(vertices, textureCoords, stripCounts, extrusionTransform, null, [2]);
          x = nextX;
          z = nextZ;
          bottomPoint = nextBottomPoint;
          topPoint = nextTopPoint;
        } else {
          stringerFootOffsetAngle += spiralTreadOffsetAngle;
        }
        textureCoordY = stringerHeight * cosSlope / 100;
        let angle = 0;
        let ignoredSides = footBeforeFirstLoop ? [0, 2] : [2];
        for (let i = 1, n = lastTreadVisible || intermediateShape ? stairCount : stairCount - 1; i <= n; i++) {
          const top = stairHeight * i;
          const stairAngleStart = spiralStairAngle * (i - 1);
          angle = stairAngleStart;
          // Build stringer parallelogram by parallelogram
          // For intermediate shape, add an additional parallelogram to connect to the top of next staircase stringer
          for (let j = 0, m = intermediateShape && i === stairCount ? curvePrecision + 1 : curvePrecision; j < m; j++) {
            const last = i === stairCount && j === m - 1;
            const stringerTopConnection = intermediateShape && i === stairCount && j === m - 2;
            nextAngle = angle + spiralStairAngle / curvePrecision;
            if (last) {
              nextAngle += spiralTreadOffsetAngle;
              if (intermediateShape) {
                nextAngle += Math.atan(stringerFootOffset / radius) - spiralStairAngle / curvePrecision;
              }
            }
            // If connection angle is larger than the loop angle use it when its value is between two steps
            if (!footBeforeFirstLoop && stringerFootOffsetAngle > angle && stringerFootOffsetAngle < nextAngle) {
              nextAngle = stringerFootOffsetAngle;
            }
            const cosNextAngle = Math.cos(nextAngle);
            const sinNextAngle = Math.sin(nextAngle);
            nextX = radius * cosNextAngle + treadOffset * sinNextAngle;
            nextZ = -radius * sinNextAngle + treadOffset * cosNextAngle;
            const stepAdditionalHeight = (nextAngle - stairAngleStart) * stairHeight / spiralStairAngle;
            const nextTopY = intermediateShape && !last
              ? top + stepAdditionalHeight
              : Math.min(top + stepAdditionalHeight, staircaseHeight);
            const nextBottomY = last
              ? staircaseHeight - (intermediateShape ? 0 : treadThickness)
              : stringerTopConnection
                ? Math.max(0, nextTopY - stringerHeight)
                : nextAngle <= stringerFootOffsetAngle
                  ? 0
                  : Math.max(0, top - stringerHeight + stepAdditionalHeight);
            const nextTextureCoordY = i === n ? (nextTopY - nextBottomY) * cosSlope / 100 : textureCoordY;
            nextTopPoint = pt(nextX, nextTopY, nextZ);
            nextBottomPoint = pt(nextX, nextBottomY, nextZ);
            if (intermediateShape && last) {
              topPoint = pt(topPoint.x, staircaseHeight, topPoint.z);
              textureCoordY = (topPoint.y - bottomPoint.y) * cosSlope;
            }
            vertices.push(bottomPoint);
            vertices.push(topPoint);
            vertices.push(nextTopPoint);
            vertices.push(nextBottomPoint);
            textureCoords.push(uv(distanceFactor * angle, 0));
            textureCoords.push(uv(distanceFactor * angle, textureCoordY));
            textureCoords.push(uv(distanceFactor * nextAngle, nextTextureCoordY));
            textureCoords.push(uv(distanceFactor * nextAngle, 0));
            stripCounts.push(4);
            extrudeLastFace(vertices, textureCoords, stripCounts, extrusionTransform, null,
              last || stringerTopConnection ? [0] : ignoredSides);
            angle = nextAngle;
            x = nextX;
            z = nextZ;
            bottomPoint = nextBottomPoint;
            topPoint = nextTopPoint;
            textureCoordY = nextTextureCoordY;
            ignoredSides = [0, 2];
          }
        }
        if (!lastTreadVisible) {
          nextAngle = spiralStairAngle * (stairCount - 1) + spiralTreadOffsetAngle + riserThicknessAngle;
          const cosNextAngle = Math.cos(nextAngle);
          const sinNextAngle = Math.sin(nextAngle);
          nextX = radius * cosNextAngle + treadOffset * sinNextAngle;
          nextZ = -radius * sinNextAngle + treadOffset * cosNextAngle;
          vertices.push(bottomPoint);
          vertices.push(topPoint);
          vertices.push(pt(nextX, staircaseHeight, nextZ));
          vertices.push(pt(nextX, stairHeight * (stairCount - 1) - treadThickness, nextZ));
          textureCoords.push(uv(distanceFactor * angle, 0));
          textureCoords.push(uv(distanceFactor * angle, textureCoordY));
          textureCoords.push(uv(distanceFactor * nextAngle, textureCoordY));
          textureCoords.push(uv(distanceFactor * nextAngle, 0));
          stripCounts.push(4);
          extrudeLastFace(vertices, textureCoords, stripCounts, extrusionTransform, null, [0]);
        }
        root.addShape(vertices, stripCounts, textureCoords, Math.PI / 2,
          stringerName + (spiralStairInnerRadius > 0 || addLeftRightSuffix ? (side === 0 ? leftSuffix : rightSuffix) : ''));
      }
    }

    if (spiralStairInnerRadius === 0 && poleWidth > 0) {
      // Add pole at center
      root.addVerticalBar(poleName, poleWidth, poleWidth, staircaseHeight + additionalPoleHeight, null, 16, null);
    }
  }

  // Handrails
  const handrailBottom = handrailElevation - handrailHeight;
  if (STRAIGHT) {
    if (stairCount > 1 || intermediateShape) {
      for (let side = 0; side < 2; side++) {
        const handrailSupport = side === 0 ? leftHandrailSupport : rightHandrailSupport;
        if (handrailSupport) {
          const supportMaterial = side === 0 ? handrailSupportName + leftSuffix : handrailSupportName + rightSuffix;
          const centerX = side === 0 ? leftHandrailOffset : stairWidth + rightHandrailOffset;
          // Handrail support
          let firstZ = treadOffset - distanceBetweenBallusterBars / 2;
          let maxZ = -(stairDepth - treadOffset) * (intermediateShape ? stairCount : stairCount - 1);

          if (handrailSupport === HANDRAIL_SUPPORTS.BALUSTER) {
            if (side === 0 && ignoreFirstLeftHandrailBar || side === 1 && ignoreFirstRightHandrailBar) {
              if (stairCount === 1 && (side === 0 && ignoreLastLeftHandrailBar || side === 1 && ignoreLastRightHandrailBar)) {
                // Ensure at least one bar is visible
                firstZ -= distanceBetweenBallusterBars / 2;
              } else {
                firstZ -= distanceBetweenBallusterBars;
              }
            }
            if (side === 0 && ignoreLastLeftHandrailBar || side === 1 && ignoreLastRightHandrailBar) {
              maxZ += distanceBetweenBallusterBars;
            }
            for (let z = firstZ; z > maxZ; z -= distanceBetweenBallusterBars) {
              const bottom = -treadThickness + 0.01 + (horizontalHandrail
                ? stairHeight
                : (stairHeight > 0 ? Math.floor((stairDepth - z) * stairSlope / stairHeight) * stairHeight : 0));
              const top = handrailBottom - 0.01 + (horizontalHandrail ? stairHeight : (stairDepth - z + balusterBarWidth / 2) * stairSlope);
              root.addVerticalBar(supportMaterial, balusterBarWidth, balusterBarWidth, top - bottom,
                pt(centerX, bottom, z), balusterProfilePointCount, null);
            }
          } else if (handrailSupport === HANDRAIL_SUPPORTS.BRACKET) {
            const bracketWidth = handrailBracketDiameter / 2
              + Math.abs(side === 0 ? leftStringerThickness + leftHandrailOffset : rightStringerThickness - rightHandrailOffset);
            const bracketTransform = new Mat();
            const place = (z) => {
              if (side !== 0) { bracketTransform.rotY(Math.PI); } else { bracketTransform.setIdentity(); }
              bracketTransform.setTranslation(centerX,
                handrailBottom + (horizontalHandrail ? stairHeight : (stairDepth - z + handrailBracketDiameter / 2) * stairSlope), z);
              root.addHandrailBracket(supportMaterial, bracketWidth, handrailBracketDiameter, handrailBracketHeight, bracketTransform);
            };
            place(firstZ);
            const lastZ = maxZ + distanceBetweenBallusterBars / 2;
            if (lastZ < firstZ) {
              place(lastZ);
            }
            if (lastZ - firstZ < -250) {
              place((firstZ + lastZ) / 2);
            }
          }

          clearLists();
          // Handrail shape
          const initialTranslation = new Mat().setTranslation(centerX, stairHeight + handrailBottom, treadOffset);
          addHandrailProfile(vertices, textureCoords, stripCounts, handrailWidth, handrailHeight, initialTranslation);
          // Extrude face to the top
          const lastStair = intermediateShape ? stairCount : stairCount - 1;
          const handrailLength = (stairDepth - treadOffset) * lastStair;
          extrusionTransform.setIdentity();
          extrusionTransform.setTranslation(0, handrailLength * stairSlope, -handrailLength);
          extrudeLastFace(vertices, textureCoords, stripCounts, extrusionTransform, [handrailLength / 100, 0], null);
          root.addShape(vertices, stripCounts, textureCoords, Math.PI / 3,
            side === 0 ? handrailName + leftSuffix : handrailName + rightSuffix);
        }
      }
    }
  } else if (SQUARE && rightHandrailSupport) {
    clearLists();

    // First handrail support
    const supportMaterial = handrailSupportName + (addLeftRightSuffix ? rightSuffix : '');
    const initialTranslation = new Mat().setTranslation(spiralStairWidth + rightHandrailOffset, stairHeight + handrailBottom, treadOffset);
    const bracketWidth = handrailBracketDiameter / 2 + Math.abs(rightStringerThickness - rightHandrailOffset);
    const handrailFirstSlopeLength = spiralStairWidth + treadOffset + rightHandrailOffset;
    const handrailSecondSlopeLength = intermediateShape
      ? spiralStairWidth + rightHandrailOffset - treadOffset
      : spiralStairWidth + rightHandrailOffset - topFrontTreadVertices[topFrontTreadVertices.length - 1].x;
    let handrailFirstSlopeHeight = 0;
    let handrailSecondSlopeHeight = 0;
    if (!horizontalHandrail) {
      handrailFirstSlopeHeight = staircaseHeight * handrailFirstSlopeLength / (2 * spiralStairWidth + rightHandrailOffset * 2);
      handrailSecondSlopeHeight = staircaseHeight - (intermediateShape ? 0 : stairHeight) - handrailFirstSlopeHeight;
    }
    const centerX = spiralStairWidth + rightHandrailOffset;

    let firstZ = treadOffset - distanceBetweenBallusterBars / 2;
    if (rightHandrailSupport === HANDRAIL_SUPPORTS.BALUSTER) {
      if (ignoreFirstRightHandrailBar) {
        firstZ -= distanceBetweenBallusterBars;
      }
      for (let z = firstZ; z > -spiralStairWidth + stairDepth / 8; z -= distanceBetweenBallusterBars) {
        let bottom = topFrontTreadVertices[0].y;
        for (let i = 1; i < topFrontTreadVertices.length; i++) {
          if (z < topFrontTreadVertices[i].z) {
            bottom = topFrontTreadVertices[i].y - treadThickness + 0.01;
          } else {
            break;
          }
        }
        const top = stairHeight + handrailBottom - 0.01
          - (z - treadOffset - balusterBarWidth / 2) * handrailFirstSlopeHeight / handrailFirstSlopeLength;
        root.addVerticalBar(supportMaterial, balusterBarWidth, balusterBarWidth, top - bottom,
          pt(centerX, bottom, z), balusterProfilePointCount, null);
      }
    } else if (rightHandrailSupport === HANDRAIL_SUPPORTS.BRACKET) {
      const bracketTransform = new Mat().rotY(Math.PI);
      bracketTransform.setTranslation(centerX, stairHeight + handrailBottom
        - (firstZ - treadOffset - handrailBracketDiameter / 2) * handrailFirstSlopeHeight / handrailFirstSlopeLength, firstZ);
      root.addHandrailBracket(supportMaterial, bracketWidth, handrailBracketDiameter, handrailBracketHeight, bracketTransform);

      const lastZ = -spiralStairWidth + distanceBetweenBallusterBars / 2;
      bracketTransform.rotY(Math.PI);
      bracketTransform.setTranslation(centerX, stairHeight + handrailBottom
        - (lastZ - treadOffset - handrailBracketDiameter / 2) * handrailFirstSlopeHeight / handrailFirstSlopeLength, lastZ);
      root.addHandrailBracket(supportMaterial, bracketWidth, handrailBracketDiameter, handrailBracketHeight, bracketTransform);
    }

    // Extrude handrail face to the top along the right
    addHandrailProfile(vertices, textureCoords, stripCounts, handrailWidth, handrailHeight, initialTranslation);
    const profileSize = vertices.length;
    extrusionTransform.setIdentity();
    extrusionTransform.setTranslation(0, handrailFirstSlopeHeight, -handrailFirstSlopeLength);
    extrudeLastFace(vertices, textureCoords, stripCounts, extrusionTransform, [handrailFirstSlopeLength / 100, 0], null);

    if (stairCount > 2 || intermediateShape) {
      // Second handrail support
      const centerZ = -centerX;
      let firstX = spiralStairWidth + rightHandrailOffset - handrailSecondSlopeLength + distanceBetweenBallusterBars / 2;
      if (rightHandrailSupport === HANDRAIL_SUPPORTS.BALUSTER) {
        if (ignoreLastRightHandrailBar) {
          firstX += distanceBetweenBallusterBars;
        }
        for (let x = firstX; x < spiralStairWidth - stairDepth / 8; x += distanceBetweenBallusterBars) {
          let bottom = topFrontTreadVertices[Math.floor(topFrontTreadVertices.length / 2)].y;
          for (let i = Math.floor(topFrontTreadVertices.length / 2); i < topFrontTreadVertices.length; i++) {
            if (x < topFrontTreadVertices[i].x) {
              bottom = topFrontTreadVertices[i].y - treadThickness + 0.01;
            } else {
              break;
            }
          }
          const top = staircaseHeight + handrailBottom - 0.01
            + (intermediateShape && !horizontalHandrail ? stairHeight : 0)
            - (x - firstX + distanceBetweenBallusterBars / 2 - balusterBarWidth / 2) * handrailSecondSlopeHeight / handrailSecondSlopeLength;
          root.addVerticalBar(supportMaterial, balusterBarWidth, balusterBarWidth, top - bottom,
            pt(x, bottom, centerZ), balusterProfilePointCount, null);
        }
      } else if (rightHandrailSupport === HANDRAIL_SUPPORTS.BRACKET) {
        const bracketTransform = new Mat().rotY(-Math.PI / 2);
        bracketTransform.setTranslation(firstX,
          staircaseHeight + handrailBottom + (intermediateShape && !horizontalHandrail ? stairHeight : 0)
          - (distanceBetweenBallusterBars / 2 - handrailBracketDiameter / 2) * handrailSecondSlopeHeight / handrailSecondSlopeLength,
          centerZ);
        root.addHandrailBracket(supportMaterial, bracketWidth, handrailBracketDiameter, handrailBracketHeight, bracketTransform);

        const lastX = spiralStairWidth - distanceBetweenBallusterBars / 2;
        bracketTransform.rotY(-Math.PI / 2);
        bracketTransform.setTranslation(lastX,
          staircaseHeight + handrailBottom + (intermediateShape && !horizontalHandrail ? stairHeight : 0)
          - (lastX - firstX + distanceBetweenBallusterBars / 2 - handrailBracketDiameter / 2) * handrailSecondSlopeHeight / handrailSecondSlopeLength,
          centerZ);
        root.addHandrailBracket(supportMaterial, bracketWidth, handrailBracketDiameter, handrailBracketHeight, bracketTransform);
      }

      // Extrude second face to the left along the back
      const secondProfileIndex = vertices.length;
      initialTranslation.rotY(Math.PI / 2);
      initialTranslation.setTranslation(spiralStairWidth + rightHandrailOffset,
        stairHeight + handrailBottom + handrailFirstSlopeHeight, -spiralStairWidth - rightHandrailOffset);
      addHandrailProfile(vertices, textureCoords, stripCounts, handrailWidth, handrailHeight, initialTranslation);
      extrusionTransform.setTranslation(-handrailSecondSlopeLength, handrailSecondSlopeHeight, 0);
      extrudeLastFace(vertices, textureCoords, stripCounts, extrusionTransform, [-handrailSecondSlopeLength / 100, 0], null);

      // Merge corner vertices
      for (let i = 0; i < profileSize; i++) {
        const point1 = vertices[2 * profileSize - i - 1];
        const point2 = vertices[secondProfileIndex + i];
        const newX = point1.x;
        const newZ = point2.z;
        point1.z = newZ;
        point2.x = newX;
      }
    }

    if (vertices.length > 0) {
      root.addShape(vertices, stripCounts, textureCoords, Math.PI / 3,
        handrailName + (addLeftRightSuffix ? rightSuffix : ''));
    }
  } else if (ROUND && (intermediateShape || stairCount > 1)) {
    const distanceBetweenOuterBallusterBars = spiralStairAngle * (stairDepth - treadOffset) / 2;
    const distanceInnerIncrement = spiralStairAngle * (stairInnerDepth - treadOffset) / 2;
    for (let side = spiralStairInnerRadius > 0 ? 0 : 1; side < 2; side++) {
      const handrailSupport = side === 0 ? leftHandrailSupport : rightHandrailSupport;
      const stringerThickness = side === 0 ? leftStringerThickness : rightStringerThickness;
      const handrailOffset = side === 0 ? leftHandrailOffset : rightHandrailOffset;
      const radius = side === 0 ? spiralStairInnerRadius - leftStringerThickness : spiralStairOuterRadius;
      const slope = side === 0 ? stairInnerSlope : stairSlope;
      const spiralTreadOffsetAngle = side === 0 ? spiralTreadInnerOffsetAngle : spiralTreadOuterOffsetAngle;
      if (handrailSupport) {
        clearLists();
        // Handrail support
        const initialTranslation = new Mat().rotY(-spiralTreadOffsetAngle);
        const centerX = side === 0
          ? spiralStairInnerRadius + leftHandrailOffset
          : spiralStairOuterRadius + rightHandrailOffset;
        initialTranslation.setTranslation(centerX, stairHeight + handrailBottom, treadOffset);
        const supportMaterial = handrailSupportName
          + (spiralStairInnerRadius > 0 || addLeftRightSuffix ? (side === 0 ? leftSuffix : rightSuffix) : '');
        const bracketWidth = handrailBracketDiameter / 2 + Math.abs(stringerThickness - handrailOffset);
        let first = 0;
        let last = stairCount * 2 - 1 - (intermediateShape ? 0 : 2);
        if (handrailSupport === HANDRAIL_SUPPORTS.BALUSTER) {
          let distance = 0;
          if (side === 0 && ignoreFirstLeftHandrailBar || side === 1 && ignoreFirstRightHandrailBar) {
            first++;
          }
          if (side === 0 && ignoreLastLeftHandrailBar || side === 1 && ignoreLastRightHandrailBar) {
            last--;
          }
          for (let i = first, barCount = 0; i <= last; i++) {
            const bottom = (Math.floor(i / 2) + 1) * stairHeight - treadThickness + 0.01;
            const top = bottom + treadThickness + handrailBottom - 0.01 + (0.25 + (i % 2) / 2) * stairHeight + balusterBarWidth / 2 * Math.min(1, slope);
            const angle = spiralStairAngle * i / 2 + spiralStairAngle / 4 - spiralTreadOffsetAngle;
            if (side === 1
                || i === first
                || (i === last && barCount < 2)
                || distance + distanceInnerIncrement >= 10
                || distance + distanceInnerIncrement >= distanceBetweenOuterBallusterBars * 0.8) {
              const rotation = new Mat().rotY(angle);
              root.addVerticalBar(supportMaterial, balusterBarWidth, balusterBarWidth, top - bottom,
                pt(centerX, bottom, 0), balusterProfilePointCount, rotation);
              distance = 0;
              barCount++;
            } else {
              distance += distanceInnerIncrement;
            }
          }
        } else if (handrailSupport === HANDRAIL_SUPPORTS.BRACKET) {
          const baseAngle = side !== 0 ? Math.PI : 0;
          const placeBracket = (index2, yFactor) => {
            const translation = new Mat().rotY(baseAngle);
            translation.setTranslation(centerX, yFactor * stairHeight + handrailBottom + handrailBracketDiameter / 2 * slope, 0);
            const bracketTransform = new Mat().rotY(spiralStairAngle * index2 + spiralStairAngle / 4 - spiralTreadOffsetAngle);
            bracketTransform.mul(translation);
            root.addHandrailBracket(supportMaterial, bracketWidth, handrailBracketDiameter, 4, bracketTransform);
          };
          placeBracket(first / 2, first / 2 + 1.25);
          if (spiralStairAngle * (last - first) / 2 * radius > 250) {
            placeBracket((last + first) / 4, (last + first) / 4 + 1.25);
          }
          if (last > first) {
            placeBracket(last / 2, last / 2 + 1.25);
          }
        }

        // Handrail
        addHandrailProfile(vertices, textureCoords, stripCounts, handrailWidth, handrailHeight, initialTranslation);
        const stairStepAngle = spiralStairAngle / curvePrecision;
        const profile = vertices.slice();
        const profileTextureCoords = textureCoords.slice();
        // Extrude profile around staircase
        const roundTransform = new Mat();
        for (let i = 1, n = stairCount + (intermediateShape ? 1 : 0), step = 1; i < n; i++) {
          for (let j = 0; j < curvePrecision; j++) {
            roundTransform.rotY(stairStepAngle * step);
            roundTransform.setTranslation(0, stairHeight / curvePrecision * step++, Math.sin(stairStepAngle));
            extrudeProfileSides(vertices, textureCoords, stripCounts, roundTransform,
              [stairStepAngle * step * radius / 100, 0], profile, profileTextureCoords);
          }
        }
        profile.reverse();
        profile.forEach(p => vertices.push(p));
        profileTextureCoords.reverse();
        profileTextureCoords.forEach(c => textureCoords.push(c));
        stripCounts.push(profile.length);

        if (vertices.length > 0) {
          root.addShape(vertices, stripCounts, textureCoords, Math.PI / 3,
            handrailName + (spiralStairInnerRadius > 0 || addLeftRightSuffix ? (side === 0 ? leftSuffix : rightSuffix) : ''));
        }
      }
    }
  }

  return root;
}

// ---------------------------------------------------------------------------
// OBJ / MTL emission
// ---------------------------------------------------------------------------

/** Computes per face-vertex smoothed normals (replacement of Java3D NormalGenerator). */
function computeShapeNormals(shape) {
  const keyOf = (p) => Math.round(p[0] * 1e3) + ',' + Math.round(p[1] * 1e3) + ',' + Math.round(p[2] * 1e3);
  const faceNormals = shape.faces.map(face => {
    // Newell's method, not normalized (length ~ 2 x area, used as weight)
    let nx = 0, ny = 0, nz = 0;
    const pts = face.pts;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      nx += (a[1] - b[1]) * (a[2] + b[2]);
      ny += (a[2] - b[2]) * (a[0] + b[0]);
      nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    const len = Math.hypot(nx, ny, nz);
    return { raw: [nx, ny, nz], unit: len > 1e-12 ? [nx / len, ny / len, nz / len] : null };
  });
  const byPosition = new Map();
  shape.faces.forEach((face, f) => {
    face.pts.forEach(p => {
      const key = keyOf(p);
      let list = byPosition.get(key);
      if (!list) { list = []; byPosition.set(key, list); }
      if (list.indexOf(f) < 0) { list.push(f); }
    });
  });
  const cosCrease = Math.cos(shape.creaseAngle);
  shape.faces.forEach((face, f) => {
    const own = faceNormals[f].unit;
    face.normals = face.pts.map(p => {
      if (!own) { return [0, 1, 0]; }
      let sx = 0, sy = 0, sz = 0;
      for (const other of byPosition.get(keyOf(p))) {
        const o = faceNormals[other];
        if (!o.unit) { continue; }
        if (other === f || o.unit[0] * own[0] + o.unit[1] * own[1] + o.unit[2] * own[2] >= cosCrease - 1e-9) {
          sx += o.raw[0]; sy += o.raw[1]; sz += o.raw[2];
        }
      }
      const l = Math.hypot(sx, sy, sz);
      return l > 1e-12 ? [sx / l, sy / l, sz / l] : own;
    });
  });
}

const fmt = (n) => {
  const s = (Math.round(n * 1e5) / 1e5).toString();
  return s === '-0' ? '0' : s;
};

function writeObj(root, materialNames, mtlName, withNormals) {
  const lines = ['# Created by StaircaseMesh.js (port of Space Mushrooms StaircaseGenerator 1.0.1)'];
  if (mtlName) { lines.push('mtllib ' + mtlName); }
  const vIndex = new Map(), vtIndex = new Map(), vnIndex = new Map();
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const index = (map, key, line) => {
    let i = map.get(key);
    if (i === undefined) {
      lines.push(line);
      i = map.size + 1;
      map.set(key, i);
    }
    return i;
  };
  // Vertices have to be declared before the faces using them; since OBJ allows
  // declarations anywhere before use, they are emitted just before each object.
  for (const shape of root.shapes) {
    if (shape.faces.length === 0) { continue; }
    if (withNormals) { computeShapeNormals(shape); }
    lines.push('o ' + shape.name);
    lines.push('g ' + shape.name);
    lines.push('usemtl ' + shape.name);
    const faceLines = [];
    for (const face of shape.faces) {
      const refs = face.pts.map((p, k) => {
        for (let a = 0; a < 3; a++) {
          bounds.min[a] = Math.min(bounds.min[a], p[a]);
          bounds.max[a] = Math.max(bounds.max[a], p[a]);
        }
        const x = fmt(p[0]), y = fmt(p[1]), z = fmt(p[2]);
        const vi = index(vIndex, x + ' ' + y + ' ' + z, 'v ' + x + ' ' + y + ' ' + z);
        let ref = String(vi);
        if (face.uvs) {
          const u = fmt(face.uvs[k][0]), v = fmt(face.uvs[k][1]);
          ref += '/' + index(vtIndex, u + ' ' + v, 'vt ' + u + ' ' + v);
        } else if (withNormals) {
          ref += '/';
        }
        if (withNormals) {
          const n = face.normals[k];
          const nx = fmt(n[0]), ny = fmt(n[1]), nz = fmt(n[2]);
          ref += '/' + index(vnIndex, nx + ' ' + ny + ' ' + nz, 'vn ' + nx + ' ' + ny + ' ' + nz);
        }
        return ref;
      });
      faceLines.push('f ' + refs.join(' '));
    }
    faceLines.forEach(l => lines.push(l));
  }
  const hasGeometry = bounds.min[0] !== Infinity;
  const min = hasGeometry ? bounds.min : [0, 0, 0];
  const max = hasGeometry ? bounds.max : [0, 0, 0];
  return {
    objText: lines.join('\n') + '\n',
    bounds: {
      width: max[0] - min[0],
      depth: max[2] - min[2],
      height: max[1] - min[1],
      min: { x: min[0], y: min[1], z: min[2] },
      max: { x: max[0], y: max[1], z: max[2] }
    }
  };
}

function buildMaterials(root) {
  const materials = BASE_MATERIALS.map(m => ({ name: m.name, Kd: m.Kd.slice() }));
  const colorFor = (name) => {
    if (name.startsWith('Riser')) { return DEFAULT_RISER_COLOR; }
    if (name.startsWith('HandrailSupport')) { return DEFAULT_BALUSTER_COLOR; }
    return DEFAULT_TREAD_COLOR; // Tread, Stringer*, Pole, Handrail*
  };
  for (const shape of root.shapes) {
    if (!materials.some(m => m.name === shape.name)) {
      materials.push({ name: shape.name, Kd: colorFor(shape.name).slice() });
    }
  }
  return materials;
}

function writeMtl(materials) {
  const lines = ['# Created by StaircaseMesh.js'];
  for (const m of materials) {
    lines.push('', 'newmtl ' + m.name,
      'Ka ' + m.Kd.map(fmt).join(' '),
      'Kd ' + m.Kd.map(fmt).join(' '),
      'Ks 0 0 0', 'Ns 0', 'd 1', 'illum 1');
  }
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function checkNumber(name, value, min, strict) {
  if (typeof value !== 'number' || !isFinite(value) || (strict ? value <= min : value < min)) {
    throw new RangeError('Invalid ' + name + ': ' + value);
  }
}

function normalizeSupport(value, defaultValue) {
  if (value === undefined) { return defaultValue; }
  if (value === null || value === false || value === 'NONE') { return null; }
  if (value !== HANDRAIL_SUPPORTS.BALUSTER && value !== HANDRAIL_SUPPORTS.BRACKET) {
    throw new RangeError('Invalid handrail support: ' + value);
  }
  return value;
}

/**
 * Generates a staircase mesh as OBJ text (centimeters, y up, stairs climbing toward -z).
 *
 * @param {object} opts
 * @param {string} opts.type STAIRCASE_TYPES.*
 * @param {number} opts.stairCount
 * @param {number} opts.stairWidth cm
 * @param {number} opts.stairDepth cm
 * @param {number} opts.stairHeight cm (height of one step)
 * @param {number} [opts.treadThickness=1.5]
 * @param {number} [opts.treadOffset=1]
 * @param {boolean} [opts.lastTreadVisible=true]
 * @param {number} [opts.innerRadius=0] round spiral
 * @param {boolean} [opts.leftStringer=true]
 * @param {boolean} [opts.rightStringer=true]
 * @param {boolean} [opts.intermediate=false]
 * Extra options (not required):
 * @param {number} [opts.handrailElevation=100]
 * @param {string|null} [opts.leftHandrailSupport='BALUSTER'] 'BALUSTER' | 'BRACKET' | null
 * @param {string|null} [opts.rightHandrailSupport='BALUSTER'] 'BALUSTER' | 'BRACKET' | null
 * @param {boolean} [opts.normals=true] emit vn normals
 * @param {number} [opts.seed=1] seed of the texture offsets generator
 * @param {string} [opts.mtlName='staircase.mtl'] name written in the mtllib line
 * @returns {{ objText: string, mtlText: string, materials: {name:string,Kd:[number,number,number]}[],
 *   bounds: {width:number,depth:number,height:number} }}
 */
export function generateStaircaseMesh(opts) {
  if (!opts || typeof opts !== 'object') {
    throw new TypeError('Options are required');
  }
  const type = opts.type;
  if (!Object.prototype.hasOwnProperty.call(STAIRCASE_TYPES, type)) {
    throw new RangeError('Unsupported staircase type: ' + type
      + ' (composed staircases are not implemented)');
  }
  const stairCount = opts.stairCount;
  if (!Number.isInteger(stairCount) || stairCount < 1) {
    throw new RangeError('Invalid stairCount: ' + stairCount);
  }
  const treadThickness = opts.treadThickness !== undefined ? opts.treadThickness : 1.5;
  const treadOffset = opts.treadOffset !== undefined ? opts.treadOffset : 1;
  const lastTreadVisible = opts.lastTreadVisible !== undefined ? !!opts.lastTreadVisible : true;
  const innerRadius = opts.innerRadius !== undefined ? opts.innerRadius : 0;
  const leftStringer = opts.leftStringer !== undefined ? !!opts.leftStringer : true;
  const rightStringer = opts.rightStringer !== undefined ? !!opts.rightStringer : true;
  const intermediate = !!opts.intermediate;
  // Defaults match StaircaseGeneratorPlugin 1.0.1 (cm).
  const stairWidth = opts.stairWidth !== undefined ? opts.stairWidth : 85;
  const stairDepth = opts.stairDepth !== undefined ? opts.stairDepth : DEFAULT_STAIR_DEPTH;
  const stairHeight = opts.stairHeight !== undefined ? opts.stairHeight : 17;
  checkNumber('stairWidth', stairWidth, 0, true);
  checkNumber('stairDepth', stairDepth, 0, true);
  checkNumber('stairHeight', stairHeight, 0, true);
  checkNumber('treadThickness', treadThickness, 0, true);
  checkNumber('treadOffset', treadOffset, 0, false);
  checkNumber('innerRadius', innerRadius, 0, false);
  if (stairHeight < treadThickness) {
    throw new RangeError('stairHeight (' + stairHeight + ') must be >= treadThickness (' + treadThickness + ')');
  }
  if (stairDepth <= treadOffset) {
    throw new RangeError('stairDepth must be larger than treadOffset');
  }

  const handrailElevation = opts.handrailElevation !== undefined ? opts.handrailElevation : DEFAULT_HANDRAIL_ELEVATION;
  checkNumber('handrailElevation', handrailElevation, 0, true);
  const leftHandrailSupport = normalizeSupport(opts.leftHandrailSupport, HANDRAIL_SUPPORTS.BALUSTER);
  const rightHandrailSupport = normalizeSupport(opts.rightHandrailSupport, HANDRAIL_SUPPORTS.BALUSTER);

  // Derived values computed like in StaircaseGeneratorPlugin.exportStaircase
  const riserThickness = treadThickness;
  const handrailWidth = treadThickness * 0.99;
  const handrailHeight = 4 + handrailWidth / 2;
  const poleWidth = 5 * treadThickness; // getDefaultPoleWidth
  const leftStringerSize = type === STAIRCASE_TYPES.ROUND_SPIRAL && innerRadius <= poleWidth / 2
      || type === STAIRCASE_TYPES.SQUARE_SPIRAL
    ? poleWidth
    : treadThickness;
  const leftStringerThickness = leftStringer ? leftStringerSize : 0;
  const rightStringerThickness = rightStringer ? treadThickness : 0;
  const leftHandrailOffset = leftStringer
    ? (leftHandrailSupport === HANDRAIL_SUPPORTS.BALUSTER ? -treadThickness / 2 : -treadThickness + handrailWidth / 2 + 2)
    : handrailWidth / 2 + 2;
  const rightHandrailOffset = rightStringer
    ? (rightHandrailSupport === HANDRAIL_SUPPORTS.BALUSTER ? treadThickness / 2 : treadThickness - handrailWidth / 2 - 2)
    : -handrailWidth / 2 - 2;
  // Stringer foot depth which doesn't depend on variable stair depth (as in the Java StaircaseChoice)
  const stringerFootDepth = treadOffset + riserThickness
    + treadThickness / (stairHeight / (DEFAULT_STAIR_DEPTH - treadOffset));

  if (type === STAIRCASE_TYPES.ROUND_SPIRAL) {
    const effectiveInner = innerRadius <= leftStringerThickness / 2 ? 0 : innerRadius;
    const outer = Math.max(stairWidth + leftStringerThickness / 2, effectiveInner + stairWidth);
    if (outer < stairDepth / 2) {
      throw new RangeError('Round spiral outer radius is smaller than half the stair depth');
    }
  }

  const root = createStaircaseShapes({
    staircaseType: type,
    intermediateShape: intermediate,
    addLeftRightSuffix: false,
    stairCount,
    stairWidth,
    stairDepth,
    stairHeight,
    treadThickness,
    treadOffset,
    lastTreadVisible: intermediate || lastTreadVisible,
    riserThickness,
    spiralStairInnerRadius: innerRadius,
    leftStringerThickness,
    additionalPoleHeight: 0,
    rightStringerThickness,
    stringerFootDepth,
    handrailElevation,
    handrailWidth,
    handrailHeight,
    distanceBetweenBallusterBars: (stairDepth - treadOffset) / 2,
    leftHandrailSupport,
    leftHandrailOffset,
    ignoreFirstLeftHandrailBar: false,
    ignoreLastLeftHandrailBar: false,
    rightHandrailSupport,
    rightHandrailOffset,
    ignoreFirstRightHandrailBar: false,
    ignoreLastRightHandrailBar: false,
    random: createRandom(opts.seed !== undefined ? opts.seed : 1)
  });

  const materials = buildMaterials(root);
  const mtlName = opts.mtlName !== undefined ? opts.mtlName : 'staircase.mtl';
  const { objText, bounds } = writeObj(root, materials, mtlName, opts.normals !== false);
  // Rectangular ceiling cut-out (normalized 0..1); spiral-specific SVG left for a later pass.
  const cutOutShape = 'M0,0 v1 h1 v-1 z';
  return { objText, mtlText: writeMtl(materials), materials, bounds, cutOutShape };
}
