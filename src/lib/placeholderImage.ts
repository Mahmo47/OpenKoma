import { PanelImage } from "../types";

const LONG_SIDE = 1200;
const MAX_NAME_LENGTH = 120;

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
    return entities[character];
  });
}

/** Breaks the name into lines of roughly `maxChars`, so long names stay readable (SVG text does not wrap). */
function wrapText(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > maxChars && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) {
    lines.push(current);
  }
  return lines.length > 0 ? lines.slice(0, 6) : ["Missing asset"];
}

export function normalizePlaceholderName(name: string): string {
  return name.slice(0, MAX_NAME_LENGTH);
}

/**
 * Builds an asset picture: a magenta and black checkerboard with an arrow pointing right and the name on a white label.
 * The editor draws assets itself (so they stretch nicely); this SVG is what gets stored in project files,
 * so the asset still looks right anywhere else, and it can later be swapped for the real file.
 */
export function createPlaceholderImage(name: string, aspectRatio = 1): PanelImage {
  const safeRatio = Number.isFinite(aspectRatio) && aspectRatio > 0 ? Math.min(4, Math.max(0.25, aspectRatio)) : 1;
  const width = Math.round(safeRatio >= 1 ? LONG_SIDE : LONG_SIDE * safeRatio);
  const height = Math.round(safeRatio >= 1 ? LONG_SIDE / safeRatio : LONG_SIDE);
  const label = normalizePlaceholderName(name).trim() || "Missing asset";

  const shortSide = Math.min(width, height);
  const cell = Math.round(shortSide / 6);
  const fontSize = Math.round(Math.max(28, Math.min(110, shortSide * 0.09)));
  const maxChars = Math.max(8, Math.floor((width * 0.75) / (fontSize * 0.6)));
  const lines = wrapText(label, maxChars);
  const lineHeight = fontSize * 1.2;
  const boxWidth = Math.min(width * 0.85, Math.max(...lines.map((line) => line.length)) * fontSize * 0.62 + fontSize);
  const boxHeight = lines.length * lineHeight + fontSize * 0.6;
  const labelCenterY = height * 0.83;
  const firstLineY = labelCenterY - ((lines.length - 1) * lineHeight) / 2 + fontSize * 0.35;

  const centerY = height / 2;
  const left = width * 0.1;
  const right = width * 0.9;
  const headHalf = Math.min(height * 0.22, (right - left) * 0.3);
  const headLength = Math.min((right - left) * 0.45, headHalf * 1.3);
  const shaftHalf = headHalf * 0.42;
  const arrow = [
    [left, centerY - shaftHalf],
    [right - headLength, centerY - shaftHalf],
    [right - headLength, centerY - headHalf],
    [right, centerY],
    [right - headLength, centerY + headHalf],
    [right - headLength, centerY + shaftHalf],
    [left, centerY + shaftHalf]
  ]
    .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");

  const textLines = lines
    .map((line, index) => `<tspan x="${width / 2}" y="${(firstLineY + index * lineHeight).toFixed(1)}">${escapeXml(line)}</tspan>`)
    .join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs><pattern id="c" width="${cell * 2}" height="${cell * 2}" patternUnits="userSpaceOnUse"><rect width="${cell * 2}" height="${cell * 2}" fill="#111111"/><rect width="${cell}" height="${cell}" fill="#ff00ff"/><rect x="${cell}" y="${cell}" width="${cell}" height="${cell}" fill="#ff00ff"/></pattern></defs>
<rect width="${width}" height="${height}" fill="url(#c)"/>
<polygon points="${arrow}" fill="#ffffff" stroke="#111111" stroke-width="${Math.max(2, shortSide * 0.015).toFixed(1)}" stroke-linejoin="round"/>
<rect x="${((width - boxWidth) / 2).toFixed(1)}" y="${(labelCenterY - boxHeight / 2).toFixed(1)}" width="${boxWidth.toFixed(1)}" height="${boxHeight.toFixed(1)}" rx="${(fontSize * 0.3).toFixed(1)}" fill="#ffffff" stroke="#111111" stroke-width="${Math.max(2, fontSize * 0.08).toFixed(1)}"/>
<text font-family="sans-serif" font-size="${fontSize}" font-weight="700" fill="#111111" text-anchor="middle">${textLines}</text>
</svg>`;

  return {
    original: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    naturalWidth: width,
    naturalHeight: height,
    mimeType: "image/svg+xml",
    preserveTransparency: false,
    placeholder: label
  };
}

/** Rebuilds a placeholder image with a new name, keeping its size and crop. */
export function renamePlaceholderImage(image: PanelImage, name: string): PanelImage {
  const ratio = (image.naturalWidth ?? 1) / Math.max(1, image.naturalHeight ?? 1);
  const next = createPlaceholderImage(name, ratio);
  return { ...next, placeholder: normalizePlaceholderName(name), crop: image.crop };
}
