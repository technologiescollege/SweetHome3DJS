#!/usr/bin/env node
/**
 * Importe toutes les bibliothèques de meubles officielles Sweet Home 3D
 * (SweetHome3D-models 1.9.3) dans public/ et les enregistre dans main.ts.
 *
 * Usage: npm run import-official-furniture
 */
import { spawn } from "node:child_process";
import { access, constants as fsConstants } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const IMPORT_SCRIPT = join(ROOT, "scripts", "import-sh3f.mjs");
const FURNITURE_DIR = join(ROOT, "public", "lib", "furniture");

const MODELS_VERSION = "1.9.3";
const BASE =
  "https://downloads.sourceforge.net/project/sweethome3d/SweetHome3D-models/" +
  `3DModels-${MODELS_VERSION}/`;

/** @type {{ id: string, fileName: string }[]} */
const LIBRARIES = [
  { id: "Contributions", fileName: `3DModels-Contributions-${MODELS_VERSION}.zip` },
  { id: "LucaPresidente", fileName: `3DModels-LucaPresidente-${MODELS_VERSION}.zip` },
  { id: "Trees", fileName: `3DModels-Trees-${MODELS_VERSION}.zip` },
  { id: "KatorLegaz", fileName: `3DModels-KatorLegaz-${MODELS_VERSION}.zip` },
  { id: "Reallusion", fileName: `3DModels-Reallusion-${MODELS_VERSION}.zip` },
  { id: "BlendSwap-CC-0", fileName: `3DModels-BlendSwap-CC-0-${MODELS_VERSION}.zip` },
  { id: "BlendSwap-CC-BY", fileName: `3DModels-BlendSwap-CC-BY-${MODELS_VERSION}.zip` },
  { id: "Scopia", fileName: `3DModels-Scopia-${MODELS_VERSION}.zip` },
];

/**
 * @param {string} id
 * @returns {Promise<boolean>}
 */
async function sh3fExists(id) {
  try {
    await access(join(FURNITURE_DIR, `${id}.sh3f`), fsConstants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {string[]} args
 * @returns {Promise<number>}
 */
function runImport(args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [IMPORT_SCRIPT, ...args], {
      cwd: ROOT,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("close", (code) => resolvePromise(code ?? 1));
  });
}

async function main() {
  const force = process.argv.includes("--force");
  let ok = 0;
  let skipped = 0;
  let failed = 0;

  console.log(
    `Import des ${LIBRARIES.length} bibliothèques officielles (v${MODELS_VERSION})…`
  );

  for (const lib of LIBRARIES) {
    const exists = await sh3fExists(lib.id);
    if (exists && !force) {
      /* Toujours (re)enregistrer dans main.ts même si le .sh3f est déjà là. */
      console.log(`\n— ${lib.id} : .sh3f présent → enregistrement seul`);
      const code = await runImport([
        join(FURNITURE_DIR, `${lib.id}.sh3f`),
        "--name",
        lib.id,
        "--register",
      ]);
      if (code === 0) {
        skipped += 1;
      } else {
        failed += 1;
      }
      continue;
    }

    console.log(`\n— ${lib.id} : téléchargement + import`);
    const url = BASE + lib.fileName;
    const code = await runImport([url, "--name", lib.id, "--register"]);
    if (code === 0) {
      ok += 1;
    } else {
      failed += 1;
      console.error(`Échec import ${lib.id}`);
    }
  }

  console.log(
    `\nTerminé — importés: ${ok}, déjà présents: ${skipped}, échecs: ${failed}`
  );
  if (failed > 0) {
    process.exit(1);
  }
  console.log("Ensuite: npm run build (ou npm run dev) puis recharger la page.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
