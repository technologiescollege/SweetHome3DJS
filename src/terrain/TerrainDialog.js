/**
 * Terrain editor dialog ported from RoomsTerrainGeneratorPlugin.
 */
import { JSDialog } from "../toolkit.js";
import {
  addGeneratedTerrainToHome,
  areRoomsAtSameElevationSelected,
  getSelectedRooms,
} from "./TerrainAdd.js";
import {
  copyElevations,
  createTerrainModel,
  resetElevations,
  restoreElevations,
} from "./TerrainModel.js";
import { mountTerrainPreview } from "./TerrainPreview.js";

function t(preferences, key, fallback) {
  try {
    const s = preferences.getLocalizedString("HomePane", key);
    if (s && s.indexOf("!") !== 0) {
      return s;
    }
  } catch (_) {
    /* missing key */
  }
  return fallback;
}

function showMessage(homePane, message) {
  if (typeof homePane.showMessage === "function") {
    homePane.showMessage(message);
  } else if (typeof homePane.showError === "function") {
    homePane.showError(message);
  } else {
    window.alert(message);
  }
}

/**
 * Open the terrain editor and add the generated piece on OK.
 * @param {*} homePane
 */
export function openTerrainGeneratorDialog(homePane) {
  const preferences = homePane.preferences;
  const selectedRooms = getSelectedRooms(homePane.home);

  if (!selectedRooms.length) {
    showMessage(
      homePane,
      t(
        preferences,
        "terrainNoRoomSelected.message",
        "Select at least one room, then generate terrain."
      )
    );
    return null;
  }
  if (!areRoomsAtSameElevationSelected(homePane.home)) {
    showMessage(
      homePane,
      t(
        preferences,
        "terrainRoomsSameLevel.message",
        "Select only rooms on the same level."
      )
    );
    return null;
  }

  // Elevations stay in the model until OK, so Cancel leaves the rooms unchanged.
  const model = createTerrainModel(selectedRooms);
  const undoStack = [];
  const redoStack = [];
  const metric = isMetricUnit(preferences);
  const defaultInfluence = model.gridSize * (metric ? 10 : 6);

  const title = t(
    preferences,
    "terrainGeneratorTitle",
    "Generate 3D terrain from rooms"
  );

  const html =
    '<div class="terrain-generator-dialog">' +
    '<div class="terrain-generator-toolbar">' +
    "<p>" +
    t(
      preferences,
      "pointsPanel.comment",
      "Move room points up and down. Right click to copy elevation."
    ) +
    "</p>" +
    '<div class="terrain-generator-actions">' +
    '<button type="button" id="terrain-undo">' +
    t(preferences, "terrainUndo.text", "Undo") +
    "</button>" +
    '<button type="button" id="terrain-redo">' +
    t(preferences, "terrainRedo.text", "Redo") +
    "</button>" +
    '<button type="button" id="terrain-reset">' +
    t(preferences, "resetButton.text", "Reset elevations") +
    "</button>" +
    "</div></div>" +
    '<canvas id="terrain-preview" class="terrain-preview" tabindex="0" role="img" aria-label="' +
    t(preferences, "terrainPreview.label", "Terrain preview") +
    '"></canvas>' +
    '<div class="terrain-generator-controls">' +
    '<label><input type="checkbox" class="not-focusable-at-opening" id="terrain-multiple"/> ' +
    t(preferences, "magnetismCheckBox.text", "Multiple points") +
    "</label>" +
    '<label><input type="checkbox" class="not-focusable-at-opening" id="terrain-row"/> ' +
    t(preferences, "alignmentCheckBox.text", "Row modification") +
    "</label>" +
    '<label for="terrain-influence">' +
    t(preferences, "influenceRadiusLabel.text", "Influence radius (cm):") +
    "</label>" +
    '<input id="terrain-influence" class="not-focusable-at-opening" type="number" min="' +
    (metric ? 50 : 30) +
    '" max="1000000" step="' +
    (metric ? 100 : 90) +
    '" value="' +
    defaultInfluence +
    '"/>' +
    '<label for="terrain-elevation">' +
    t(preferences, "elevationLabel.text", "Elevation (cm):") +
    "</label>" +
    '<input id="terrain-elevation" class="not-focusable-at-opening" type="number" min="0" step="1" disabled/>' +
    '<span id="terrain-location" aria-live="polite"></span>' +
    '<label><input type="checkbox" class="not-focusable-at-opening" id="terrain-home" checked/> ' +
    t(preferences, "displayHomeCheckBox.text", "Display home wireframe") +
    "</label>" +
    "</div>" +
    '<p id="terrain-error" class="terrain-generator-error" hidden></p>' +
    "</div>";

  let preview = null;
  const dialog = new JSDialog(preferences, title, html, {
    applier: () => {},
    disposer: () => {
      if (preview) {
        preview.dispose();
      }
    },
  });

  const canvas = dialog.findElement("#terrain-preview");
  const elevationInput = dialog.findElement("#terrain-elevation");
  const locationLabel = dialog.findElement("#terrain-location");
  const multipleBox = dialog.findElement("#terrain-multiple");
  const rowBox = dialog.findElement("#terrain-row");
  const influenceInput = dialog.findElement("#terrain-influence");
  const homeBox = dialog.findElement("#terrain-home");
  const undoButton = dialog.findElement("#terrain-undo");
  const redoButton = dialog.findElement("#terrain-redo");
  const resetButton = dialog.findElement("#terrain-reset");

  const magnetismOn =
    preferences && typeof preferences.isMagnetismEnabled === "function"
      ? preferences.isMagnetismEnabled()
      : true;
  if (multipleBox) {
    multipleBox.checked = magnetismOn;
  }

  function syncMultipleControls() {
    const on = !!(multipleBox && multipleBox.checked);
    if (rowBox) {
      rowBox.disabled = !on;
    }
    if (influenceInput) {
      influenceInput.disabled = !on;
    }
  }
  syncMultipleControls();

  function refreshUndoButtons() {
    if (undoButton) {
      undoButton.disabled = undoStack.length === 0;
    }
    if (redoButton) {
      redoButton.disabled = redoStack.length === 0;
    }
  }
  refreshUndoButtons();

  function commit(previous) {
    undoStack.push(previous);
    redoStack.length = 0;
    refreshUndoButtons();
  }

  preview = mountTerrainPreview(canvas, model, homePane.home, {
    getEditOptions: () => ({
      multiplePoints: !!(multipleBox && multipleBox.checked),
      rowModification: !!(rowBox && rowBox.checked),
      influenceRadius: parseFloat(influenceInput && influenceInput.value) || defaultInfluence,
    }),
    getCopyElevation: () => {
      if (!elevationInput || elevationInput.disabled || elevationInput.value === "") {
        return null;
      }
      const value = parseFloat(elevationInput.value);
      return Number.isFinite(value) ? value : null;
    },
    confirmPolygon: () =>
      window.confirm(
        t(
          preferences,
          "elevatePolygonMessage.message",
          "Set the same elevation on every point inside the polygon you drew?"
        )
      ),
    onPick: (picked) => {
      if (!elevationInput || !locationLabel) {
        return;
      }
      if (!picked) {
        elevationInput.value = "";
        elevationInput.disabled = true;
        locationLabel.textContent = "";
        return;
      }
      elevationInput.disabled = false;
      elevationInput.value = String(Math.round(picked.y * 10) / 10);
      locationLabel.textContent = t(
        preferences,
        "locationLabel.text",
        "at X: %s  Y: %s"
      )
        .replace("%s", String(Math.round(picked.x)))
        .replace("%s", String(Math.round(picked.z)));
    },
    onCommit: commit,
  });

  if (multipleBox) {
    multipleBox.addEventListener("change", syncMultipleControls);
  }
  if (homeBox) {
    homeBox.addEventListener("change", () => {
      preview.setHomeVisible(homeBox.checked);
    });
  }
  if (elevationInput) {
    elevationInput.addEventListener("change", () => {
      const value = parseFloat(elevationInput.value);
      if (Number.isFinite(value)) {
        preview.setPickedElevation(value);
      }
    });
  }
  if (undoButton) {
    undoButton.addEventListener("click", () => {
      if (!undoStack.length) {
        return;
      }
      redoStack.push(copyElevations(model));
      restoreElevations(model, undoStack.pop());
      refreshUndoButtons();
      preview.redraw();
    });
  }
  if (redoButton) {
    redoButton.addEventListener("click", () => {
      if (!redoStack.length) {
        return;
      }
      undoStack.push(copyElevations(model));
      restoreElevations(model, redoStack.pop());
      refreshUndoButtons();
      preview.redraw();
    });
  }
  if (resetButton) {
    resetButton.addEventListener("click", () => {
      commit(copyElevations(model));
      resetElevations(model);
      preview.redraw();
    });
  }

  const okButton = dialog.findElement(".dialog-ok-button");
  if (okButton) {
    const fresh = okButton.cloneNode(true);
    okButton.parentNode.replaceChild(fresh, okButton);
    fresh.addEventListener("click", async () => {
      const errEl = dialog.findElement("#terrain-error");
      if (errEl) {
        errEl.hidden = true;
        errEl.textContent = "";
      }
      fresh.disabled = true;
      try {
        await addGeneratedTerrainToHome(homePane, {
          rooms: selectedRooms,
          model,
        });
        dialog.close();
      } catch (ex) {
        if (errEl) {
          errEl.hidden = false;
          errEl.textContent =
            (ex && ex.message) ||
            t(preferences, "terrainGeneratorError.title", "Couldn't generate terrain");
        }
        fresh.disabled = false;
      }
    });
  }

  const dialogRoot = dialog.getHTMLElement();
  function onDialogKey(ev) {
    if (ev.target && /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName) && ev.key !== "Alt" && ev.key !== "Shift") {
      return;
    }
    if (ev.key === "Alt" && multipleBox) {
      multipleBox.checked = !multipleBox.checked;
      syncMultipleControls();
      ev.preventDefault();
    } else if (ev.key === "Shift" && rowBox && multipleBox && multipleBox.checked) {
      rowBox.checked = !rowBox.checked;
      ev.preventDefault();
    }
  }
  if (dialogRoot) {
    dialogRoot.addEventListener("keydown", onDialogKey);
  }
  dialog.disposer = () => {
    if (dialogRoot) {
      dialogRoot.removeEventListener("keydown", onDialogKey);
    }
    if (preview) {
      preview.dispose();
    }
  };

  dialog.displayView();
  const dialogBody = dialog.findElement(".dialog-body");
  if (dialogBody) {
    dialogBody.scrollTop = 0;
  }
  if (canvas) {
    canvas.focus();
    preview.redraw();
    window.setTimeout(() => {
      if (dialogBody) {
        dialogBody.scrollTop = 0;
      }
      preview.redraw();
      canvas.focus();
    }, 150);
  }
  return dialog;
}

function isMetricUnit(preferences) {
  try {
    const unit = preferences && preferences.getLengthUnit && preferences.getLengthUnit();
    const name =
      unit &&
      (typeof unit.getName === "function"
        ? unit.getName()
        : unit.name
          ? unit.name()
          : unit.toString && unit.toString());
    if (!name) {
      return true;
    }
    const label = String(name).trim().toLowerCase();
    return label === "cm" || label === "mm" || label === "m" ||
      /centimet|millimet|^meter$|^metre$/.test(label);
  } catch (_) {
    return true;
  }
}
