/**
 * Generate staircase dialog (fork Tools feature).
 */
import { JSDialog } from "../toolkit.js";
import { STAIRCASE_TYPES, addGeneratedStaircaseToHome } from "./StaircaseAdd.js";

function t(preferences, key, fallback) {
  try {
    const s = preferences.getLocalizedString("HomePane", key);
    if (s && s.indexOf("!") !== 0) return s;
  } catch (_) {
    /* missing key */
  }
  return fallback;
}

function num(el, fallback) {
  const v = parseFloat(el && el.value);
  return Number.isFinite(v) ? v : fallback;
}

function readOpts(dialog) {
  const typeEl = dialog.findElement("#staircase-type");
  const type = (typeEl && typeEl.value) || STAIRCASE_TYPES.STRAIGHT;
  return {
    type,
    stairCount: num(dialog.findElement("#stair-count"), 15),
    stairWidth: num(dialog.findElement("#stair-width"), 85),
    stairDepth: num(dialog.findElement("#stair-depth"), 30),
    stairHeight: num(dialog.findElement("#stair-height"), 17),
    treadThickness: num(dialog.findElement("#tread-thickness"), 1.5),
    innerRadius: num(dialog.findElement("#inner-radius"), 0),
    leftStringer: !!(dialog.findElement("#left-stringer") || {}).checked,
    rightStringer: !!(dialog.findElement("#right-stringer") || {}).checked,
    lastTreadVisible: !!(dialog.findElement("#last-tread") || {}).checked,
  };
}

/**
 * Open the staircase generator dialog and add the piece on OK.
 * @param {*} homePane
 */
export function openStaircaseGeneratorDialog(homePane) {
  const preferences = homePane.preferences;
  const title = t(preferences, "GENERATE_STAIRCASE.Name", "Generate staircase…").replace(
    /\.\.\.$/,
    ""
  );

  const html =
    '<div class="staircase-generator-dialog">' +
    "<p>" +
    t(
      preferences,
      "staircaseGeneratorMessage",
      "Choose the staircase type and dimensions (cm)."
    ) +
    "</p>" +
    '<div class="label-input-grid" style="display:grid;grid-template-columns:auto 1fr;gap:0.4rem 0.75rem;align-items:center">' +
    "<label for='staircase-type'>" +
    t(preferences, "staircaseTypeLabel.text", "Staircase type:") +
    "</label>" +
    "<select id='staircase-type'>" +
    "<option value='STRAIGHT'>" +
    t(preferences, "STRAIGHT.text", "Straight") +
    "</option>" +
    "<option value='ROUND_SPIRAL'>" +
    t(preferences, "ROUND_SPIRAL.text", "Round spiral") +
    "</option>" +
    "<option value='SQUARE_SPIRAL'>" +
    t(preferences, "SQUARE_SPIRAL.text", "Square spiral") +
    "</option>" +
    "</select>" +
    "<label for='stair-count'>" +
    t(preferences, "stairCountLabel.text", "Stair count:") +
    "</label>" +
    "<input id='stair-count' type='number' min='1' max='80' step='1' value='15'/>" +
    "<label for='stair-width'>" +
    t(preferences, "stairWidthLabel.text", "Stair width (cm):") +
    "</label>" +
    "<input id='stair-width' type='number' min='20' max='300' step='0.1' value='85'/>" +
    "<label for='stair-depth'>" +
    t(preferences, "stairDepthLabel.text", "Stair depth (cm):") +
    "</label>" +
    "<input id='stair-depth' type='number' min='10' max='80' step='0.1' value='30'/>" +
    "<label for='stair-height'>" +
    t(preferences, "stairHeightLabel.text", "Stair height (cm):") +
    "</label>" +
    "<input id='stair-height' type='number' min='5' max='40' step='0.1' value='17'/>" +
    "<label for='tread-thickness'>" +
    t(preferences, "treadThicknessLabel.text", "Thickness (cm):") +
    "</label>" +
    "<input id='tread-thickness' type='number' min='0.5' max='10' step='0.1' value='1.5'/>" +
    "<label for='inner-radius'>" +
    t(preferences, "innerRadiusLabel.text", "Inner radius (cm):") +
    "</label>" +
    "<input id='inner-radius' type='number' min='0' max='200' step='0.1' value='0'/>" +
    "<label></label><label><input id='left-stringer' type='checkbox' checked/> " +
    t(preferences, "leftStringerVisibleCheckBox.text", "Left stringer / Pole") +
    "</label>" +
    "<label></label><label><input id='right-stringer' type='checkbox' checked/> " +
    t(preferences, "rightStringerVisibleCheckBox.text", "Right stringer") +
    "</label>" +
    "<label></label><label><input id='last-tread' type='checkbox' checked/> " +
    t(preferences, "lastTreadVisibleCheckBox.text", "Last tread visible") +
    "</label>" +
    "</div>" +
    '<p id="staircase-error" style="color:var(--sh3d-danger,#c0392b);display:none"></p>' +
    "</div>";

  // applier keeps OK button; real work is async in the click handler below.
  const dialog = new JSDialog(preferences, title, html, {
    size: "medium",
    applier: () => {},
  });

  const okButton = dialog.findElement(".dialog-ok-button");
  if (okButton) {
    // Replace default validate→close with async generate.
    const fresh = okButton.cloneNode(true);
    okButton.parentNode.replaceChild(fresh, okButton);
    fresh.addEventListener("click", async () => {
      const errEl = dialog.findElement("#staircase-error");
      if (errEl) {
        errEl.style.display = "none";
        errEl.textContent = "";
      }
      fresh.disabled = true;
      try {
        await addGeneratedStaircaseToHome(homePane, readOpts(dialog));
        dialog.close();
      } catch (ex) {
        if (errEl) {
          errEl.style.display = "block";
          errEl.textContent =
            (ex && ex.message) ||
            t(preferences, "staircaseGeneratorError.title", "Couldn't generate staircase");
        }
        fresh.disabled = false;
      }
    });
  }

  dialog.displayView();
  return dialog;
}
