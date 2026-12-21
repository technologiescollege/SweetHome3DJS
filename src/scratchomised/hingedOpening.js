/*
 * Apply sweethome3d_hinge_* modelTransformations (open / close a door leaf).
 * Used by ScratchomisedHost.applyProperty("hingeOpen", …).
 *
 * After rotating the hinge, piece width/depth/height/x/y/elevation are updated
 * from model bounds (same approach as ModelPreviewComponent.setPresetModelTransformations),
 * otherwise the leaf swings inside the closed AABB.
 */

import { vec3, mat4 } from "gl-matrix";
import { Transformation, Sash } from "../SweetHome3D";
import { ModelManager } from "../ModelManager";
import { Group3D, TransformGroup3D } from "../scene3d";

/** Default hinge id matching OBJ groups sweethome3d_hinge_1_*. */
export const HINGE_1 = "sweethome3d_hinge_1";

/** Open angle (rad) — matches catalog sash endAngle −90°. */
export const DEFAULT_OPEN_ANGLE_RAD = -Math.PI / 2;

/** Stashed closed pose (furniture space) so open/close stays stable. */
const CLOSED_POSE_KEY = "__ebHingeClosedPose";

/**
 * Pure Y rotation 4×3 (origin). Prefer {@link hingeRotationMatrix} for doors.
 * @param {number} angleRad
 * @returns {number[][]}
 */
export function rotationMatrixAroundY(angleRad) {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return [
    [c, 0, s, 0],
    [0, 1, 0, 0],
    [-s, 0, c, 0],
  ];
}

/**
 * @param {number} [hingeIndex=1]
 * @returns {string}
 */
export function hingeTransformName(hingeIndex = 1) {
  return "sweethome3d_hinge_" + hingeIndex;
}

/**
 * Collect scene nodes whose name starts with prefix (skip *_transformation groups).
 * @param {*} node
 * @param {string} prefix
 * @param {Array} out
 */
function collectHingeParts(node, prefix, out) {
  const name = node && typeof node.getName === "function" ? node.getName() : null;
  if (
    name &&
    name.indexOf(prefix) === 0 &&
    name.indexOf(ModelManager.DEFORMABLE_TRANSFORM_GROUP_SUFFIX) < 0 &&
    !(node instanceof TransformGroup3D)
  ) {
    out.push(node);
  }
  if (node instanceof Group3D) {
    const children = node.getChildren();
    for (let i = 0; i < children.length; i++) {
      collectHingeParts(children[i], prefix, out);
    }
  }
}

/**
 * Center + size of hinge axis geometry (`sweethome3d_hinge_N_*`).
 * Axis = largest AABB dimension (SH3D convention).
 * @param {*} modelRoot
 * @param {number} hingeIndex
 * @returns {{ center: number[], size: number[] } | null}
 */
function findHingeAxis(modelRoot, hingeIndex) {
  const prefix = ModelManager.HINGE_PREFIX + hingeIndex;
  const parts = [];
  collectHingeParts(modelRoot, prefix, parts);
  if (!parts.length) {
    return null;
  }
  const mm = ModelManager.getInstance();
  let combined = null;
  for (let i = 0; i < parts.length; i++) {
    const b = mm.getBounds(parts[i]);
    if (combined == null) {
      combined = b;
    } else {
      combined.combine(b);
    }
  }
  const lower = vec3.create();
  const upper = vec3.create();
  combined.getLower(lower);
  combined.getUpper(upper);
  return {
    center: [
      (lower[0] + upper[0]) / 2,
      (lower[1] + upper[1]) / 2,
      (lower[2] + upper[2]) / 2,
    ],
    size: [upper[0] - lower[0], upper[1] - lower[1], upper[2] - lower[2]],
  };
}

/**
 * Rotation conjugated around hinge center: T(c)·R·T(−c).
 * Without the translations the leaf spins around the model origin.
 * @param {number} angleRad
 * @param {{ center: number[], size: number[] } | null} hingeAxis
 * @returns {number[][]}
 */
