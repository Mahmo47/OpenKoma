import { v4 as uuidv4 } from "uuid";
import type { CropConfig, ImageItem, Panel, PanelShape } from "../types";
import { getPanelCenter, normalizePanelRotation, normalizePanelShape, rotatePointAround } from "./panelGeometry";
import { getFillLayout, getImageItemBox } from "./panelRender";
import { clamp, createPanel } from "./project";

/** Edits to panels and images that the editor's buttons and Claude share. They change nothing in place. */

/** Converts a point from a panel's own coordinates to page coordinates (rotation included, skew ignored). */
export function panelPointToPage(panel: Panel, point: { x: number; y: number }) {
  const center = getPanelCenter(panel);
  return rotatePointAround({ x: panel.x + point.x, y: panel.y + point.y }, center, panel.rotation);
}

export function pagePointToPanel(panel: Panel, point: { x: number; y: number }) {
  const center = getPanelCenter(panel);
  const unrotated = rotatePointAround(point, center, -panel.rotation);
  return { x: unrotated.x - panel.x, y: unrotated.y - panel.y };
}

/**
 * The image as a page image: same spot, size, and turn as it is drawn now (a panel's position and rotation included).
 * A fill image becomes a normal image of the size it is drawn at.
 */
export function toPageImage(item: ImageItem, panel: Panel | undefined): ImageItem {
  if (!panel) {
    return { ...item };
  }
  const box = getImageItemBox(item, panel);
  const center = panelPointToPage(panel, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  return {
    ...item,
    x: center.x - box.width / 2,
    y: center.y - box.height / 2,
    width: box.width,
    height: box.height,
    rotation: normalizePanelRotation((item.fill ? 0 : item.rotation) + panel.rotation),
    fill: undefined
  };
}

/** A page image as a panel image: same spot on the page, in the panel's coordinates. */
export function toPanelImage(item: ImageItem, panel: Panel): ImageItem {
  const center = pagePointToPanel(panel, { x: item.x + item.width / 2, y: item.y + item.height / 2 });
  return {
    ...item,
    x: center.x - item.width / 2,
    y: center.y - item.height / 2,
    rotation: normalizePanelRotation(item.rotation - panel.rotation)
  };
}

/** A fill image as a normal image, starting from where it is drawn (used before its box changes). */
export function unfillImage(item: ImageItem, panel: Panel | undefined): ImageItem {
  if (!item.fill) {
    return item;
  }
  const { x, y, width, height } = getImageItemBox(item, panel);
  return { ...item, x, y, width, height, fill: undefined };
}

/** Lets an image cover its whole panel, also when the panel is resized. */
export function fillPanelWithImage(item: ImageItem, panel: Panel | undefined): ImageItem {
  const box = panel ? getFillLayout(panel, item.image) : null;
  return { ...item, ...(box ? { x: box.x, y: box.y, width: box.width, height: box.height } : {}), rotation: 0, fill: true };
}

/** Shows only a part of the picture (in the picture's own pixels). */
export function cropImage(item: ImageItem, crop: CropConfig): ImageItem {
  const naturalWidth = Math.max(1, item.image.naturalWidth ?? item.width);
  const naturalHeight = Math.max(1, item.image.naturalHeight ?? item.height);
  const width = clamp(crop.width, 1, naturalWidth);
  const height = clamp(crop.height, 1, naturalHeight);
  return {
    ...item,
    image: {
      ...item.image,
      crop: {
        x: clamp(crop.x, 0, Math.max(0, naturalWidth - width)),
        y: clamp(crop.y, 0, Math.max(0, naturalHeight - height)),
        width,
        height,
        scale: clamp(crop.scale, 0.1, 4)
      }
    }
  };
}

/** Moves an image one step in front of or behind its neighbor, or all the way. Lists go bottom to top. */
export function reorderImage(items: ImageItem[], id: string, to: "front" | "back" | "forward" | "backward"): ImageItem[] {
  const index = items.findIndex((item) => item.id === id);
  const target = to === "front" ? items.length - 1 : to === "back" ? 0 : to === "forward" ? index + 1 : index - 1;
  if (index < 0 || target === index || target < 0 || target >= items.length) {
    return items;
  }
  const list = [...items];
  const [item] = list.splice(index, 1);
  list.splice(target, 0, item);
  return list;
}

type SplitPanelGeometry = {
  x: number;
  y: number;
  width: number;
  height: number;
  shape: PanelShape;
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function splitPanelIntoGridGeometry(target: Panel, rows: number, cols: number, innerGap: number): SplitPanelGeometry[] {
  const safeRows = Math.max(1, Math.floor(rows));
  const safeCols = Math.max(1, Math.floor(cols));
  const safeGap = Math.max(0, innerGap);
  const availableHeight = target.height - safeGap * (safeRows - 1);
  const rowHeight = Math.max(24, Math.floor(availableHeight / safeRows));
  const shape = normalizePanelShape(target.shape, target.width);
  const topLeftX = shape.topLeft * target.width;
  const topRightX = shape.topRight * target.width;
  const bottomLeftX = shape.bottomLeft * target.width;
  const bottomRightX = shape.bottomRight * target.width;
  const referenceHeight = Math.max(1, target.height);
  const output: SplitPanelGeometry[] = [];

  for (let row = 0; row < safeRows; row += 1) {
    const rowY = row * (rowHeight + safeGap);
    const rowBottomY = rowY + rowHeight;
    const topRatio = clamp(rowY / referenceHeight, 0, 1);
    const bottomRatio = clamp(rowBottomY / referenceHeight, 0, 1);
    const rowLeftTop = lerp(topLeftX, bottomLeftX, topRatio);
    const rowRightTop = lerp(topRightX, bottomRightX, topRatio);
    const rowLeftBottom = lerp(topLeftX, bottomLeftX, bottomRatio);
    const rowRightBottom = lerp(topRightX, bottomRightX, bottomRatio);
    const availableTopWidth = rowRightTop - rowLeftTop - safeGap * (safeCols - 1);
    const availableBottomWidth = rowRightBottom - rowLeftBottom - safeGap * (safeCols - 1);
    const topCellWidth = Math.max(24, Math.floor(availableTopWidth / safeCols));
    const bottomCellWidth = Math.max(24, Math.floor(availableBottomWidth / safeCols));

    for (let col = 0; col < safeCols; col += 1) {
      const topStart = rowLeftTop + col * (topCellWidth + safeGap);
      const topEnd = topStart + topCellWidth;
      const bottomStart = rowLeftBottom + col * (bottomCellWidth + safeGap);
      const bottomEnd = bottomStart + bottomCellWidth;
      const minX = Math.min(topStart, bottomStart);
      const maxX = Math.max(topEnd, bottomEnd);
      const width = Math.max(24, maxX - minX);

      output.push({
        x: minX,
        y: rowY,
        width,
        height: rowHeight,
        shape: normalizePanelShape(
          {
            topLeft: (topStart - minX) / width,
            topRight: (topEnd - minX) / width,
            bottomRight: (bottomEnd - minX) / width,
            bottomLeft: (bottomStart - minX) / width
          },
          width
        )
      });
    }
  }

  return output;
}

/**
 * Splits a panel into a grid of new panels with the same tilt, skew, and style. The old panel goes away, and the
 * images in it too. `ids` names the new panels, row by row.
 */
export function splitPanel(target: Panel, rows: number, cols: number, ids: string[] = []): Panel[] {
  const center = getPanelCenter(target);
  const rotation = normalizePanelRotation(target.rotation);
  return splitPanelIntoGridGeometry(target, rows, cols, Math.max(4, target.gap)).map((geometry, index) => {
    const localCenter = { x: target.x + geometry.x + geometry.width / 2, y: target.y + geometry.y + geometry.height / 2 };
    const rotatedCenter = rotatePointAround(localCenter, center, rotation);
    return createPanel({
      id: ids[index] ?? uuidv4(),
      x: rotatedCenter.x - geometry.width / 2,
      y: rotatedCenter.y - geometry.height / 2,
      width: geometry.width,
      height: geometry.height,
      rotation,
      shape: geometry.shape,
      borderColor: target.borderColor,
      borderRadius: target.borderRadius,
      borderWidth: target.borderWidth,
      gap: target.gap,
      parentId: target.id
    });
  });
}
