# OpenKoma

OpenKoma is a local manga panel editor designed to quickly assemble images into comic pages, making it especially useful for AIGC comic workflows.

If you already have character art, backgrounds, and dialogue assets, OpenKoma helps you arrange them into manga pages faster.

## Features

- True skewed panels: supports rectangles, parallelograms, and trapezoids—not merely rotated rectangles.
- Non-destructive cropping: the original image is always preserved, and the display is controlled entirely by crop parameters.
- Image layers: add multiple images to a panel by selecting files or dragging them onto it; adjust layer position, scale, opacity, and stacking order.
- Crop shapes follow the panel: manually adjusted crop frames match the panel's actual geometry.
- Transparent image support: preserves alpha channels from local PNG, WebP, GIF, SVG, and AVIF files.
- Multi-page workflow: supports adding pages, sorting pages, and exporting PDFs in page order.
- Local-first storage: supports directory-based projects as well as `.openkoma.json` file import and export.
- Save Project updates an imported JSON file when the browser grants write access; Save As → JSON remains a separate export.
- Incremental undo and redo: editing history uses JSON Patch records, suitable for frequent iterative adjustments.
- Speech bubble system: supports rectangular, rounded, and circular bubbles, plus horizontal and vertical text and configurable borders.

## Screenshots

### Manga Layout

![sub](docs/sub.jpg)

### Semi-transparent Images

![trans](docs/trans.jpg)

### Skewed Panels

![skew](docs/skew.jpg)

![split](docs/split.jpg)

### Text

![text](docs/text.jpg)

### Editor Interface

![edit](docs/edit.jpg)

## Current Features

### Panels and Layout

- Create default panels
- Split the full page into a grid
- Subdivide a selected panel
- Create panels by dragging manually
- Rotate panels with 5-degree snapping
- Adjust panel corners to create trapezoids or parallelograms by dragging inward or outward
- Move individual panel edges with midpoint handles
- Set the corner radius and border width for all panels at once
- Optionally snap dimensions to multiples of 16 for compatibility with downstream image workflows

### Images and Cropping

- Imports local images only as panel assets
- Fits images to panels using proportional `cover` behavior to prevent stretching
- Supports direct display of transparent images
- Add multiple images to one panel with multi-file import or canvas drag-and-drop
- Adjust overlay layer offsets, scale, opacity, and order; remove layers individually
- Non-destructive cropping: re-enter crop mode at any time without modifying the original
- Manual crop frames match the panel's actual shape instead of assuming a rectangle
- Recalculates crop parameters when panel dimensions or aspect ratios change, preserving the image center where possible

### Text and Annotations

- Add text objects
- Supports rectangular, rounded, and circular bubbles
- Bubble backgrounds can be transparent or solid white
- Adjustable border width, border color, font, and font size
- Supports horizontal and vertical text
- Text is rendered directly with Konva and is preserved during export

### Pages and Export

- Sidebar management for multiple pages
- Add, delete, and reorder pages
- Export the current page as PNG
- Export the complete document as PDF in page order
- Save As options for PNG, standalone HTML, or editable JSON, with a choice of current page or all pages for visual exports
- Import JSON and save changes back to the imported file in browsers that support writable file access
- Automatically hide the selected panel's blue editing outline during export

### Editor Capabilities

- Undo and redo
- Keyboard shortcuts: `Cmd/Ctrl + Z`, `Cmd/Ctrl + Shift + Z`, and `Ctrl + Y`
- Light and dark theme switching
- Page thumbnails
- Local message history and status notifications

## Quick Start

### Requirements

- Node.js 18+
- npm 9+

### Install Dependencies

```bash
npm install
```

### Leave Flatpak environment

'''bash
flatpak-spawn --host /bin/bash
'''

### Start the Development Environment

```bash
npm run dev
```

Default address: `http://localhost:5173`

## Development Roadmap

This roadmap is organized around completed milestones and upcoming areas for improvement, so it reflects the project's actual evolution rather than a wish list.

### Completed Milestones

#### Phase 1: Editor Foundation (2026-04-05)

- Established the React + TypeScript + Zustand + Konva frontend architecture
- Implemented the basic canvas, panel objects, selection state, and property inspector
- Completed project-level state management and core interaction loops

#### Phase 2: Local Image Import and Non-destructive Cropping (2026-04-05)

- Added support for importing local images into panels
- Established the non-destructive `panel.image.original + panel.image.crop` model
- Changed image display to proportional `cover` behavior to avoid distortion
- Updated manual cropping from redrawing the frame to editing the crop frame directly

#### Phase 3: History and Export (2026-04-05)

- Implemented undo and redo
- Transitioned from full snapshot history to incremental JSON Patch history
- Added PNG and PDF export
- Continued aligning export rendering with canvas editing rendering

#### Phase 4: Multi-page Workflow (2026-04-05)

- Extended the data model from a single page to multiple pages
- Added the page sidebar, thumbnail previews, and page sorting
- Added support for ordered PDF output
- Updated toolbar, inspector, and export logic to operate on the active page

#### Phase 5: Skewed Panels and Geometric Consistency (2026-04-05 ~ 2026-04-07)

- Upgraded panels from ordinary rectangles to genuinely skewed shapes
- Added parallelogram and trapezoid support instead of simulating skew through rotation
- Improved corner and edge-midpoint handles for direct editing of real boundaries
- Aligned manual crop frames with panel geometry, resolving repeated dimension and rendering issues
- Fixed hit-area problems with transparent images so imported transparent assets could still be selected reliably

#### Phase 6: Text System and Local-first Refinement (2026-04-07)

- Narrowed the general object capability into a more focused text capability
- Added rectangular, rounded, and circular bubbles with horizontal and vertical text
- Added bubbles with transparent or solid-white backgrounds
- Removed external AI services, the built-in server, and remote API dependencies
- Refocused the project as a fully local manga panel editor

## Who Is It For?

OpenKoma is especially useful for:

- Creators who already have assets and want to assemble manga pages quickly
- Manga and webtoon workflows that require extensive panel-shape and crop adjustments
- Personal creative environments that require project files to remain fully local
- Users who want a lightweight editor that understands panel geometry better than a typical image-layout tool

## License

Apache License 2.0. See [LICENSE](./LICENSE).
