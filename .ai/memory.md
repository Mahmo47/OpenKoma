# PanelCraft Notes

Working notes for people (and AI assistants) changing this codebase. Newest entries first.
The original product spec is in `.ai/design.md`; parts of it (AI image generation, a local backend) were dropped later.

## Current state

- Pure local manga panel editor. No server, no external APIs, no AI services.
- Stack: React + TypeScript, Zustand (`src/lib/store.ts`), Konva via react-konva, Tailwind.
- Data model (`src/types.ts`): `Project` has `pages`; each `ProjectPage` has `canvas`, `panels`, and `bubbles` (text boxes).
- Panels can be skewed (`shape` holds the four corner positions as width ratios) and rotated.
- A panel has an optional base `image`, extra `imageLayers`, and an optional `placeholder` label.
- Images are non-destructive: `image.original` is never changed; `image.crop` controls what is shown.

### Undo history

- Every change goes through `withHistory()`, which stores a JSON Patch forward/backward pair (limit 80 steps).
- Pass a `mergeKey` to combine quick repeated edits (within 1 second) into one step. Used for arrow-key nudging and typing a placeholder label.
- Unsaved changes: `savedHistoryMarker` holds the newest history entry at the last save or load. `selectHasUnsavedChanges()` compares it with the current one.

### Saving and loading

- Folder projects (Chromium File System Access API): `project.json` (layout), `history.log` (undo history and messages), `images/*`.
- Single-file projects: `.panelcraft.json` with images embedded as data URLs. Used when folder access is not available, and for Save As > JSON.
- At runtime, images are `blob:` or `data:` URLs. An image ref that is still a project path (like `images/a.png`) after loading means the file was missing; `isUnresolvedImageRef()` detects this and the panel draws a red placeholder.
- Project file format version: 6.

### Browser storage (not saved in projects)

- `panelcraft-theme-mode`: light or dark theme.
- `panelcraft-recent-text-colors`: up to 5 recent text colors.
- The old `openkoma-*` keys are still read as a fallback.

## Log

### 2026-12-05 - Renamed from OpenKoma to PanelCraft

- New saves use the format names `panelcraft-project` / `panelcraft-history-log` and the `.panelcraft.json` suffix.
- Loading still accepts `openkoma-project` files and `.openkoma.json` files.
- LICENSE keeps the original "OpenKoma Authors" copyright line.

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