export function hingeRotationMatrix(angleRad, hingeAxis) {
  if (!hingeAxis) {
    return rotationMatrixAroundY(angleRad);
  }
  const [sx, sy, sz] = hingeAxis.size;
  const [cx, cy, cz] = hingeAxis.center;
  const R = mat4.create();
  if (sy >= sx && sy >= sz) {
    mat4.fromYRotation(R, angleRad);
  } else if (sz >= sx && sz >= sy) {
    mat4.fromZRotation(R, angleRad);
  } else {
    mat4.fromXRotation(R, angleRad);
  }
  const T = mat4.create();
  mat4.fromTranslation(T, [cx, cy, cz]);
  const Tinv = mat4.create();
  mat4.fromTranslation(Tinv, [-cx, -cy, -cz]);
  const M = mat4.create();
  mat4.mul(M, R, Tinv);
  mat4.mul(M, T, M);
  return [
    [M[0], M[4], M[8], M[12]],
    [M[1], M[5], M[9], M[13]],
    [M[2], M[6], M[10], M[14]],
  ];
}

/**
 * Apply Transformation[] onto deformable TransformGroup3D nodes (in place).
 * Mirrors ModelPreviewComponent.setNodeTransformations.
 * @param {*} node
 * @param {Array|null} transformations
 */
function setNodeTransformations(node, transformations) {
  if (node instanceof Group3D) {
    if (
      node instanceof TransformGroup3D &&
      node.getName() !== null &&
      node.getName().lastIndexOf(ModelManager.DEFORMABLE_TRANSFORM_GROUP_SUFFIX) ===
        node.getName().length - ModelManager.DEFORMABLE_TRANSFORM_GROUP_SUFFIX.length
    ) {
      node.setTransform(mat4.create());
      if (transformations != null) {
        let transformationName = node.getName();
        transformationName = transformationName.substring(
          0,
          transformationName.length - ModelManager.DEFORMABLE_TRANSFORM_GROUP_SUFFIX.length,
        );
        for (let i = 0; i < transformations.length; i++) {
          const transformation = transformations[i];
          if (transformationName == transformation.getName()) {
            const matrix = transformation.getMatrix();
            const transformMatrix = mat4.create();
            mat4.set(
              transformMatrix,
              matrix[0][0],
              matrix[1][0],
              matrix[2][0],
              0,
              matrix[0][1],
              matrix[1][1],
              matrix[2][1],
              0,
              matrix[0][2],
              matrix[1][2],
              matrix[2][2],
              0,
              matrix[0][3],
              matrix[1][3],
              matrix[2][3],
              1,
            );
            node.setTransform(transformMatrix);
          }
        }
      }
    }
    const children = node.getChildren();
    for (let i = 0; i < children.length; i++) {
      setNodeTransformations(children[i], transformations);
    }
  }
}

/**
 * Bounds of model under piece modelRotation (furniture axes: X=width, Y=height, Z=depth).
 * @param {*} modelRoot
 * @param {number[][]|null} modelRotation
 * @returns {{ lower: Float32Array, upper: Float32Array, size: number[], center: number[] }}
 */
function measureRotatedBounds(modelRoot, modelRotation) {
  const mm = ModelManager.getInstance();
  const rotation =
    modelRotation != null ? mm.getRotationTransformation(modelRotation) : mat4.create();
  const bounds = mm.getBounds(modelRoot, rotation);
  const lower = vec3.create();
  const upper = vec3.create();
  bounds.getLower(lower);
  bounds.getUpper(upper);
  return {
    lower,
    upper,
    size: [upper[0] - lower[0], upper[1] - lower[1], upper[2] - lower[2]],
    center: [
      (upper[0] + lower[0]) / 2,
      (upper[1] + lower[1]) / 2,
      (upper[2] + lower[2]) / 2,
    ],
  };
}

/**
 * Capture closed furniture pose once (before first open).
 * @param {*} piece
 */
function captureClosedPose(piece) {
  if (piece[CLOSED_POSE_KEY]) {
    return piece[CLOSED_POSE_KEY];
  }
  const pose = {
    x: piece.getX(),
    y: piece.getY(),
    elev: piece.getElevation(),
    w: piece.getWidth(),
    d: piece.getDepth(),
    h: piece.getHeight(),
  };
  if (typeof piece.getWallThickness === "function") {
    pose.wallThickness = piece.getWallThickness();
    pose.wallDistance = piece.getWallDistance();
    pose.wallWidth = piece.getWallWidth();
    pose.wallLeft = piece.getWallLeft();
    pose.wallHeight = piece.getWallHeight();
    pose.wallTop = piece.getWallTop();
    pose.sashes = typeof piece.getSashes === "function" ? piece.getSashes() : null;
  }
  piece[CLOSED_POSE_KEY] = pose;
  return pose;
}

