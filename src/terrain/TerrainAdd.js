/**
 * Persist terrain elevations on rooms and add the generated furniture piece.
 */
import JSZip from "../JSZipShim.js";
import {
  CatalogPieceOfFurniture,
  HomePieceOfFurniture,
  Room,
} from "../SweetHome3D";
import { BlobURLContent, URLContent, ZIPTools } from "../URLContent.js";
import { saveHomeForRecovery } from "../RecoverySave.js";
import {
  createTerrainModel,
  exportModelMesh,
  roomsCenter,
  writeElevationsToRooms,
} from "./TerrainModel.js";
import { TERRAIN_ELEVATION_KEY_PREFIX, TERRAIN_GRID_SIZE_KEY } from "./TerrainMesh.js";

const GENERATED_TERRAIN_ID = "SweetHome3DJS#generatedTerrain";

/**
 * @param {object} meshResult from exportModelMesh
 * @returns {Promise<{ zipUrl: string, modelUrl: string, revoke: () => void }>}
 */
export async function packTerrainZip(meshResult) {
  const zip = new JSZip();
  zip.file("terrain.obj", meshResult.objText);
  zip.file("terrain.mtl", meshResult.mtlText);
  const buffer = await zip.generateAsync({ type: "arraybuffer" });
  const blob = new Blob([buffer], { type: "application/zip" });
  // BlobURLContent keeps the zip bytes with the Content object so auto-recovery
  // can persist jar: entries. A bare blob: URL is dropped on reload.
  const zipContent = BlobURLContent.fromBlob(blob);
  const zipUrl = zipContent.getURL();
  const modelUrl = "jar:" + zipUrl + "!/terrain.obj";
  return {
    zipUrl,
    modelUrl,
    revoke: () => {
      /* Keep the blob URL alive while the home still references the model. */
    },
  };
}

/**
 * Selected Room instances from home, in home order.
 * @param {*} home
 * @returns {*[]}
 */
export function getSelectedRooms(home) {
  const selected = home.getSelectedItems() || [];
  const rooms = [];
  const allRooms = home.getRooms() || [];
  for (let i = 0; i < allRooms.length; i++) {
    const room = allRooms[i];
    if (selected.indexOf(room) >= 0) {
      rooms.push(room);
    }
  }
  for (let i = 0; i < selected.length; i++) {
    const item = selected[i];
    if (item instanceof Room && rooms.indexOf(item) < 0) {
      rooms.push(item);
    }
  }
  return rooms;
}

/**
 * Java plug-in enables the action only when every selected item is a room
 * and those rooms share the same level elevation.
 * @param {*} home
 * @returns {boolean}
 */
export function areRoomsAtSameElevationSelected(home) {
  const selected = home.getSelectedItems() || [];
  if (!selected.length) {
    return false;
  }
  let elevation = null;
  for (const item of selected) {
    if (!(item instanceof Room)) {
      return false;
    }
    const level = typeof item.getLevel === "function" ? item.getLevel() : null;
    const roomElevation = level && typeof level.getElevation === "function"
      ? level.getElevation()
      : 0;
    if (elevation == null) {
      elevation = roomElevation;
    } else if (elevation !== roomElevation) {
      return false;
    }
  }
  return true;
}

/**
 * @param {*} homePane
 * @param {{ rooms: *[], model: object, name?: string }} opts
 * @returns {Promise<*>} HomePieceOfFurniture
 */
export async function addGeneratedTerrainToHome(homePane, opts) {
  const rooms = (opts && opts.rooms) || getSelectedRooms(homePane.home);
  const model = opts && opts.model;
  if (!rooms.length || !model) {
    throw new Error("Select at least one room");
  }

  const mesh = exportModelMesh(model);
  const packed = await packTerrainZip(mesh);
  const modelContent = URLContent.fromURL(packed.modelUrl);
  const iconUrl = ZIPTools.getScriptFolder() + "resources/terrain.png";
  const iconContent = URLContent.fromURL(iconUrl);
  const name = (opts && opts.name) || "Terrain";
  const center = roomsCenter(rooms);

  const catalog = new CatalogPieceOfFurniture(
    null,
    iconContent,
    modelContent,
    mesh.bounds.width,
    mesh.bounds.depth,
    mesh.bounds.height,
    0,
    false,
    mesh.cutOutShape,
    null,
    null,
    0,
    null,
    "SweetHome3DJS",
    0,
    0,
    1,
    false
  );
  try {
    catalog.id = GENERATED_TERRAIN_ID;
    catalog.name = name;
  } catch (_) {
    /* ignore */
  }

  const piece = new HomePieceOfFurniture(catalog);
  if (typeof piece.setName === "function") {
    piece.setName(name);
  }
  if (typeof piece.setX === "function") {
    piece.setX(center.x);
    piece.setY(center.y);
  }
  if (typeof piece.setElevation === "function") {
    piece.setElevation(0);
  }
  if (typeof piece.setModelmirrored === "function") {
    /* keep default orientation */
  }

  writeElevationsToRooms(rooms, model);
  homePane.controller.getFurnitureController().addFurniture([piece]);
  piece.__terrainBlobRevoke = packed.revoke;
  // Blob URLs disappear on refresh; persist before the 60 s recovery timer.
  saveHomeForRecovery();
  return piece;
}

