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
- The PDF's last page lists each missing asset (and each temporary image) once, sorted A-Z, with how often it is used and on which pages, like "- Door (3x, pages 1-3, 5)"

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
- Asset subfolders show as rows with their number of images, like "characters (12)", and fold open and shut, sorted A-Z (up to 8 levels and 3000 images). The Projects, Assets, and Export sections fold too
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
    chapter.ts               Webtoon chapters: automatic height, stacking panels, export slices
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
- **Folder tab:** asset subfolders as a tree, and foldable Projects, Assets, and Export sections
- **Missing asset list:** each missing or temporary image is listed once for the whole project, A-Z, with its pages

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

1. **Works offline and installs as an app (PWA):** the website works without internet and can be installed from the browser, like a normal app.

(Alternative dialogues is covered by the paths in webtoon chapters: split into a path per dialogue version.)

## Wanted by agents

Wishes from Claude agents that worked on storyboards in OpenKoma, sorted by how often each one slowed them down. They go through the same steps as "Wanted features". The agent's advice: if only one gets built, build number 1, since it makes most of the other workarounds unnecessary.

1. **An official interface for agents:** agents had to read the state through React internals and a dynamic import of `store.ts`. The first try even made a second, empty store, because Vite versions modules with `?t=`. Wanted: a documented `window.openkoma` to read the state and run actions, or more MCP tools. The Claude link's suggestions cannot create pages, panels, or images.
2. **Several changes as one undo step:** `withHistory` is not exported, so bigger rebuilds needed hand-made history entries with JSON patches. Restyling text boxes made one undo step per `updateBubble`. Wanted: `transaction("Label", () => …)`.
3. **Text boxes tied to panels and figures:** text boxes have absolute page positions, so after inserting panels every box and tail had to be moved by hand. Wanted:
   - a text box belongs to a panel and moves with it
   - a tail can point at an image and follows the figure when it moves
   - a tail can point at the panel edge, for a speaker outside the picture
4. **Fit the text box to its text:** agents guessed the height from the number of characters, which is very rough for circles. Wanted: "Fit to text", with inner padding for circles.
5. **Asset library with links instead of embedded data:** every image is stored as Base64 in the project, so the same background in three panels is in the file three times and the JSON gets big. With links to files in the folder, a new feature fits well with the Temporary flag: "replace this temporary asset everywhere with the final file".
6. **Insert a panel and the rest moves along:** for stacked webtoon panels, inserting, deleting, or resizing a panel should move the panels below it, with their text boxes.
7. **Style presets and more text box shapes:** agents built their own styles for narration, thoughts, whispers, shouts, and chronicle text. Wanted: saved presets, plus
   - a cloud shape for thoughts, a jagged shape for shouts, a dashed border for whispers
   - a font picker instead of a free text field
8. **Smaller points:**
   - "Fit" only fits the width. A "show whole page" is missing; agents rendered the stage through Konva as a picture to check their work.
   - `movePage` has the direction swapped: "up" means index +1.
   - A notes or source field per image, for example GitHub paths or story IDs like "ST-12". Agents wrote "(GitHub)" and "(neu)" into image names instead.

## Refined features

Features with a clear spec, ready to build. A feature moves to "Untested features" once it is built.

### Storyboard autopilot (Claude can do everything you can)

Claude builds whole storyboards by itself from the scripts in the game repo. For that, the Claude link can do everything you can do in OpenKoma, and an Auto switch lets the changes happen right away.

- **How to use:** turn on **Auto** in the Claude tab, then ask Claude Code for a storyboard of a scene. The pages appear while you watch. With Auto off, everything stays as today: changes to a page wait for Accept, and the new project actions (pages, save, export) are refused with a message to turn Auto on.
- **What Claude can do with Auto on:** everything you can, including replacing or deleting final art and deleting pages.
  - **Pages:** add, delete, reorder, duplicate, rename, open, and change the size; rename the project
  - **Panels:** add, move, resize, rotate, skew, delete, split into a grid, border (width and color), rounded corners, gap
  - **Text:** everything in the inspector: shape, font, size, colors, border, vertical text, speech bubble tail
  - **Images:** add, replace, delete, move, resize, rotate, flip, fade, crop, fill panel, order, move into or out of a panel, rename, Temporary
  - **Chapters and paths:** as today
  - **Project:** undo, redo, save, and export as PNG, PDF, HTML, or JSON
