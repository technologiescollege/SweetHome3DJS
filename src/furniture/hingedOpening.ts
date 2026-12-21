/**
 * @packageDocumentation
 * @module furniture/hingedOpening
 * @description Helpers to open/close hinged furniture via modelTransformations (sweethome3d_hinge_*).
 * @author scanet@libreduc.cc (Sébastien Canet)
 * @version 1.1.0
 * @since 1.1.0
 */
/*
 * Copyright 2026 ASTUCE (Sébastien Canet) / SweetHome3DJS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { vec3, mat4 } from 'gl-matrix'
import {
  Transformation,
  Sash,
  type HomePieceOfFurniture,
  type HomeDoorOrWindow,
} from '../SweetHome3D.ts'
import { ModelManager } from '../ModelManager.js'
import { Group3D, TransformGroup3D } from '../scene3d.js'

/** Catalog / OBJ hinge transform id used by ModelManager (`…_transformation` suffix added at render). */
export const HINGE_1 = 'sweethome3d_hinge_1'

/** Open angle (rad) — matches catalog sash endAngle −90°. */
export const DEFAULT_OPEN_ANGLE_RAD = -Math.PI / 2

const CLOSED_POSE_KEY = '__ebHingeClosedPose'

interface ClosedPose {
  x: number
  y: number
  elev: number
  w: number
  d: number
  h: number
  wallThickness?: number
  wallDistance?: number
  wallWidth?: number
  wallLeft?: number
  wallHeight?: number
  wallTop?: number
  sashes?: Sash[] | null
}

/**
 * Builds a 4×3 rotation matrix around vertical Y (SH3D furniture local space).
 * @param angleRad opening angle in radians (door sash convention: negative = inward / -90°)
 * @returns Transformation matrix rows [[m00..m03],[m10..m13],[m20..m23]]
 */
export function rotationMatrixAroundY(angleRad: number): number[][] {
  const c = Math.cos(angleRad)
  const s = Math.sin(angleRad)
  return [
    [c, 0, s, 0],
    [0, 1, 0, 0],
    [-s, 0, c, 0],
  ]
}

/**
 * Returns the transform name for hinge index (1-based), e.g. `sweethome3d_hinge_1`.
 * @param hingeIndex hinge number matching OBJ groups `sweethome3d_hinge_<n>_*`
 */
export function hingeTransformName(hingeIndex: number = 1): string {
  return `sweethome3d_hinge_${hingeIndex}`
}

interface HingeAxis {
  center: number[]
  size: number[]
}

/**
 * Collect scene nodes whose name starts with prefix (skip *_transformation groups).
 * @param node scene node
 * @param prefix name prefix
 * @param out accumulator
 */
function collectHingeParts(node: unknown, prefix: string, out: unknown[]): void {
  const named = node as { getName?: () => string | null }
  const name = typeof named.getName === 'function' ? named.getName() : null
  if (
    name &&
    name.indexOf(prefix) === 0 &&
    name.indexOf(ModelManager.DEFORMABLE_TRANSFORM_GROUP_SUFFIX) < 0 &&
    !(node instanceof TransformGroup3D)
  ) {
    out.push(node)
  }
  if (node instanceof Group3D) {
    const children = node.getChildren()
    for (let i = 0; i < children.length; i++) {
      collectHingeParts(children[i], prefix, out)
    }
  }
}

/**
 * Center + size of hinge axis geometry (`sweethome3d_hinge_N_*`).
 * @param modelRoot loaded model
 * @param hingeIndex hinge number
 */
function findHingeAxis(modelRoot: unknown, hingeIndex: number): HingeAxis | null {
  const prefix = ModelManager.HINGE_PREFIX + hingeIndex
  const parts: unknown[] = []
  collectHingeParts(modelRoot, prefix, parts)
  if (!parts.length) {
    return null
  }
  const mm = ModelManager.getInstance()
  let combined: { getLower: (v: vec3) => void; getUpper: (v: vec3) => void; combine: (b: unknown) => void } | null =
    null
  for (let i = 0; i < parts.length; i++) {
    const b = mm.getBounds(parts[i] as never)
    if (combined == null) {
      combined = b
    } else {
      combined.combine(b)
    }
  }
  if (!combined) {
    return null
  }
  const lower = vec3.create()
  const upper = vec3.create()
  combined.getLower(lower)
  combined.getUpper(upper)
  return {
    center: [
      (lower[0] + upper[0]) / 2,
      (lower[1] + upper[1]) / 2,
      (lower[2] + upper[2]) / 2,
    ],
    size: [upper[0] - lower[0], upper[1] - lower[1], upper[2] - lower[2]],
  }
}

