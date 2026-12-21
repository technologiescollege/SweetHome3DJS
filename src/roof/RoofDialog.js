/*
 * Generate roof dialog ported from GenerateRoof 5.3.1.
 */
import { JSDialog } from "../toolkit.js";
import { addGeneratedRoofToHome } from "./RoofAdd.js";
import { roofSurface } from "./RoofMesh.js";
import {
  DEFAULT_THICKNESS,
  allEdges,
  cloneRoofParm,
  createRoofParm,
  reindexParm,
  unserializeRoofParm,
  ROOF_MODEL,
  ROOF_POSITION_X,
  ROOF_POSITION_Y,
  ROOF_THICKNESS,
  ROOF_THICKNESS_DIR,
} from "./RoofParm.js";
import {
  ROOF_EXAMPLES,
  baseRoofLevel,
  getSelectedRoof,
  getSelectedRooms,
  houseRoofPolygons,
  prepareRoomPolygons,
  roofElevationForLevel,
  roomRecords,
} from "./RoofPrepare.js";
import { mountRoofPreview } from "./RoofPreview.js";
import { collectRoofWindows } from "./RoofWindow.js";

function showMessage(homePane, message) {
  if (typeof homePane.showMessage === "function") {
    homePane.showMessage(message);
  } else {
    window.alert(message);
  }
}

function num(el, fallback) {
  const v = parseFloat(el && el.value);
  return Number.isFinite(v) ? v : fallback;
}

function initialSession(homePane) {
  const home = homePane.home;
  const roof = getSelectedRoof(home);
  if (roof) {
    const angle = typeof roof.getAngle === "function" ? roof.getAngle() : 0;
    const center = { x: roof.getX(), y: roof.getY() };
    const storedX = parseFloat(roof.getProperty(ROOF_POSITION_X));
    const storedY = parseFloat(roof.getProperty(ROOF_POSITION_Y));
    const offsetX = Number.isFinite(storedX) ? center.x - storedX : 0;
    const offsetY = Number.isFinite(storedY) ? center.y - storedY : 0;
    const parm = unserializeRoofParm(roof.getProperty(ROOF_MODEL), offsetX, offsetY, center, angle);
    const level = typeof roof.getLevel === "function" ? roof.getLevel() : null;
    const levelElevation = level && level.getElevation ? level.getElevation() : 0;
    return {
      parm: parm,
      name: roof.getName ? roof.getName() : "Toit",
      oldRoof: roof,
      examples: false,
      elevation: levelElevation + (roof.getElevation ? roof.getElevation() : 0),
      thickness: parseFloat(roof.getProperty(ROOF_THICKNESS)) || DEFAULT_THICKNESS,
      border: roof.getProperty(ROOF_THICKNESS_DIR) || "vertical",
      author: roof.getCreator ? roof.getCreator() || "" : "",
      windows: collectRoofWindows(home),
      levelElevation: levelElevation,
    };
  }
  const rooms = getSelectedRooms(home);
  if (rooms.length) {
    const polygons = prepareRoomPolygons(roomRecords(rooms));
    if (!polygons.length) {
      throw new Error("Pièces invalides");
    }
    const level = rooms[0].getLevel ? rooms[0].getLevel() : null;
    return {
      parm: createRoofParm(polygons),
      name: "Toit",
      oldRoof: null,
      examples: false,
      elevation: roofElevationForLevel(home, level),
      thickness: DEFAULT_THICKNESS,
      border: "vertical",
      author: "",
      levelElevation: level && level.getElevation ? level.getElevation() : 0,
    };
  }
  const polygons = houseRoofPolygons(home);
  if (polygons.length) {
    const level = baseRoofLevel(home);
    return {
      parm: createRoofParm(polygons),
      name: "Toit",
      oldRoof: null,
      examples: false,
      elevation: roofElevationForLevel(home, level),
      thickness: DEFAULT_THICKNESS,
      border: "vertical",
      author: "",
      levelElevation: level && level.getElevation ? level.getElevation() : 0,
    };
  }
  return {
    parm: createRoofParm(ROOF_EXAMPLES[0].polygons),
    name: "Toit simple",
    oldRoof: null,
    examples: true,
    elevation: roofElevationForLevel(home, baseRoofLevel(home)),
    thickness: DEFAULT_THICKNESS,
    border: "vertical",
    author: "",
  };
}

