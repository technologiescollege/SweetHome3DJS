/*
 * PhotoScene.js
 *
 * Copyright 2026 ASTUCE (Sébastien Canet) / SweetHome3DJS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { mat4, vec3 } from "gl-matrix";

import { Ground3D } from "../Ground3D.js";
import { HomeComponent3D, Object3DBranchFactory } from "../HomeComponent3D.js";
import { Room3D } from "../Room3D.js";
import {
  Background3D,
  Group3D,
  IndexedLineArray3D,
  Link3D,
  Shape3D,
  TransformGroup3D,
} from "../scene3d.js";
import { Camera, DimensionLine, HomeLight, ObserverCamera, Room, Wall } from "../SweetHome3D";
import { utcMidday } from "../compassSun.js";

/**
 * Photo factory: rooms keep no ceiling when the camera is not the observer camera.
 */
class PhotoObject3DFactory extends Object3DBranchFactory {
  createObject3D(home, item, waitForLoading) {
    if (item instanceof Room) {
      const ignoreCeiling = !(home.getCamera() instanceof ObserverCamera);
      try {
        return new Room3D(item, home, this.preferences, ignoreCeiling, waitForLoading);
      } catch (ex) {
        return new Group3D();
      }
    }
    if (item instanceof DimensionLine) {
      return new Group3D();
    }
    return super.createObject3D(home, item, waitForLoading);
  }
}

const TEXTURE_CACHE = new WeakMap();

/**
 * Opens an offscreen 3D view of <code>home</code> at the requested pixel size.
 * @param {Home} home
 * @param {UserPreferences} preferences
 * @param {number} width
 * @param {number} height
 * @returns {{canvas: HTMLCanvasElement, view: HomeComponent3D}}
 */
export function openPhotoScene(home, preferences, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.style.cssText =
    "position:fixed;left:-10000px;top:0;width:" + width + "px;height:" + height + "px;";
  document.body.appendChild(canvas);
  const view = new HomeComponent3D(canvas, home, preferences, new PhotoObject3DFactory(preferences), null);
  canvas.width = width;
  canvas.height = height;
  view.canvas3D.viewportWidth = width;
  view.canvas3D.viewportHeight = height;
  view.canvas3D.gl.viewport(0, 0, width, height);
  return { canvas, view };
}

/**
 * Waits until furniture models and textures of the photo view have settled.
 * @param {HomeComponent3D} view
 * @param {() => boolean} isCancelled
 * @returns {Promise<void>}
 */
