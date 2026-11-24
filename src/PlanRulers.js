/*
 * PlanRulers.js — desktop-style plan rulers for Sweet Home 3D JS.
 *
 * Sweet Home 3D, Copyright (c) 2024 Space Mushrooms <info@sweethome3d.com>
 * electroBlockly / ASTUCE adaptations Copyright (C) 2026 ASTUCE (Sébastien Canet)
 *
 * This program is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation; either version 2 of the License, or
 * (at your option) any later version.
 */

/** Default ruler thickness in CSS pixels. */
export const PLAN_RULER_SIZE_PX = 22;

/**
 * Horizontal / vertical plan rulers with model origin ticks and mouse readout.
 * Mirrors Swing `PlanComponent.PlanRulerComponent` behaviour for the HTML plan.
 */
export class PlanRulers {
  /**
   * @param {import('./PlanComponent').PlanComponent} plan
   */
  constructor(plan) {
    this.plan = plan;
    this.visible = true;
    this.mousePlanX = null;
    this.mousePlanY = null;
    this._disposed = false;

    this.frame = document.createElement("div");
    this.frame.className = "plan-rulers-frame";
    this.frame.dataset.rulers = "1";

    this.corner = document.createElement("div");
    this.corner.className = "plan-rulers-corner";
    this.corner.title = "Origin (0, 0) — mouse coordinates";

    this.hCanvas = document.createElement("canvas");
    this.hCanvas.className = "plan-rulers-h";
    this.hCanvas.setAttribute("aria-hidden", "true");

    this.vCanvas = document.createElement("canvas");
    this.vCanvas.className = "plan-rulers-v";
    this.vCanvas.setAttribute("aria-hidden", "true");

    this.planHost = document.createElement("div");
    this.planHost.className = "plan-rulers-host";

    this.frame.appendChild(this.corner);
    this.frame.appendChild(this.hCanvas);
    this.frame.appendChild(this.vCanvas);
    this.frame.appendChild(this.planHost);

    this._ensureStyle();
    this._bindPlanEvents();
  }

  /**
   * Insert rulers chrome around the existing scroll pane + canvas.
   */
  install() {
    const plan = this.plan;
    const container = plan.container;
    if (!plan.scrollPane || !plan.canvas) {
      return;
    }
    if (this.frame.parentNode === container) {
      return;
    }
    /* Keep #level-selector (and peers) on the container; only wrap plan surfaces. */
    if (plan.scrollPane.parentNode === container) {
      this.planHost.appendChild(plan.scrollPane);
    }
    if (plan.canvas.parentNode === container) {
      this.planHost.appendChild(plan.canvas);
    }
    container.appendChild(this.frame);
    plan.scrollPane.style.left = "0px";
    plan.scrollPane.style.top = "0px";
    plan.scrollPane.style.right = "0px";
    plan.scrollPane.style.bottom = "0px";
    plan.scrollPane.style.width = "auto";
    plan.scrollPane.style.height = "auto";
    plan.canvas.style.left = "0px";
    plan.canvas.style.top = "0px";
    this.setVisible(plan.preferences?.isRulersVisible?.() !== false);
    this.repaint();
  }

  /**
   * @returns {{ getHTMLElement: () => HTMLElement }}
   */
  getHorizontalRuler() {
    return { getHTMLElement: () => this.hCanvas };
  }

  /**
   * @returns {{ getHTMLElement: () => HTMLElement }}
   */
  getVerticalRuler() {
    return { getHTMLElement: () => this.vCanvas };
  }

  /**
   * @param {boolean} visible
   */
  setVisible(visible) {
    this.visible = !!visible;
    this.frame.dataset.rulers = this.visible ? "1" : "0";
    this.frame.style.setProperty(
      "--plan-ruler-size",
      this.visible ? `${PLAN_RULER_SIZE_PX}px` : "0px",
    );
    this.repaint();
  }

  /**
   * Redraw both rulers and corner readout.
   */
  repaint() {
    if (this._disposed || !this.plan.scrollPane) {
      return;
    }
    if (!this.visible) {
      this.corner.textContent = "";
      return;
    }
    this._paintHorizontal();
    this._paintVertical();
    this._paintCorner();
  }

  dispose() {
    this._disposed = true;
    this._unbindPlanEvents();
    const container = this.plan.container;
    if (this.frame.parentNode === container) {
      while (this.planHost.firstChild) {
        container.appendChild(this.planHost.firstChild);
      }
      this.frame.remove();
    }
  }

