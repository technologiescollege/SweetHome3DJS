/*
 * PhotoRenderer.js
 *
 * Copyright 2026 ASTUCE (Sébastien Canet) / SweetHome3DJS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { mat4, vec3 } from "gl-matrix";

import { Camera } from "../SweetHome3D";
import { buildBvh, intersectBvh } from "./PhotoBvh.js";
import {
  capturePhotoScene,
  closePhotoScene,
  collectPhotoLights,
  extractPhotoTriangles,
  openPhotoScene,
  sunForHome,
  waitForPhotoScene,
} from "./PhotoScene.js";

/**
 * Renders a photo of <code>home</code>.
 * Quality 0–1 captures the 3D view. Quality 2–3 ray-traces shadows, sun and lights.
 * @param {object} request
 * @returns {Promise<string|null>} PNG data URL, or null when cancelled
 */
export async function renderPhoto(request) {
  const width = clampSize(request.width);
  const height = clampSize(request.height);
  const quality = request.quality | 0;
  const home = request.home.clone();
  const captureWidth = quality === 1 ? Math.min(width * 2, 2048) : width;
  const captureHeight = quality === 1 ? Math.min(height * 2, 2048) : height;
  const scene = openPhotoScene(home, request.preferences, captureWidth, captureHeight);
  try {
    await waitForPhotoScene(scene.view, request.isCancelled);
    if (request.isCancelled()) {
      return null;
    }
    if (quality < 2) {
      const dataUrl = capturePhotoScene(scene, captureWidth, captureHeight);
      if (quality === 1 && (captureWidth !== width || captureHeight !== height)) {
        return await scaleDataUrl(dataUrl, width, height);
      }
      return dataUrl;
    }
    const triangles = extractPhotoTriangles(scene.view);
    if (triangles.length === 0) {
      return capturePhotoScene(scene, width, height);
    }
    return await raytracePhoto({
      home,
      width,
      height,
      quality,
      triangles,
      lights: collectPhotoLights(home, request.ceilingLights),
      sun: sunForHome(home),
      isCancelled: request.isCancelled,
      onProgress: request.onProgress,
    });
  } finally {
    closePhotoScene(scene);
  }
}

function clampSize(value) {
  const size = Math.round(Number(value) || 0);
  return Math.max(16, Math.min(size, 2048));
}

async function scaleDataUrl(dataUrl, width, height) {
  const image = await loadImage(dataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);
  return canvas.toDataURL("image/png");
}

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = dataUrl;
  });
}