/**
 * Rotation conjugated around hinge center: T(c)·R·T(−c).
 * @param angleRad opening angle
 * @param hingeAxis hinge AABB center/size, or null for pure Y rotation
 */
export function hingeRotationMatrix(
  angleRad: number,
  hingeAxis: HingeAxis | null,
): number[][] {
  if (!hingeAxis) {
    return rotationMatrixAroundY(angleRad)
  }
  const [sx, sy, sz] = hingeAxis.size
  const [cx, cy, cz] = hingeAxis.center
  const R = mat4.create()
  if (sy >= sx && sy >= sz) {
    mat4.fromYRotation(R, angleRad)
  } else if (sz >= sx && sz >= sy) {
    mat4.fromZRotation(R, angleRad)
  } else {
    mat4.fromXRotation(R, angleRad)
  }
  const T = mat4.create()
  mat4.fromTranslation(T, [cx, cy, cz])
  const Tinv = mat4.create()
  mat4.fromTranslation(Tinv, [-cx, -cy, -cz])
  const M = mat4.create()
  mat4.mul(M, R, Tinv)
  mat4.mul(M, T, M)
  return [
    [M[0], M[4], M[8], M[12]],
    [M[1], M[5], M[9], M[13]],
    [M[2], M[6], M[10], M[14]],
  ]
}

/**
 * Apply Transformation[] onto deformable TransformGroup3D nodes (in place).
 * @param node scene subgraph root
 * @param transformations hinge matrices or null to reset
 */
function setNodeTransformations(
  node: unknown,
  transformations: Transformation[] | null,
): void {
  if (!(node instanceof Group3D)) {
    return
  }
  if (
    node instanceof TransformGroup3D &&
    node.getName() !== null &&
    node.getName().lastIndexOf(ModelManager.DEFORMABLE_TRANSFORM_GROUP_SUFFIX) ===
      node.getName().length - ModelManager.DEFORMABLE_TRANSFORM_GROUP_SUFFIX.length
  ) {
    node.setTransform(mat4.create())
    if (transformations != null) {
      let transformationName = node.getName()
      transformationName = transformationName.substring(
        0,
        transformationName.length - ModelManager.DEFORMABLE_TRANSFORM_GROUP_SUFFIX.length,
      )
      for (let i = 0; i < transformations.length; i++) {
        const transformation = transformations[i]
        if (transformationName == transformation.getName()) {
          const matrix = transformation.getMatrix()
          const transformMatrix = mat4.create()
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
          )
          node.setTransform(transformMatrix)
        }
      }
    }
  }
  const children = node.getChildren()
  for (let i = 0; i < children.length; i++) {
    setNodeTransformations(children[i], transformations)
  }
}

/**
 * Bounds of model under piece modelRotation (furniture axes: X=width, Y=height, Z=depth).
 * @param modelRoot loaded model root
 * @param modelRotation piece modelRotation or null
 */
function measureRotatedBounds(
  modelRoot: unknown,
  modelRotation: number[][] | null,
): { lower: vec3; upper: vec3; size: number[]; center: number[] } {
  const mm = ModelManager.getInstance()
  const rotation =
    modelRotation != null ? mm.getRotationTransformation(modelRotation) : mat4.create()
  const bounds = mm.getBounds(modelRoot as never, rotation)
  const lower = vec3.create()
  const upper = vec3.create()
  bounds.getLower(lower)
  bounds.getUpper(upper)
  return {
    lower,
    upper,
    size: [upper[0] - lower[0], upper[1] - lower[1], upper[2] - lower[2]],
    center: [
      (upper[0] + lower[0]) / 2,
      (upper[1] + lower[1]) / 2,
      (upper[2] + lower[2]) / 2,
    ],
  }
}

/**
 * Capture closed furniture pose once (before first open).
 * @param piece furniture instance
 */
function captureClosedPose(piece: HomePieceOfFurniture): ClosedPose {
  const tagged = piece as HomePieceOfFurniture & { [CLOSED_POSE_KEY]?: ClosedPose }
  if (tagged[CLOSED_POSE_KEY]) {
    return tagged[CLOSED_POSE_KEY]
  }
  const pose: ClosedPose = {
    x: piece.getX(),
    y: piece.getY(),
    elev: piece.getElevation(),
    w: piece.getWidth(),
    d: piece.getDepth(),
    h: piece.getHeight(),
  }
  const door = piece as HomeDoorOrWindow
  if (typeof door.getWallThickness === 'function') {
    pose.wallThickness = door.getWallThickness()
    pose.wallDistance = door.getWallDistance()
    pose.wallWidth = door.getWallWidth()
    pose.wallLeft = door.getWallLeft()
    pose.wallHeight = door.getWallHeight()
    pose.wallTop = door.getWallTop()
    pose.sashes = typeof door.getSashes === 'function' ? door.getSashes() : null
  }
  tagged[CLOSED_POSE_KEY] = pose
  return pose
}

