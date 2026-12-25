import Konva from "konva";
import { ImageItem, Panel, ProjectPage } from "../types";
import type { PathLines, ReaderPanel } from "./chapter";
import { escapeHtml } from "./assetExport";
import { getPanelCanvasPoint, getPanelLocalPoints } from "./panelGeometry";

/** Pixel density of the exported pictures (2 = sharp on high-resolution screens, like the PNG export). */
const PIECE_PIXEL_RATIO = 2;

type Rect = { x: number; y: number; width: number; height: number };

/** One separately drawn part of a page: a panel background, an image, a panel border, or a text box. */
export type HtmlPiece = {
  kind: "panel" | "image" | "border" | "text";
  rect: Rect;
  dataUrl: string;
  /** Images only: the name shown when hovering. */
  hover?: ImageHoverInfo;
};

/** What hovering an image shows: its name, and whether it is a missing asset or a temporary stand-in. */
type ImageHoverInfo = { name: string; missing: boolean; temporary: boolean };

/** The hover text: "Missing asset: X", "Temporary: X", or just the name. */
function getHoverLabel(hover: ImageHoverInfo): string {
  return hover.missing ? `Missing asset: ${hover.name}` : hover.temporary ? `Temporary: ${hover.name}` : hover.name;
}

export type HtmlPage = {
  name: string;
  width: number;
  height: number;
  background: string;
  pieces: HtmlPiece[];
  /** A webtoon chapter: shown as one long strip in its own view. */
  chapter?: boolean;
  /** A chapter with paths: its columns, drawn on their own, and how the panels connect. `pieces` is then empty. */
  paths?: HtmlPaths;
};

/** A chapter with paths for the HTML reader (coordinates in page pixels; pieces in their column's coordinates). */
export type HtmlPaths = {
  laneWidth: number;
  laneGap: number;
  lanes: HtmlPiece[][];
  panels: ReaderPanel[];
  next: Record<string, string[]>;
  choices: Record<string, string>;
  start: string | null;
  lines: PathLines;
};

function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

/** Rounds a rectangle outward to whole pixels, so nothing at the edges is cut off. */
function roundOut(rect: Rect): Rect {
  const x = Math.floor(rect.x);
  const y = Math.floor(rect.y);
  return { x, y, width: Math.ceil(rect.x + rect.width) - x, height: Math.ceil(rect.y + rect.height) - y };
}

function boundsOfPoints(points: Array<{ x: number; y: number }>, padding: number): Rect {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const minX = Math.min(...xs) - padding;
  const minY = Math.min(...ys) - padding;
  return { x: minX, y: minY, width: Math.max(...xs) + padding - minX, height: Math.max(...ys) + padding - minY };
}

/** The panel's outline on the page (skew and rotation included), plus room for its border. */
function getPanelRect(panel: Panel): Rect {
  const corners = getPanelLocalPoints(panel).map((point) => getPanelCanvasPoint(panel, point));
  return boundsOfPoints(corners, panel.borderWidth + 2);
}

function getImageHover(item: ImageItem): HtmlPiece["hover"] {
  const missing = item.image.placeholder !== undefined;
  const name = (missing ? item.image.placeholder?.trim() : item.name.trim()) || (missing ? "Missing asset" : "Image");
  return { name, missing, temporary: !missing && item.temporary === true };
}

type PagePart = { node: Konva.Node; kind: HtmlPiece["kind"]; rect: Rect | null; hover?: HtmlPiece["hover"] };

/**
 * A part of the page, for drawing long chapters in slices: from `y`, `height` tall, and (for one column of a chapter)
 * from `x`, `width` wide. The stage shows exactly this part.
 */
export type PageBand = { y: number; height: number; x?: number; width?: number };

/**
 * Finds every drawable part of the page on the stage, in drawing order (bottom to top), cut to the band
 * (the whole page when no band is given). Rectangles are in page coordinates.
 */
