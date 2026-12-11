# OpenKoma

OpenKoma is a local manga panel editor for quickly assembling images into comic pages. It is especially useful for AI-assisted comic workflows: if you already have character art, backgrounds, and dialogue, OpenKoma helps you lay them out into pages fast.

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

- Import images with **Import > Import image**, by file picker, or by dragging files onto the page
- With a panel selected, images go into that panel (clipped to its shape); otherwise they go onto the page, above panels and below text
- The first image in an empty panel fills it without stretching (`cover` fit); move or resize it and it becomes a free image
- **Click an image to select it:** drag to move, drag the handles to resize, use the top handle to rotate. Transparent parts let the click through to what is below
- Things only drag once they are selected, so a stray drag never moves the wrong item
- The image Inspector has name, position, size, rotation, opacity, Flip X / Flip Y, Bring Forward / Send Back, Replace, Remove, Fill Panel, and Move Into / Out of Panel
- **Non-destructive cropping** for images that fill a panel: the original image is always kept
- Esc goes from a selected image back to its panel
- Transparency is kept for PNG, WebP, GIF, SVG, and AVIF files

### Missing assets

- **Import > Create asset** adds a stand-in for art you don't have yet: a magenta and black checkerboard with a big arrow and its name (for example "Hero, angry")
- The arrow shows which way the asset faces; it turns and flips with the asset, while the name always stays readable
- Assets stretch freely and behave like any other image
- Press **Replace** to swap in the real file. It fits inside the asset's box, centered, without distortion
- **Exports show what is missing:** HTML exports draw every panel, image, and text box as its own layer, and hovering any image shows its name (missing assets in magenta); PDF exports show each image's name as a tooltip (Adobe Acrobat and Firefox; Chrome, Edge, and macOS Preview do not show PDF tooltips) and get a last page listing the missing assets by page
- **Temporary images:** mark a stand-in picture (sketch or reference) as **Temporary** in the Image inspector. It gets an amber TEMP badge in the editor (never exported), its hover text in HTML and PDF exports reads "Temporary: name", and the PDF's last page lists it under "Temporary images (to replace)", after the missing assets. Replace... clears the mark
- If a project's image file is missing, a red box with the file name shows where it was; Replace picks the file again

### Text

- Rectangular, rounded, and circular text boxes
- **Speech bubble tails:** turn on Speech Tail in the Inspector and drag the blue dot to point at the speaker
- Horizontal and vertical text
- Transparent or white background, adjustable border, font, size, and color
- Recently used text colors for quick reuse

### Pages, saving, and export

- Multiple pages with thumbnails; add, delete, and reorder
- Save a project as a folder (`project.json`, `history.log`, and `images/`) or as a single `.openkoma.json` file
- Save Project writes back to an imported JSON file when the browser allows it
- **Import** menu: project (JSON), folder, image, or a new missing asset
- **Adjustable side panels:** drag the handle between a side panel and the canvas to resize it (double-click to reset), or click the small arrow on the handle to fold the panel into a thin strip. Sizes are remembered, and on small windows the side panels shrink by themselves so the canvas stays usable. The page stays fitted when the canvas size changes, unless you zoomed by hand
- **Folder view:** the Pages/Folder switch at the top of the left sidebar shows the open folder: its project files (click one to open it), its images as previews (click one to add it to the selected panel or the page), and its `Export/` folder (click a file to open it in a new tab)
- Opening a folder opens its `project.json`, or its only `.openkoma.json`; with several projects you pick one in the Folder view. Save Project overwrites the open project file; a new project is saved into the folder as `<name>.openkoma.json`
- While a folder is open, all exports (PNG, PDF, HTML, project JSON) are saved into its `Export/` subfolder instead of downloaded
- The last folder can be reopened with one click after a reload (the browser asks for permission again)
- Opening another project asks first when the current one has unsaved changes
- **Export** menu: PNG, PDF, or standalone HTML for the current page or all pages, or the project as a JSON file
- Older projects are converted to the new image format when opened (their undo history starts fresh)
- The editor's blue selection outline is hidden in exports

### Editing

