import Konva from "konva";
import { ImageItem, Panel, ProjectPage } from "../types";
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

/** A horizontal band of the page, for drawing long chapters in slices: from `y`, `height` tall. */
export type PageBand = { y: number; height: number };

/**
 * Finds every drawable part of the page on the stage, in drawing order (bottom to top), cut to the band
 * (the whole page when no band is given). Rectangles are in page coordinates.
 */
function collectPageParts(stage: Konva.Stage, page: ProjectPage, band?: PageBand): PagePart[] {
  const pageRect: Rect = band
    ? { x: 0, y: band.y, width: page.canvas.width, height: band.height }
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
  const pieces = drawPartsOneByOne(stage, collectPageParts(stage, page, band), (part, rect) => ({
    kind: part.kind,
    rect,
    dataUrl: stage.toDataURL({ ...rect, y: rect.y - shiftY, pixelRatio: PIECE_PIXEL_RATIO, mimeType: "image/png" }),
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
  // All parts are hidden while measuring (not only the other images), so borders and text never count as the image.
  return drawPartsOneByOne(stage, collectPageParts(stage, page, band), (part, rect) => {
    const scale = Math.min(1, MEASURE_SIZE / Math.max(rect.width, rect.height));
    const canvas = stage.toCanvas({ ...rect, y: rect.y - shiftY, pixelRatio: scale });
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

function renderPiece(piece: HtmlPiece, page: HtmlPage): string {
  const style = [
    `left:${percent(piece.rect.x, page.width)}`,
    `top:${percent(piece.rect.y, page.height)}`,
    `width:${percent(piece.rect.width, page.width)}`,
    `height:${percent(piece.rect.height, page.height)}`
  ].join(";");
  const hover = piece.hover;
  if (!hover) {
    return `<img class="piece ${piece.kind}" style="${style}" src="${piece.dataUrl}" alt="">`;
  }
  const label = getHoverLabel(hover);
  const status = hover.missing ? " missing" : hover.temporary ? " temporary" : "";
  return `<img class="piece image${status}" style="${style}" src="${piece.dataUrl}" alt="${escapeHtml(label)}" data-name="${escapeHtml(label)}">`;
}

/** A standalone web page: every page is a stack of separate pictures, and hovering an image shows its name. */
export function renderHtmlDocument(projectName: string, pages: HtmlPage[]): string {
  const title = escapeHtml(projectName);
  // With webtoon chapters, the document shows one page or chapter at a time, picked in a button bar at the top.
  const tabbed = pages.some((page) => page.chapter);
  const pageMarkup = pages
    .map((page, index) => {
      const name = escapeHtml(page.name || `Page ${index + 1}`);
      // A fixed base size (not tied to the window), so browser zoom (Ctrl + / Ctrl -) makes pages bigger and smaller.
      // Portrait A4 comes out about 800 px wide, landscape about 1130 px. A chapter is a strip 800 px wide, like a webtoon app.
      const baseWidth = page.chapter ? 800 : Math.round(950 * Math.sqrt(page.width / page.height));
      const sheetStyle = `aspect-ratio:${page.width} / ${page.height};width:${baseWidth}px;background:${escapeHtml(page.background)}`;
      const hidden = tabbed && index > 0 ? " hidden" : "";
      return `<section class="page${page.chapter ? " chapter" : ""}" id="page-${index + 1}"${hidden}>
  <h2>${name}</h2>
  <div class="sheet" style="${sheetStyle}" role="img" aria-label="${name}">
    ${page.pieces.map((piece) => renderPiece(piece, page)).join("\n    ")}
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