function collectPageParts(stage: Konva.Stage, page: ProjectPage, band?: PageBand): PagePart[] {
  const pageRect: Rect = band
    ? { x: band.x ?? 0, y: band.y, width: band.width ?? page.canvas.width, height: band.height }
    : { x: 0, y: 0, width: page.canvas.width, height: page.canvas.height };
  const parts: PagePart[] = [];

  for (const panel of page.panels) {
    const group = stage.findOne<Konva.Group>(`#panel-${panel.id}`);
    if (!group) {
      continue;
    }
    const panelRect = intersect(getPanelRect(panel), pageRect);
    const fill = group.findOne<Konva.Shape>(".panel-fill");
    // A see-through panel background draws nothing, so it is left out.
    if (fill && fill.fill() !== "rgba(255, 255, 255, 0)") {
      parts.push({ node: fill, kind: "panel", rect: panelRect });
    }
    for (const item of panel.images) {
      const node = stage.findOne(`#image-${item.id}`);
      if (node) {
        // Panel images are cut off at the panel's edge, so their picture never needs to be larger than the panel.
        parts.push({
          node,
          kind: "image",
          rect: panelRect && intersect(node.getClientRect({ relativeTo: stage }), panelRect),
          hover: getImageHover(item)
        });
      }
    }
    const border = group.findOne<Konva.Shape>(".panel-border");
    if (border && panel.borderWidth > 0) {
      parts.push({ node: border, kind: "border", rect: panelRect });
    }
  }

  for (const item of page.images) {
    const node = stage.findOne(`#image-${item.id}`);
    if (node) {
      parts.push({ node, kind: "image", rect: intersect(node.getClientRect({ relativeTo: stage }), pageRect), hover: getImageHover(item) });
    }
  }

  for (const bubble of page.bubbles) {
    const node = stage.findOne(`#bubble-${bubble.id}`);
    if (!node) {
      continue;
    }
    // Measured by hand: the bubble's shape reports only its body, but the tail can stick out.
    const points = [
      { x: bubble.x, y: bubble.y },
      { x: bubble.x + bubble.width, y: bubble.y + bubble.height }
    ];
    if (bubble.tail) {
      points.push({ x: bubble.x + bubble.tail.x, y: bubble.y + bubble.tail.y });
    }
    parts.push({ node, kind: "text", rect: intersect(boundsOfPoints(points, bubble.borderWidth + 6), pageRect) });
  }
  return parts;
}

/**
 * Hides the page background and every part, then shows one part at a time (only the kinds in `only`, if given)
 * and calls `draw` for it. Everything is shown again at the end, even after an error.
 */
function drawPartsOneByOne<T>(
  stage: Konva.Stage,
  parts: PagePart[],
  draw: (part: PagePart, rect: Rect) => T | null,
  only?: HtmlPiece["kind"]
): T[] {
  const background = stage.findOne<Konva.Rect>(".canvas-bg");
  const hidden: Konva.Node[] = [];
  const hide = (node: Konva.Node | undefined) => {
    if (node && node.visible()) {
      node.visible(false);
      hidden.push(node);
    }
  };
  const results: T[] = [];
  try {
    hide(background);
    parts.forEach((part) => hide(part.node));
    for (const part of parts) {
      if (!part.rect || (only && part.kind !== only)) {
        continue;
      }
      part.node.visible(true);
      const result = draw(part, roundOut(part.rect));
      part.node.visible(false);
      if (result !== null) {
        results.push(result);
      }
    }
  } finally {
    hidden.forEach((node) => node.visible(true));
    stage.batchDraw();
  }
  return results;
}

/**
 * Draws each part of the page on its own. The stage must already be in export mode (page size, scale 1,
 * no selection handles).
 */
