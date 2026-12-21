/*
 * HomePaneFork.js
 *
 * Fork-only wiring for HomePane: Scratchomised bridge + local furniture library import
 * + staircase / terrain generators.
 * Keep HomePane.js limited to thin calls so upstream ports stay easier.
 */

import { pickAndImportFurnitureLibrary } from "./LocalFurnitureLibraryImport.js";
import { ZIPTools } from "./URLContent.js";
import {
  initScratchomisedOnHomePane,
  createScratchomisedActions,
  createScratchomisedToggleButton,
  addScratchomisedMenu,
} from "./scratchomised/ScratchomisedHomePane.js";
import { openStaircaseGeneratorDialog } from "./staircase/StaircaseDialog.js";
import { openTerrainGeneratorDialog } from "./terrain/TerrainDialog.js";
import { openRoofGeneratorDialog } from "./roof/RoofDialog.js";
import { restoreMissingGeneratedTerrains } from "./terrain/TerrainAdd.js";
import { watchHomeForRecovery } from "./RecoverySave.js";

/**
 * Install fork UI hooks on a HomePane instance (constructor).
 * @param {*} homePane
 * @param {*} home
 */
export function installHomePaneFork(homePane, home) {
  initScratchomisedOnHomePane(homePane, home);
  homePane.createScratchomisedActions = () => createScratchomisedActions(homePane);
  homePane.createScratchomisedToggleButton = (additionalClass) =>
    createScratchomisedToggleButton(homePane, additionalClass);
  homePane.addScratchomisedMenu = (builder, options) =>
    addScratchomisedMenu(homePane, builder, options);
  homePane.addStaircaseGeneratorMenu = (builder, options) =>
    addStaircaseGeneratorMenu(homePane, builder, options);
  homePane.openStaircaseGeneratorDialog = () => openStaircaseGeneratorDialog(homePane);
  homePane.addTerrainGeneratorMenu = (builder, options) =>
    addTerrainGeneratorMenu(homePane, builder, options);
  homePane.openTerrainGeneratorDialog = () => openTerrainGeneratorDialog(homePane);
  homePane.addRoofGeneratorMenu = (builder, options) =>
    addRoofGeneratorMenu(homePane, builder, options);
  homePane.openRoofGeneratorDialog = () => openRoofGeneratorDialog(homePane);
  homePane.addForkToolsToToolBar = (toolBar) =>
    addForkToolsToToolBar(homePane, toolBar);
  // Texture edits are not covered by the terrain-add save; persist them before refresh.
  watchHomeForRecovery(home);
  restoreMissingGeneratedTerrains(home).catch((error) => {
    console.warn("Terrain restore failed", error);
  });
}

/**
 * Menu item: Tools → Generate staircase…
 * @param {*} homePane
 * @param {*} builder
 * @param {{ noSeparator?: boolean }} [options]
 */
export function addStaircaseGeneratorMenu(homePane, builder, options) {
  const prefs = homePane.preferences;
  let label = "Generate staircase…";
  try {
    const s = prefs.getLocalizedString("HomePane", "GENERATE_STAIRCASE.Name");
    if (s && s.indexOf("!") !== 0) label = s;
  } catch (_) {
    /* ignore */
  }
  if (!(options && options.noSeparator)) {
    builder.addSeparator();
  }
  const iconUrl = ZIPTools.getScriptFolder() + "resources/actions/generate-staircase.svg";
  builder.addMenuItem(iconUrl, label, () => openStaircaseGeneratorDialog(homePane));
}

/**
 * Menu item: Tools → Generate 3D terrain from rooms…
 * @param {*} homePane
 * @param {*} builder
 * @param {{ noSeparator?: boolean }} [options]
 */
export function addTerrainGeneratorMenu(homePane, builder, options) {
  const prefs = homePane.preferences;
  let label = "Generate 3D terrain from rooms…";
  try {
    const s = prefs.getLocalizedString("HomePane", "GENERATE_TERRAIN.Name");
    if (s && s.indexOf("!") !== 0) label = s;
  } catch (_) {
    /* ignore */
  }
  if (!(options && options.noSeparator)) {
    // Staircase already adds a separator when both are present; keep compact.
  }
  const iconUrl = ZIPTools.getScriptFolder() + "resources/actions/generate-terrain.svg";
  builder.addMenuItem(iconUrl, label, () => openTerrainGeneratorDialog(homePane));
}

/**
 * Menu item: Tools → Generate roof…
 * @param {*} homePane
 * @param {*} builder
 * @param {{ noSeparator?: boolean }} [options]
 */
export function addRoofGeneratorMenu(homePane, builder, options) {
  const prefs = homePane.preferences;
  let label = "Générer le toit…";
  try {
    const s = prefs.getLocalizedString("HomePane", "GENERATE_ROOF.Name");
    if (s && s.indexOf("!") !== 0) label = s;
  } catch (_) {
    /* ignore */
  }
  if (!(options && options.noSeparator)) {
    // Staircase and terrain already opened the generator group.
  }
  const iconUrl = ZIPTools.getScriptFolder() + "resources/actions/generate-roof.svg";
  builder.addMenuItem(iconUrl, label, () => openRoofGeneratorDialog(homePane));
}