/**
 * Restore closed pose and clear stash.
 * @param piece furniture instance
 */
function restoreClosedPose(piece: HomePieceOfFurniture): void {
  const tagged = piece as HomePieceOfFurniture & { [CLOSED_POSE_KEY]?: ClosedPose }
  const pose = tagged[CLOSED_POSE_KEY]
  if (!pose) {
    return
  }
  piece.setWidth(pose.w)
  piece.setDepth(pose.d)
  piece.setHeight(pose.h)
  piece.setX(pose.x)
  piece.setY(pose.y)
  piece.setElevation(pose.elev)
  const door = piece as HomeDoorOrWindow
  if (typeof door.setWallThickness === 'function' && pose.wallThickness != null) {
    door.setWallThickness(pose.wallThickness)
    door.setWallDistance(pose.wallDistance!)
    door.setWallWidth(pose.wallWidth!)
    door.setWallLeft(pose.wallLeft!)
    door.setWallHeight(pose.wallHeight!)
    door.setWallTop(pose.wallTop!)
    if (pose.sashes != null && typeof door.setSashes === 'function') {
      door.setSashes(pose.sashes)
    }
  }
  delete tagged[CLOSED_POSE_KEY]
}

/**
 * Keep door/window wall cutout absolute size when the piece AABB grows.
 * @param piece furniture (door/window)
 * @param closed closed pose snapshot
 * @param newW new width
 * @param newD new depth
 * @param newH new height
 * @param newX new X
 * @param newY new Y
 * @param newElev new elevation
 */
function adjustDoorWallRatios(
  piece: HomePieceOfFurniture,
  closed: ClosedPose,
  newW: number,
  newD: number,
  newH: number,
  newX: number,
  newY: number,
  newElev: number,
): void {
  const door = piece as HomeDoorOrWindow
  if (typeof door.setWallThickness !== 'function' || closed.wallThickness == null) {
    return
  }
  const angle = -(piece.getAngle() || 0)
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const currentXAlongWidth = closed.x * cos - closed.y * sin
  const updatedXAlongWidth = newX * cos - newY * sin
  const currentWallLeft = closed.wallLeft! * closed.w
  const wallWidthAbs = closed.wallWidth! * closed.w
  let newWallLeft: number
  if (piece.isModelMirrored()) {
    const xWallLeft = currentWallLeft - currentXAlongWidth - closed.w / 2
    newWallLeft = xWallLeft + updatedXAlongWidth + newW / 2
  } else {
    const xWallLeft = currentWallLeft + currentXAlongWidth - closed.w / 2
    newWallLeft = xWallLeft - updatedXAlongWidth + newW / 2
  }
  const currentYAlongDepth = closed.x * sin + closed.y * cos
  const updatedYAlongDepth = newX * sin + newY * cos
  const currentWallDistance = closed.wallDistance! * closed.d
  const wallThicknessAbs = closed.wallThickness * closed.d
  const yWallBack = currentYAlongDepth - closed.d / 2 + currentWallDistance
  const newWallDistance = yWallBack - updatedYAlongDepth + newD / 2
  const currentWallTop = closed.wallTop! * closed.h
  const wallHeightAbs = closed.wallHeight! * closed.h
  const newWallTop = currentWallTop + newElev + newH - (closed.elev + closed.h)

  let sashes = closed.sashes
  if (sashes && sashes.length) {
    sashes = sashes.map((sash) => {
      const xAxis = sash.getXAxis() * closed.w + (newWallLeft - currentWallLeft)
      const yAxis = sash.getYAxis() * closed.d + (newWallDistance - currentWallDistance)
      return new Sash(
        xAxis / newW,
        yAxis / newD,
        (sash.getWidth() * closed.w) / newW,
        sash.getStartAngle(),
        sash.getEndAngle(),
      )
    })
  }

  door.setWallThickness(wallThicknessAbs / newD)
  door.setWallDistance(newWallDistance / newD)
  door.setWallWidth(wallWidthAbs / newW)
  door.setWallLeft(newWallLeft / newW)
  door.setWallHeight(wallHeightAbs / newH)
  door.setWallTop(newWallTop / newH)
  if (sashes && typeof door.setSashes === 'function') {
    door.setSashes(sashes)
  }
}

