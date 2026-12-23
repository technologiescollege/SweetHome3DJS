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
import { OFFICIAL_FURNITURE_LIBRARIES, OFFICIAL_MODELS_VERSION } from "./OfficialFurnitureLibraries.js";

const ABOUT_FORK_URL = "https://github.com/technologiescollege/SweetHome3DJS";
const ABOUT_UPSTREAM_FORK_URL = "https://github.com/luxvitae-eco/SweetHome3DJS";
const ABOUT_PLUGINS_URL = "https://www.sweethome3d.com/plugins/";
const ABOUT_ROOF_PLUGIN_URL = "https://www.sweethome3d.com/support/forum/viewtopic.php?t=11330";
const ABOUT_MODELS_URL = "https://www.sweethome3d.com/free-3d-models/";
const ABOUT_TEXTURES_URL = "https://www.sweethome3d.com/import-textures/";
const ABOUT_SCRATCHOMISED_URL = "https://github.com/LyceeLivet/Scratchomised";
const ABOUT_JSZIP_URL = "https://stuk.github.io/jszip/";
const ABOUT_GLMATRIX_URL = "https://glmatrix.net/";
const ABOUT_BIGJS_URL = "https://github.com/MikeMcl/big.js/";
const ABOUT_SAX_URL = "https://github.com/FlySkyPie/jsXmlSaxParser";
const ABOUT_BATIK_URL = "https://xmlgraphics.apache.org/batik/";
const ABOUT_J4TS_URL = "https://github.com/j4ts/j4ts";
const ABOUT_OPENJDK_URL = "https://openjdk.org/";
const ABOUT_GPL_URL = "https://opensource.org/license/gpl-2.0";

/**
 * Builds an external About link that opens in a new tab.
 * @param {string} href
 * @param {string} text
 * @returns {string}
 */
function aboutExternalLink(href, text) {
  return '<a href="' + href + '" target="_blank" rel="noopener noreferrer">' + text + "</a>";
}

/**
 * Adds the fork notice and replaces dead or redirected About links.
 * @param {*} preferences
 * @param {string} message localized About HTML
 * @returns {string}
 */