/**
 * Localized HomePane string, or fallback when the key is missing.
 * @param {*} homePane
 * @param {string} key
 * @param {string} fallback
 * @returns {string}
 */
function localizedHomePaneText(homePane, key, fallback) {
  try {
    const s = homePane.preferences.getLocalizedString("HomePane", key);
    if (s && s.indexOf("!") !== 0) {
      return s;
    }
  } catch (_) {
    /* ignore */
  }
  return fallback;
}

/**
 * Icon-only toolbar button matching HomePane.createToolBarButton.
 * @param {string} id
 * @param {string} iconPath path under lib/
 * @param {string} tip
 * @param {function(): void} onClick
 * @returns {HTMLButtonElement}
 */
function createGeneratorToolBarButton(id, iconPath, tip, onClick) {
  const button = document.createElement("button");
  button.id = id;
  button.type = "button";
  button.classList.add("toolbar-button");
  button.tabIndex = -1;
  const iconUrl = ZIPTools.getScriptFolder() + iconPath;
  button.style.backgroundImage = "url('" + iconUrl + "')";
  button.style.backgroundPosition = "center";
  button.style.backgroundRepeat = "no-repeat";
  button.title = tip;
  button.setAttribute("aria-label", tip);
  button.addEventListener("click", onClick);
  return button;
}

/**
 * Separate toolbar block: staircase, terrain, then Scratchomised.
 * Kept apart from the traditional drawing tools so the icons are not confused.
 * @param {*} homePane
 * @param {HTMLElement} toolBar
 */
export function addForkToolsToToolBar(homePane, toolBar) {
  if (toolBar == null || typeof homePane.addButtonToToolBar !== "function") {
    return;
  }
  const staircaseTip = localizedHomePaneText(
    homePane,
    "GENERATE_STAIRCASE.ShortDescription",
    localizedHomePaneText(homePane, "GENERATE_STAIRCASE.Name", "Generate staircase")
  );
  const terrainTip = localizedHomePaneText(
    homePane,
    "GENERATE_TERRAIN.ShortDescription",
    localizedHomePaneText(
      homePane,
      "GENERATE_TERRAIN.Name",
      "Generate 3D terrain from rooms"
    )
  );
  const roofTip = localizedHomePaneText(
    homePane,
    "GENERATE_ROOF.ShortDescription",
    localizedHomePaneText(homePane, "GENERATE_ROOF.Name", "Générer le toit")
  );
  homePane.addButtonToToolBar(
    toolBar,
    createGeneratorToolBarButton(
      "toolbar-button-GENERATE_STAIRCASE",
      "resources/actions/generate-staircase.svg",
      staircaseTip,
      () => openStaircaseGeneratorDialog(homePane)
    )
  );
  homePane.addButtonToToolBar(
    toolBar,
    createGeneratorToolBarButton(
      "toolbar-button-GENERATE_TERRAIN",
      "resources/actions/generate-terrain.svg",
      terrainTip,
      () => openTerrainGeneratorDialog(homePane)
    )
  );
  homePane.addButtonToToolBar(
    toolBar,
    createGeneratorToolBarButton(
      "toolbar-button-GENERATE_ROOF",
      "resources/actions/generate-roof.svg",
      roofTip,
      () => openRoofGeneratorDialog(homePane)
    )
  );
  if (typeof homePane.createScratchomisedToggleButton === "function") {
    const scratchomisedButton = homePane.createScratchomisedToggleButton();
    if (scratchomisedButton != null) {
      homePane.addButtonToToolBar(toolBar, scratchomisedButton);
    }
  }
  const group = toolBar.children[toolBar.children.length - 1];
  if (group) {
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Escalier, terrain, toit et Scratchomised");
    group.classList.add("toolbar-fork-group");
  }
}

/**
 * Local async furniture library import (.sh3f / ZIP OBJ+MTL / multi-files).
 * Replaces the official server-backed chooser when running without readHomeURL.
 * @param {*} homePane
 * @returns {null}
 */
export function showImportFurnitureLibraryDialogFork(homePane) {
  const preferences = homePane.preferences;
  pickAndImportFurnitureLibrary(preferences, {
    confirmReplace: (slug) => homePane.confirmReplaceFurnitureLibrary(slug),
    showMessage: (result) => {
      const name = (result && (result.displayName || result.slug)) || "";
      const count = result && result.pieceCount != null ? result.pieceCount : "";
      let message;
      try {
        message = preferences.getLocalizedString(
          "HomeController",
          "importedFurnitureLibraryMessage",
          name
        );
      } catch (_) {
        message = "Meubles importés : " + name;
      }
      if (count !== "") {
        message += " — " + count + " meuble(s)";
      }
      homePane.showMessage(message);
    },
    showError: (error) => {
      let message;
      try {
        message = preferences.getLocalizedString(
          "HomeController",
          "importFurnitureLibraryError",
          error && error.message ? error.message : String(error)
        );
      } catch (_) {
        message =
          "Erreur d'import : " + (error && error.message ? error.message : error);
      }
      homePane.showError(message);
    },
  });
  return null;
}