/**
 * Restore closed pose and clear stash.
 * @param {*} piece
 */
function restoreClosedPose(piece) {
  const pose = piece[CLOSED_POSE_KEY];
  if (!pose) {
    return;
  }
  piece.setWidth(pose.w);
  piece.setDepth(pose.d);
  piece.setHeight(pose.h);
  piece.setX(pose.x);
  piece.setY(pose.y);
  piece.setElevation(pose.elev);
  if (typeof piece.setWallThickness === "function" && pose.wallThickness != null) {
    piece.setWallThickness(pose.wallThickness);
    piece.setWallDistance(pose.wallDistance);
    piece.setWallWidth(pose.wallWidth);
    piece.setWallLeft(pose.wallLeft);
    piece.setWallHeight(pose.wallHeight);
    piece.setWallTop(pose.wallTop);
    if (pose.sashes != null && typeof piece.setSashes === "function") {
      piece.setSashes(pose.sashes);
    }
  }
  delete piece[CLOSED_POSE_KEY];
}

/**
 * Keep door/window wall cutout absolute size when the piece AABB grows (HomeFurnitureController).
 * @param {*} piece
 * @param {*} closed
 * @param {number} newW
 * @param {number} newD
 * @param {number} newH
 * @param {number} newX
 * @param {number} newY
 * @param {number} newElev
 */
function adjustDoorWallRatios(piece, closed, newW, newD, newH, newX, newY, newElev) {
  if (typeof piece.setWallThickness !== "function" || closed.wallThickness == null) {
    return;
  }
  const angle = -(piece.getAngle() || 0);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const currentXAlongWidth = closed.x * cos - closed.y * sin;
  const updatedXAlongWidth = newX * cos - newY * sin;
  const currentWallLeft = closed.wallLeft * closed.w;
  const wallWidthAbs = closed.wallWidth * closed.w;
  let newWallLeft;
  if (piece.isModelMirrored && piece.isModelMirrored()) {
    const xWallLeft = currentWallLeft - currentXAlongWidth - closed.w / 2;
    newWallLeft = xWallLeft + updatedXAlongWidth + newW / 2;
  } else {
    const xWallLeft = currentWallLeft + currentXAlongWidth - closed.w / 2;
    newWallLeft = xWallLeft - updatedXAlongWidth + newW / 2;
  }
  const currentYAlongDepth = closed.x * sin + closed.y * cos;
  const updatedYAlongDepth = newX * sin + newY * cos;
  const currentWallDistance = closed.wallDistance * closed.d;
  const wallThicknessAbs = closed.wallThickness * closed.d;
  const yWallBack = currentYAlongDepth - closed.d / 2 + currentWallDistance;
  const newWallDistance = yWallBack - updatedYAlongDepth + newD / 2;
  const currentWallTop = closed.wallTop * closed.h;
  const wallHeightAbs = closed.wallHeight * closed.h;
  const newWallTop = currentWallTop + newElev + newH - (closed.elev + closed.h);

  let sashes = closed.sashes;
  if (sashes && sashes.length) {
    sashes = sashes.map((sash) => {
      const xAxis = sash.getXAxis() * closed.w + (newWallLeft - currentWallLeft);
      const yAxis = sash.getYAxis() * closed.d + (newWallDistance - currentWallDistance);
      return new Sash(
        xAxis / newW,
        yAxis / newD,
        (sash.getWidth() * closed.w) / newW,
        sash.getStartAngle(),
        sash.getEndAngle(),
      );
    });
  }

  piece.setWallThickness(wallThicknessAbs / newD);
  piece.setWallDistance(newWallDistance / newD);
  piece.setWallWidth(wallWidthAbs / newW);
  piece.setWallLeft(newWallLeft / newW);
  piece.setWallHeight(wallHeightAbs / newH);
  piece.setWallTop(newWallTop / newH);
  if (sashes && typeof piece.setSashes === "function") {
    piece.setSashes(sashes);
  }
}

/**
 * Apply hinge + resize piece AABB from model bounds (async via ModelManager.loadModel).
 * @param {*} piece HomePieceOfFurniture
 * @param {number} angleRad
 * @param {number} [hingeIndex=1]
 */