async function raytracePhoto(options) {
  const bvh = buildBvh(options.triangles);
  const camera = cameraBasis(options.home.getCamera(), options.width, options.height);
  const canvas = document.createElement("canvas");
  canvas.width = options.width;
  canvas.height = options.height;
  const context = canvas.getContext("2d");
  const image = context.createImageData(options.width, options.height);
  const sky = rgbInt(options.home.getEnvironment().getSkyColor());
  const ground = rgbInt(options.home.getEnvironment().getGroundColor());
  const samples = options.quality >= 3 ? 2 : 1;

  for (let y = 0; y < options.height; y++) {
    if (options.isCancelled()) {
      return null;
    }
    for (let x = 0; x < options.width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const ray = cameraRay(camera, x, y, options.width, options.height, sx, sy, samples);
          const color = trace(ray.origin, ray.direction, bvh, options, sky, ground, options.quality >= 3 ? 1 : 0);
          r += color[0];
          g += color[1];
          b += color[2];
        }
      }
      const count = samples * samples;
      const index = (y * options.width + x) * 4;
      image.data[index] = toByte((r / count) * 1.08);
      image.data[index + 1] = toByte((g / count) * 1.08);
      image.data[index + 2] = toByte((b / count) * 1.08);
      image.data[index + 3] = 255;
    }
    if (y % 6 === 0) {
      if (options.onProgress) {
        options.onProgress((y + 1) / options.height);
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

function cameraBasis(camera, width, height) {
  const yaw = camera.getYaw();
  const pitch = camera.getPitch() || 0;
  let fieldOfView = camera.getFieldOfView();
  if (!fieldOfView) {
    fieldOfView = (Math.PI * 63) / 180;
  }
  const transform = mat4.create();
  const yawRotation = mat4.create();
  mat4.fromYRotation(yawRotation, -yaw + Math.PI);
  const pitchRotation = mat4.create();
  mat4.fromXRotation(pitchRotation, -pitch);
  mat4.multiply(yawRotation, yawRotation, pitchRotation);
  mat4.identity(transform);
  mat4.translate(transform, transform, vec3.fromValues(camera.getX(), camera.getZ(), camera.getY()));
  mat4.multiply(transform, transform, yawRotation);
  return {
    transform,
    origin: [camera.getX(), camera.getZ(), camera.getY()],
    fieldOfView,
    lens: camera.getLens(),
    aspect: width / height,
  };
}

function cameraRay(camera, x, y, width, height, sx, sy, samples) {
  const u = (x + (sx + 0.5) / samples) / width;
  const v = (y + (sy + 0.5) / samples) / height;
  let local;
  if (camera.lens === Camera.Lens.SPHERICAL) {
    const lon = (u - 0.5) * Math.PI * 2;
    const lat = (0.5 - v) * Math.PI;
    local = [Math.sin(lon) * Math.cos(lat), Math.sin(lat), -Math.cos(lon) * Math.cos(lat)];
  } else if (camera.lens === Camera.Lens.FISHEYE) {
    const nx = u * 2 - 1;
    const ny = 1 - v * 2;
    const radius = Math.min(1, Math.hypot(nx, ny));
    const theta = radius * (Math.PI / 2);
    const phi = Math.atan2(ny, nx);
    local = [Math.cos(phi) * Math.sin(theta), Math.sin(phi) * Math.sin(theta), -Math.cos(theta)];
  } else {
    const tan = Math.tan(camera.fieldOfView / 2);
    local = [(u * 2 - 1) * tan, (1 - v * 2) * tan / camera.aspect, -1];
  }
  const localPoint = vec3.fromValues(local[0], local[1], local[2]);
  const worldPoint = vec3.create();
  vec3.transformMat4(worldPoint, localPoint, camera.transform);
  const direction = vec3.subtract(vec3.create(), worldPoint, vec3.fromValues(camera.origin[0], camera.origin[1], camera.origin[2]));
  vec3.normalize(direction, direction);
  return { origin: camera.origin, direction: [direction[0], direction[1], direction[2]] };
}

function trace(origin, direction, bvh, options, sky, ground, bounce) {
  let tMin = 0.4;
  const weight = [1, 1, 1];
  const color = [0, 0, 0];
  for (let layer = 0; layer < 8 && Math.max(weight[0], weight[1], weight[2]) > 0.02; layer++) {
    const hit = intersectBvh(bvh, origin, direction, tMin, 1e7);
    if (hit == null) {
      const background = skyColor(direction, sky, ground);
      color[0] += weight[0] * background[0];
      color[1] += weight[1] * background[1];
      color[2] += weight[2] * background[2];
      return color;
    }
    const surface = hitSurface(hit);
    if (surface.opacity < 0.05) {
      tMin = hit.t + 0.05;
      continue;
    }
    const shaded = shadeHit(hit, surface.albedo, direction, bvh, options, sky, ground, bounce);
    // Untextured glass follows Sweet Home 3D: most of the background stays visible.
    if (hit.triangle.pixels == null && surface.opacity < 0.999) {
      for (let channel = 0; channel < 3; channel++) {
        const glass = (1 - surface.opacity) + surface.opacity * surface.albedo[channel];
        color[channel] += weight[channel] * surface.opacity * shaded[channel] * 0.12;
        weight[channel] *= glass;
      }
    } else {
      color[0] += weight[0] * surface.opacity * shaded[0];
      color[1] += weight[1] * surface.opacity * shaded[1];
      color[2] += weight[2] * surface.opacity * shaded[2];
      const remain = 1 - surface.opacity;
      weight[0] *= remain;
      weight[1] *= remain;
      weight[2] *= remain;
    }
    tMin = hit.t + 0.05;
  }
  if (Math.max(weight[0], weight[1], weight[2]) > 0.02) {
    const background = skyColor(direction, sky, ground);
    color[0] += weight[0] * background[0];
    color[1] += weight[1] * background[1];
    color[2] += weight[2] * background[2];
  }
  return color;
}

function skyColor(direction, sky, ground) {
  // The 3D background paints the sky hemisphere above the horizon and the ground below it.
  return direction[1] >= 0 ? sky : ground;
}

function shadeHit(hit, albedo, direction, bvh, options, sky, ground, bounce) {
  const normal = hit.normal;
  const sun = options.sun;
  // The 3D view stays lit by ambient light; a low winter sun must not crush textures.
  let light = 0.5 + 0.2 * sun.daylight;
  let r = albedo[0] * light;
  let g = albedo[1] * light;
  let b = albedo[2] * light;

  const sunLambert = Math.max(0, dot(normal, sun.direction));
  if (sunLambert > 0 && sun.daylight > 0) {
    const shadowOrigin = offsetPoint(hit.point, normal);
    if (!shadowBlocked(bvh, shadowOrigin, sun.direction, 1e6)) {
      const sunStrength = (0.38 + 0.45 * sun.daylight) * sunLambert;
      r += albedo[0] * sunStrength;
      g += albedo[1] * sunStrength * 0.96;
      b += albedo[2] * sunStrength * 0.88;
    }
  }

  for (let i = 0; i < options.lights.length; i++) {
    const lamp = options.lights[i];
    const lx = lamp.x - hit.point[0];
    const ly = lamp.y - hit.point[1];
    const lz = lamp.z - hit.point[2];
    const distance = Math.hypot(lx, ly, lz);
    if (distance < 1) {
      continue;
    }
    const ldir = [lx / distance, ly / distance, lz / distance];
    const lambert = Math.max(0, dot(normal, ldir));
    if (lambert <= 0) {
      continue;
    }
    const shadowOrigin = offsetPoint(hit.point, normal);
    if (shadowBlocked(bvh, shadowOrigin, ldir, distance - 1)) {
      continue;
    }
    const attenuation = lamp.power / (distance * distance) * lambert;
    r += albedo[0] * lamp.color[0] * attenuation;
    g += albedo[1] * lamp.color[1] * attenuation;
    b += albedo[2] * lamp.color[2] * attenuation;
  }

  if (bounce > 0) {
    const bounceDir = reflectish(normal, direction);
    const bounceOrigin = offsetPoint(hit.point, normal);
    const bounced = trace(bounceOrigin, bounceDir, bvh, options, sky, ground, 0);
    r = r * 0.72 + albedo[0] * bounced[0] * 0.28;
    g = g * 0.72 + albedo[1] * bounced[1] * 0.28;
    b = b * 0.72 + albedo[2] * bounced[2] * 0.28;
  }
  return [r, g, b];
}

function shadowBlocked(bvh, origin, direction, maxDistance) {
  let tMin = 0.4;
  for (let i = 0; i < 6; i++) {
    const hit = intersectBvh(bvh, origin, direction, tMin, maxDistance);
    if (hit == null) {
      return false;
    }
    if (hitSurface(hit).opacity > 0.5) {
      return true;
    }
    tMin = hit.t + 0.05;
    if (tMin >= maxDistance) {
      return false;
    }
  }
  return true;
}

function hitSurface(hit) {
  const triangle = hit.triangle;
  let r = triangle.r;
  let g = triangle.g;
  let b = triangle.bcol;
  let opacity = 1 - (triangle.transparency || 0);
  if (triangle.pixels && triangle.uv) {
    const u = triangle.uv[0] * hit.w + triangle.uv[2] * hit.u + triangle.uv[4] * hit.v;
    const v = triangle.uv[1] * hit.w + triangle.uv[3] * hit.u + triangle.uv[5] * hit.v;
    const sample = sampleTexture(triangle.pixels, u, v);
    opacity *= sample[3];
    // The 3D shader draws a bound texture with a white diffuse color.
    r = sample[0];
    g = sample[1];
    b = sample[2];
  }
  return { albedo: [r, g, b], opacity };
}

function sampleTexture(pixels, u, v) {
  const fx = fract(u) * pixels.width - 0.5;
  const fy = (1 - fract(v)) * pixels.height - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const c00 = texel(pixels, x0, y0);
  const c10 = texel(pixels, x0 + 1, y0);
  const c01 = texel(pixels, x0, y0 + 1);
  const c11 = texel(pixels, x0 + 1, y0 + 1);
  const sample = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) {
    const top = c00[i] * (1 - tx) + c10[i] * tx;
    const bottom = c01[i] * (1 - tx) + c11[i] * tx;
    sample[i] = top * (1 - ty) + bottom * ty;
  }
  return sample;
}

function texel(pixels, x, y) {
  const px = ((x % pixels.width) + pixels.width) % pixels.width;
  const py = ((y % pixels.height) + pixels.height) % pixels.height;
  const index = (py * pixels.width + px) * 4;
  return [
    pixels.data[index] / 255,
    pixels.data[index + 1] / 255,
    pixels.data[index + 2] / 255,
    pixels.data[index + 3] / 255,
  ];
}

function offsetPoint(point, normal) {
  return [point[0] + normal[0] * 0.6, point[1] + normal[1] * 0.6, point[2] + normal[2] * 0.6];
}

function reflectish(normal, direction) {
  const d = dot(normal, direction);
  const reflected = [
    direction[0] - 2 * d * normal[0],
    direction[1] - 2 * d * normal[1],
    direction[2] - 2 * d * normal[2],
  ];
  const mixed = [
    normal[0] * 0.65 + reflected[0] * 0.35,
    normal[1] * 0.65 + reflected[1] * 0.35,
    normal[2] * 0.65 + reflected[2] * 0.35,
  ];
  const length = Math.hypot(mixed[0], mixed[1], mixed[2]) || 1;
  return [mixed[0] / length, mixed[1] / length, mixed[2] / length];
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function fract(value) {
  return value - Math.floor(value);
}

function toByte(value) {
  const exposed = Math.max(0, value) / (1 + Math.max(0, value) * 0.12);
  const mapped = Math.max(0, Math.min(1, exposed));
  return Math.round(Math.pow(mapped, 1 / 2.2) * 255);
}

function rgbInt(color) {
  const value = color == null ? 0x87ceeb : color;
  return [((value >>> 16) & 255) / 255, ((value >>> 8) & 255) / 255, (value & 255) / 255];
}