export function decorateAboutMessage(preferences, message) {
  const language = preferences && typeof preferences.getLanguage === "function"
    ? String(preferences.getLanguage() || "")
    : "";
  const french = language.toLowerCase().indexOf("fr") === 0;
  const notice = french
    ? '<p class="about-fork-notice"><strong>Travail de Sébastien Canet.</strong> Cette application est un fork du fork ' + aboutExternalLink(ABOUT_UPSTREAM_FORK_URL, "luxvitae-eco") + " de Sweet Home 3D JS. Les créateurs de Sweet Home 3D ne sont pas responsables des problèmes rencontrés avec cette version.</p>"
    : '<p class="about-fork-notice"><strong>Work by Sébastien Canet.</strong> This application is a fork of the ' + aboutExternalLink(ABOUT_UPSTREAM_FORK_URL, "luxvitae-eco") + " fork of Sweet Home 3D JS. The creators of Sweet Home 3D are not responsible for problems with this version.</p>";
  const support = french
    ? '<p class="about-support">Pour un problème sur cette version, ouvrez un ticket sur ' + aboutExternalLink(ABOUT_FORK_URL + "/issues", "le dépôt de ce fork") + ".<br>Ne contactez pas les créateurs de Sweet Home 3D.</p>"
    : '<p class="about-support">For a problem with this version, open an issue on ' + aboutExternalLink(ABOUT_FORK_URL + "/issues", "this fork repository") + ".<br>Do not contact the creators of Sweet Home 3D.</p>";
  const libraryNames = OFFICIAL_FURNITURE_LIBRARIES.map((lib) => lib.displayName).join(", ");
  const thirdParty = french
    ? '<p class="about-third-party-licenses">Format ZIP&nbsp;: ' + aboutExternalLink(ABOUT_JSZIP_URL, "JSZip")
      + "<br>Vecteurs et matrices 3D&nbsp;: " + aboutExternalLink(ABOUT_GLMATRIX_URL, "glMatrix")
      + "<br>Nombres décimaux&nbsp;: " + aboutExternalLink(ABOUT_BIGJS_URL, "big.js")
      + "<br>Analyse XML SAX&nbsp;: " + aboutExternalLink(ABOUT_SAX_URL, "jsXmlSaxParser")
      + "<br>Compilation des chemins SVG&nbsp;: " + aboutExternalLink(ABOUT_BATIK_URL, "Batik")
      + "<br>Géométrie 2D et undo/redo&nbsp;: " + aboutExternalLink(ABOUT_J4TS_URL, "j4ts")
      + ", traduit d’" + aboutExternalLink(ABOUT_OPENJDK_URL, "OpenJDK")
      + "<br>" + aboutExternalLink(ABOUT_MODELS_URL, "Modèles 3D") + " et " + aboutExternalLink(ABOUT_TEXTURES_URL, "textures") + " conçus par des contributeurs</p>"
    : '<p class="about-third-party-licenses">ZIP format management by ' + aboutExternalLink(ABOUT_JSZIP_URL, "JSZip")
      + "<br>3D vector and matrix operations by " + aboutExternalLink(ABOUT_GLMATRIX_URL, "glMatrix")
      + "<br>Decimal numbers handling by " + aboutExternalLink(ABOUT_BIGJS_URL, "big.js")
      + "<br>SAX XML parser handling by " + aboutExternalLink(ABOUT_SAX_URL, "jsXmlSaxParser")
      + "<br>SVG path compilation by " + aboutExternalLink(ABOUT_BATIK_URL, "Batik")
      + "<br>2D geometry and undo/redo by " + aboutExternalLink(ABOUT_J4TS_URL, "j4ts")
      + ", translated from " + aboutExternalLink(ABOUT_OPENJDK_URL, "OpenJDK")
      + "<br>" + aboutExternalLink(ABOUT_MODELS_URL, "3D models") + " and " + aboutExternalLink(ABOUT_TEXTURES_URL, "textures") + " designed by contributors</p>";
  const credits = french
    ? '<p class="about-fork-credits"><strong>Plugins d\'inspiration.</strong><br>'
      + "Escalier&nbsp;: " + aboutExternalLink(ABOUT_PLUGINS_URL, "StaircaseGenerator 1.0.1") + " (Space Mushrooms)<br>"
      + "Terrain&nbsp;: " + aboutExternalLink(ABOUT_PLUGINS_URL, "TerrainGenerator 1.2.2") + " (Space Mushrooms)<br>"
      + "Toit&nbsp;: " + aboutExternalLink(ABOUT_ROOF_PLUGIN_URL, "GenerateRoof 5.3.1") + " (Dorin Vatavu)<br>"
      + "Scratchomised&nbsp;: " + aboutExternalLink(ABOUT_SCRATCHOMISED_URL, "Scratchomised") + " (Lycée Livet)</p>"
      + '<p class="about-fork-credits"><strong>Bibliothèques de meubles insérées</strong> (' + aboutExternalLink(ABOUT_MODELS_URL, "SweetHome3D-models " + OFFICIAL_MODELS_VERSION) + ")&nbsp;: " + libraryNames + ".</p>"
    : '<p class="about-fork-credits"><strong>Plugins that inspired this version.</strong><br>'
      + "Staircase: " + aboutExternalLink(ABOUT_PLUGINS_URL, "StaircaseGenerator 1.0.1") + " (Space Mushrooms)<br>"
      + "3D terrain: " + aboutExternalLink(ABOUT_PLUGINS_URL, "TerrainGenerator 1.2.2") + " (Space Mushrooms)<br>"
      + "Roof: " + aboutExternalLink(ABOUT_ROOF_PLUGIN_URL, "GenerateRoof 5.3.1") + " (Dorin Vatavu)<br>"
      + "Scratchomised: " + aboutExternalLink(ABOUT_SCRATCHOMISED_URL, "Scratchomised") + " (Lycée Livet)</p>"
      + '<p class="about-fork-credits"><strong>Inserted furniture libraries</strong> (' + aboutExternalLink(ABOUT_MODELS_URL, "SweetHome3D-models " + OFFICIAL_MODELS_VERSION) + "): " + libraryNames + ".</p>";
  let html = String(message || "");
  html = html.replace(/<p class="about-third-party-licenses">[\s\S]*?<\/p>/, thirdParty);
  html = html.replace(/<p class="about-support">[\s\S]*?<\/p>/, support);
  html = html.replace(/href="https?:\/\/www\.gnu\.org\/copyleft\/gpl\.txt"/, 'href="' + ABOUT_GPL_URL + '"');
  html = html.replace(/<a ([^>]*target="_blank"[^>]*)>/g, (match, attrs) => {
    if (attrs.indexOf("rel=") >= 0) {
      return match;
    }
    return "<a " + attrs + ' rel="noopener noreferrer">';
  });
  if (html.indexOf("about-fork-notice") < 0) {
    html = html.replace(/(<span class="about-version">[\s\S]*?<\/span>)/, "$1" + notice + credits);
  } else if (html.indexOf("about-fork-credits") < 0) {
    html = html.replace(/(<p class="about-fork-notice">[\s\S]*?<\/p>)/, "$1" + credits);
  }
  return html;
}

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
