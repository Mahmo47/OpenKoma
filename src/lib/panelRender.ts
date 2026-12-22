import { CropConfig, ImageItem, Panel, PanelImage, PanelImageLayer } from "../types";
import { drawRoundedPolygonPath, getInsetPanelLocalPoints, getPolygonBounds } from "./panelGeometry";

export type PathDrawingContext = Pick<CanvasRenderingContext2D, "moveTo" | "lineTo" | "quadraticCurveTo">;

type ImageSize = {
  width: number;
  height: number;
};

type CropRect = Pick<CropConfig, "x" | "y" | "width" | "height">;

export function drawPanelPath(
  context: PathDrawingContext,
  panel: Pick<Panel, "width" | "height" | "shape" | "borderRadius">,
  inset = 0
) {
  const points = getInsetPanelLocalPoints(panel, inset);
  drawRoundedPolygonPath(context, points, Math.max(0, panel.borderRadius - inset));
}

export function getPanelImageLayout(panel: Panel, imageSize: ImageSize) {
  if (!panel.image) {
    return null;
  }

  const clipPoints = getInsetPanelLocalPoints(panel, panel.gap);
  const clipBounds = getPolygonBounds(clipPoints);
  const innerWidth = clipBounds.width;
  const innerHeight = clipBounds.height;

  const crop = panel.image.crop;
  const sourceWidth = crop?.width ?? panel.image.naturalWidth ?? imageSize.width;
  const sourceHeight = crop?.height ?? panel.image.naturalHeight ?? imageSize.height;
  const coverScale = Math.max(innerWidth / Math.max(1, sourceWidth), innerHeight / Math.max(1, sourceHeight));
  const drawScale = coverScale * (crop?.scale ?? 1);
  const cropRect: CropRect | undefined = crop
    ? {
        x: crop.x,
        y: crop.y,
        width: crop.width,
        height: crop.height
      }
    : undefined;

  return {
    offsetX: clipBounds.minX + (innerWidth - sourceWidth * drawScale) / 2,
    offsetY: clipBounds.minY + (innerHeight - sourceHeight * drawScale) / 2,
    drawWidth: sourceWidth * drawScale,
    drawHeight: sourceHeight * drawScale,
    cropRect
  };
}

export function getPanelImageLayerLayout(panel: Panel, layer: PanelImageLayer, imageSize: ImageSize) {
  const imageLayout = getPanelImageLayout(
    {
      ...panel,
      image: layer.image
    },
    imageSize
  );
  if (!imageLayout) {
    return null;
  }

  return {
    x: imageLayout.offsetX + panel.width / 2 + layer.x - (panel.width / 2) * layer.scale,
    y: imageLayout.offsetY + panel.height / 2 + layer.y - (panel.height / 2) * layer.scale,
    width: imageLayout.drawWidth * layer.scale,
    height: imageLayout.drawHeight * layer.scale,
    cropRect: imageLayout.cropRect
  };
}

export type ImageBox = {
  x: number;
  y: number;
  width: number;
  height: number;
  cropRect?: CropRect;
};

/** Where an image is drawn, in its parent's coordinates (the panel for panel images, the page for page images). */
export function getImageItemBox(item: ImageItem, panel?: Panel): ImageBox {
  if (item.fill && panel) {
    const layout = getFillLayout(panel, item.image);
    if (layout) {
      return layout;
    }
  }
  const crop = item.image.crop;
  return {
    x: item.x,
    y: item.y,
    width: item.width,
    height: item.height,
    cropRect: crop ? { x: crop.x, y: crop.y, width: crop.width, height: crop.height } : undefined
  };
}

/** The box that makes an image cover the whole panel (keeping its proportions), including its crop. */
export function getFillLayout(panel: Panel, image: PanelImage): ImageBox | null {
  const layout = getPanelImageLayout(
    { ...panel, image },
    { width: image.naturalWidth ?? panel.width, height: image.naturalHeight ?? panel.height }
  );
  if (!layout) {
    return null;
  }
  return {
    x: layout.offsetX,
    y: layout.offsetY,
    width: layout.drawWidth,
    height: layout.drawHeight,
    cropRect: layout.cropRect
  };
}

/** The new picture fits inside the old one's box, centered on the same spot; rotation, flips, and opacity stay. */
export function fitReplacementIntoBox(item: ImageItem, panel: Panel | undefined, image: PanelImage): ImageItem {
  const box = getImageItemBox(item, panel);
  const fitted = fitInside(box, image.naturalWidth ?? box.width, image.naturalHeight ?? box.height);
  return { ...item, image, ...fitted, fill: item.fill };
}

/** Size of an image scaled to fit inside a box (keeping proportions), centered in that box. */
export function fitInside(
  box: { x: number; y: number; width: number; height: number },
  imageWidth: number,
  imageHeight: number
): { x: number; y: number; width: number; height: number } {
  const scale = Math.min(box.width / Math.max(1, imageWidth), box.height / Math.max(1, imageHeight));
  const width = Math.max(1, imageWidth * scale);
  const height = Math.max(1, imageHeight * scale);
  return {
    x: box.x + (box.width - width) / 2,
    y: box.y + (box.height - height) / 2,
    width,
    height
  };
}