export function renderPagePieces(stage: Konva.Stage, page: ProjectPage, band?: PageBand): HtmlPage {
  const background = stage.findOne<Konva.Rect>(".canvas-bg");
  // With a band, the stage shows only that band (moved up by band.y), so the picture is taken that much higher.
  const shiftY = band?.y ?? 0;
  const shiftX = band?.x ?? 0;
  const pieces = drawPartsOneByOne(stage, collectPageParts(stage, page, band), (part, rect) => ({
    kind: part.kind,
    rect,
    dataUrl: getPictureUrl(stage.toCanvas({ ...rect, x: rect.x - shiftX, y: rect.y - shiftY, pixelRatio: PIECE_PIXEL_RATIO })),
    hover: part.hover
  }));

  return {
    name: page.name,
    width: page.canvas.width,
    height: page.canvas.height,
    background: typeof background?.fill() === "string" ? (background.fill() as string) : "#ffffff",
    pieces
  };
}

/** True when a pixel is partly see-through (soft edges, shadows, glow). Fully clear pixels do not count. */
function hasSoftPixels(canvas: HTMLCanvasElement): boolean {
  const data = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
  if (!data) {
    return true;
  }
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] !== 0 && data[index] !== 255) {
      return true;
    }
  }
  return false;
}

/**
 * A drawn part as a picture for the page, with exactly the drawn pixels: lossless WebP (about half the size of PNG)
 * where that is possible, otherwise PNG. Partly see-through pixels come back slightly different from WebP, so those
 * pictures stay PNG. Some browsers only make lossy WebP, so the file's header must say it is lossless ("VP8L").
 */
function getPictureUrl(canvas: HTMLCanvasElement): string {
  if (canvas.width > 0 && canvas.height > 0 && !hasSoftPixels(canvas)) {
    const prefix = "data:image/webp;base64,";
    const webp = canvas.toDataURL("image/webp", 1);
    if (webp.startsWith(prefix) && atob(webp.slice(prefix.length, prefix.length + 1024)).includes("VP8L")) {
      return webp;
    }
  }
  return canvas.toDataURL("image/png");
}

/** Where an image can be hovered on the page, and the name to show. */
export type ImageHoverArea = { rect: Rect; label: string };

/** Longest side of the small copy used to find the visible pixels (enough for a precise hover area, and fast). */
const MEASURE_SIZE = 400;

/**
 * The hover area of every image on the page, in drawing order: the box around the pixels you can actually see
 * (cut to the panel edge, without clear borders), so a big transparent picture does not cover the images below it.
 * The stage must already be in export mode.
 */
export function measureImageHoverAreas(stage: Konva.Stage, page: ProjectPage, band?: PageBand): ImageHoverArea[] {
  const shiftY = band?.y ?? 0;
  const shiftX = band?.x ?? 0;
  // All parts are hidden while measuring (not only the other images), so borders and text never count as the image.
  return drawPartsOneByOne(stage, collectPageParts(stage, page, band), (part, rect) => {
    const scale = Math.min(1, MEASURE_SIZE / Math.max(rect.width, rect.height));
    // A strip thinner than one pixel (an image cut off at a page border) has nothing to hover, and drawing it would fail.
    if (rect.width * scale < 1 || rect.height * scale < 1) {
      return null;
    }
    const canvas = stage.toCanvas({ ...rect, x: rect.x - shiftX, y: rect.y - shiftY, pixelRatio: scale });
    const context = canvas.getContext("2d");
    if (!context || canvas.width === 0 || canvas.height === 0) {
      return null;
    }
    const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (data[(y * width + x) * 4 + 3] > 24) {
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
      }
    }
    if (maxX < 0 || !part.hover) {
      return null;
    }
    const step = rect.width / width;
    const stepY = rect.height / height;
    const label = getHoverLabel(part.hover);
    return {
      rect: { x: rect.x + minX * step, y: rect.y + minY * stepY, width: (maxX - minX + 1) * step, height: (maxY - minY + 1) * stepY },
      label
    };
  }, "image");
}

const percent = (value: number, total: number) => `${((100 * value) / total).toFixed(4)}%`;

