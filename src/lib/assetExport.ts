import { ImageItem, ProjectPage } from "../types";
import { getImageItemBox } from "./panelRender";
import { getPanelCanvasPoint, normalizePanelRotation } from "./panelGeometry";

/** Where a missing asset sits on its page: its center, size, and rotation (page pixels and degrees). */
export type AssetMarker = {
  name: string;
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  rotation: number;
};

function getAssetName(item: ImageItem): string {
  return item.image.placeholder?.trim() || item.name.trim() || "Missing asset";
}

/** All missing assets on a page, in drawing order (panels first, then images on the page). */
export function collectAssetMarkers(page: ProjectPage): AssetMarker[] {
  const markers: AssetMarker[] = [];
  for (const panel of page.panels) {
    for (const item of panel.images) {
      if (item.image.placeholder === undefined) {
        continue;
      }
      const box = getImageItemBox(item, panel);
      const center = getPanelCanvasPoint(panel, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
      markers.push({
        name: getAssetName(item),
        centerX: center.x,
        centerY: center.y,
        width: box.width,
        height: box.height,
        rotation: normalizePanelRotation((item.fill ? 0 : item.rotation) + panel.rotation)
      });
    }
  }
  for (const item of page.images) {
    if (item.image.placeholder === undefined) {
      continue;
    }
    markers.push({
      name: getAssetName(item),
      centerX: item.x + item.width / 2,
      centerY: item.y + item.height / 2,
      width: item.width,
      height: item.height,
      rotation: normalizePanelRotation(item.rotation)
    });
  }
  return markers;
}

/** Names of the temporary images on a page (stand-ins still to be replaced), in drawing order. */
export function collectTemporaryImageNames(page: ProjectPage): string[] {
  const items = [...page.panels.flatMap((panel) => panel.images), ...page.images];
  return items.filter((item) => item.temporary && item.image.placeholder === undefined).map((item) => item.name.trim() || "Image");
}

const HTML_ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ENTITIES[character]);
}

/** Text for a PDF string as UTF-16 hex, so any language works (used for tooltips). */
export function toPdfUnicodeHex(text: string): string {
  let hex = "<FEFF";
  for (let index = 0; index < text.length; index += 1) {
    hex += text.charCodeAt(index).toString(16).padStart(4, "0").toUpperCase();
  }
  return `${hex}>`;
}

/** True when jsPDF's built-in fonts can write the text (Latin letters only); other text is drawn as an image instead. */
export function fitsStandardPdfFont(text: string): boolean {
  return /^[\x20-\x7E -ÿ]*$/.test(text);
}

type PdfModule = typeof import("jspdf");
type PdfDoc = InstanceType<PdfModule["jsPDF"]>;

/**
 * Adds an invisible, read-only form field over each image on the current PDF page, in drawing order (the top image wins).
 * Its tooltip (/TU) shows the image's name when hovering in Adobe Acrobat, Firefox, and other viewers that support it.
 */
export function addPdfImageTooltips(
  pdf: PdfModule,
  doc: PdfDoc,
  areas: Array<{ rect: { x: number; y: number; width: number; height: number }; label: string }>,
  pageNumber: number
) {
  areas.forEach((area, index) => {
    const field = new pdf.AcroFormButton();
    field.fieldName = `image_p${pageNumber}_${index + 1}`;
    field.x = area.rect.x;
    field.y = area.rect.y;
    field.width = area.rect.width;
    field.height = area.rect.height;
    field.readOnly = true;
    field.showWhenPrinted = false;
    // jsPDF has no tooltip option, but it writes every fixed own property of a field into the PDF.
    Object.defineProperty(field, "TU", { value: toPdfUnicodeHex(area.label), configurable: false, writable: true, enumerable: true });
    doc.addField(field);
  });
}

/** Per exported page: its missing assets and its temporary images. Pages with neither are left out. */
export type MissingAssetsByPage = Array<{ pageNumber: number; pageName: string; missing: string[]; temporary: string[] }>;

type ListLine = { text: string; size: number; bold: boolean; indent: number; gapBefore: number };

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