- Undo and redo for every change, saved with the project
- Copy, paste, and duplicate panels, text boxes, images, and missing assets (pasted images go onto the page, outside panels; use Move Into Panel to put one into a panel)
- Move the selection with the arrow keys
- Number fields let you type freely; minimums are applied when you press Enter or leave the field
- Zoom with Ctrl + mouse wheel, or use Fit and 100%
- A dot on Save Project shows unsaved changes, and the browser asks before closing a tab with unsaved work
- Light and dark themes
- Message history in the status bar

### Claude link

- **Claude can read your storyboard:** when Claude Code runs in the OpenKoma folder, it starts the "openkoma" MCP server, and the open app connects to it by itself (this computer only, nothing goes online)
- Claude can list the pages, read a page (panels, text boxes with their dialogue, images, missing assets, temporary images), and see any page as a picture. For a page that is not open, the app switches to it for a moment and back
- The "Claude" dot in the toolbar is green while Claude is connected
- Only pages served from this computer can connect, not other websites

## Keyboard shortcuts

Press `?` in the app to see this list. On macOS, use `Cmd` instead of `Ctrl`.

| Keys | Action |
| --- | --- |
| `Ctrl + Z` | Undo |
| `Ctrl + Shift + Z` or `Ctrl + Y` | Redo |
| `Ctrl + S` | Save project |
| `Ctrl + C` / `Ctrl + V` | Copy / paste the selected panel, image, or text box |
| `Ctrl + D` | Duplicate the selection |
| `Delete` or `Backspace` | Delete the selection (panel, image, or text box) |
| Arrow keys | Move the selection 1 px (hold `Shift` for 10 px) |
| Click an image | Select it: drag to move, handles to resize and rotate |
| `Esc` | Go from a selected image back to its panel |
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

