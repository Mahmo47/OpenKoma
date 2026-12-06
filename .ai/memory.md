# OpenKoma Notes

Working notes for people (and AI assistants) changing this codebase. Newest entries first.
The original product spec is in `.ai/design.md`; parts of it (AI image generation, a local backend) were dropped later.

## Current state

- Pure local manga panel editor. No server, no external APIs, no AI services.
- Stack: React + TypeScript, Zustand (`src/lib/store.ts`), Konva via react-konva, Tailwind.
- Data model (`src/types.ts`): `Project` has `pages`; each `ProjectPage` has `canvas`, `panels`, `images` (free page images), and `bubbles` (text boxes).
- Panels can be skewed (`shape` holds the four corner positions as width ratios) and rotated.
- Every picture is an `ImageItem` (`x`, `y`, `width`, `height`, `rotation`, `flipX`, `flipY`, `opacity`, optional `fill`). It lives in `panel.images` (panel coordinates, clipped to the panel) or `page.images` (page coordinates, drawn above panels and below text). Lists are bottom to top.
- `fill: true` means "cover the panel": the box is computed from the panel size (`getFillLayout`) and follows panel resizes. Moving or resizing a fill image turns it into a free image.
- Missing assets: `image.placeholder` holds the asset name. The canvas draws assets itself (`AssetShape` and `AssetNameLabel` in `ImageItemNode.tsx`); `image.original` is a generated SVG (`placeholderImage.ts`) only used in saved files.
- Images are non-destructive: `image.original` is never changed; `image.crop` controls what is shown (crop UI only for fill images).

### Selection and dragging

- `selection` is a panel, bubble, or image (`{ kind: "image", id, panelId? }`). Esc goes from an image to its panel.
- Only the selected item is draggable; the first click selects. Images use a separate Konva Transformer (resize, rotate). Flips sit on an inner group so the Transformer never sees negative scale.
- Image hit areas use a small alpha mask (`makeTransparentHitFunc`), so clicks on transparent pixels reach what is below.

### Undo history

- Every change goes through `withHistory()`, which stores a JSON Patch forward/backward pair (limit 80 steps).
- Pass a `mergeKey` to combine quick repeated edits (within 1 second) into one step. Used for arrow-key nudging, image field edits, and typing an asset name.
- Unsaved changes: `savedHistoryMarker` holds the newest history entry at the last save or load. `selectHasUnsavedChanges()` compares it with the current one.

### Saving and loading

- Folder projects (Chromium File System Access API): `project.json` (layout), `history.log` (undo history and messages), `images/*`.
- Single-file projects: `.openkoma.json` with images embedded as data URLs. Used when folder access is not available, and for Export > Project file (JSON).
- Workspace folder (src/lib/workspaceFolder.ts, src/components/FolderPanel.tsx): store `workspaceFolder` (handle in Chromium, uploaded files read-only in Firefox via webkitdirectory), `folderRevision` (bump to re-list), `sidebarMode` ("pages" | "folder", localStorage), `projectFileName` (marks the open file). Import > Open folder (`loadProject`) opens project.json, the remembered file, or the only .json; several → user picks. Save overwrites `projectJsonFileHandle`; with a writable folder and no file, saves a new `<name>.openkoma.json` there. `saveExportFile` writes exports to `<folder>/Export/` or downloads. Last folder handle + file name kept in IndexedDB ("openkoma"/"workspace"). Replacing a project with unsaved changes asks via window.confirm.
- At runtime, images are `blob:` or `data:` URLs. An image ref that is still a project path (like `images/a.png`) after loading means the file was missing; `isUnresolvedImageRef()` detects this and the panel draws a red placeholder.
- Project file format version: 7. Older projects (base `image`, `imageLayers`, `placeholder` label) are converted on load by `convertLegacyPanelImages`; their undo history is dropped because old patches point at removed fields.

### Exports

- `src/lib/assetExport.ts` finds missing assets per page (`collectAssetMarkers`, page coordinates including panel rotation).
- HTML (`src/lib/htmlExport.ts`): each panel background, image, panel border, and text box is drawn as its own transparent PNG (all other parts hidden, cropped to the part), placed with percent positions in canvas order. Hovering an image shows its name; a small script checks the pixel under the mouse so clear parts pass through. Panel shapes are named `panel-fill` / `panel-border` so the export can find them.
- PDF uses `compress: false`: with compression jsPDF writes form fields as streams, and viewers ignore them (no tooltips).
- PDF: an invisible read-only AcroForm button per image (missing assets and real images) with a `/TU` tooltip. Its rectangle is the box around the image's visible pixels (`measureImageHoverAreas`: each image drawn alone, small copy scanned for alpha), cut to the panel; fields are added in drawing order so the top image wins (jsPDF has no option for it; the field gets a non-configurable `TU` property, which jsPDF writes out). A list page is added at the end; names outside Latin-1 make it render as an image so every character shows.

### Browser storage (not saved in projects)

- `openkoma-theme-mode`: light or dark theme.
- `openkoma-recent-text-colors`: up to 5 recent text colors.

