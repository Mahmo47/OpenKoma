import { ComponentProps, useLayoutEffect, useRef } from "react";
import Konva from "konva";
import { Group, Image as KonvaImage, Label, Rect, Shape, Tag, Text } from "react-konva";
import useImage from "use-image";
import { ImageItem, Panel } from "../types";
import { drawPanelPath, getImageItemBox, ImageBox } from "../lib/panelRender";
import { shouldPreserveImageTransparency } from "../lib/imageFormat";
import { trackLoadingImage } from "../lib/stageRefresh";
import { isUnresolvedImageRef } from "../lib/store";

const SELECTION_COLOR = "#2563eb";
/** Color of the TEMP badge and of temporary images in exports (amber). */
const TEMP_COLOR = "#ffb000";

function getFileName(ref: string): string {
  if (ref.startsWith("blob:") || ref.startsWith("data:")) {
    return "";
  }
  const parts = ref.split(/[\\/]/);
  return parts[parts.length - 1] ?? "";
}

/**
 * Loads an image and reports whether its file is missing
 * (a project file that was not found on load, or a URL that failed to load).
 */
export function useImageSource(item: Pick<ImageItem, "image">) {
  const ref = item.image.original;
  const unresolved = isUnresolvedImageRef(ref);
  // Assets are drawn on the canvas (see AssetShape), so their stored picture does not need to load.
  const isAsset = item.image.placeholder !== undefined;
  const [element, status] = useImage(unresolved || isAsset ? "" : ref, "anonymous");
  // Pictures and exports of a page wait until its images are there.
  const isLoading = !unresolved && !isAsset && ref !== "" && status === "loading";
  useLayoutEffect(() => (isLoading ? trackLoadingImage() : undefined), [isLoading, ref]);
  if (isAsset) {
    return { element: undefined, missing: false };
  }
  const missing = unresolved || status === "failed";
  return { element: missing ? undefined : element, missing };
}

const HIT_MASK_MAX_SIDE = 512;
const HIT_ALPHA_THRESHOLD = 24;
type HitMask = {
  canvas: HTMLCanvasElement;
  tinted: Map<string, HTMLCanvasElement>;
};
// One small black-and-clear copy of each picture: opaque where the picture can be clicked. `null` if it can't be read.
const hitMasks = new WeakMap<HTMLImageElement, HitMask | null>();