export function setHingeOpeningAngle(piece, angleRad, hingeIndex = 1) {
  if (!piece || typeof piece.setModelTransformations !== "function") {
    throw new Error("Piece does not support modelTransformations");
  }
  const name = hingeTransformName(hingeIndex);
  const prev =
    typeof piece.getModelTransformations === "function"
      ? piece.getModelTransformations()
      : null;
  const kept = (prev || []).filter((t) => t && t.getName && t.getName() !== name);

  const closedAngle = !Number.isFinite(angleRad) || Math.abs(angleRad) < 1e-6;
  if (closedAngle) {
    piece.setModelTransformations(kept.length ? kept : null);
    restoreClosedPose(piece);
    if (typeof piece.firePropertyChange === "function") {
      piece.firePropertyChange("MODEL_TRANSFORMATIONS", null, kept.length ? kept : null);
    }
    return;
  }

  const closed = captureClosedPose(piece);

  const model = typeof piece.getModel === "function" ? piece.getModel() : null;
  if (!model) {
    const fallback = kept.concat([
      new Transformation(name, rotationMatrixAroundY(angleRad)),
    ]);
    piece.setModelTransformations(fallback);
    return;
  }

  ModelManager.getInstance().loadModel(model, false, {
    modelUpdated: (modelRoot) => {
      const modelRotation =
        typeof piece.getModelRotation === "function" ? piece.getModelRotation() : null;

      setNodeTransformations(modelRoot, null);
      const hingeAxis = findHingeAxis(modelRoot, hingeIndex);
      const matrix = hingeRotationMatrix(angleRad, hingeAxis);
      const next = kept.concat([new Transformation(name, matrix)]);

      const closedBounds = measureRotatedBounds(modelRoot, modelRotation);

      setNodeTransformations(modelRoot, next);
      const openBounds = measureRotatedBounds(modelRoot, modelRotation);

      const eps = 1e-6;
      const rw = closedBounds.size[0] > eps ? openBounds.size[0] / closedBounds.size[0] : 1;
      const rh = closedBounds.size[1] > eps ? openBounds.size[1] / closedBounds.size[1] : 1;
      const rd = closedBounds.size[2] > eps ? openBounds.size[2] / closedBounds.size[2] : 1;

      const newW = closed.w * rw;
      const newH = closed.h * rh;
      const newD = closed.d * rd;

      const sx = closedBounds.size[0] > eps ? closed.w / closedBounds.size[0] : 1;
      const sy = closedBounds.size[1] > eps ? closed.h / closedBounds.size[1] : 1;
      const sz = closedBounds.size[2] > eps ? closed.d / closedBounds.size[2] : 1;

      const dx = (openBounds.center[0] - closedBounds.center[0]) * sx;
      const dz = (openBounds.center[2] - closedBounds.center[2]) * sz;
      const dElev = (openBounds.lower[1] - closedBounds.lower[1]) * sy;

      const a = piece.getAngle() || 0;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const newX = closed.x + dx * cos - dz * sin;
      const newY = closed.y + dx * sin + dz * cos;
      const newElev = closed.elev + dElev;

      adjustDoorWallRatios(piece, closed, newW, newD, newH, newX, newY, newElev);

      piece.setModelTransformations(next);
      piece.setX(newX);
      piece.setY(newY);
      piece.setElevation(newElev);
      piece.setWidth(newW);
      piece.setDepth(newD);
      piece.setHeight(newH);

      if (typeof piece.firePropertyChange === "function") {
        piece.firePropertyChange("MODEL_TRANSFORMATIONS", null, next);
      }
    },
    modelError: () => {
      const fallback = kept.concat([
        new Transformation(name, rotationMatrixAroundY(angleRad)),
      ]);
      piece.setModelTransformations(fallback);
    },
  });
}

/**
 * @param {*} value bool / "open"|"close" / 0|1
 * @returns {boolean}
 */
export function coerceHingeOpen(value) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  const s = String(value ?? "").trim().toLowerCase();
  if (s === "true" || s === "1" || s === "open" || s === "ouvrir" || s === "on") {
    return true;
  }
  if (s === "false" || s === "0" || s === "close" || s === "fermer" || s === "off" || s === "") {
    return false;
  }
  return !!value;
}