/**
 * Open the roof generator. With no selection, built-in samples are offered.
 * @param {*} homePane
 */
export function openRoofGeneratorDialog(homePane) {
  let session;
  try {
    session = initialSession(homePane);
  } catch (err) {
    showMessage(homePane, err.message || "Impossible d'ouvrir le générateur de toit");
    return null;
  }

  const undoStack = [];
  const redoStack = [];
  let selected = [];
  let preview = null;

  const exampleOptions = ROOF_EXAMPLES.map(
    (item) => "<option value='" + item.id + "'>" + item.name + "</option>"
  ).join("");

  const html =
    '<div class="roof-generator-dialog">' +
    '<div class="roof-generator-toolbar">' +
    (session.examples
      ? "<label>Exemple <select id='roof-example'>" + exampleOptions + "</select></label>"
      : "") +
    '<button type="button" id="roof-undo">Annuler</button>' +
    '<button type="button" id="roof-redo">Rétablir</button>' +
    '<button type="button" id="roof-reset">Réinitialiser</button>' +
    "</div>" +
    '<canvas id="roof-preview" class="roof-preview" tabindex="0" role="img" aria-label="Aperçu du toit"></canvas>' +
    '<div class="roof-generator-views">' +
    '<button type="button" data-view="top">Haut</button>' +
    '<button type="button" data-view="front">Avant</button>' +
    '<button type="button" data-view="left">Gauche</button>' +
    '<label><input type="checkbox" id="roof-parallel"/> Parallèle</label>' +
    '<span id="roof-area"></span>' +
    "</div>" +
    '<div class="roof-generator-body">' +
    '<label>Faces<select id="roof-faces" multiple size="6"></select></label>' +
    '<div class="roof-generator-fields">' +
    "<label>Pente (°) <input id='roof-slope' type='number' min='1' max='179' step='0.1' value='40'/></label>" +
    "<label>Fin (°) <input id='roof-fine' type='number' min='-0.9' max='0.9' step='0.1' value='0'/></label>" +
    "<label><input id='roof-visible' type='checkbox' checked/> Face visible</label>" +
    "<label>Épaisseur (cm) <input id='roof-thick' type='number' min='2.5' max='30.5' step='0.1' value='" +
    session.thickness +
    "'/></label>" +
    "<label>Élévation (cm) <input id='roof-elevation' type='number' step='1' value='" +
    Math.round(session.elevation) +
    "'/></label>" +
    "<label>Bordure <select id='roof-border'><option value='vertical'>Verticale</option><option value='orthogonal'>Orthogonale</option></select></label>" +
    "<label><input id='roof-reverse' type='checkbox'/> Inverser les faces</label>" +
    "<label>Nom <input id='roof-name' type='text' value='" +
    session.name +
    "'/></label>" +
    "<label>Auteur <input id='roof-author' type='text' value='" +
    session.author +
    "'/></label>" +
    "<label>X <input id='roof-x' type='number' step='1'/></label>" +
    "<label>Y <input id='roof-y' type='number' step='1'/></label>" +
    "<label>Z <input id='roof-z' type='number' step='1'/></label>" +
    "<label>Pas <input id='roof-step' type='number' step='1' value='10'/></label>" +
    '<div class="roof-generator-actions">' +
    '<button type="button" id="roof-apply-point">Appliquer X Y Z</button>' +
    '<button type="button" id="roof-split">Couper l’arête</button>' +
    '<button type="button" id="roof-delete-edge">Supprimer l’arête</button>' +
    "</div></div></div>" +
    '<p id="roof-error" class="roof-generator-error" hidden></p>' +
    "</div>";

  const dialog = new JSDialog(homePane.preferences, "Générer le toit", html, {
    applier: () => {},
    disposer: () => {
      if (preview) preview.dispose();
    },
  });

  const facesEl = dialog.findElement("#roof-faces");
  const borderEl = dialog.findElement("#roof-border");
  if (borderEl) borderEl.value = session.border;

  function currentOptions() {
    return {
      parm: session.parm,
      thickness: num(dialog.findElement("#roof-thick"), session.thickness),
      border: (dialog.findElement("#roof-border") || {}).value || "vertical",
      reverseFaces: !!(dialog.findElement("#roof-reverse") && dialog.findElement("#roof-reverse").checked),
      windows: session.windows || [],
      selectedIndexes: selected.slice(),
      selectedEdges: selected.map((index) => allEdges(session.parm)[index]).filter(Boolean),
    };
  }

  function pushUndo() {
    undoStack.push(cloneRoofParm(session.parm));
    redoStack.length = 0;
  }

  function refresh() {
    const edges = allEdges(session.parm);
    facesEl.innerHTML = "";
    edges.forEach((edge, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent =
        edge.name + " : " + edge.slope.toFixed(1) + "°" + (edge.visible === false ? " (masquée)" : "");
      option.selected = selected.indexOf(index) >= 0;
      facesEl.appendChild(option);
    });
    if (selected.length === 1) {
      const edge = edges[selected[0]];
      dialog.findElement("#roof-slope").value = String(edge.slope);
      dialog.findElement("#roof-visible").checked = edge.visible !== false;
      dialog.findElement("#roof-x").value = String(Math.round(edge.start.x));
      dialog.findElement("#roof-y").value = String(Math.round(edge.start.y));
      dialog.findElement("#roof-z").value = String(Math.round(edge.start.z));
    }
    try {
      const surface = roofSurface(session.parm);
      dialog.findElement("#roof-area").textContent = "Surface : " + (surface.area / 10000).toFixed(2) + " m²";
    } catch (_) {
      dialog.findElement("#roof-area").textContent = "Surface : —";
    }
    if (preview) preview.redraw();
  }

  preview = mountRoofPreview(dialog.findElement("#roof-preview"), currentOptions, {
    onPick: function (indexes, ev) {
      if (!indexes || !indexes.length) {
        if (!ev.ctrlKey && !ev.shiftKey) {
          selected = [];
          refresh();
        }
        return;
      }
      if (ev.ctrlKey || ev.shiftKey) {
        indexes.forEach((index) => {
          const at = selected.indexOf(index);
          if (at >= 0) {
            selected.splice(at, 1);
          } else {
            selected.push(index);
          }
        });
      } else {
        selected = indexes.slice();
      }
      refresh();
    },
  });
  refresh();

  facesEl.addEventListener("change", () => {
    selected = Array.from(facesEl.selectedOptions).map((option) => parseInt(option.value, 10));
    refresh();
  });

  function applySlope() {
    if (!selected.length) return;
    pushUndo();
    const slope = Math.max(1, Math.min(179, num(dialog.findElement("#roof-slope"), 40) + num(dialog.findElement("#roof-fine"), 0)));
    const edges = allEdges(session.parm);
    selected.forEach((index) => {
      if (edges[index]) edges[index].slope = slope;
    });
    refresh();
  }
  dialog.findElement("#roof-slope").addEventListener("change", applySlope);
  dialog.findElement("#roof-fine").addEventListener("change", applySlope);
  dialog.findElement("#roof-visible").addEventListener("change", () => {
    if (!selected.length) return;
    pushUndo();
    const edges = allEdges(session.parm);
    const visible = dialog.findElement("#roof-visible").checked;
    selected.forEach((index) => {
      if (edges[index]) edges[index].visible = visible;
    });
    refresh();
  });

  dialog.findElement("#roof-apply-point").addEventListener("click", () => {
    if (selected.length !== 1) return;
    pushUndo();
    const edge = allEdges(session.parm)[selected[0]];
    const step = num(dialog.findElement("#roof-step"), 10);
    edge.start.x = num(dialog.findElement("#roof-x"), edge.start.x);
    edge.start.y = num(dialog.findElement("#roof-y"), edge.start.y);
    edge.start.z = num(dialog.findElement("#roof-z"), edge.start.z);
    const loop = session.parm.loops[edge.loop];
    const prev = loop[(loop.indexOf(edge) + loop.length - 1) % loop.length];
    prev.end = edge.start;
    void step;
    refresh();
  });

  dialog.findElement("#roof-split").addEventListener("click", () => {
    if (selected.length !== 1) return;
    const edge = allEdges(session.parm)[selected[0]];
    pushUndo();
    const mid = {
      x: (edge.start.x + edge.end.x) / 2,
      y: (edge.start.y + edge.end.y) / 2,
      z: (edge.start.z + edge.end.z) / 2,
    };
    const loop = session.parm.loops[edge.loop];
    const at = loop.indexOf(edge);
    const second = {
      ...edge,
      start: mid,
      end: { ...edge.end },
    };
    edge.end = mid;
    loop.splice(at + 1, 0, second);
    reindexParm(session.parm);
    refresh();
  });

  dialog.findElement("#roof-delete-edge").addEventListener("click", () => {
    if (selected.length !== 1) return;
    const edge = allEdges(session.parm)[selected[0]];
    const loop = session.parm.loops[edge.loop];
    if (loop.length <= 3) {
      showMessage(homePane, "Il faut au moins 3 arêtes.");
      return;
    }
    pushUndo();
    const at = loop.indexOf(edge);
    const next = loop[(at + 1) % loop.length];
    next.start = edge.start;
    loop.splice(at, 1);
    reindexParm(session.parm);
    selected = [];
    refresh();
  });

  dialog.findElement("#roof-undo").addEventListener("click", () => {
    if (!undoStack.length) return;
    redoStack.push(cloneRoofParm(session.parm));
    session.parm = undoStack.pop();
    refresh();
  });
  dialog.findElement("#roof-redo").addEventListener("click", () => {
    if (!redoStack.length) return;
    undoStack.push(cloneRoofParm(session.parm));
    session.parm = redoStack.pop();
    refresh();
  });
  const initialParm = cloneRoofParm(session.parm);
  dialog.findElement("#roof-reset").addEventListener("click", () => {
    pushUndo();
    session.parm = cloneRoofParm(initialParm);
    selected = [];
    refresh();
  });

  const exampleEl = dialog.findElement("#roof-example");
  if (exampleEl) {
    exampleEl.addEventListener("change", () => {
      const sample = ROOF_EXAMPLES.find((item) => item.id === exampleEl.value) || ROOF_EXAMPLES[0];
      pushUndo();
      session.parm = createRoofParm(sample.polygons);
      session.name = sample.name;
      dialog.findElement("#roof-name").value = sample.name;
      selected = [];
      refresh();
    });
  }

  dialog.findElement("#roof-thick").addEventListener("change", () => preview.redraw());
  dialog.findElement("#roof-border").addEventListener("change", () => preview.redraw());
  dialog.findElement("#roof-reverse").addEventListener("change", () => preview.redraw());
  dialog.findElement("#roof-parallel").addEventListener("change", (ev) => preview.setParallel(ev.target.checked));
  dialog.findElement(".roof-generator-views").addEventListener("click", (ev) => {
    const view = ev.target && ev.target.getAttribute && ev.target.getAttribute("data-view");
    if (view === "top") preview.setView(0, 1.2);
    if (view === "front") preview.setView(0, 0.15);
    if (view === "left") preview.setView(Math.PI / 2, 0.15);
  });

  const okButton = dialog.findElement(".dialog-ok-button");
  if (okButton) {
    const fresh = okButton.cloneNode(true);
    okButton.parentNode.replaceChild(fresh, okButton);
    fresh.addEventListener("click", async () => {
      const errEl = dialog.findElement("#roof-error");
      errEl.hidden = true;
      fresh.disabled = true;
      try {
        await addGeneratedRoofToHome(homePane, {
          parm: session.parm,
          oldRoof: session.oldRoof,
          name: dialog.findElement("#roof-name").value || session.name,
          author: dialog.findElement("#roof-author").value,
          thickness: num(dialog.findElement("#roof-thick"), DEFAULT_THICKNESS),
          border: dialog.findElement("#roof-border").value,
          elevation: num(dialog.findElement("#roof-elevation"), session.elevation),
          levelElevation: session.levelElevation || 0,
          reverseFaces: dialog.findElement("#roof-reverse").checked,
          windows: session.windows || [],
        });
        dialog.close();
      } catch (err) {
        errEl.hidden = false;
        errEl.textContent = err.message || "Impossible de générer le toit";
        fresh.disabled = false;
      }
    });
  }

  dialog.displayView();
  return dialog;
}