  /** @private */
  _ensureStyle() {
    if (document.getElementById("plan-rulers-style")) {
      return;
    }
    const style = document.createElement("style");
    style.id = "plan-rulers-style";
    style.textContent = `
.plan-rulers-frame {
  position: absolute;
  inset: 0;
  display: grid;
  grid-template-columns: var(--plan-ruler-size, ${PLAN_RULER_SIZE_PX}px) minmax(0, 1fr);
  grid-template-rows: var(--plan-ruler-size, ${PLAN_RULER_SIZE_PX}px) minmax(0, 1fr);
  box-sizing: border-box;
  overflow: hidden;
}
.plan-rulers-corner {
  grid-column: 1;
  grid-row: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  font: 10px/1.1 system-ui, sans-serif;
  background: var(--sh3d-ruler-bg, #f0f0f0);
  color: var(--sh3d-ruler-fg, #333);
  border-right: 1px solid #bbb;
  border-bottom: 1px solid #bbb;
  user-select: none;
  overflow: hidden;
  white-space: pre;
  text-align: center;
  padding: 1px;
}
.plan-rulers-h {
  grid-column: 2;
  grid-row: 1;
  width: 100%;
  height: 100%;
  display: block;
  background: var(--sh3d-ruler-bg, #f0f0f0);
  border-bottom: 1px solid #bbb;
}
.plan-rulers-v {
  grid-column: 1;
  grid-row: 2;
  width: 100%;
  height: 100%;
  display: block;
  background: var(--sh3d-ruler-bg, #f0f0f0);
  border-right: 1px solid #bbb;
}
.plan-rulers-host {
  grid-column: 2;
  grid-row: 2;
  position: relative;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
html[data-theme="dark"] .plan-rulers-corner,
html[data-theme="dark"] .plan-rulers-h,
html[data-theme="dark"] .plan-rulers-v,
html[data-shell-theme="dark"] .plan-rulers-corner,
html[data-shell-theme="dark"] .plan-rulers-h,
html[data-shell-theme="dark"] .plan-rulers-v {
  background: #2a2a2a;
  color: #ddd;
  border-color: #555;
}
`;
    document.head.appendChild(style);
  }

  /** @private */
  _bindPlanEvents() {
    const plan = this.plan;
    this._onScroll = () => this.repaint();
    this._onPointer = (ev) => {
      const rect = plan.canvas.getBoundingClientRect();
      this.mousePlanX = ev.clientX - rect.left;
      this.mousePlanY = ev.clientY - rect.top;
      this.repaint();
    };
    this._onPointerLeave = () => {
      this.mousePlanX = null;
      this.mousePlanY = null;
      this.repaint();
    };
    plan.scrollPane?.addEventListener("scroll", this._onScroll);
    plan.canvas?.addEventListener("pointermove", this._onPointer);
    plan.canvas?.addEventListener("pointerleave", this._onPointerLeave);

    this._prefListener = (ev) => {
      const name = ev?.getPropertyName?.() || ev?.propertyName || "";
      if (name === "RULERS_VISIBLE") {
        this.setVisible(plan.preferences.isRulersVisible());
      } else if (name === "UNIT" || name === "LANGUAGE") {
        this.repaint();
      }
    };
    try {
      plan.preferences.addPropertyChangeListener("RULERS_VISIBLE", this._prefListener);
      plan.preferences.addPropertyChangeListener("UNIT", this._prefListener);
      plan.preferences.addPropertyChangeListener("LANGUAGE", this._prefListener);
    } catch {
      /* preferences may be a plain object in tests */
    }
  }

  /** @private */
  _unbindPlanEvents() {
    const plan = this.plan;
    plan.scrollPane?.removeEventListener("scroll", this._onScroll);
    plan.canvas?.removeEventListener("pointermove", this._onPointer);
    plan.canvas?.removeEventListener("pointerleave", this._onPointerLeave);
    try {
      plan.preferences.removePropertyChangeListener("RULERS_VISIBLE", this._prefListener);
      plan.preferences.removePropertyChangeListener("UNIT", this._prefListener);
      plan.preferences.removePropertyChangeListener("LANGUAGE", this._prefListener);
    } catch {
      /* ignore */
    }
  }