/** One section of the list: a title, a count line, and the names grouped by page. */
function buildSection(
  entries: MissingAssetsByPage,
  pick: (entry: MissingAssetsByPage[number]) => string[],
  title: string,
  summary: (total: number) => string,
  unit: number,
  isFirst: boolean
): ListLine[] {
  const total = entries.reduce((sum, entry) => sum + pick(entry).length, 0);
  if (total === 0) {
    return [];
  }
  const lines: ListLine[] = [
    { text: title, size: unit * 1.6, bold: true, indent: 0, gapBefore: isFirst ? 0 : unit * 2.2 },
    { text: summary(total), size: unit * 0.8, bold: false, indent: 0, gapBefore: unit * 0.4 }
  ];
  for (const entry of entries) {
    const names = pick(entry);
    if (names.length === 0) {
      continue;
    }
    const pageName = entry.pageName.trim();
    // Pages keep their default name "Page N" unless renamed; only show a name that adds something.
    const heading = pageName && pageName !== `Page ${entry.pageNumber}` ? `Page ${entry.pageNumber}: ${pageName}` : `Page ${entry.pageNumber}`;
    lines.push({ text: heading, size: unit, bold: true, indent: 0, gapBefore: unit * 1.2 });
    for (const name of names) {
      lines.push({ text: `- ${name}`, size: unit * 0.85, bold: false, indent: unit, gapBefore: unit * 0.35 });
    }
  }
  return lines;
}

function buildListLines(entries: MissingAssetsByPage, pageWidth: number): ListLine[] {
  const unit = pageWidth / 36;
  const missing = buildSection(
    entries,
    (entry) => entry.missing,
    "Missing assets",
    (total) => `${plural(total, "asset still needs", "assets still need")} a real image.`,
    unit,
    true
  );
  const temporary = buildSection(
    entries,
    (entry) => entry.temporary,
    "Temporary images (to replace)",
    (total) => `${plural(total, "image is a stand-in", "images are stand-ins")} for the final art.`,
    unit,
    missing.length === 0
  );
  return [...missing, ...temporary];
}

/** Splits the list into pages that fit, and gives each line its y position. */
function layoutListPages(lines: ListLine[], pageHeight: number, margin: number) {
  const pages: Array<Array<ListLine & { y: number }>> = [[]];
  let y = margin;
  for (const line of lines) {
    const next = y + line.gapBefore + line.size;
    if (next > pageHeight - margin && pages[pages.length - 1].length > 0) {
      pages.push([]);
      y = margin;
    }
    y += (pages[pages.length - 1].length > 0 ? line.gapBefore : 0) + line.size;
    pages[pages.length - 1].push({ ...line, y });
  }
  return pages;
}

/**
 * Adds one or more pages at the end of the PDF listing the missing assets, then the temporary images, by page.
 * Uses real text when the names fit the built-in PDF font; otherwise (for example Chinese or Japanese names)
 * the list is drawn as an image so every character shows up.
 */
export function addMissingAssetsPages(doc: PdfDoc, entries: MissingAssetsByPage, pageWidth: number, pageHeight: number) {
  if (entries.every((entry) => entry.missing.length === 0 && entry.temporary.length === 0)) {
    return;
  }
  const margin = pageWidth / 16;
  const maxTextWidth = pageWidth - margin * 2;
  const lines = buildListLines(entries, pageWidth);
  const pages = layoutListPages(lines, pageHeight, margin);
  const orientation = pageWidth > pageHeight ? "landscape" : "portrait";
  const useText = lines.every((line) => fitsStandardPdfFont(line.text));

  for (const page of pages) {
    doc.addPage([pageWidth, pageHeight], orientation);
    if (useText) {
      doc.setTextColor(17, 17, 17);
      for (const line of page) {
        doc.setFont("helvetica", line.bold ? "bold" : "normal");
        doc.setFontSize(line.size);
        const text = doc.splitTextToSize(line.text, maxTextWidth - line.indent)[0] ?? line.text;
        doc.text(text, margin + line.indent, line.y);
      }
      continue;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(pageWidth);
    canvas.height = Math.round(pageHeight);
    const context = canvas.getContext("2d");
    if (!context) {
      continue;
    }
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#111111";
    context.textBaseline = "alphabetic";
    for (const line of page) {
      context.font = `${line.bold ? "700" : "400"} ${line.size}px "Noto Sans SC", "Segoe UI", sans-serif`;
      context.fillText(line.text, margin + line.indent, line.y, maxTextWidth - line.indent);
    }
    doc.addImage(canvas.toDataURL("image/png"), "PNG", 0, 0, pageWidth, pageHeight, undefined, "FAST");
  }
}