## Log

### 2026-12-06 - One image model, image selection, assets, and export hints

- Toolbar: Import menu (project JSON, folder, image, create asset) and Export menu (PNG/PDF/HTML for current or all pages, project JSON). Save As removed.
- Base image and image layers replaced by `ImageItem` lists on panels and pages (see Current state).
- Images are selected by clicking (blue box, resize and rotate handles); the double-click Move mode is gone. Things only drag after they are selected.
- Missing assets got a new look (magenta/black checkerboard, direction arrow, upright name) and show up in exports (HTML hover, PDF tooltips, PDF list page).

### 2026-12-06 - Placeholder images replace placeholder labels

- "New Placeholder" in the Inspector adds a generated SVG image with the name drawn on it. Empty panel: it becomes the base image; otherwise a layer at half size, ready to drag.
- Replacing a layer keeps it in the same spot: the new picture is scaled to fit inside the old one's box, same center (`fitReplacementIntoLayerBox`). Dropping a file on a panel with a placeholder base replaces the base.
- The old `Panel.placeholder` label is converted into a placeholder image when a project loads.

### 2026-12-05 - Speech bubble tails

- `Bubble.tail` (optional): tip `x`/`y` relative to the text box's top-left, plus base `width`.
- `BubbleShape.tsx` draws body and tail for the canvas, thumbnails, and exports. The tail is a triangle from the bubble center; borders are clipped so the outline looks like one shape. The Shape's size is the body only, so the resize box ignores the tail.
- Selected bubbles show a blue dot at the tip to drag.

### 2026-12-05 - Draggable image layers and calmer number fields

- Image layers can be moved on the canvas: double-click a layer (or press Move in its Inspector card) to make it the store's `activeLayerId`, then drag inside the panel. Arrow keys move it, Delete removes it, Esc finishes.
- The drag is tracked in `CanvasEditor` and saved as one undo step on mouse up.
- `NumberInput.tsx` replaces raw number inputs: in-range values apply while typing, out-of-range ones are clamped only on Enter or blur.

### 2026-12-05 - Editing polish and placeholders

- Copy, paste, and duplicate for panels and text boxes (Ctrl+C / Ctrl+V / Ctrl+D). Pastes are offset by 40 px each time.
- Arrow keys move the selection 1 px (Shift: 10 px).
- Ctrl+S saves. `?` opens a keyboard shortcut list (`ShortcutsDialog.tsx`).
- Zoom: Ctrl + mouse wheel zooms around the pointer; Fit and 100% buttons; the page fits the view on start. Zoom range 5% to 200%.
- Unsaved-changes dot on Save Project, and a browser warning before closing the tab.
- Panel placeholder labels, drawn by `PanelPlaceholder.tsx` on the canvas, in thumbnails, and in exports. Missing image files show a red placeholder with Replace and Remove buttons in the Inspector.
- Tooltips on toolbar buttons. Page title and favicon updated. `src/lib/api.ts` renamed to `imageImport.ts`.

### 2026-04-13 - Text color

- Text boxes have a `textColor` (default `#0f172a` for older projects).
- The Inspector shows a color picker and the 5 most recently used text colors.

### 2026-04-07 - Back to a pure local editor

- Removed all external service features: AI image generation, background removal, upscaling, the service settings, and the built-in Express server.
- Only local images can be imported. Remote image URLs in old projects are dropped on load.

### 2026-04-05 to 2026-04-07 - First version

- Editor foundation, canvas, panels, inspector, and toolbar with tool drawers.
- Local image import with `cover` fit and non-destructive cropping that follows the panel shape.
- Incremental undo/redo with JSON Patch, saved with the project.
- Multiple pages with a thumbnail sidebar, PNG/PDF/HTML export.
- Skewed panels with corner and edge handles; rotation with 5-degree snapping.
- Text boxes (rectangle, rounded, circle) with horizontal or vertical text.
- 16 px size snapping option.
- Layout: src/components/ResizableColumns.tsx (3 columns + 12px drag handles; left 200–480 default 274, right 280–640 default 400; canvas min 400, shrinks panels proportionally when narrow; fold to 40px strip; state in localStorage "openkoma-layout"). CanvasEditor refits on container resize while `autoFitRef` is true (manual zoom turns it off, Fit turns it on). Toolbar wraps on small screens.
- Temporary images: `ImageItem.temporary` (real images only; cleared by replaceImage). Editor TEMP badge via `tempBadgeScale` prop (1/zoom, undefined while exporting). Exports: hover "Temporary: name" (HTML class `temporary`, amber #ffb000); PDF list page has "Missing assets" then "Temporary images (to replace)" sections (`MissingAssetsByPage` entries have `missing` and `temporary`).
- Image copy/paste: clipboard kind "image" holds a page-space copy (`toPageImage`); paste/duplicate always add to the active page images (offset PASTE_OFFSET per paste) and select the copy. Move Into/Out of Panel buttons sit at the top of the Image inspector.