export async function waitForPhotoScene(view, isCancelled) {
  const deadline = Date.now() + 20000;
  let lastCount = -1;
  let stableSince = Date.now();
  while (Date.now() < deadline) {
    if (isCancelled()) {
      return;
    }
    const canvas3D = view.canvas3D;
    const count = canvas3D.sceneGeometries ? canvas3D.sceneGeometries.length : 0;
    const loaded = typeof canvas3D.isLoadingCompleted === "function" && canvas3D.isLoadingCompleted();
    if (count !== lastCount || !loaded) {
      lastCount = count;
      stableSince = Date.now();
    } else if (count > 0 && Date.now() - stableSince > 450) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
}

/**
 * Draws the photo view and returns a PNG data URL.
 * @param {{canvas: HTMLCanvasElement, view: HomeComponent3D}} scene
 * @param {number} width
 * @param {number} height
 * @returns {string}
 */
export function capturePhotoScene(scene, width, height) {
  const canvas = scene.canvas;
  const canvas3D = scene.view.canvas3D;
  canvas.width = width;
  canvas.height = height;
  canvas3D.viewportWidth = width;
  canvas3D.viewportHeight = height;
  canvas3D.drawScene();
  return canvas.toDataURL("image/png");
}

/**
 * Removes the offscreen canvas and releases its WebGL context.
 * Shared model coordinates stay available to the main view.
 * @param {{canvas: HTMLCanvasElement, view: HomeComponent3D}|null} scene
 */
export function closePhotoScene(scene) {
  if (scene == null) {
    return;
  }
  try {
    const gl = scene.view.canvas3D != null ? scene.view.canvas3D.gl : null;
    scene.view.dispose();
    // Browsers drop the oldest context, often the main 3D view, once too many stay alive.
    const lose = gl != null ? gl.getExtension("WEBGL_lose_context") : null;
    if (lose != null) {
      lose.loseContext();
    }
  } catch (ex) {
    // The WebGL context may already be lost.
  }
  if (scene.canvas.parentNode) {
    scene.canvas.parentNode.removeChild(scene.canvas);
  }
}

/**
 * Collects world-space triangles from a loaded photo scene.
 * Coordinates follow the 3D view: X = plan X, Y = elevation, Z = plan Y.
 * @param {HomeComponent3D} view
 * @returns {Array<object>}
 */
export function extractPhotoTriangles(view) {
  const triangles = [];
  const root = view.canvas3D.getScene();
  if (root != null) {
    collectNode(root, mat4.create(), triangles, false, false);
  }
  return triangles;
}

/**
 * Builds the lights used by the realistic photo renderer.
 * @param {Home} home
 * @param {boolean} ceilingLights
 * @returns {Array<object>}
 */
export function collectPhotoLights(home, ceilingLights) {
  const lights = [];
  const furniture = home.getFurniture();
  for (let i = 0; i < furniture.length; i++) {
    const piece = furniture[i];
    if (!(piece instanceof HomeLight) || piece.isVisible() === false || piece.getPower() <= 0) {
      continue;
    }
    const sources = piece.getLightSources() || [];
    const levelElevation = piece.getLevel() != null ? piece.getLevel().getElevation() : 0;
    const angle = piece.getAngle();
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    for (let s = 0; s < sources.length; s++) {
      const source = sources[s];
      const localX = source.getX() * piece.getWidth();
      const localY = source.getY() * piece.getDepth();
      const color = source.getColor() != null ? source.getColor() : 0xffffff;
      lights.push({
        x: piece.getX() + localX * cos - localY * sin,
        y: levelElevation + piece.getElevation() + (source.getZ() + 0.5) * piece.getHeight(),
        z: piece.getY() + localX * sin + localY * cos,
        color: rgb(color),
        power: Math.max(piece.getPower(), 0.05) * 180,
      });
    }
  }
  if (ceilingLights) {
    const ceiling = rgb(home.getEnvironment().getCeillingLightColor() || 0xd0d0d0);
    const rooms = home.getRooms();
    for (let i = 0; i < rooms.length; i++) {
      const room = rooms[i];
      if (room.getLevel() != null && typeof room.getLevel().isViewable === "function" && !room.getLevel().isViewable()) {
        continue;
      }
      const center = roomCenter(room);
      if (center == null) {
        continue;
      }
      const elevation = (room.getLevel() != null ? room.getLevel().getElevation() : 0) + roomCeilingHeight(home, room);
      lights.push({
        x: center[0],
        y: elevation - 18,
        z: center[1],
        color: ceiling,
        power: 220,
      });
    }
  }
  return lights;
}

/**
 * Returns the sun direction and daylight amount for the camera time.
 * @param {Home} home
 * @returns {{direction: number[], daylight: number, night: number}}
 */
export function sunForHome(home) {
  const camera = home.getCamera();
  const compass = home.getCompass();
  const storedTime = camera.getTime() || utcMidday();
  const localTime = Camera.convertTimeToTimeZone(storedTime, compass.getTimeZone() || "UTC");
  const elevation = compass.getSunElevation(localTime);
  let azimuth = compass.getSunAzimuth(localTime);
  azimuth += compass.getNorthDirection() - Math.PI / 2;
  const direction = vec3.normalize(vec3.create(), vec3.fromValues(
    Math.cos(azimuth) * Math.cos(elevation),
    Math.sin(elevation),
    Math.sin(azimuth) * Math.cos(elevation),
  ));
  const daylight = Math.max(0, Math.sin(elevation));
  return {
    direction: [direction[0], direction[1], direction[2]],
    daylight,
    night: daylight < 0.02 ? 1 : 0,
    elevation,
  };
}

function collectNode(node, parentTransform, triangles, background, ignoreTransparency) {
  if (node == null) {
    return;
  }
  if (node instanceof Background3D) {
    collectNode(node.getGeometry(), parentTransform, triangles, true, ignoreTransparency);
    return;
  }
  if (background) {
    return;
  }
  const item = typeof node.getUserData === "function" ? node.getUserData() : null;
  // Sweet Home 3D keeps walls, rooms and the ground opaque in a photo.
  if (item instanceof Wall || item instanceof Room || node instanceof Ground3D) {
    ignoreTransparency = true;
  }
  let transform = parentTransform;
  if (node instanceof TransformGroup3D) {
    transform = mat4.create();
    const local = mat4.create();
    node.getTransform(local);
    mat4.multiply(transform, parentTransform, local);
  }
  if (node instanceof Link3D) {
    collectNode(node.getSharedGroup(), transform, triangles, false, ignoreTransparency);
    return;
  }
  if (node instanceof Shape3D) {
    const appearance = node.getAppearance();
    if (appearance != null && appearance.isVisible && !appearance.isVisible()) {
      return;
    }
    const geometries = node.getGeometries();
    for (let i = 0; i < geometries.length; i++) {
      appendGeometry(geometries[i], appearance, transform, triangles, ignoreTransparency);
    }
  }
  if (node instanceof Group3D) {
    const children = node.getChildren();
    for (let i = 0; i < children.length; i++) {
      collectNode(children[i], transform, triangles, false, ignoreTransparency);
    }
  }
}

function appendGeometry(geometry, appearance, transform, triangles, ignoreTransparency) {
  if (geometry == null || geometry.vertices == null || geometry.vertexIndices == null) {
    return;
  }
  if (geometry instanceof IndexedLineArray3D) {
    return;
  }
  const indices = geometry.vertexIndices;
  const color = appearance != null && appearance.getDiffuseColor() != null
    ? appearance.getDiffuseColor()
    : [0.75, 0.75, 0.75];
  const transparency = ignoreTransparency || appearance == null || !appearance.getTransparency
    ? 0
    : appearance.getTransparency() || 0;
  const texture = appearance != null ? appearance.getTextureImage() : null;
  const pixels = texturePixels(texture);
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const ia = indices[i];
    const ib = indices[i + 1];
    const ic = indices[i + 2];
    const a = transformPoint(transform, geometry.vertices[ia]);
    const b = transformPoint(transform, geometry.vertices[ib]);
    const c = transformPoint(transform, geometry.vertices[ic]);
    if (a == null || b == null || c == null) {
      continue;
    }
    const triangle = {
      ax: a[0], ay: a[1], az: a[2],
      bx: b[0], by: b[1], bz: b[2],
      cx: c[0], cy: c[1], cz: c[2],
      r: color[0], g: color[1], bcol: color[2],
      transparency,
      pixels,
      uv: null,
    };
    if (pixels != null) {
      const uv0 = textureUv(geometry, appearance, ia, i);
      const uv1 = textureUv(geometry, appearance, ib, i + 1);
      const uv2 = textureUv(geometry, appearance, ic, i + 2);
      if (uv0 != null && uv1 != null && uv2 != null) {
        triangle.uv = [uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1]];
      }
    }
    triangles.push(triangle);
  }
}

