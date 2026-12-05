# PanelCraft

PanelCraft (formerly OpenKoma) is a local manga panel editor for quickly assembling images into comic pages. It is especially useful for AI-assisted comic workflows: if you already have character art, backgrounds, and dialogue, PanelCraft helps you lay them out into pages fast.

Everything runs in your browser. Nothing is uploaded anywhere.

**Live demo:** https://mahmo47.github.io/OpenKoma/

![Manga layout](docs/sub.jpg)

## Features

### Panels and layout

- **True skewed panels:** rectangles, parallelograms, and trapezoids, not just rotated rectangles
- Split the page into a grid, subdivide a selected panel, or draw panels by dragging
- Drag corners to skew a panel and edge midpoints to move a single edge
- Rotate panels with 5-degree snapping
- Set corner radius and border width for all panels at once
- Optional 16 px size snapping for downstream image tools

### Images

- Import local images by file picker or by dragging them onto a panel
- Images fill the panel without stretching (`cover` fit)
- **Non-destructive cropping:** the original image is always kept; crop frames follow the panel's real shape
- Multiple image layers per panel, each with its own position, scale, opacity, and order
- **Drag image layers on the canvas:** double-click a layer (or press Move in the Inspector), then drag it or use the arrow keys; Esc when done
- Transparency is kept for PNG, WebP, GIF, SVG, and AVIF files

### Placeholders

- Give any panel a **placeholder label** (for example "Hero close-up, angry") to plan pages before the art exists
- The label shows as a grey hatched box on the canvas, in page thumbnails, and in exports, until you add an image
- If a project's image file is missing, the panel shows a **red placeholder** with the file name, and the Inspector offers Replace and Remove buttons

### Text

- Rectangular, rounded, and circular text boxes
- **Speech bubble tails:** turn on Speech Tail in the Inspector and drag the blue dot to point at the speaker
- Horizontal and vertical text
- Transparent or white background, adjustable border, font, size, and color
- Recently used text colors for quick reuse

### Pages, saving, and export

- Multiple pages with thumbnails; add, delete, and reorder
- Save a project as a folder (`project.json`, `history.log`, and `images/`) or as a single `.panelcraft.json` file (older `.openkoma.json` files still open)
- Save Project writes back to an imported JSON file when the browser allows it
- Export PNG (current page or all pages), PDF (all pages in order), or standalone HTML
- The editor's blue selection outline is hidden in exports

### Editing

- Undo and redo for every change, saved with the project
- Copy, paste, and duplicate panels and text boxes
- Move the selection with the arrow keys
- Number fields let you type freely; minimums are applied when you press Enter or leave the field
- Zoom with Ctrl + mouse wheel, or use Fit and 100%
- A dot on Save Project shows unsaved changes, and the browser asks before closing a tab with unsaved work
- Light and dark themes
- Message history in the status bar

## Keyboard shortcuts

Press `?` in the app to see this list. On macOS, use `Cmd` instead of `Ctrl`.

| Keys | Action |
| --- | --- |
| `Ctrl + Z` | Undo |
| `Ctrl + Shift + Z` or `Ctrl + Y` | Redo |
| `Ctrl + S` | Save project |
| `Ctrl + C` / `Ctrl + V` | Copy / paste the selected panel or text box |
| `Ctrl + D` | Duplicate the selection |
| `Delete` or `Backspace` | Delete the selection |
| Arrow keys | Move the selection 1 px (hold `Shift` for 10 px) |
| Double-click an image layer | Move that layer by dragging or with the arrow keys |
| `Esc` | Stop moving the image layer |
| `Ctrl + mouse wheel` | Zoom the canvas |

## Screenshots

### Semi-transparent images

![Semi-transparent images](docs/trans.jpg)

### Skewed panels

![Skewed panels](docs/skew.jpg)

![Split panels](docs/split.jpg)

### Text

![Text](docs/text.jpg)

### Editor interface

![Editor interface](docs/edit.jpg)

## Quick start

Requirements: Node.js 18+ and npm 9+.

```bash
npm install
npm run dev
```

Then open `http://localhost:5173`.

To build a static version (output in `dist/`):

```bash
npm run build
npm run preview
```

Folder saving uses the File System Access API, which works in Chromium-based browsers (Chrome, Edge, Brave). In other browsers, projects are saved and loaded as single `.panelcraft.json` files.

### Troubleshooting

If you run the commands from an editor installed as a Flatpak (for example VS Code) and `npm` is not found, open a host shell first:

```bash
flatpak-spawn --host /bin/bash
```

## Project structure

```text
src/
  App.tsx                    Layout and keyboard shortcuts
  components/
    CanvasEditor.tsx         Konva canvas, zoom, and export
    InspectorPanel.tsx       Properties for the selected panel or text box
    PageSidebar.tsx          Page list and thumbnails
    PanelPlaceholder.tsx     Placeholder and missing-image drawing
    ShortcutsDialog.tsx      Keyboard shortcut list
    Toolbar.tsx              Top bar and tool drawers
  lib/
    store.ts                 Zustand store: project state, history, save and load
    panelGeometry.ts         Skewed panel math
    cropGeometry.ts          Crop frame math
    imageImport.ts           Loading local image files
    project.ts               Default pages, panels, and text boxes
```

## Roadmap

### Done

- **Editor foundation:** React, TypeScript, Zustand, and Konva; canvas, panels, selection, and inspector
- **Images and cropping:** local image import, non-destructive crop model, `cover` fit, direct crop-frame editing
- **History and export:** incremental JSON Patch undo/redo, PNG and PDF export
- **Multi-page workflow:** page sidebar, thumbnails, reordering, ordered PDF output
- **Skewed panels:** real parallelograms and trapezoids, corner and edge handles, crop frames that follow the shape
- **Text system:** rectangular, rounded, and circular text boxes with horizontal and vertical text
- **Local-first:** removed external AI services and the built-in server
- **Editing polish:** copy/paste, arrow-key nudging, zoom to fit, shortcuts list, unsaved-changes warning, panel placeholders, draggable image layers, speech bubble tails

### Ideas

- Snapping guides when moving panels
- Selecting and moving several items at once

## Who is it for?

- Creators who already have assets and want to assemble manga pages quickly
- Manga and webtoon workflows with lots of panel-shape and crop adjustments
- People who want their project files to stay fully local
- Anyone who wants an editor that understands panel geometry better than a general image-layout tool

## License

Apache License 2.0. See [LICENSE](./LICENSE).
