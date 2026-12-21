/*
 * Pack a generated roof and insert or replace it in the home.
 */
import JSZip from "../JSZipShim.js";
import {
  CatalogPieceOfFurniture,
  HomePieceOfFurniture,
  Level,
} from "../SweetHome3D";
import { BlobURLContent, URLContent } from "../URLContent.js";
import { saveHomeForRecovery } from "../RecoverySave.js";
import { buildRoofMesh, roofMeshToObj } from "./RoofMesh.js";
import {
  ROOF_MODEL,
  ROOF_POSITION_X,
  ROOF_POSITION_Y,
  ROOF_THICKNESS,
  ROOF_THICKNESS_DIR,
  serializeRoofParm,
} from "./RoofParm.js";

const GENERATED_ROOF_ID = "SweetHome3DJS#generatedRoof";

async function packRoofZip(exported) {
  const zip = new JSZip();
  zip.file("roof.obj", exported.objText);
  zip.file("roof.mtl", exported.mtlText);
  const buffer = await zip.generateAsync({ type: "arraybuffer" });
  const blob = new Blob([buffer], { type: "application/zip" });
  const zipContent = BlobURLContent.fromBlob(blob);
  const zipUrl = zipContent.getURL();
  return {
    modelUrl: "jar:" + zipUrl + "!/roof.obj",
  };
}

function isRoofLevel(level) {
  return !!(level && typeof level.getProperty === "function" && level.getProperty("ROOF_LEVEL"));
}

function homeItems(home) {
  const items = [];
  ["getFurniture", "getWalls", "getRooms", "getPolylines", "getDimensionLines", "getLabels"].forEach((name) => {
    if (typeof home[name] !== "function") {
      return;
    }
    const list = home[name]() || [];
    for (let i = 0; i < list.length; i++) {
      items.push(list[i]);
    }
  });
  return items;
}

function baseLevelName(preferences) {
  try {
    if (preferences && typeof preferences.getLocalizedString === "function") {
      return preferences.getLocalizedString("PlanController", "levelName", 0);
    }
  } catch (_) {
    /* fallback below */
  }
  return "Niveau 0";
}

/**
 * Walls drawn before any level have a null level. Adding only Roof-gen hides them,
 * because a selected level shows items that belong to that level.
 * @param {*} home
 * @param {*} [preferences]
 * @param {boolean} [selectBase] select the base level when orphan items were restored
 * @returns {boolean} true when a level or an item assignment changed
 */
export function ensureBaseLevel(home, preferences, selectBase) {
  const levels = home.getLevels ? home.getLevels() : [];
  const items = homeItems(home);
  const orphans = items.filter((item) => typeof item.getLevel === "function" && item.getLevel() == null);
  let base = null;
  for (let i = 0; i < levels.length; i++) {
    if (!isRoofLevel(levels[i])) {
      base = levels[i];
      break;
    }
  }
  let created = false;
  if (!base && orphans.length > 0) {
    base = new Level(baseLevelName(preferences), 0, 12, 250);
    home.addLevel(base);
    created = true;
  }
  if (!base) {
    return false;
  }
  orphans.forEach((item) => {
    if (typeof item.setLevel === "function") {
      item.setLevel(base);
    }
  });
  if (selectBase && orphans.length && typeof home.setSelectedLevel === "function") {
    home.setSelectedLevel(base);
  }
  return created || orphans.length > 0;
}

function ensureRoofLevel(home, elevation, preferences) {
  ensureBaseLevel(home, preferences, false);
  const levels = home.getLevels ? home.getLevels() : [];
  for (let i = 0; i < levels.length; i++) {
    const level = levels[i];
    if (isRoofLevel(level) && Math.abs(level.getElevation() - elevation) < 0.1) {
      home.setSelectedLevel(level);
      return level;
    }
  }
  const level = new Level("Roof-gen", elevation, 12, 250);
  level.setProperty("ROOF_LEVEL", "1");
  home.addLevel(level);
  home.setSelectedLevel(level);
  return level;
}

/**
 * @param {*} homePane
 * @param {object} opts
 */
export async function addGeneratedRoofToHome(homePane, opts) {
  const mesh = buildRoofMesh(opts.parm, {
    thickness: opts.thickness,
    border: opts.border,
    reverseFaces: opts.reverseFaces,
    windows: opts.windows || [],
    poseContext: opts.oldRoof
      ? {
          oldRoofElevation: opts.oldRoof.getElevation ? opts.oldRoof.getElevation() : 0,
          roofElevation: opts.elevation != null ? opts.elevation : 0,
        }
      : null,
  });
  const packed = await packRoofZip(roofMeshToObj(mesh));
  const modelContent = URLContent.fromURL(packed.modelUrl);
  const iconContent = URLContent.fromURL(
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
  );
  const name = opts.name || "Toit";
  const catalog = new CatalogPieceOfFurniture(
    null,
    iconContent,
    modelContent,
    mesh.bounds.width,
    mesh.bounds.depth,
    mesh.bounds.height,
    0,
    false,
    null,
    null,
    null,
    0,
    null,
    opts.author || "SweetHome3DJS",
    0,
    0,
    1,
    false
  );
  try {
    catalog.id = GENERATED_ROOF_ID;
    catalog.name = name;
  } catch (_) {
    /* ignore */
  }

  const home = homePane.home;
  const furnitureController = homePane.controller.getFurnitureController();
  if (opts.oldRoof) {
    furnitureController.deleteFurniture([opts.oldRoof]);
  }
  const levelElevation = opts.levelElevation || 0;
  const roofElevation = opts.elevation != null ? opts.elevation : levelElevation;
  ensureRoofLevel(home, roofElevation, homePane.preferences);
  const piece = new HomePieceOfFurniture(catalog);
  if (typeof piece.setName === "function") {
    piece.setName(name);
  }
  piece.setX(mesh.bounds.centerX);
  piece.setY(mesh.bounds.centerY);
  piece.setElevation(0);
  piece.setProperty(ROOF_MODEL, serializeRoofParm(opts.parm));
  piece.setProperty(ROOF_POSITION_X, String(mesh.bounds.centerX));
  piece.setProperty(ROOF_POSITION_Y, String(mesh.bounds.centerY));
  piece.setProperty(ROOF_THICKNESS, String(opts.thickness));
  piece.setProperty(ROOF_THICKNESS_DIR, opts.border || "vertical");
  furnitureController.addFurniture([piece]);
  const poses = mesh.windowPoses || [];
  for (let i = 0; i < poses.length; i++) {
    const pose = poses[i];
    if (typeof pose.window.setAngle === "function") {
      pose.window.setAngle(pose.angle);
    }
    if (typeof pose.window.setPitch === "function") {
      pose.window.setPitch(pose.pitch);
    }
    if (typeof pose.window.setRoll === "function") {
      pose.window.setRoll(0);
    }
    if (typeof pose.window.setElevation === "function") {
      pose.window.setElevation(pose.elevation);
    }
  }
  if (typeof home.setSelectedItems === "function") {
    home.setSelectedItems([piece]);
  }
  saveHomeForRecovery();
  return piece;
}