function getHitMask(element: HTMLImageElement): HitMask | null {
  if (hitMasks.has(element)) {
    return hitMasks.get(element) ?? null;
  }
  let mask: HitMask | null = null;
  try {
    const naturalWidth = element.naturalWidth || element.width;
    const naturalHeight = element.naturalHeight || element.height;
    const scale = Math.min(1, HIT_MASK_MAX_SIDE / Math.max(1, naturalWidth, naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (context) {
      context.drawImage(element, 0, 0, canvas.width, canvas.height);
      const data = context.getImageData(0, 0, canvas.width, canvas.height);
      for (let index = 0; index < data.data.length; index += 4) {
        data.data[index] = 0;
        data.data[index + 1] = 0;
        data.data[index + 2] = 0;
        data.data[index + 3] = data.data[index + 3] > HIT_ALPHA_THRESHOLD ? 255 : 0;
      }
      context.putImageData(data, 0, 0);
      mask = { canvas, tinted: new Map() };
    }
  } catch {
    // The picture can't be read (for example a cross-origin file): the whole box stays clickable.
    mask = null;
  }
  hitMasks.set(element, mask);
  return mask;
}

/** The mask in the shape's hit color, which is how Konva knows which shape was clicked. */
function getTintedMask(mask: HitMask, colorKey: string): HTMLCanvasElement {
  const cached = mask.tinted.get(colorKey);
  if (cached) {
    return cached;
  }
  const canvas = document.createElement("canvas");
  canvas.width = mask.canvas.width;
  canvas.height = mask.canvas.height;
  const context = canvas.getContext("2d");
  if (context) {
    context.drawImage(mask.canvas, 0, 0);
    context.globalCompositeOperation = "source-in";
    context.fillStyle = colorKey;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  mask.tinted.set(colorKey, canvas);
  return canvas;
}

/**
 * Hit area for pictures with transparency: only the visible pixels can be clicked,
 * so clicks on clear parts go through to what is below.
 */
function makeTransparentHitFunc(element: HTMLImageElement, box: ImageBox) {
  return (context: Konva.Context, shape: Konva.Shape) => {
    const mask = getHitMask(element);
    if (!mask) {
      context.beginPath();
      context.rect(0, 0, box.width, box.height);
      context.closePath();
      context.fillStrokeShape(shape);
      return;
    }
    const native = context._context as CanvasRenderingContext2D;
    const scaleX = mask.canvas.width / Math.max(1, element.naturalWidth || element.width);
    const scaleY = mask.canvas.height / Math.max(1, element.naturalHeight || element.height);
    const crop = box.cropRect ?? {
      x: 0,
      y: 0,
      width: element.naturalWidth || element.width,
      height: element.naturalHeight || element.height
    };
    const smoothing = native.imageSmoothingEnabled;
    native.imageSmoothingEnabled = false;
    native.drawImage(
      getTintedMask(mask, shape.colorKey),
      crop.x * scaleX,
      crop.y * scaleY,
      Math.max(1, crop.width * scaleX),
      Math.max(1, crop.height * scaleY),
      0,
      0,
      box.width,
      box.height
    );
    native.imageSmoothingEnabled = smoothing;
  };
}

/** Red hatched box with the file name, drawn where a missing image should be. */
function MissingImageBox({ width, height, label }: { width: number; height: number; label: string }) {
  const fontSize = Math.round(Math.min(120, Math.max(14, Math.min(width, height) * 0.09)));
  const padding = Math.max(6, Math.min(width, height) * 0.06);
  return (
    <>
      <Shape
        listening={false}
        sceneFunc={(context) => {
          context.beginPath();
          context.rect(0, 0, width, height);
          context.fillStyle = "#fee2e2";
          context.fill();
          context.save();
          context.beginPath();
          context.rect(0, 0, width, height);
          context.clip();
          context.beginPath();
          const reach = width + height;
          for (let offset = -reach; offset < reach; offset += 28) {
            context.moveTo(offset, 0);
            context.lineTo(offset + height, height);
          }
          context.strokeStyle = "rgba(185, 28, 28, 0.2)";
          context.lineWidth = 3;
          context.stroke();
          context.restore();
        }}
      />
      <Text
        x={padding}
        y={padding}
        width={Math.max(10, width - padding * 2)}
        height={Math.max(10, height - padding * 2)}
        text={label}
        align="center"
        verticalAlign="middle"
        fontSize={fontSize}
        fontStyle="bold"
        fontFamily='"Noto Sans SC", "Segoe UI", sans-serif'
        fill="#991b1b"
        wrap="word"
        ellipsis
        listening={false}
      />
    </>
  );
}

const ASSET_MAGENTA = "#ff00ff";
const ASSET_BLACK = "#111111";

/**
 * A missing asset: a magenta and black checkerboard (hard to overlook) with a big arrow pointing right,
 * so you can see which way the asset faces after rotating or flipping it. Squares stay square when stretched.
 */
function AssetShape({ width, height }: { width: number; height: number }) {
  return (
    <Shape
      width={width}
      height={height}
      sceneFunc={(context) => {
        const short = Math.min(width, height);
        const cell = Math.min(400, Math.max(8, short / 6));
        context.beginPath();
        context.rect(0, 0, width, height);
        context.closePath();
        context.fillStyle = ASSET_BLACK;
        context.fill();
        context.fillStyle = ASSET_MAGENTA;
        for (let row = 0; row * cell < height; row += 1) {
          for (let column = 0; column * cell < width; column += 1) {
            if ((row + column) % 2 === 0) {
              context.fillRect(column * cell, row * cell, Math.min(cell, width - column * cell), Math.min(cell, height - row * cell));
            }
          }
        }

        // Arrow pointing right (the direction the asset faces). It stays in the middle band, so the name label fits below it.
        const centerY = height / 2;
        const left = width * 0.1;
        const right = width * 0.9;
        const length = right - left;
        const headHalf = Math.min(height * 0.22, length * 0.3);
        const headLength = Math.min(length * 0.45, headHalf * 1.3);
        const shaftHalf = headHalf * 0.42;
        context.beginPath();
        context.moveTo(left, centerY - shaftHalf);
        context.lineTo(right - headLength, centerY - shaftHalf);
        context.lineTo(right - headLength, centerY - headHalf);
        context.lineTo(right, centerY);
        context.lineTo(right - headLength, centerY + headHalf);
        context.lineTo(right - headLength, centerY + shaftHalf);
        context.lineTo(left, centerY + shaftHalf);
        context.closePath();
        context.fillStyle = "#ffffff";
        context.fill();
        context.lineJoin = "round";
        context.lineWidth = Math.max(2, short * 0.015);
        context.strokeStyle = ASSET_BLACK;
        context.stroke();
      }}
      hitFunc={(context, shape) => {
        context.beginPath();
        context.rect(0, 0, width, height);
        context.closePath();
        context.fillShape(shape);
      }}
      fill="rgba(0, 0, 0, 0)"
    />
  );
}

/**
 * The asset's name below the arrow, always upright and never mirrored (it sits outside the flip and undoes the rotation),
 * so it stays readable while the arrow shows the direction.
 */
function AssetNameLabel({ item, width, height, rotation }: { item: ImageItem; width: number; height: number; rotation: number }) {
  const radians = (rotation * Math.PI) / 180;
  const sin = Math.abs(Math.sin(radians));
  const cos = Math.abs(Math.cos(radians));
  // Size of the turned asset as seen on the page. The label sits below the middle of that, centered left to right.
  const pageWidth = width * cos + height * sin;
  const pageHeight = width * sin + height * cos;
  const available = Math.max(20, Math.min(pageWidth, width * cos + Math.min(width, height) * sin) * 0.85);
  const drop = pageHeight * 0.33;
  // The same "straight down" step, written in the asset's own (turned) coordinates.
  const dropX = drop * Math.sin(radians);
  const dropY = drop * Math.cos(radians);
  const fontSize = Math.round(Math.min(160, Math.max(12, Math.min(width, height) * 0.09)));
  const name = item.image.placeholder?.trim() || item.name;
  const textWidth = Math.min(available, Math.max(fontSize * 3, name.length * fontSize * 0.62 + fontSize));
  const labelRef = useRef<Konva.Label | null>(null);
  // Center the label once its real height is known (long names wrap onto more lines).
  useLayoutEffect(() => {
    const label = labelRef.current;
    if (label) {
      label.offsetY(label.getClientRect({ skipTransform: true }).height / 2);
    }
  }, [name, fontSize, textWidth]);
  return (
    <Group x={width / 2 + dropX} y={height / 2 + dropY} rotation={-rotation} listening={false}>
      <Label ref={labelRef} x={-textWidth / 2}>
        <Tag fill="#ffffff" stroke={ASSET_BLACK} strokeWidth={Math.max(2, fontSize * 0.08)} cornerRadius={fontSize * 0.3} />
        <Text
          text={name}
          width={textWidth}
          padding={fontSize * 0.3}
          align="center"
          fontSize={fontSize}
          fontStyle="bold"
          fontFamily='"Noto Sans SC", "Segoe UI", sans-serif'
          fill={ASSET_BLACK}
          wrap="word"
        />
      </Label>
    </Group>
  );
}

/** Makes a group count as empty when Konva measures its parent (used by the selection box). */
function ignoreInSelectionBox(node: Konva.Group | null) {
  if (node) {
    node.getClientRect = () => ({ x: 0, y: 0, width: 0, height: 0 });
  }
}

type ImageItemNodeProps = {
  item: ImageItem;
  /** The panel the image is in (needed for "fill" images). Leave out for page images. */
  panel?: Panel;
  /** Draw a dashed selection outline around the image. */
  active?: boolean;
  /** Editor only: draws the TEMP badge on temporary images, at this scale (1 / zoom, so it keeps its size on screen). */
  tempBadgeScale?: number;
} & Omit<ComponentProps<typeof Group>, "x" | "y" | "offsetX" | "offsetY" | "rotation" | "scaleX" | "scaleY" | "opacity">;

/** Draws one image (panel or page) with its position, size, rotation, flips, opacity, and crop. */
/** Amber "TEMP" badge in the top-left corner of a temporary image (editor only, never exported). */
function TempBadge({ box, panel, rotation, scale }: { box: ImageBox; panel?: Panel; rotation: number; scale: number }) {
  // A panel cuts off whatever sticks out of it, so for a straight image start at the part you can see.
  const hiddenLeft = panel && rotation === 0 ? Math.max(0, -box.x) : 0;
  const hiddenTop = panel && rotation === 0 ? Math.max(0, -box.y) : 0;
  const inset = 6 * scale;
  return (
    <Group clipX={0} clipY={0} clipWidth={box.width} clipHeight={box.height} listening={false} ref={ignoreInSelectionBox}>
      <Label x={hiddenLeft + inset} y={hiddenTop + inset}>
        <Tag fill={TEMP_COLOR} stroke="#3b2600" strokeWidth={scale} cornerRadius={4 * scale} />
        <Text text="TEMP" padding={3 * scale} fontSize={11 * scale} fontStyle="bold" fontFamily='"Segoe UI", sans-serif' fill="#2b1b00" />
      </Label>
    </Group>
  );
}

export default function ImageItemNode({ item, panel, active = false, tempBadgeScale, ...groupProps }: ImageItemNodeProps) {
  const { element, missing } = useImageSource(item);
  const box = getImageItemBox(item, panel);
  const rotation = item.fill ? 0 : item.rotation;
  const isAsset = item.image.placeholder !== undefined;

  return (
    <Group
      {...groupProps}
      x={box.x + box.width / 2}
      y={box.y + box.height / 2}
      offsetX={box.width / 2}
      offsetY={box.height / 2}
      rotation={rotation}
      opacity={missing ? 1 : item.opacity}
    >
      {/* Flips live on an inner group, so the selection box never sees them as a rotation. */}
      <Group
        x={box.width / 2}
        y={box.height / 2}
        offsetX={box.width / 2}
        offsetY={box.height / 2}
        scaleX={item.flipX ? -1 : 1}
        scaleY={item.flipY ? -1 : 1}
      >
        {isAsset ? (
          <AssetShape width={box.width} height={box.height} />
        ) : missing ? null : element ? (
          <KonvaImage
            image={element}
            width={box.width}
            height={box.height}
            crop={box.cropRect}
            hitFunc={shouldPreserveImageTransparency(item.image) ? makeTransparentHitFunc(element, box) : undefined}
          />
        ) : (
          // Still loading: an invisible box keeps the image clickable.
          <Rect width={box.width} height={box.height} fill="rgba(0, 0, 0, 0)" />
        )}
      </Group>
      {isAsset ? (
        // Clipped to the asset, and left out of its size so the selection box fits the asset exactly.
        <Group clipX={0} clipY={0} clipWidth={box.width} clipHeight={box.height} listening={false} ref={ignoreInSelectionBox}>
          <AssetNameLabel item={item} width={box.width} height={box.height} rotation={rotation} />
        </Group>
      ) : null}
      {item.temporary && !isAsset && tempBadgeScale ? <TempBadge box={box} panel={panel} rotation={rotation} scale={tempBadgeScale} /> : null}
      {missing && !isAsset ? (
        <>
          <MissingImageBox
            width={box.width}
            height={box.height}
            label={getFileName(item.image.original) ? `Image missing: ${getFileName(item.image.original)}` : `Image missing: ${item.name}`}
          />
          <Rect width={box.width} height={box.height} fill="rgba(0, 0, 0, 0)" />
        </>
      ) : null}
      {active ? (
        <Rect
          width={box.width}
          height={box.height}
          stroke={SELECTION_COLOR}
          strokeWidth={2}
          strokeScaleEnabled={false}
          dash={[8, 5]}
          listening={false}
        />
      ) : null}
    </Group>
  );
}

/** All images of a panel, clipped to the panel's shape. Pass `itemProps` to make the images clickable. */
export function PanelImages({
  panel,
  activeImageId,
  itemProps
}: {
  panel: Panel;
  activeImageId?: string | null;
  itemProps?: (item: ImageItem) => Omit<ImageItemNodeProps, "item" | "panel" | "active">;
}) {
  if (panel.images.length === 0) {
    return null;
  }
  return (
    <Group
      clipFunc={(context) => {
        context.beginPath();
        drawPanelPath(context, panel, panel.gap);
        context.closePath();
      }}
      listening={Boolean(itemProps)}
    >
      {panel.images.map((item) => (
        <ImageItemNode
          key={item.id}
          item={item}
          panel={panel}
          active={item.id === activeImageId}
          {...(itemProps ? itemProps(item) : { listening: false })}
        />
      ))}
    </Group>
  );
}
