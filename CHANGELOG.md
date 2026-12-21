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

- Vue 3D : **Créer une photo…** (barre d’outils, à côté des vues 3D, et menu de la vue 3D) ouvre le dialogue Sweet Home 3D (taille, qualité). Les qualités Rapide et Meilleure capturent la vue 3D ; les qualités photo calculent ombres, soleil selon la date et l’heure, et lumières.
- Boutons barre d’outils (après les outils de dessin) et menus contextuels : **Générer un escalier** et **Générer un terrain 3D**, avec les mêmes icônes dans la barre et les menus.
- **Générer le toit** (GenerateRoof 5.3.1) : pièces sélectionnées, toit déjà créé, ou exemples. Pente par face, épaisseur, bordure, inversion des faces, fenêtres de toit, aperçu, surface, insertion sur un niveau `Roof-gen`.
- Générateur de terrain repris du plug-in Java 1.2.2 : aperçu, déplacement des points, rayon d’influence, points multiples, modification linéaire, réinitialisation et mémorisation des élévations sur les pièces.
- Embarquement dans **electroBlockly** (plugin + blocs Blockly) : on relie plan 3D et programmation par blocs. Les bibliothèques de meubles officielles sont préparées côté eBlockly (scripts webpack).
- Meilleure synchro des clics meubles / pont Scratchomised quand l’éditeur tourne dans une iframe du studio.
- Pont eBlockly : position caméra visiteur vue 3D (`getObserverPosition` / `eb-sh3d-observer`, X/Y en cm).
- Pont eBlockly : pièces (`getRooms` / `isObserverInRoom`) pour le reporter « observateur dans la pièce ».

### Fixed

- Créer une photo : le dialogue s’ouvre. Les préférences exposent le moteur de rendu photo attendu par Sweet Home 3D.
- Créer une photo : le panneau reste entièrement visible, à droite, au-dessus du catalogue.
- Photo réaliste : les textures du modèle sont lues, y compris quand les coordonnées UV sont une liste plate.
- Photo réaliste : même règles que Sweet Home 3D — plafond masqué en vue de dessus, textures générées comme dans la vue 3D, et transparence des vitres et des découpes.
- Photo réaliste : une texture liée s’affiche avec la couleur de la vue 3D, sans être multipliée par la couleur sombre du matériau, et l’éclairage d’hiver ne délave plus l’image.
- Photo réaliste : murs, sols et terrain restent opaques comme dans Sweet Home 3D, et la vue 3D principale ne perd plus son contexte WebGL après une photo.
- Photo réaliste : le ciel reste visible à travers les vitres, comme dans la vue 3D, et l’aperçu du dialogue garde la photo entière. Les vitres sans texture laissent passer le fond au lieu de le masquer en gris.
- Boussole : la liste des fuseaux horaires (villes) est de nouveau disponible. La photo utilise cette ville pour la date, l’heure et la position du soleil, comme Sweet Home 3D.
- Suppression d’un meuble : l’annulation accepte un meuble hors groupe.
- Dialogues caméra visiteur, attributs 3D et matériaux : `this.controller` est assigné **après** `super()` (sinon `ReferenceError` en classes ES).
- Redimensionnement des séparateurs catalogue / liste / plan : les largeurs et hauteurs par défaut ne sont plus en `!important`, pour que le glisser-déposer des splitters s’applique dans les deux sens.
- Vues 3D du terrain : faces orientées vers le haut, parois seulement sur le contour, et même triangulation dans l’aperçu du plugin et dans le meuble généré.
- Aperçu du terrain : le glisser horizontal tourne la vue dans le sens de la souris.
- Terrain 3D : une semelle d’1 cm place les points non élevés au-dessus du sol de la pièce, pour que la surface et sa texture restent visibles.
- Meubles générés (terrain, escalier) : le ZIP du modèle est un `BlobURLContent`, la récupération est enregistrée tout de suite, et un terrain dont le blob a disparu est reconstruit depuis les élévations des pièces.
- Barre d’outils : escalier, terrain et Scratchomised sont dans un bloc à part, séparé des outils traditionnels.
- Texture du terrain : elle est réenregistrée dès la modification, pour rester après un rafraîchissement comme les textures des murs et du sol.
- Modification d’un meuble : la validation n’échoue plus sur la TVA absente ni sur la puissance d’une lampe, ce qui bloquait l’application d’une texture au terrain.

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