- **Undo:** each request from Claude is one undo step with a clear name, like "Claude: built the market scene".
- **Art:** Claude first uses the images in the project folder, then art from the game repo (figures, NPC pool, storyboard assets), copied into the project folder. Only when nothing fits, it draws a simple SVG that looks like the existing ones (see the game's art style guide), saves it as "Temp - name.svg", and places it marked as Temporary. When the user says that tokens are low, Claude uses missing assets instead of drawing.
- **Command:** `/make-storyboard <scene>` reads the script (storyboard text or dialogue JSON; answers become paths), plans the panels, builds one chapter, looks at the pictures, fixes mistakes, saves, exports, and stops for the user's review. "Next" goes on with the next scene.
- **Storyboard structure:** one OpenKoma project per story chapter ("PACA - Kapitel 1"), and in it one webtoon chapter page per week. Only weeks with story get a page; a scene over several weeks shares one ("S4 Woche 2-6"). The weeks come from `docs/creative/story/game/kapitel-*.md` in the game repo
- **Exports:** the same files as the Export menu, into the folder's `Export/`.
- **Saving:** Auto is not saved in the project. Old project files open as before.
- **Defaults picked:**
  - Auto is off after every reload, and shows clearly in the toolbar while it is on
  - turning Auto on first puts a copy of the project into the folder's `Backup/`, because Claude may delete everything
  - Claude can only save and export while a project folder is open that the browser may write to
  - Claude never replaces an existing file in the folder's assets
- **Stages:** 1. Auto switch, and all actions for panels, text, and images (built). 2. Pages and project: add, delete, reorder, undo, save, export, and new SVG files in the folder (built). 3. The `/make-storyboard` command.
- **Not included:** opening another folder or project (the browser needs a click from the user), changes in the game repo (Claude only reads it), the website (the Claude link only works locally), final art.
- **How to test:** open a copy of a project, turn Auto on, and ask for a short scene with a question and two answers. Watch the chapter appear, press Ctrl+Z, check the files in `Export/` and `Backup/`, then turn Auto off and check that changes wait for Accept again.

## Untested features

New features that still need a test by hand. A feature leaves this list once it has been tried and works; it then moves to "Roadmap > Done" and gets described under "Features".

- **Adjustable side panels:** drag the line between a side panel and the canvas to resize it, double-click it to reset, and click its small arrow to fold the panel into a strip. Check that the sizes and folded panels are remembered after a reload (this part could not be tested yet), and that on a small window the side panels shrink by themselves
- **Smaller-screen layout:** the toolbar wraps onto a second row instead of scrolling sideways, the canvas tip shortens with "…", and the page buttons read "↑ Up / ↓ Down / Delete"
- **Temporary images:** mark an image as Temporary in the Image inspector and check the TEMP badge, the amber hover text in HTML and PDF exports, the "Temporary images (to replace)" list on the PDF's last page, and that Replace... removes the mark
- **Copy and paste images:** Ctrl+C / Ctrl+V and Ctrl+D on an image or missing asset (also from inside a panel, and onto another page). The copy keeps its name, size, turn, and Temporary mark, and lands on the page a little offset. The Move Into / Move Out of Panel button now sits at the top of the Image inspector
- **Claude MCP, stage 2 (text suggestions):** ask Claude for better dialogue on a page. Check that the suggestions show up in the new **Claude** tab of the left sidebar (Pages / Folder / Claude, with a violet count), that the text boxes get a violet dashed outline, and that clicking a suggestion jumps to its page and previews the new text on the canvas. Try Accept (pick option 2 when there are several), Reject, Accept all, and Ctrl+Z after Accept (the suggestion comes back). Change a text box yourself and check the "Outdated" tag. Save, reopen, and check the suggestions are still there, and that exports show no outlines. Also: with two OpenKoma tabs open, the older tab's Claude dot turns amber and takes the link back when you click into it. Tested with a test script and a test browser; not tested yet: saving and reopening a real project folder, and inside a real Claude Code session
- **Claude MCP, stage 3 (layout suggestions):** ask Claude to rework a page's layout (for example "give the discovery more room") or to add a page. The suggestion shows in the Claude tab as a list of changes. Click it: the canvas shows the page as it would look after, with new items in violet, changed items in light violet, and removed items in red. Flip Before / After, then Accept (one undo step, Ctrl+Z brings it back) or Reject. A new-page suggestion adds the page after the right page and opens it. Check that Claude cannot remove your real art or a panel that holds it (it can only move or resize them), that changing the page afterwards shows "Outdated", and that exports never show the preview. Tested with a test script and a test browser; not tested yet: saving and reopening a real project folder, and inside a real Claude Code session
- **Webtoon chapters, stage 1 (chapters):** in the Canvas menu, turn on **Webtoon chapter** for a page with some content. Check that it becomes 800 px wide with everything scaled down, that it fits to width and scrolls, and that **Add Panel** (Panel Layout menu) stacks full-width panels downward while the height grows by itself (and shrinks again on undo). Add many panels: at 30,000 px a notice says to start a new chapter. Export PNG (one file per slice: _part_01, ...), PDF (one page per slice), and HTML (a button bar at the top for every page and chapter; a chapter shows as an 800 px strip). Switch the chapter back to a page (A4, content scaled up). Ask Claude to look at a long chapter (it sees it in parts). Tested with a test script and a test browser; not tested yet: saving and reopening a project with a chapter, and a sharp (HiDPI) screen. Also: with a chapter open, press **+** in the page list: the new page is an empty chapter with one panel (it used to be a normal page with the chapter's long, narrow size)
- **Webtoon chapters, stage 2 (paths):** built as a flow of panels instead of named branches. In a chapter, select a panel and press **Split here** in the inspector's **Path** box: a new path starts in a column beside it (the chapter gets wider, 800 px per column). Give each path a **Choice text**, add panels to a path with **Add Panel** (it goes below the selected panel's column), and join paths with **Connect to...** and a click on another panel (Esc cancels). Try **Add a path**, **End path here**, **Reset**, and removing a connection with ×. Check the purple lines and choice labels, then undo/redo. Export PNG/PDF (only column 1, with "splits off" and "joins" notes) and HTML (choose a path at each split; **Show all paths** shows all columns with lines). Ask Claude to read the chapter (it sees the paths). Tested with a test script and a test browser; not tested yet: saving and reopening a file with paths, dragging panels between columns by hand, and the PDF picture itself (only its page count)
- **OpenKoma as a website:** open https://mahmo47.github.io/OpenKoma/ (it updates by itself after every push to `main`). In Chrome: make a page, save it to a folder, export PNG, PDF, and HTML, and check there is no Claude dot and no Claude tab. In Firefox or Safari: a small notice says saving to a folder needs Chrome or Edge; close it and check it stays closed after a reload. Locally (`npm run dev`) the Claude link still works. Tested with a production build in a test browser on a non-local address (no Claude link, notice once, PNG export) and locally (Claude link connects); not tested yet: the real website in Firefox or Safari, and saving to a folder there
- **Exports update the export folder:** exports now have fixed names from the project and page names instead of a timestamp: `Project_Intro.png` (one per page, chapter slices `_part_01`), `Project.pdf` / `Project.html` for all pages, `Project_Intro.pdf` / `.html` for the current page, and the project file stays `Project.openkoma.json`. With a folder open, export twice: the files in `Export/` are replaced, and the message says "updated 3 files" instead of "added". Two pages with the same name get "_2". Nothing is deleted: old timestamped exports and files of renamed or deleted pages stay. Tested in a test browser with a writable test folder (PNG, PDF, HTML, JSON, replacing, umlauts, same page names) and a download without a folder; not tested yet: a real folder picked in Chrome, and a long chapter (`_part_` names)
- **New project:** press **Import > New project**, or **+ New** next to Projects in the Folder tab. An empty project with one webtoon chapter opens, and the cursor is in the name field, so just type a name. With unsaved changes it asks first; Cancel keeps your project. The open folder stays open, and the first Save Project makes a new file there without replacing another one. Give each project its own name, because exports are named after it. Tested in a test browser (asking, canceling, saving two new projects into a test folder); not tested yet: a real folder picked in Chrome
- **More Claude link tools, stage 1 (images and font size):** restart Claude Code first, so it gets the new tools. Open a project folder with images, then ask Claude which images it sees and to look at one. Ask it to put a folder image into a panel, to replace a missing asset or a temporary image, and to make a text bigger. The suggestion shows in the Claude tab: compare Before / After, Accept, then Ctrl+Z. Check that Claude refuses to replace your final art, and that it marks an image as Temporary only when you ask for it. Tested with a test script and a test browser (writable test folder, saving and reopening with a waiting suggestion, undo/redo, reject, "Outdated", PNG export); and in a real Claude Code session with a real folder (listing the images only); not tested yet: suggesting images in that real session
- **More Claude link tools, stage 2 (webtoon mode and paths):** restart Claude Code first, so it gets the new tools. Ask Claude to turn a page into a webtoon chapter, or to add a new chapter with a question and three answers. Click the suggestion: After shows the chapter at its new size with the purple path lines and choice texts, Before shows the page as it is. Accept, then Ctrl+Z. Ask for an answer that leads back to the question, and for a path that ends. Turning a chapter back into a page warns that its paths are lost (and that content below the edge is cut off). Change a path yourself and check the "Outdated" tag. Export the chapter as HTML and click through the choices. Tested with a test script and a test browser (switching both ways, splitting, looping back, ending, resetting, choice texts, a new chapter, saving and reopening, undo/redo, HTML choices); not tested yet: inside a real Claude Code session, and on a long chapter with a lot of art
- **Storyboard autopilot, stage 1 (Auto switch, panels, text, images):** restart Claude Code first, so it gets the new tools. Open a **copy** of a project from its folder, then turn on **Auto** in the Claude tab. Check that a copy of the project lands in the folder's `Backup/` and that the toolbar shows **Auto on ×** (click it to turn Auto off). Ask Claude for changes: split a panel, copy a panel, skew it, restyle all borders, change a text's font, colors, and tail, flip, fade, crop, or reorder an image, move an image into or out of a panel, and delete or replace final art. The changes show right away, and one Ctrl+Z takes back the whole request ("Claude: ..."). Turn Auto off: changes wait for Accept again, and Claude refuses to delete or replace final art. Auto also turns off after a reload and when another project opens. Without an open folder, OpenKoma asks before it turns Auto on without a backup copy. Tested with a test script and a test browser (writable test folder); not tested yet: inside a real Claude Code session, and with a real folder picked in Chrome
- **Storyboard autopilot, stage 2 (pages, undo, save, export, temp drawings):** restart Claude Code first, so it gets the new tools. Open a **copy** of a project from its folder and turn on **Auto**. Ask Claude to add a few pages with names, move and rename them, copy one, and delete one: each request is one undo step. Ask it to undo its last step. Ask it to draw a missing character: the drawing lands in the folder as "Temp - name.svg" (never replacing a file) and gets placed with the TEMP badge. Then ask it to save, and to export as HTML and PDF, and check the files in `Export/`. With Auto off, Claude refuses all of this. Pictures and exports now also wait until all images of a page are loaded, and work while the OpenKoma tab is in the background. Tested with a test script and a test browser (writable test folder, PNG, PDF, HTML, JSON, saving and reopening); not tested yet: inside a real Claude Code session, and with a real folder picked in Chrome
