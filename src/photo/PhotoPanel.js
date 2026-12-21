/*
 * PhotoPanel.js
 *
 * Copyright 2026 ASTUCE (Sébastien Canet) / SweetHome3DJS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { Camera } from "../SweetHome3D";
import { photoClockDate, photoClockToStoredTime, utcMidday } from "../compassSun.js";
import { renderPhoto } from "./PhotoRenderer.js";

const ASPECT = {
  FREE_RATIO: 0,
  VIEW_3D_RATIO: 1,
  RATIO_4_3: 2,
  RATIO_3_2: 3,
  RATIO_16_9: 4,
  RATIO_2_1: 5,
  RATIO_24_10: 6,
  SQUARE_RATIO: 7,
};

const ASPECT_VALUE = {
  2: 4 / 3,
  3: 1.5,
  4: 16 / 9,
  5: 2,
  6: 2.4,
  7: 1,
};

let currentPanel = null;

/**
 * Photo creation dialog, matching Sweet Home 3D Create photo.
 * @param {Home} home
 * @param {UserPreferences} preferences
 * @param {PhotoController} controller
 */
export class PhotoPanel {
  constructor(home, preferences, controller) {
    this.home = home;
    this.preferences = preferences;
    this.controller = controller;
    this.photoDataUrl = null;
    this.cancelled = false;
    this.rendering = false;
    this.dialog = this.buildDialog();
  }

  /**
   * Shows the photo dialog. The 3D view stays usable because the dialog is not modal.
   * @param {View} parentView
   */
  displayView(parentView) {
    if (currentPanel != null && currentPanel !== this) {
      currentPanel.close();
    }
    currentPanel = this;
    const view3D = this.controller.get3DView();
    const element = view3D && view3D.getHTMLElement ? view3D.getHTMLElement() : null;
    if (element && element.clientHeight > 0) {
      this.controller.set3DViewAspectRatio(element.clientWidth / element.clientHeight);
    }
    if (!this.dialog.open) {
      this.dialog.show();
    }
    this.syncFromController();
    const createButton = this.dialog.querySelector("[data-photo-create]");
    if (createButton) {
      createButton.focus();
    }
  }

  close() {
    this.cancelled = true;
    if (this.dialog.open) {
      this.dialog.close();
    }
    if (this.dialog.parentNode) {
      this.dialog.parentNode.removeChild(this.dialog);
    }
    if (currentPanel === this) {
      currentPanel = null;
    }
  }

  buildDialog() {
    const dialog = document.createElement("dialog");
    dialog.className = "photo-dialog";
    dialog.setAttribute("aria-labelledby", "photo-dialog-title");
    const title = text(this.preferences, "PhotoPanel", "createPhoto.title", "Créer une photo");
    dialog.innerHTML =
      '<div class="photo-dialog-top">' +
      '<h1 id="photo-dialog-title"></h1>' +
      '<button type="button" class="photo-dialog-close" data-photo-close aria-label="' +
      escapeHtml(text(this.preferences, "PhotoPanel", "CLOSE.Name", "Fermer")) +
      '">&times;</button></div>' +
      '<div class="photo-preview"><img data-photo-image alt=""><p data-photo-wait hidden></p></div>' +
      '<div class="photo-fields">' +
      labelInput(text(this.preferences, "PhotoSizeAndQualityPanel", "widthLabel.text", "Largeur (pixel) :"), "photo-width") +
      labelInput(text(this.preferences, "PhotoSizeAndQualityPanel", "heightLabel.text", "Hauteur (pixel) :"), "photo-height") +
      '<label>' + escapeHtml(text(this.preferences, "PhotoSizeAndQualityPanel", "applyProportionsCheckBox.text", "Appliquer les proportions :")) +
      '<select data-photo-ratio></select></label>' +
      '<label>' + escapeHtml(text(this.preferences, "PhotoSizeAndQualityPanel", "qualityLabel.text", "Qualité :")) +
      '<input data-photo-quality type="range" min="0" max="3" step="1"></label>' +
      '<p class="photo-quality-help" data-photo-quality-help></p>' +
      '<div class="photo-advanced" data-photo-advanced hidden>' +
      '<label>' + escapeHtml(text(this.preferences, "PhotoPanel", "dateLabel.text", "Date :")) +
      '<input data-photo-date type="date"></label>' +
      '<label>' + escapeHtml(text(this.preferences, "PhotoPanel", "timeLabel.text", "Heure :")) +
      '<input data-photo-time type="time"></label>' +
      '<label>' + escapeHtml(text(this.preferences, "PhotoPanel", "lensLabel.text", "Objectif :")) +
      '<select data-photo-lens></select></label>' +
      '<label class="photo-check"><input data-photo-ceiling type="checkbox"> ' +
      escapeHtml(text(this.preferences, "PhotoPanel", "ceilingLightEnabledCheckBox.text", "Ajouter des plafonniers")) +
      "</label></div></div>" +
      '<div class="photo-dialog-buttons">' +
      '<button type="button" data-photo-create></button>' +
      '<button type="button" data-photo-save disabled></button>' +
      '<button type="button" data-photo-close></button></div>';
    dialog.querySelector("#photo-dialog-title").textContent = title;
    dialog.querySelector("[data-photo-create]").textContent = text(this.preferences, "PhotoPanel", "START_PHOTO_CREATION.Name", "Créer");
    dialog.querySelector("[data-photo-save]").textContent = text(this.preferences, "PhotoPanel", "SAVE_PHOTO.Name", "Enregistrer...");
    dialog.querySelectorAll("[data-photo-close]")[1].textContent = text(this.preferences, "PhotoPanel", "CLOSE.Name", "Fermer");
    this.fillRatios(dialog.querySelector("[data-photo-ratio]"));
    this.fillLenses(dialog.querySelector("[data-photo-lens]"));
    document.body.appendChild(dialog);
    this.bind(dialog);
    return dialog;
  }