  /** @private */
  _resizeCanvas(canvas, cssW, cssH) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(cssW));
    const h = Math.max(1, Math.floor(cssH));
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  /** @private */
  _formatTick(valueCm) {
    let value = valueCm;
    if (Math.abs(value) < 1e-5) {
      value = 0;
    }
    const unit = this.plan.preferences.getLengthUnit();
    if (unit.isMetric()) {
      const meters = value / 100;
      const text = String(Math.round(meters * 1000) / 1000);
      return value === 0 ? `${text}${unit.getName?.() || "m"}` : text;
    }
    /* Imperial: feet from centimeters (same as desktop). */
    const feet = value / (2.54 * 12);
    return `${Math.round(feet)}'`;
  }

  /** @private */
  _paintHorizontal() {
    const plan = this.plan;
    const host = this.planHost;
    const { ctx, w, h } = this._resizeCanvas(
      this.hCanvas,
      host.clientWidth || plan.scrollPane.clientWidth,
      PLAN_RULER_SIZE_PX,
    );
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = getComputedStyle(this.hCanvas).backgroundColor || "#f0f0f0";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = getComputedStyle(this.corner).color || "#333";
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = 1;
    ctx.font = "10px system-ui, sans-serif";
    ctx.textBaseline = "top";

    const scale = plan.getScale();
    const gridSize = plan.getGridSize(scale);
    const mainGridSize = plan.getMainGridSize(scale);
    const xMin = plan.convertXPixelToModel(-1);
    const xMax = plan.convertXPixelToModel(w + 1);

    ctx.beginPath();
    ctx.moveTo(0, h - 0.5);
    ctx.lineTo(w, h - 0.5);
    ctx.stroke();

    for (let x = Math.floor(xMin / gridSize) * gridSize; x < xMax; x += gridSize) {
      const px = plan.convertXModelToPixel(x);
      if (px < -2 || px > w + 2) continue;
      ctx.beginPath();
      ctx.moveTo(px + 0.5, h - 5);
      ctx.lineTo(px + 0.5, h);
      ctx.stroke();
    }

    ctx.lineWidth = 1.5;
    for (
      let x = (Math.floor(xMin / mainGridSize) - 1) * mainGridSize;
      x < xMax;
      x += mainGridSize
    ) {
      const px = plan.convertXModelToPixel(x);
      if (px < -20 || px > w + 20) continue;
      ctx.beginPath();
      ctx.moveTo(px + 0.5, 0);
      ctx.lineTo(px + 0.5, h);
      ctx.stroke();
      ctx.fillText(this._formatTick(x), px + 3, 2);
    }

    if (this.mousePlanX != null) {
      const mx = plan.convertXPixelToModel(this.mousePlanX);
      const px = plan.convertXModelToPixel(mx);
      ctx.strokeStyle = "#c0392b";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px + 0.5, 0);
      ctx.lineTo(px + 0.5, h);
      ctx.stroke();
    }
  }

  /** @private */
  _paintVertical() {
    const plan = this.plan;
    const host = this.planHost;
    const { ctx, w, h } = this._resizeCanvas(
      this.vCanvas,
      PLAN_RULER_SIZE_PX,
      host.clientHeight || plan.scrollPane.clientHeight,
    );
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = getComputedStyle(this.vCanvas).backgroundColor || "#f0f0f0";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = getComputedStyle(this.corner).color || "#333";
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = 1;
    ctx.font = "10px system-ui, sans-serif";

    const scale = plan.getScale();
    const gridSize = plan.getGridSize(scale);
    const mainGridSize = plan.getMainGridSize(scale);
    const yMin = plan.convertYPixelToModel(-1);
    const yMax = plan.convertYPixelToModel(h + 1);

    ctx.beginPath();
    ctx.moveTo(w - 0.5, 0);
    ctx.lineTo(w - 0.5, h);
    ctx.stroke();

    for (let y = Math.floor(yMin / gridSize) * gridSize; y < yMax; y += gridSize) {
      const py = plan.convertYModelToPixel(y);
      if (py < -2 || py > h + 2) continue;
      ctx.beginPath();
      ctx.moveTo(w - 5, py + 0.5);
      ctx.lineTo(w, py + 0.5);
      ctx.stroke();
    }

    ctx.lineWidth = 1.5;
    for (
      let y = (Math.floor(yMin / mainGridSize) - 1) * mainGridSize;
      y < yMax;
      y += mainGridSize
    ) {
      const py = plan.convertYModelToPixel(y);
      if (py < -20 || py > h + 20) continue;
      ctx.beginPath();
      ctx.moveTo(0, py + 0.5);
      ctx.lineTo(w, py + 0.5);
      ctx.stroke();
      const text = this._formatTick(y);
      ctx.save();
      ctx.translate(3, py - 3);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(text, 0, 0);
      ctx.restore();
    }

    if (this.mousePlanY != null) {
      const my = plan.convertYPixelToModel(this.mousePlanY);
      const py = plan.convertYModelToPixel(my);
      ctx.strokeStyle = "#c0392b";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, py + 0.5);
      ctx.lineTo(w, py + 0.5);
      ctx.stroke();
    }
  }

  /** @private */
  _paintCorner() {
    const plan = this.plan;
    if (this.mousePlanX == null || this.mousePlanY == null) {
      this.corner.textContent = "0";
      this.corner.title = "Model origin (0, 0)";
      return;
    }
    const x = plan.convertXPixelToModel(this.mousePlanX);
    const y = plan.convertYPixelToModel(this.mousePlanY);
    const fx = this._formatTick(x);
    const fy = this._formatTick(y);
    this.corner.textContent = `${fx}\n${fy}`;
    this.corner.title = `x = ${fx}  y = ${fy}  (model cm: ${x.toFixed(1)}, ${y.toFixed(1)})`;
  }
}
