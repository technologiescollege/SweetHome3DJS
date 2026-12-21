/*
 * PhotoFeature.js
 *
 * Copyright 2026 ASTUCE (Sébastien Canet) / SweetHome3DJS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { HomeController, PhotoController } from "../SweetHome3D";

/**
 * Wires Sweet Home 3D Create photo onto the generated home controller.
 */
export function installPhotoFeature() {
  HomeController.prototype.createPhoto = function () {
    const view3D = this.getHomeController3D().getView();
    if (view3D == null) {
      return;
    }
    const photoController = new PhotoController(
      this.home,
      this.preferences,
      view3D,
      this.viewFactory,
      this.contentManager,
    );
    photoController.displayView(this.getView());
  };
}