  fillRatios(select) {
    const options = [
      [ASPECT.VIEW_3D_RATIO, "view3DRatio", "Vue 3D"],
      [ASPECT.RATIO_4_3, "4_3Ratio", "4/3"],
      [ASPECT.RATIO_3_2, "3_2Ratio", "3/2"],
      [ASPECT.RATIO_16_9, "16_9Ratio", "16/9"],
      [ASPECT.RATIO_2_1, "2_1Ratio", "2/1"],
      [ASPECT.RATIO_24_10, "2.40_1Ratio", "2,40/1"],
      [ASPECT.SQUARE_RATIO, "squareRatio", "Carré"],
      [ASPECT.FREE_RATIO, "view3DRatio", "Libre"],
    ];
    for (let i = 0; i < options.length; i++) {
      const option = document.createElement("option");
      option.value = String(options[i][0]);
      option.textContent = i === options.length - 1
        ? "Libre"
        : text(this.preferences, "PhotoSizeAndQualityPanel", "aspectRatioComboBox." + options[i][1] + ".text", options[i][2]);
      select.appendChild(option);
    }
  }

  fillLenses(select) {
    const lenses = [
      [Camera.Lens.PINHOLE, "pinholeLens", "Défaut"],
      [Camera.Lens.NORMAL, "normalLens", "Profondeur de champ"],
      [Camera.Lens.FISHEYE, "fisheyeLens", "Fisheye"],
      [Camera.Lens.SPHERICAL, "sphericalLens", "Sphérique"],
    ];
    for (let i = 0; i < lenses.length; i++) {
      const option = document.createElement("option");
      option.value = String(lenses[i][0]);
      option.textContent = text(this.preferences, "PhotoPanel", "lensComboBox." + lenses[i][1] + ".text", lenses[i][2]);
      select.appendChild(option);
    }
  }

  bind(dialog) {
    const panel = this;
    dialog.addEventListener("cancel", (ev) => {
      ev.preventDefault();
      panel.close();
    });
    dialog.querySelectorAll("[data-photo-close]").forEach((button) => {
      button.addEventListener("click", () => panel.close());
    });
    dialog.querySelector("[data-photo-create]").addEventListener("click", () => {
      if (panel.rendering) {
        panel.cancelled = true;
      } else {
        panel.startCreation();
      }
    });
    dialog.querySelector("[data-photo-save]").addEventListener("click", () => panel.savePhoto());
    dialog.querySelector("[data-photo-width]").addEventListener("change", () => {
      panel.controller.setWidth(readSize(dialog.querySelector("[data-photo-width]").value, panel.controller.getWidth()));
    });
    dialog.querySelector("[data-photo-height]").addEventListener("change", () => {
      panel.controller.setHeight(readSize(dialog.querySelector("[data-photo-height]").value, panel.controller.getHeight()));
    });
    dialog.querySelector("[data-photo-ratio]").addEventListener("change", (ev) => {
      panel.controller.setAspectRatio(Number(ev.target.value));
      panel.syncFromController();
    });
    dialog.querySelector("[data-photo-quality]").addEventListener("input", (ev) => {
      panel.controller.setQuality(Number(ev.target.value));
      panel.syncFromController();
    });
    dialog.querySelector("[data-photo-date]").addEventListener("change", () => panel.applyDateTime());
    dialog.querySelector("[data-photo-time]").addEventListener("change", () => panel.applyDateTime());
    dialog.querySelector("[data-photo-lens]").addEventListener("change", (ev) => {
      panel.controller.setLens(Number(ev.target.value));
    });
    dialog.querySelector("[data-photo-ceiling]").addEventListener("change", (ev) => {
      panel.controller.setCeilingLightColor(ev.target.checked ? 0xd0d0d0 : 0);
    });
  }