/**
 * Opens/closes a hinged piece by setting `modelTransformations` on hinge N,
 * then expands width/depth/height/x/y from model bounds (ModelPreviewComponent parity).
 * @param piece furniture instance (e.g. Door from catalog ASTUCE#hingedProgrammableDoor)
 * @param angleRad radians around Y; `0` = closed, `-Math.PI/2` ≈ open like sash endAngle -90°
 * @param hingeIndex which hinge (default 1)
 */
export function setHingeOpeningAngle(
  piece: HomePieceOfFurniture,
  angleRad: number,
  hingeIndex: number = 1,
): void {
  const name = hingeTransformName(hingeIndex)
  const prev = piece.getModelTransformations() ?? []
  const kept = prev.filter((t) => t.getName() !== name)

  const closedAngle = !Number.isFinite(angleRad) || Math.abs(angleRad) < 1e-6
  if (closedAngle) {
    piece.setModelTransformations(kept.length ? kept : null)
    restoreClosedPose(piece)
    piece.firePropertyChange('MODEL_TRANSFORMATIONS', null, kept.length ? kept : null)
    return
  }

  const closed = captureClosedPose(piece)
  const model = piece.getModel()
  if (!model) {
    piece.setModelTransformations([
      ...kept,
      new Transformation(name, rotationMatrixAroundY(angleRad)),
    ])
    return
  }

  ModelManager.getInstance().loadModel(model, false, {
    modelUpdated: (modelRoot: unknown) => {
      const modelRotation = piece.getModelRotation()

      setNodeTransformations(modelRoot, null)
      const hingeAxis = findHingeAxis(modelRoot, hingeIndex)
      const next = [
        ...kept,
        new Transformation(name, hingeRotationMatrix(angleRad, hingeAxis)),
      ]
      const closedBounds = measureRotatedBounds(modelRoot, modelRotation)

      setNodeTransformations(modelRoot, next)
      const openBounds = measureRotatedBounds(modelRoot, modelRotation)

      const eps = 1e-6
      const rw = closedBounds.size[0] > eps ? openBounds.size[0] / closedBounds.size[0] : 1
      const rh = closedBounds.size[1] > eps ? openBounds.size[1] / closedBounds.size[1] : 1
      const rd = closedBounds.size[2] > eps ? openBounds.size[2] / closedBounds.size[2] : 1

      const newW = closed.w * rw
      const newH = closed.h * rh
      const newD = closed.d * rd

      const sx = closedBounds.size[0] > eps ? closed.w / closedBounds.size[0] : 1
      const sy = closedBounds.size[1] > eps ? closed.h / closedBounds.size[1] : 1
      const sz = closedBounds.size[2] > eps ? closed.d / closedBounds.size[2] : 1

      const dx = (openBounds.center[0] - closedBounds.center[0]) * sx
      const dz = (openBounds.center[2] - closedBounds.center[2]) * sz
      const dElev = (openBounds.lower[1] - closedBounds.lower[1]) * sy

      const a = piece.getAngle() || 0
      const cos = Math.cos(a)
      const sin = Math.sin(a)
      const newX = closed.x + dx * cos - dz * sin
      const newY = closed.y + dx * sin + dz * cos
      const newElev = closed.elev + dElev

      adjustDoorWallRatios(piece, closed, newW, newD, newH, newX, newY, newElev)

      piece.setModelTransformations(next)
      piece.setX(newX)
      piece.setY(newY)
      piece.setElevation(newElev)
      piece.setWidth(newW)
      piece.setDepth(newD)
      piece.setHeight(newH)

      piece.firePropertyChange('MODEL_TRANSFORMATIONS', null, next)
    },
    modelError: () => {
      piece.setModelTransformations([
        ...kept,
        new Transformation(name, rotationMatrixAroundY(angleRad)),
      ])
    },
  })
}

/**
 * Convenience: angle in degrees (same sign convention as {@link setHingeOpeningAngle}).
 * @param piece furniture instance
 * @param angleDeg degrees (e.g. -90 to open)
 * @param hingeIndex which hinge (default 1)
 */
export function setHingeOpeningAngleDegrees(
  piece: HomePieceOfFurniture,
  angleDeg: number,
  hingeIndex: number = 1,
): void {
  setHingeOpeningAngle(piece, (angleDeg * Math.PI) / 180, hingeIndex)
}