Folder saving uses the File System Access API, which works in Chromium-based browsers (Chrome, Edge, Brave). In other browsers (Firefox), a folder can be opened read-only: the Folder view works, but Save Project and exports download files instead of writing into the folder.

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
    ClaudePanel.tsx          Claude's suggestions to accept or reject (sidebar)
    ImageItemNode.tsx        Drawing images, missing files, and missing assets
    ShortcutsDialog.tsx      Keyboard shortcut list
    Toolbar.tsx              Top bar and tool drawers
  lib/
    store.ts                 Zustand store: project state, history, save and load
    panelGeometry.ts         Skewed panel math
    cropGeometry.ts          Crop frame math
    imageImport.ts           Loading local image files
    project.ts               Default pages, panels, and text boxes
    placeholderImage.ts      The stored picture of a missing asset
    assetExport.ts           Missing-asset hover areas, PDF tooltips, and the list page
    claudeLink.ts            Live link to the Claude MCP server (answers Claude's requests)
    suggestions.ts           Claude's suggestions: add, accept, reject, and load
mcp/
  openkoma-mcp.mjs           Claude MCP server, started by Claude Code (see .mcp.json)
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
- **Editing polish:** copy/paste, arrow-key nudging, zoom to fit, shortcuts list, unsaved-changes warning, speech bubble tails
- **One image model:** images in panels or on the page, click to select with resize and rotate handles, flips, and missing assets that show up in exports
- **Claude MCP, stage 1:** a local MCP server lets Claude Code list, read, and see the pages of the open project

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

## Wanted features

Rough feature ideas, worked through one by one (from the "OPENKOMA - Backlog" list). Each feature goes through these steps:

1. **Wanted features:** the rough idea.
2. **Refined features:** a clear spec, made with the `/refine-feature` skill.
3. **Untested features:** built, waiting for a test by hand.
4. **Roadmap > Done:** tested and working, and described under "Features".

1. **Webtoon style:** panels stacked below each other with no height limit; a page then becomes a chapter.
   - HTML export only
2. **Alternative dialogues:**
   - How to use: a text box gets an input field in the properties where you can add alternative dialogues
   - HTML behaviour: click a text box to switch between its alternative dialogues
   - PDF behaviour: not decided yet, open for recommendations
   - Trigger points (start and end): for example, D1 to D5 are in a panel. D1 has no alternatives. D2 is the trigger: switching D2 also switches D3 and D4 along with it. D5 always stays the same

## Refined features

Features with a clear spec, ready to build. A feature moves to "Untested features" once it is built.

### Claude MCP

A link between Claude and the open OpenKoma app, so Claude can review storyboards and suggest better story, dialogue, and layout. Claude's changes come in as suggestions that you accept or reject.

- **How to use:** Claude Code starts a small local program (the MCP server) on its own, using the repo's `.mcp.json`. The open OpenKoma tab connects to it by itself. Then you ask Claude in the terminal, for example "make the dialogue on page 3 funnier".
- **What Claude can do:** list pages, read panels and text boxes, see a page as a picture, and suggest changes to everything: text, text boxes, panels, images, and missing-asset placeholders for art that is still needed. Claude cannot draw art.
- **Suggestions:** a "Claude suggestions" list in a side panel, with Accept / Reject per item and Accept all. Each suggestion has a short reason and the page it belongs to. The changed item is highlighted on the canvas, and it is shown as a preview while the suggestion is selected. Accepting is one undo step.
- **App closed:** Claude's tools answer "open OpenKoma in Chrome first". Claude does not read or change files on disk.
- **Exports:** PNG, PDF, and HTML always ignore pending suggestions.
- **Saving:** pending suggestions are saved in `project.json`, so you can review them another day. Old project files open with an empty list.
- **Stages** (each one built and tested before the next):
  1. Read: Claude lists pages, reads all text, and sees pages as pictures. (built)
  2. Text suggestions: rewrite text in existing text boxes, with the suggestions panel. (built)
  3. Layout suggestions: add, move, resize, or remove panels, text boxes, and images, and add missing-asset placeholders.
- **Defaults picked:** the server code lives in `mcp/` in this repo. It only listens on this computer (localhost), and nothing goes online. If several OpenKoma tabs are open, the last one to connect is used. It works with both `npm run dev` and the built version.
- **Not included:** Claude making images, Claude editing the game repo, changes without your approval.
- **How to test:** open a project, then ask Claude to describe page 1 (stage 1). Ask for funnier dialogue and accept one suggestion and reject another (stage 2). Ask Claude to add a panel with a missing-asset placeholder (stage 3). Reload the browser and check that pending suggestions are still there, and that undo works after Accept.

## Untested features

New features that still need a test by hand. A feature leaves this list once it has been tried and works; it then moves to "Roadmap > Done" and gets described under "Features".

- **Adjustable side panels:** drag the line between a side panel and the canvas to resize it, double-click it to reset, and click its small arrow to fold the panel into a strip. Check that the sizes and folded panels are remembered after a reload (this part could not be tested yet), and that on a small window the side panels shrink by themselves
- **Smaller-screen layout:** the toolbar wraps onto a second row instead of scrolling sideways, the canvas tip shortens with "…", and the page buttons read "↑ Up / ↓ Down / Delete"
- **Temporary images:** mark an image as Temporary in the Image inspector and check the TEMP badge, the amber hover text in HTML and PDF exports, the "Temporary images (to replace)" list on the PDF's last page, and that Replace... removes the mark
- **Copy and paste images:** Ctrl+C / Ctrl+V and Ctrl+D on an image or missing asset (also from inside a panel, and onto another page). The copy keeps its name, size, turn, and Temporary mark, and lands on the page a little offset. The Move Into / Move Out of Panel button now sits at the top of the Image inspector
- **Claude MCP, stage 2 (text suggestions):** ask Claude for better dialogue on a page. Check that the suggestions show up in the new **Claude** tab of the left sidebar (Pages / Folder / Claude, with a violet count), that the text boxes get a violet dashed outline, and that clicking a suggestion jumps to its page and previews the new text on the canvas. Try Accept (pick option 2 when there are several), Reject, Accept all, and Ctrl+Z after Accept (the suggestion comes back). Change a text box yourself and check the "Outdated" tag. Save, reopen, and check the suggestions are still there, and that exports show no outlines. Also: with two OpenKoma tabs open, the older tab's Claude dot turns amber and takes the link back when you click into it. Tested with a test script and a test browser; not tested yet: saving and reopening a real project folder, and inside a real Claude Code session