  syncFromController() {
    const dialog = this.dialog;
    dialog.querySelector("[data-photo-width]").value = String(this.controller.getWidth() || 400);
    dialog.querySelector("[data-photo-height]").value = String(this.controller.getHeight() || 300);
    dialog.querySelector("[data-photo-ratio]").value = String(this.controller.getAspectRatio());
    const quality = this.controller.getQuality() || 0;
    dialog.querySelector("[data-photo-quality]").value = String(quality);
    const helpKey = "quality" + quality + "DescriptionLabel.text";
    dialog.querySelector("[data-photo-quality-help]").textContent = stripHtml(
      text(this.preferences, "PhotoSizeAndQualityPanel", helpKey, ""),
    );
    dialog.querySelector("[data-photo-advanced]").hidden = quality < 2;
    const date = photoClockDate(this.controller.getTime() || utcMidday());
    dialog.querySelector("[data-photo-date]").value = toDateInput(date);
    dialog.querySelector("[data-photo-time]").value = toTimeInput(date);
    const lens = this.controller.getLens();
    dialog.querySelector("[data-photo-lens]").value = String(lens == null ? Camera.Lens.PINHOLE : lens);
    dialog.querySelector("[data-photo-ceiling]").checked = this.controller.getCeilingLightColor() > 0;
  }

  applyDateTime() {
    const dateValue = this.dialog.querySelector("[data-photo-date]").value;
    const timeValue = this.dialog.querySelector("[data-photo-time]").value || "12:00";
    if (!dateValue) {
      return;
    }
    const dateParts = dateValue.split("-").map(Number);
    const timeParts = timeValue.split(":").map(Number);
    if (dateParts.length === 3 && timeParts.length >= 2 && dateParts.every((part) => Number.isFinite(part))) {
      this.controller.setTime(photoClockToStoredTime(
        dateParts[0],
        dateParts[1],
        dateParts[2],
        timeParts[0],
        timeParts[1],
        timeParts[2] || 0,
      ));
    }
  }

  async startCreation() {
    this.cancelled = false;
    this.rendering = true;
    this.photoDataUrl = null;
    const createButton = this.dialog.querySelector("[data-photo-create]");
    const saveButton = this.dialog.querySelector("[data-photo-save]");
    const wait = this.dialog.querySelector("[data-photo-wait]");
    const image = this.dialog.querySelector("[data-photo-image]");
    createButton.textContent = text(this.preferences, "PhotoPanel", "STOP_PHOTO_CREATION.Name", "Arrêter");
    saveButton.disabled = true;
    image.hidden = true;
    wait.hidden = false;
    wait.textContent = "Calcul de la photo…";
    try {
      const dataUrl = await renderPhoto({
        home: this.home,
        preferences: this.preferences,
        width: this.controller.getWidth(),
        height: this.controller.getHeight() || 300,
        quality: this.controller.getQuality(),
        ceilingLights: this.controller.getCeilingLightColor() > 0,
        isCancelled: () => this.cancelled,
        onProgress: (ratio) => {
          wait.textContent = "Calcul de la photo… " + Math.round(ratio * 100) + " %";
        },
      });
      if (dataUrl && !this.cancelled) {
        this.photoDataUrl = dataUrl;
        image.src = dataUrl;
        image.hidden = false;
        saveButton.disabled = false;
      }
    } catch (ex) {
      wait.textContent = "Impossible de créer la photo.";
      wait.hidden = false;
      console.error(ex);
    } finally {
      this.rendering = false;
      createButton.textContent = text(this.preferences, "PhotoPanel", "START_PHOTO_CREATION.Name", "Créer");
      if (this.photoDataUrl) {
        wait.hidden = true;
      }
    }
  }

  savePhoto() {
    if (!this.photoDataUrl) {
      return;
    }
    const link = document.createElement("a");
    const base = this.home.getName() ? String(this.home.getName()).replace(/\.[^.]+$/, "") : "photo";
    link.href = this.photoDataUrl;
    link.download = base + ".png";
    link.click();
  }
}

function text(preferences, family, key, fallback) {
  try {
    const value = preferences.getLocalizedString(family, key);
    if (value) {
      return value;
    }
  } catch (ex) {
    // Missing localization falls back to the French label.
  }
  return fallback;
}

function labelInput(label, name) {
  return "<label>" + escapeHtml(label) + '<input data-' + name + ' type="number" min="16" max="2048" step="1"></label>';
}

function readSize(value, fallback) {
  const size = Math.round(Number(value));
  if (!Number.isFinite(size)) {
    return fallback || 400;
  }
  return Math.max(16, Math.min(size, 2048));
}

function stripHtml(value) {
  return String(value || "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "");
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;");
}

function toDateInput(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return date.getFullYear() + "-" + month + "-" + day;
}

function toTimeInput(date) {
  return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
}
