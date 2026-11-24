/*
 * Restore SH3D default wall appearance + built-in furniture/textures catalogs.
 */

import { HomeTexture } from "../SweetHome3D";

/** Preferred catalog texture ids for a classic default wall look. */
const DEFAULT_WALL_TEXTURE_IDS = [
  "eTeks#roughcast",
  "eTeks#wallBeigeTile",
  "eTeks#smallWhiteBricks",
];

/** Light plaster / crépi tint used when no texture can be resolved (avoids black walls). */
const DEFAULT_WALL_COLOR = 0xe8e0d5;

/**
 * @param {import('../UserPreferences/UserPreferences.js').UserPreferences|null|undefined} preferences
 * @returns {{ furnitureCategories: number, furniturePieces: number, textureCategories: number, textures: number }}
 */
export function restoreDefaultCatalogs(preferences) {
  const empty = {
    furnitureCategories: 0,
    furniturePieces: 0,
    textureCategories: 0,
    textures: 0,
  };
  if (!preferences || typeof preferences.updateDefaultCatalogs !== "function") {
    return empty;
  }
  preferences.updateDefaultCatalogs();
  const furnitureCatalog = preferences.getFurnitureCatalog
    ? preferences.getFurnitureCatalog()
    : null;
  const texturesCatalog = preferences.getTexturesCatalog
    ? preferences.getTexturesCatalog()
    : null;
  let furniturePieces = 0;
  let furnitureCategories = 0;
  if (furnitureCatalog && typeof furnitureCatalog.getCategories === "function") {
    furnitureCategories = furnitureCatalog.getCategories().length;
    for (let i = 0; i < furnitureCategories; i++) {
      const cat = furnitureCatalog.getCategory(i);
      furniturePieces += cat && cat.getFurniture ? cat.getFurniture().length : 0;
    }
  }
  let textures = 0;
  let textureCategories = 0;
  if (texturesCatalog && typeof texturesCatalog.getCategories === "function") {
    textureCategories = texturesCatalog.getCategories().length;
    for (let i = 0; i < textureCategories; i++) {
      const cat = texturesCatalog.getCategory(i);
      textures += cat && cat.getTextures ? cat.getTextures().length : 0;
    }
  }
  return {
    furnitureCategories,
    furniturePieces,
    textureCategories,
    textures,
  };
}

/**
 * Pick a default wall CatalogTexture from preferences.
 * @param {import('../UserPreferences/UserPreferences.js').UserPreferences|null|undefined} preferences
 * @returns {*|null}
 */
function findDefaultWallCatalogTexture(preferences) {
  if (!preferences || typeof preferences.getTexturesCatalog !== "function") {
    return null;
  }
  const catalog = preferences.getTexturesCatalog();
  if (!catalog || typeof catalog.getCategories !== "function") {
    return null;
  }
  const categories = catalog.getCategories();
  /** @type {*|null} */
  let firstWall = null;
  for (let i = 0; i < categories.length; i++) {
    const cat = categories[i];
    const catName = cat && cat.getName ? String(cat.getName() || "") : "";
    const textures = cat && cat.getTextures ? cat.getTextures() : [];
    for (let j = 0; j < textures.length; j++) {
      const tex = textures[j];
      const id = tex && tex.getId ? String(tex.getId() || "") : "";
      if (DEFAULT_WALL_TEXTURE_IDS.indexOf(id) >= 0) {
        return tex;
      }
      if (!firstWall && /wall|mur/i.test(catName + " " + id)) {
        firstWall = tex;
      }
    }
  }
  return firstWall;
}

/**
 * Reset every wall to SH3D default paint, then apply the built-in roughcast/beige wall texture.
 * @param {import('../SweetHome3D').Home|null|undefined} home
 * @param {import('../UserPreferences/UserPreferences.js').UserPreferences|null|undefined} preferences
 * @returns {{ walls: number, textureApplied: boolean }}
 */
export function resetWallsToDefaultTexture(home, preferences) {
  if (!home || typeof home.getWalls !== "function") {
    return { walls: 0, textureApplied: false };
  }
  const walls = home.getWalls() || [];
  const catalogTex = findDefaultWallCatalogTexture(preferences);
  /** @type {*|null} */
  let homeTex = null;
  if (catalogTex && typeof HomeTexture === "function") {
    try {
      /* CatalogTexture → HomeTexture (offsets / angle / scale defaults). */
      homeTex = new HomeTexture(catalogTex);
    } catch (_) {
      try {
        homeTex = new HomeTexture(catalogTex, 0, 0, 0, 1, false, true);
      } catch (err) {
        console.warn("[Scratchomised] HomeTexture create failed", err);
        homeTex = null;
      }
    }
  }

  for (let i = 0; i < walls.length; i++) {
    const wall = walls[i];
    if (!wall) {
      continue;
    }
    try {
      /* Beige base first (never leave 0x000000); texture overlays it in 3D when present. */
      if (typeof wall.setLeftSideColor === "function") {
        wall.setLeftSideColor(DEFAULT_WALL_COLOR);
      }
      if (typeof wall.setRightSideColor === "function") {
        wall.setRightSideColor(DEFAULT_WALL_COLOR);
      }
      if (typeof wall.setTopColor === "function") {
        wall.setTopColor(null);
      }
      if (typeof wall.setLeftSideTexture === "function") {
        wall.setLeftSideTexture(homeTex);
      }
      if (typeof wall.setRightSideTexture === "function") {
        wall.setRightSideTexture(homeTex);
      }
    } catch (err) {
      console.warn("[Scratchomised] wall reset failed", err);
    }
  }
  return { walls: walls.length, textureApplied: !!homeTex };
}

/**
 * Apply default crépi / beige look to a single newly created wall.
 * @param {*} wall
 * @param {import('../UserPreferences/UserPreferences.js').UserPreferences|null|undefined} preferences
 * @returns {boolean}
 */
export function applyDefaultWallAppearance(wall, preferences) {
  if (!wall) {
    return false;
  }
  const result = resetWallsToDefaultTexture(
    {
      getWalls: () => [wall],
    },
    preferences,
  );
  return result.textureApplied || result.walls > 0;
}

/**
 * Restore catalogs + wall defaults for the current home.
 * @param {import('../SweetHome3D').Home|null|undefined} home
 * @param {import('../UserPreferences/UserPreferences.js').UserPreferences|null|undefined} preferences
 * @returns {{ catalogs: object, walls: object }}
 */
export function restoreSh3dDefaults(home, preferences) {
  const catalogs = restoreDefaultCatalogs(preferences);
  const walls = resetWallsToDefaultTexture(home, preferences);
  return { catalogs, walls };
}