/**
 * Returns the texture coordinate used by the 3D view for one vertex.
 * Generated planes follow the local vertex, then the texture transform.
 * @param {object} geometry
 * @param {object|null} appearance
 * @param {number} vertexIndex
 * @param {number} corner
 * @returns {number[]|null}
 */
function textureUv(geometry, appearance, vertexIndex, corner) {
  const local = geometry.vertices[vertexIndex];
  if (local == null) {
    return null;
  }
  const generation = appearance != null && appearance.getTextureCoordinatesGeneration
    ? appearance.getTextureCoordinatesGeneration()
    : null;
  let uv = null;
  if (generation != null && generation.planeS != null && generation.planeT != null) {
    uv = [
      local[0] * generation.planeS[0] + local[1] * generation.planeS[1] + local[2] * generation.planeS[2] + generation.planeS[3],
      local[0] * generation.planeT[0] + local[1] * generation.planeT[1] + local[2] * generation.planeT[2] + generation.planeT[3],
    ];
  } else if (geometry.textureCoordinates && geometry.textureCoordinateIndices) {
    uv = readUv(geometry.textureCoordinates, geometry.textureCoordinateIndices[corner]);
  }
  if (uv == null && appearance != null && appearance.getTextureImage && appearance.getTextureImage()) {
    uv = [local[0], local[1]];
  }
  if (uv == null) {
    return null;
  }
  const transform = appearance != null && appearance.getTextureTransform
    ? appearance.getTextureTransform()
    : null;
  if (transform == null) {
    return uv;
  }
  return [
    transform[0] * uv[0] + transform[3] * uv[1] + transform[6],
    transform[1] * uv[0] + transform[4] * uv[1] + transform[7],
  ];
}

