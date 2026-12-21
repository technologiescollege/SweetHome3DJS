/*
 * Canvas preview of the roof being edited.
 */
import { buildRoofMesh } from "./RoofMesh.js";

export function mountRoofPreview(canvas, getState, callbacks) {
  const ctx = canvas.getContext("2d");
  const state = {
    yaw: 0.7,
    pitch: 0.55,
    zoom: 1,
    dragging: false,
    moved: false,
    lastX: 0,
    lastY: 0,
    startX: 0,
    startY: 0,
    parallel: false,
    drawn: [],
  };

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
  }

  function project(p, bounds, scale, cx, cy) {
    const x = p[0] - bounds.centerX;
    const y = p[1] - bounds.centerY;
    const z = p[2] - bounds.minZ;
    const cyaw = Math.cos(state.yaw);
    const syaw = Math.sin(state.yaw);
    const cp = Math.cos(state.pitch);
    const sp = Math.sin(state.pitch);
    const x1 = x * cyaw - y * syaw;
    const y1 = x * syaw + y * cyaw;
    const y2 = y1 * cp - z * sp;
    const z2 = y1 * sp + z * cp;
    const persp = state.parallel ? 1 : 1 / Math.max(0.2, 1 + z2 / 1800);
    return [cx + x1 * scale * persp, cy - y2 * scale * persp, z2];
  }

  function faceSelected(edgeIndexes, selectedIndexes) {
    if (!edgeIndexes || !selectedIndexes || !selectedIndexes.length) {
      return false;
    }
    for (let i = 0; i < edgeIndexes.length; i++) {
      if (selectedIndexes.indexOf(edgeIndexes[i]) >= 0) {
        return true;
      }
    }
    return false;
  }

  function fillFor(item) {
    if (item.selected) {
      return "#2f5fbf";
    }
    if (item.material === "inner") {
      return "#8d5a3a";
    }
    if (item.material === "border") {
      return "#a5683c";
    }
    return "#b54332";
  }

  function redraw() {
    resize();
    const w = canvas.width;
    const h = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#d7dde3";
    ctx.fillRect(0, 0, w, h);
    state.drawn = [];
    const data = getState();
    if (!data || !data.parm) {
      return;
    }
    let mesh;
    try {
      mesh = buildRoofMesh(data.parm, data);
    } catch (err) {
      ctx.fillStyle = "#8a1f1f";
      ctx.font = "14px sans-serif";
      ctx.fillText(err.message || "Toit vide", 12, 24);
      return;
    }
    const span = Math.max(mesh.bounds.width, mesh.bounds.depth, mesh.bounds.height, 1);
    const scale = ((Math.min(w, h) * 0.72) / span) * state.zoom;
    const drawn = [];
    for (let i = 0; i < mesh.faces.length; i++) {
      const face = mesh.faces[i];
      const pts = face.indices.map((index) => project(mesh.vertices[index], mesh.bounds, scale, w / 2, h / 2));
      const depth = (pts[0][2] + pts[1][2] + pts[2][2]) / 3;
      drawn.push({
        pts: pts,
        depth: depth,
        material: face.material,
        edgeIndexes: face.edgeIndexes || [],
        selected: faceSelected(face.edgeIndexes, data.selectedIndexes),
      });
    }
    drawn.sort((a, b) => a.depth - b.depth);
    state.drawn = drawn;
    for (let i = 0; i < drawn.length; i++) {
      const item = drawn[i];
      ctx.beginPath();
      ctx.moveTo(item.pts[0][0], item.pts[0][1]);
      ctx.lineTo(item.pts[1][0], item.pts[1][1]);
      ctx.lineTo(item.pts[2][0], item.pts[2][1]);
      ctx.closePath();
      ctx.fillStyle = fillFor(item);
      ctx.fill();
      ctx.strokeStyle = item.selected ? "rgba(20,40,90,0.55)" : "rgba(40,20,10,0.35)";
      ctx.stroke();
    }
    if (data.selectedEdges) {
      ctx.strokeStyle = "#d00000";
      ctx.lineWidth = 2;
      for (let i = 0; i < data.selectedEdges.length; i++) {
        const edge = data.selectedEdges[i];
        const a = project([edge.start.x, edge.start.y, edge.start.z], mesh.bounds, scale, w / 2, h / 2);
        const b = project([edge.end.x, edge.end.y, edge.end.z], mesh.bounds, scale, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
      }
      ctx.lineWidth = 1;
    }
  }

  function canvasPoint(ev) {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    return [(ev.clientX - rect.left) * dpr, (ev.clientY - rect.top) * dpr];
  }

  function pointInTri(p, pts) {
    const [x, y] = p;
    const s1 = (pts[1][0] - pts[0][0]) * (y - pts[0][1]) - (pts[1][1] - pts[0][1]) * (x - pts[0][0]);
    const s2 = (pts[2][0] - pts[1][0]) * (y - pts[1][1]) - (pts[2][1] - pts[1][1]) * (x - pts[1][0]);
    const s3 = (pts[0][0] - pts[2][0]) * (y - pts[2][1]) - (pts[0][1] - pts[2][1]) * (x - pts[2][0]);
    const hasNeg = s1 < -1e-6 || s2 < -1e-6 || s3 < -1e-6;
    const hasPos = s1 > 1e-6 || s2 > 1e-6 || s3 > 1e-6;
    return !(hasNeg && hasPos);
  }

  function pickFace(ev) {
    const point = canvasPoint(ev);
    // Last painted triangle is the visible one when the painter order overlaps.
    for (let i = state.drawn.length - 1; i >= 0; i--) {
      const item = state.drawn[i];
      if (item.edgeIndexes.length && pointInTri(point, item.pts)) {
        return item.edgeIndexes.slice();
      }
    }
    return null;
  }

  function onPointerDown(ev) {
    if (ev.button !== 0) {
      return;
    }
    state.dragging = true;
    state.moved = false;
    state.lastX = ev.clientX;
    state.lastY = ev.clientY;
    state.startX = ev.clientX;
    state.startY = ev.clientY;
    canvas.setPointerCapture(ev.pointerId);
  }
  function onPointerMove(ev) {
    if (!state.dragging) return;
    const dx = ev.clientX - state.startX;
    const dy = ev.clientY - state.startY;
    if (dx * dx + dy * dy > 16) {
      state.moved = true;
    }
    if (!state.moved) {
      return;
    }
    state.yaw += (ev.clientX - state.lastX) * 0.01;
    state.pitch = Math.max(-1.2, Math.min(1.2, state.pitch + (ev.clientY - state.lastY) * 0.01));
    state.lastX = ev.clientX;
    state.lastY = ev.clientY;
    redraw();
  }
  function onPointerUp(ev) {
    const wasClick = state.dragging && !state.moved;
    state.dragging = false;
    if (wasClick && callbacks && typeof callbacks.onPick === "function") {
      callbacks.onPick(pickFace(ev), ev);
    }
  }
  function onWheel(ev) {
    ev.preventDefault();
    state.zoom = Math.max(0.4, Math.min(6, state.zoom * Math.exp(-ev.deltaY * 0.0015)));
    redraw();
  }

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => redraw()) : null;
  if (observer) observer.observe(canvas);
  redraw();

  return {
    redraw: redraw,
    setView: function (yaw, pitch) {
      state.yaw = yaw;
      state.pitch = pitch;
      redraw();
    },
    setParallel: function (parallel) {
      state.parallel = !!parallel;
      redraw();
    },
    dispose: function () {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
      if (observer) observer.disconnect();
    },
  };
}