/** The pictures already in the document, with their number: each one is stored once, however often it is used. */
type PictureNumbers = Map<string, number>;

/**
 * The first use of a picture holds its data (`src`); every later use only names its number (`data-same`), and the
 * page's script fills it in when the page opens.
 */
function renderPictureSource(dataUrl: string, pictures: PictureNumbers): string {
  const known = pictures.get(dataUrl);
  if (known !== undefined) {
    return `data-same="${known}"`;
  }
  pictures.set(dataUrl, pictures.size);
  return `data-picture="${pictures.size - 1}" src="${dataUrl}"`;
}

function renderPiece(piece: HtmlPiece, page: { width: number; height: number }, pictures: PictureNumbers): string {
  const style = [
    `left:${percent(piece.rect.x, page.width)}`,
    `top:${percent(piece.rect.y, page.height)}`,
    `width:${percent(piece.rect.width, page.width)}`,
    `height:${percent(piece.rect.height, page.height)}`
  ].join(";");
  const source = renderPictureSource(piece.dataUrl, pictures);
  const hover = piece.hover;
  if (!hover) {
    return `<img class="piece ${piece.kind}" style="${style}" ${source} alt="">`;
  }
  const label = getHoverLabel(hover);
  const status = hover.missing ? " missing" : hover.temporary ? " temporary" : "";
  return `<img class="piece image${status}" style="${style}" ${source} alt="${escapeHtml(label)}" data-name="${escapeHtml(label)}">`;
}

/**
 * A chapter with paths: a reader that shows one path at a time (choose at each split), and a "Show all paths" view
 * with every column side by side. The reader is built by the page's script from copies of the columns.
 */
function renderPathsSection(page: HtmlPage, paths: HtmlPaths, index: number, name: string, hidden: string, pictures: PictureNumbers): string {
  const laneSize = { width: paths.laneWidth, height: page.height };
  const strips = paths.lanes
    .map((pieces, lane) => {
      const left = lane * (paths.laneWidth + paths.laneGap);
      const style = `left:${percent(left, page.width)};width:${percent(paths.laneWidth, page.width)};top:0;height:100%;background:${escapeHtml(page.background)}`;
      return `<div class="strip" style="${style}">
      ${pieces.map((piece) => renderPiece(piece, laneSize, pictures)).join("\n      ")}
    </div>`;
    })
    .join("\n    ");
  const svg = `<svg class="lines" viewBox="0 0 ${page.width} ${page.height}" preserveAspectRatio="none" aria-hidden="true">
      <defs><marker id="arrow-${index + 1}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#8b5cf6"/></marker></defs>
      ${paths.lines.links
        .map((link) => `<polyline points="${link.points.join(" ")}" marker-end="url(#arrow-${index + 1})"/>`)
        .join("\n      ")}
      ${paths.lines.labels
        .map((label) => `<text x="${label.x}" y="${label.y + 40}" text-anchor="middle">${escapeHtml(label.text)}</text>`)
        .join("\n      ")}
    </svg>`;
  const data = JSON.stringify({
    laneWidth: paths.laneWidth,
    height: page.height,
    panels: paths.panels,
    next: paths.next,
    choices: paths.choices,
    start: paths.start
  }).replace(/</g, "\\u003c");
  // The overview is about 400 px per column wide; with many columns it scrolls sideways in its own box.
  const graphWidth = Math.round((400 * page.width) / paths.laneWidth);
  return `<section class="page chapter paths" id="page-${index + 1}"${hidden}>
  <div class="paths-head"><h2>${name}</h2><label class="show-all"><input type="checkbox"> Show all paths</label></div>
  <div class="reader" aria-label="${name}"></div>
  <div class="graph-box" hidden>
  <div class="graph" style="aspect-ratio:${page.width} / ${page.height};width:${graphWidth}px;background:#e2e8f0">
    ${strips}
    ${svg}
  </div>
  </div>
  <script type="application/json" class="paths-data">${data}</script>
</section>`;
}