/**
 * @param {*} piece
 * @returns {boolean}
 */
export function isGeneratedTerrain(piece) {
  if (!piece) {
    return false;
  }
  const catalogId = typeof piece.getCatalogId === "function" ? piece.getCatalogId() : null;
  if (catalogId === GENERATED_TERRAIN_ID) {
    return true;
  }
  const model = typeof piece.getModel === "function" ? piece.getModel() : null;
  const url = model && typeof model.getURL === "function" ? model.getURL() : "";
  return typeof url === "string" && url.indexOf("terrain.obj") >= 0;
}

/**
 * A blob model URL from a previous page cannot be read after refresh.
 * @param {*} piece
 * @returns {boolean}
 */
function terrainModelNeedsRebuild(piece) {
  const model = typeof piece.getModel === "function" ? piece.getModel() : null;
  const url = model && typeof model.getURL === "function" ? model.getURL() : "";
  return !url || url.indexOf("blob:") >= 0;
}

/**
 * @param {*} room
 * @returns {boolean}
 */
function roomHasTerrainProperties(room) {
  const names = (room && typeof room.getPropertyNames === "function" && room.getPropertyNames()) || [];
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    if (name === TERRAIN_GRID_SIZE_KEY || name.indexOf(TERRAIN_ELEVATION_KEY_PREFIX) === 0) {
      return true;
    }
  }
  return false;
}

/**
 * Rooms whose plan box overlaps the terrain piece.
 * @param {*} home
 * @param {*} piece
 * @returns {*[]}
 */
function roomsOverlappingPiece(home, piece) {
  const rooms = (home && typeof home.getRooms === "function" && home.getRooms()) || [];
  const marked = rooms.filter(roomHasTerrainProperties);
  const candidates = marked.length ? marked : rooms;
  if (!piece || typeof piece.getX !== "function") {
    return candidates;
  }
  const halfW = (typeof piece.getWidth === "function" ? piece.getWidth() : 0) / 2;
  const halfD = (typeof piece.getDepth === "function" ? piece.getDepth() : 0) / 2;
  const minX = piece.getX() - halfW;
  const maxX = piece.getX() + halfW;
  const minY = piece.getY() - halfD;
  const maxY = piece.getY() + halfD;
  const overlapping = candidates.filter((room) => {
    const points = room.getPoints() || [];
    if (!points.length) {
      return false;
    }
    let rMinX = Infinity;
    let rMaxX = -Infinity;
    let rMinY = Infinity;
    let rMaxY = -Infinity;
    for (let i = 0; i < points.length; i++) {
      rMinX = Math.min(rMinX, points[i][0]);
      rMaxX = Math.max(rMaxX, points[i][0]);
      rMinY = Math.min(rMinY, points[i][1]);
      rMaxY = Math.max(rMaxY, points[i][1]);
    }
    return rMinX <= maxX && rMaxX >= minX && rMinY <= maxY && rMaxY >= minY;
  });
  return overlapping.length ? overlapping : candidates;
}

/**
 * Rebuild generated terrains whose ZIP blob died with the previous page.
 * Elevations stay on the rooms, so the mesh can be packed again.
 * @param {*} home
 * @returns {Promise<number>} rebuilt piece count
 */
export async function restoreMissingGeneratedTerrains(home) {
  if (!home || typeof home.getFurniture !== "function") {
    return 0;
  }
  const furniture = home.getFurniture() || [];
  let rebuilt = 0;
  for (let i = 0; i < furniture.length; i++) {
    const piece = furniture[i];
    if (!isGeneratedTerrain(piece) || !terrainModelNeedsRebuild(piece)) {
      continue;
    }
    const rooms = roomsOverlappingPiece(home, piece);
    if (!rooms.length) {
      continue;
    }
    const mesh = exportModelMesh(createTerrainModel(rooms));
    const packed = await packTerrainZip(mesh);
    const modelContent = URLContent.fromURL(packed.modelUrl);
    if (typeof piece.setModel === "function") {
      piece.setModel(modelContent);
    }
    piece.__terrainBlobRevoke = packed.revoke;
    rebuilt += 1;
  }
  if (rebuilt > 0) {
    // A recovered home is not modified until an edit; force the new blob to be stored.
    if (typeof home.setModified === "function") {
      home.setModified(true);
    }
    saveHomeForRecovery();
  }
  return rebuilt;
}
