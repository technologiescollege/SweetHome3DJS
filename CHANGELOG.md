# Change Log

## SweetHome3DJS

[GitHub](https://github.com/technologiescollege/SweetHome3DJS) · [Live demo (GitHub Pages)](https://technologiescollege.github.io/SweetHome3DJS/)

All notable changes to this project will be documented in this file.

- Format based on [Keep A Change Log](https://keepachangelog.com/en/1.0.0/).
- This project adheres to [Semantic Versioning](https://semver.org/).

---

## [Unreleased]

Après la **1.1.0**, le fil conducteur est : pouvoir **ouvrir la maison dans electroBlockly** sans perdre le confort du fork autonome. Mis à jour en **novembre 2026**.

### Added

- Embarquement dans **electroBlockly** (plugin + blocs Blockly) : on relie plan 3D et programmation par blocs. Les bibliothèques de meubles officielles sont préparées côté eBlockly (scripts webpack).
- Meilleure synchro des clics meubles / pont Scratchomised quand l’éditeur tourne dans une iframe du studio.
- Pont eBlockly : position caméra visiteur vue 3D (`getObserverPosition` / `eb-sh3d-observer`, X/Y en cm).
- Pont eBlockly : pièces (`getRooms` / `isObserverInRoom`) pour le reporter « observateur dans la pièce ».

### Changed

- Correctifs sur la géométrie des pièces et l’import de catalogues (`.sh3f`), en gardant l’isolation du fork (`HomePaneFork`, etc.) pour pouvoir encore suivre l’amont.
- L’import de meubles locaux (1 300 lignes) est découpé en trois modules : format `.sh3f` (`LocalFurnitureSh3fArchive`), synthèse OBJ/MTL (`LocalFurnitureObjSynthesis`) et fusion dans le catalogue (`LocalFurnitureCatalogMerge`). `LocalFurnitureLibraryImport` reste le point d’entrée.

## [1.1.0] — 2026-10-27

### Added

- TypeScript **7.0** typecheck clean on `SweetHome3D.ts`
- Fork isolation modules for easier upstream ports: `LocalFileHomeController`, `HomePaneFork`, `LocalAppBase`, `PreferencesThemeUI`, `createWriteHomeWorker`
- Sync policy documented in `scripts/sync-official.md`

### Changed

- Deploy GitHub Pages from **`dev`** (removed unused `main` branch); `gh-pages` remains the published static site
- ESLint tuned for legacy SH3DJS view code (fewer false positives); fixed real `no-undef` bugs
- Extract Open/Save, Scratchomised, theme preferences wiring out of official-looking files

### Notes

- Remaining ESLint warnings are mostly unused locals in upstream JS — fix opportunistically on SourceForge ports.

## [1.0.0] — 2026-10-25

### Added

- Vite / ESM / TypeScript tooling and production build for GitHub Pages (`base: /SweetHome3DJS/`)
- Local Open / Save / Save as for `.sh3x` / `.sh3d` (no PHP backend required)
- Furniture library import from the UI (`.sh3f`, OBJ/MTL ZIP, multi-file) with WebGL thumbnails
- Theme preference: Light / Dark / Automatic (with plan canvas refresh on theme change)
- Scratchomised bridge for Scratch / electroBlockly (`window.SweetHome3DJS.plugins.scratchomised`)
- Localized Scratchomised UI (EN, FR, DE, ES, IT)
- GitHub Actions workflow deploying `dist/` to GitHub Pages

### Changed

- Light/dark contrast fixes for About dialog, choosers, and legacy white lists
- Documentation and repository URLs for technologiescollege fork

### Notes

- Scratchomised WebSocket relay needs Node (`npm run dev` or `npm run scratchomised`); not available on static GitHub Pages alone.