/** A standalone web page: every page is a stack of separate pictures, and hovering an image shows its name. */
export function renderHtmlDocument(projectName: string, pages: HtmlPage[]): string {
  const title = escapeHtml(projectName);
  // With webtoon chapters, the document shows one page or chapter at a time, picked in a button bar at the top.
  const tabbed = pages.some((page) => page.chapter);
  const pictures: PictureNumbers = new Map();
  const pageMarkup = pages
    .map((page, index) => {
      const name = escapeHtml(page.name || `Page ${index + 1}`);
      // A fixed base size (not tied to the window), so browser zoom (Ctrl + / Ctrl -) makes pages bigger and smaller.
      // Portrait A4 comes out about 800 px wide, landscape about 1130 px. A chapter is a strip 800 px wide, like a webtoon app.
      const baseWidth = page.chapter ? 800 : Math.round(950 * Math.sqrt(page.width / page.height));
      const sheetStyle = `aspect-ratio:${page.width} / ${page.height};width:${baseWidth}px;background:${escapeHtml(page.background)}`;
      const hidden = tabbed && index > 0 ? " hidden" : "";
      if (page.paths) {
        return renderPathsSection(page, page.paths, index, name, hidden, pictures);
      }
      return `<section class="page${page.chapter ? " chapter" : ""}" id="page-${index + 1}"${hidden}>
  <h2>${name}</h2>
  <div class="sheet" style="${sheetStyle}" role="img" aria-label="${name}">
    ${page.pieces.map((piece) => renderPiece(piece, page, pictures)).join("\n    ")}
  </div>
</section>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    body { margin: 0; padding: 2rem; background: #e5e7eb; color: #111827; font: 16px system-ui, sans-serif; }
    main { width: fit-content; min-width: 100%; }
    .page { margin: 0 auto 2rem; }
    h2 { font-size: 1rem; font-weight: 600; }
    .sheet { position: relative; flex: none; margin: 0 auto; overflow: hidden; box-shadow: 0 8px 30px #0003; }
    .piece { position: absolute; display: block; max-width: none; pointer-events: none; user-select: none; }
    .piece.image { pointer-events: auto; }
    .piece.image.hover { filter: drop-shadow(0 0 2px #2563eb) drop-shadow(0 0 2px #2563eb); }
    .piece.image.missing.hover { filter: drop-shadow(0 0 2px #ff00ff) drop-shadow(0 0 2px #ff00ff); }
    .piece.image.temporary.hover { filter: drop-shadow(0 0 2px #ffb000) drop-shadow(0 0 2px #ffb000); }
    #tip { position: fixed; z-index: 10; display: none; max-width: 320px; padding: 4px 8px; border-radius: 6px; background: #111827; color: #fff; font-size: 13px; pointer-events: none; }
    #tip.missing { background: #ff00ff; color: #111; font-weight: 700; }
    #tip.temporary { background: #ffb000; color: #111; font-weight: 700; }
    .sheet { max-width: 100%; }
    .tabs { position: sticky; top: 0; z-index: 5; display: flex; flex-wrap: wrap; gap: 6px; margin: -2rem -2rem 1rem; padding: 10px 2rem; background: #f3f4f6ee; border-bottom: 1px solid #d1d5db; backdrop-filter: blur(6px); }
    .tabs button { padding: 6px 12px; border: 1px solid #d1d5db; border-radius: 999px; background: #fff; color: #111827; font: inherit; font-size: 14px; cursor: pointer; }
    .tabs button[aria-current="true"] { background: #111827; border-color: #111827; color: #fff; }
    .tabs .tag { margin-left: 4px; padding: 0 6px; border-radius: 999px; background: #8b5cf6; color: #fff; font-size: 11px; }
    .page.chapter .sheet { box-shadow: 0 0 0 1px #0001; }
    .paths-head { display: flex; align-items: center; justify-content: space-between; gap: 1rem; width: 800px; max-width: 100%; margin: 0 auto; }
    .show-all { font-size: 14px; cursor: pointer; user-select: none; }
    .reader { width: 800px; max-width: 100%; margin: 0 auto; }
    .window { position: relative; overflow: hidden; width: 100%; }
    .strip { position: absolute; overflow: hidden; }
    .graph-box { width: min(100%, calc(100vw - 4rem)); margin: 0 auto; overflow-x: auto; }
    .graph { position: relative; margin: 0 auto; overflow: hidden; max-width: none; }
    .lines { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
    .lines polyline { fill: none; stroke: #8b5cf6; stroke-width: 3px; vector-effect: non-scaling-stroke; }
    .lines text { fill: #5b21b6; font: 700 30px system-ui, sans-serif; paint-order: stroke; stroke: #fff; stroke-width: 6px; }
    .choices { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; padding: 16px; background: #ede9fe; }
    .choices button, .path-end button { padding: 8px 16px; border: 1px solid #8b5cf6; border-radius: 999px; background: #fff; color: #5b21b6; font: inherit; font-weight: 600; cursor: pointer; }
    .choices button[aria-pressed="true"] { background: #8b5cf6; color: #fff; }
    .path-end { padding: 16px; background: #f1f5f9; color: #475569; text-align: center; font-size: 14px; }
    @media print { body { padding: 0; background: white; } .tabs { display: none; } .page[hidden] { display: block; } .page { break-after: page; } .sheet { box-shadow: none; width: 100% !important; } #tip { display: none !important; } }
  </style>
</head>
<body>
  ${
    tabbed
      ? `<nav class="tabs" aria-label="Pages and chapters">
    ${pages
      .map(
        (page, index) =>
          `<button type="button" data-page="${index + 1}"${index === 0 ? ' aria-current="true"' : ""}>${escapeHtml(page.name || `Page ${index + 1}`)}${
            page.chapter ? ' <span class="tag">Chapter</span>' : ""
          }</button>`
      )
      .join("\n    ")}
  </nav>`
      : ""
  }
  <main>
    <h1>${title}</h1>
    ${pageMarkup}
  </main>
  <div id="tip"></div>
  <script>
    // Each picture is stored once in this file. Places that show it again get it from the first one.
    const pictures = {};
    document.querySelectorAll("img[data-picture]").forEach((img) => { pictures[img.dataset.picture] = img.getAttribute("src"); });
    document.querySelectorAll("img[data-same]").forEach((img) => { img.src = pictures[img.dataset.same]; });
    // The button bar (projects with chapters) shows one page or chapter at a time.
    document.querySelectorAll(".tabs button").forEach((button) => {
      button.addEventListener("click", () => {
        document.querySelectorAll(".tabs button").forEach((other) => other.removeAttribute("aria-current"));
        button.setAttribute("aria-current", "true");
        document.querySelectorAll("main .page").forEach((section) => {
          section.hidden = section.id !== "page-" + button.dataset.page;
        });
        window.scrollTo(0, 0);
      });
    });
    // Chapters with paths: show one path, with buttons to choose where it goes at each split.
    document.querySelectorAll(".page.paths").forEach((section) => {
      const data = JSON.parse(section.querySelector(".paths-data").textContent);
      const reader = section.querySelector(".reader");
      const graph = section.querySelector(".graph");
      const graphBox = section.querySelector(".graph-box");
      const strips = Array.from(graph.querySelectorAll(".strip"));
      const byId = {};
      data.panels.forEach((panel) => { byId[panel.id] = panel; });
      let picks = [];
      section.querySelector(".show-all input").addEventListener("change", (event) => {
        graphBox.hidden = !event.target.checked;
        reader.hidden = event.target.checked;
      });
      function windowFor(run) {
        const box = document.createElement("div");
        const height = run.bottom - run.top;
        box.className = "window";
        box.style.aspectRatio = data.laneWidth + " / " + height;
        const strip = strips[run.lane].cloneNode(true);
        strip.style.left = "0";
        strip.style.width = "100%";
        strip.style.top = (-100 * run.top / height) + "%";
        strip.style.height = (100 * data.height / height) + "%";
        box.appendChild(strip);
        return box;
      }
      function message(text) {
        const box = document.createElement("div");
        box.className = "path-end";
        box.textContent = text;
        return box;
      }
      function render() {
        reader.textContent = "";
        let current = data.start;
        let run = null;
        let pick = 0;
        let seen = new Set();
        const flush = () => { if (run) reader.appendChild(windowFor(run)); run = null; };
        for (let steps = 0; current && steps < 5000; steps += 1) {
          const panel = byId[current];
          if (run && run.lane === panel.lane && Math.abs(run.bottom - panel.cropTop) < 0.5) {
            run.bottom = panel.cropBottom;
          } else {
            flush();
            run = { lane: panel.lane, top: panel.cropTop, bottom: panel.cropBottom };
          }
          seen.add(current);
          const next = data.next[current] || [];
          if (next.length === 0) {
            flush();
            reader.appendChild(message("The end of this path."));
            return;
          }
          if (next.length === 1) {
            if (seen.has(next[0])) {
              flush();
              reader.appendChild(message("This path goes back to an earlier panel."));
              return;
            }
            current = next[0];
            continue;
          }
          flush();
          const index = pick;
          const chosen = picks[index];
          const row = document.createElement("div");
          row.className = "choices";
          next.forEach((id) => {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = data.choices[id];
            button.setAttribute("aria-pressed", id === chosen ? "true" : "false");
            button.addEventListener("click", () => { picks = picks.slice(0, index).concat([id]); render(); });
            row.appendChild(button);
          });
          reader.appendChild(row);
          if (!chosen) return;
          pick += 1;
          seen = new Set();
          current = chosen;
        }
        flush();
      }
      render();
    });
    // Hovering an image shows its name next to the mouse. Clear (transparent) parts of a picture
    // let the mouse through to the image below, like clicks in the editor.
    const tip = document.getElementById("tip");
    const masks = new Map();
    let current = null;
    function isSolidAt(img, x, y) {
      let mask = masks.get(img);
      if (mask === undefined) {
        mask = null;
        try {
          const scale = Math.min(1, 600 / Math.max(img.naturalWidth, img.naturalHeight));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          const context = canvas.getContext("2d");
          context.drawImage(img, 0, 0, canvas.width, canvas.height);
          mask = { width: canvas.width, height: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
        } catch (error) {
          mask = null;
        }
        masks.set(img, mask);
      }
      if (!mask) return true;
      const box = img.getBoundingClientRect();
      const px = Math.min(mask.width - 1, Math.floor(((x - box.left) / box.width) * mask.width));
      const py = Math.min(mask.height - 1, Math.floor(((y - box.top) / box.height) * mask.height));
      return mask.data[(py * mask.width + px) * 4 + 3] > 24;
    }
    document.addEventListener("mousemove", (event) => {
      const hit = document.elementsFromPoint(event.clientX, event.clientY)
        .find((element) => element.classList && element.classList.contains("image") && isSolidAt(element, event.clientX, event.clientY)) || null;
      if (hit !== current) {
        if (current) current.classList.remove("hover");
        if (hit) hit.classList.add("hover");
        current = hit;
      }
      document.body.style.cursor = hit ? "help" : "";
      if (!hit) { tip.style.display = "none"; return; }
      tip.textContent = hit.dataset.name;
      tip.className = hit.classList.contains("missing") ? "missing" : hit.classList.contains("temporary") ? "temporary" : "";
      tip.style.display = "block";
      tip.style.left = Math.min(event.clientX + 14, window.innerWidth - tip.offsetWidth - 8) + "px";
      tip.style.top = (event.clientY + 16) + "px";
    });
  </script>
</body>
</html>`;
}