/**
 * Reads one texture coordinate. Scene geometries store either [u, v] pairs
 * or a flat list of numbers.
 * @param {ArrayLike<number>|ArrayLike<ArrayLike<number>>} uvs
 * @param {number} index
 * @returns {number[]|null}
 */
function readUv(uvs, index) {
  if (uvs == null || index == null || index < 0) {
    return null;
  }
  const item = uvs[index];
  if (item != null && typeof item === "object" && item.length >= 2) {
    return [item[0], item[1]];
  }
  const base = index * 2;
  if (typeof uvs[base] === "number" && typeof uvs[base + 1] === "number") {
    return [uvs[base], uvs[base + 1]];
  }
  return null;
}

function transformPoint(transform, vertex) {
  if (vertex == null) {
    return null;
  }
  const point = vec3.fromValues(vertex[0], vertex[1], vertex[2]);
  vec3.transformMat4(point, point, transform);
  return point;
}

function texturePixels(image) {
  if (image == null || !image.complete || image.naturalWidth === 0) {
    return null;
  }
  if (TEXTURE_CACHE.has(image)) {
    return TEXTURE_CACHE.get(image);
  }
  try {
    const canvas = document.createElement("canvas");
    const width = Math.min(image.naturalWidth, 512);
    const height = Math.min(image.naturalHeight, 512);
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0, width, height);
    const data = context.getImageData(0, 0, width, height);
    const pixels = { width, height, data: data.data };
    TEXTURE_CACHE.set(image, pixels);
    return pixels;
  } catch (ex) {
    TEXTURE_CACHE.set(image, null);
    return null;
  }
}

function roomCenter(room) {
  const points = room.getPoints();
  if (points == null || points.length === 0) {
    return null;
  }
  let x = 0;
  let y = 0;
  for (let i = 0; i < points.length; i++) {
    x += points[i][0];
    y += points[i][1];
  }
  return [x / points.length, y / points.length];
}

function roomCeilingHeight(home, room) {
  let height = 250;
  const walls = home.getWalls();
  const elevation = room.getLevel() != null ? room.getLevel().getElevation() : 0;
  for (let i = 0; i < walls.length; i++) {
    const wall = walls[i];
    if (wall.getLevel() != null && room.getLevel() != null && wall.getLevel() !== room.getLevel()) {
      continue;
    }
    const wallHeight = wall.getHeight != null ? wall.getHeight() : null;
    if (wallHeight != null) {
      height = Math.max(height, wallHeight);
    }
  }
  return height + elevation * 0;
}

function rgb(color) {
  return [((color >>> 16) & 255) / 255, ((color >>> 8) & 255) / 255, (color & 255) / 255];
}

