/**
 * Pack staircase OBJ/MTL into a ZIP blob and add a HomePieceOfFurniture.
 */
import JSZip from "../JSZipShim.js";
import {
  CatalogPieceOfFurniture,
  HomePieceOfFurniture,
} from "../SweetHome3D";
import { BlobURLContent, URLContent } from "../URLContent.js";
import { saveHomeForRecovery } from "../RecoverySave.js";
import { generateStaircaseMesh, STAIRCASE_TYPES } from "./StaircaseMesh.js";

export { STAIRCASE_TYPES };

const GENERATED_STAIRCASE_ID = "SweetHome3DJS#generatedStaircase";

/**
 * @param {object} meshResult from generateStaircaseMesh
 * @returns {Promise<{ zipUrl: string, modelUrl: string, revoke: () => void }>}
 */
export async function packStaircaseZip(meshResult) {
  const zip = new JSZip();
  zip.file("staircase.obj", meshResult.objText);
  zip.file("staircase.mtl", meshResult.mtlText);
  const buffer = await zip.generateAsync({ type: "arraybuffer" });
  const blob = new Blob([buffer], { type: "application/zip" });
  // Same persistence rule as terrain: recovery only stores LocalURLContent.
  const zipContent = BlobURLContent.fromBlob(blob);
  const zipUrl = zipContent.getURL();
  const modelUrl = "jar:" + zipUrl + "!/staircase.obj";
  return {
    zipUrl,
    modelUrl,
    revoke: () => {
      /* Keep the blob URL alive while the home still references the model. */
    },
  };
}

/**
 * @param {*} homePane
 * @param {object} opts generateStaircaseMesh options + name?
 * @returns {Promise<*>} HomePieceOfFurniture
 */
export async function addGeneratedStaircaseToHome(homePane, opts) {
  const meshOpts = {
    ...opts,
    stairCount: Math.max(1, Math.floor(Number(opts && opts.stairCount) || 15)),
  };
  const mesh = generateStaircaseMesh(meshOpts);
  const packed = await packStaircaseZip(mesh);
  const modelContent = URLContent.fromURL(packed.modelUrl);
  // Tiny placeholder icon (1×1) — model still loads for 3D / plan.
  const iconDataUrl =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const iconContent = URLContent.fromURL(iconDataUrl);

  const name =
    (opts && opts.name) ||
    defaultStaircaseName(opts && opts.type) ||
    "Staircase";

  // Same CatalogPieceOfFurniture overload as ModelPreviewComponent (reliable under JSweet).
  const catalog = new CatalogPieceOfFurniture(
    null,
    iconContent,
    modelContent,
    mesh.bounds.width,
    mesh.bounds.depth,
    mesh.bounds.height,
    0,
    false,
    mesh.cutOutShape,
    null,
    null,
    0,
    null,
    "SweetHome3DJS",
    0,
    0,
    1,
    false
  );
  try {
    catalog.id = GENERATED_STAIRCASE_ID;
    catalog.name = name;
    catalog.staircaseCutOutShape = mesh.cutOutShape;
  } catch (_) {
    /* ignore */
  }

  const piece = new HomePieceOfFurniture(catalog);
  if (typeof piece.setName === "function") {
    piece.setName(name);
  }

  const furnitureController = homePane.controller.getFurnitureController();
  furnitureController.addFurniture([piece]);

  // Keep blob alive while the home references jar: URL; revoke on next GC-ish delay is unsafe.
  // Store revoke on piece for potential future cleanup.
  piece.__staircaseBlobRevoke = packed.revoke;
  // Blob URLs disappear on refresh; persist before the 60 s recovery timer.
  saveHomeForRecovery();

  return piece;
}

function defaultStaircaseName(type) {
  switch (type) {
    case STAIRCASE_TYPES.ROUND_SPIRAL:
      return "Spiral staircase";
    case STAIRCASE_TYPES.SQUARE_SPIRAL:
      return "Square spiral staircase";
    default:
      return "Straight staircase";
  }
}
