import { CSSProperties, ChangeEvent, PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { normalizeHexColor } from "../lib/colors";
import { createDefaultBubbleTail } from "../lib/project";
import { Bubble, BubbleDirection, BubbleType, CropConfig, Panel, PanelImageLayer, PanelShape } from "../types";
import { shouldPreserveImageTransparency } from "../lib/imageFormat";
import {
  getPanelImageClipBounds,
  getPanelImageClipPoints,
  normalizePanelRotation,
  normalizePanelShape,
  Point,
  PANEL_SHAPE_MAX_RATIO,
  PANEL_SHAPE_MIN_RATIO,
  RECT_PANEL_SHAPE
} from "../lib/panelGeometry";
import {
  clampNumber,
  createCenteredVisibleCropWithRatio,
  createStoredCropDraft,
  CropDraft,
  expandCropAroundCenter,
  getVisibleCropFromStoredCrop,
  moveVisibleCropWithinBounds,
  ResizeEdge,
  resizeVisibleCropFromEdgeWithRatio
} from "../lib/cropGeometry";
import { getActivePage, useEditorStore } from "../lib/store";
import NumberInput from "./NumberInput";
import { usePanelBaseImage } from "./PanelPlaceholder";

const containerClass =
  "studio-surface h-full overflow-auto p-4 text-[var(--text-primary)]";
const sectionClass = "studio-subtle space-y-3 rounded-2xl p-3.5";
const fieldClass = "flex items-center justify-between gap-3";
const labelClass = "text-[11px] uppercase tracking-[0.15em] text-[var(--text-secondary)]";
const inputClass = "studio-input h-9 w-full px-3 text-sm";
const selectClass = "studio-select h-9 w-full px-3 text-sm";
const textareaClass = "studio-textarea w-full px-3 py-2 text-sm";
const buttonClass = "studio-btn px-3 py-1.5 text-sm";
const primaryButtonClass = `${buttonClass} studio-btn-primary`;
const dangerButtonClass = `${buttonClass} studio-btn-danger`;
const colorInputClass = "h-9 w-20 cursor-pointer rounded-lg border border-[var(--line-soft)] bg-transparent";
const colorSwatchClass =
  "flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--line-soft)] shadow-[0_8px_18px_rgba(2,6,23,0.14)] transition hover:-translate-y-0.5";
const cropOverlaySvgClass = "absolute inset-0 block h-full w-full overflow-visible";
const cropHandleClass =
  "absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border border-cyan-100 bg-cyan-400 shadow-[0_0_0_1px_rgba(34,211,238,0.35)]";
const TRANSPARENT_BUBBLE_BACKGROUND = "rgba(255,255,255,0)";
const WHITE_BUBBLE_BACKGROUND = "#ffffff";
const TRANSPARENCY_GRID_STYLE = {
  backgroundColor: "#ffffff",
  backgroundImage:
    "linear-gradient(45deg, rgba(148,163,184,0.18) 25%, transparent 25%), linear-gradient(-45deg, rgba(148,163,184,0.18) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(148,163,184,0.18) 75%), linear-gradient(-45deg, transparent 75%, rgba(148,163,184,0.18) 75%)",
  backgroundPosition: "0 0, 0 10px, 10px -10px, -10px 0",
  backgroundSize: "20px 20px"
} satisfies CSSProperties;

type CropDragState =
  | {
      kind: "move";
      pointerId: number;
      startPoint: Point;
      startCrop: CropDraft;
    }
  | {
      kind: "resize";
      pointerId: number;
      edge: ResizeEdge;
      startCrop: CropDraft;
    };

type CropShapePreview = {
  clipBounds: ReturnType<typeof getPanelImageClipBounds>;
  normalizedPoints: Point[];
  svgPoints: string;
};

type CropEdge = {
  edge: ResizeEdge;
  start: Point;
  end: Point;
  mid: Point;
};

type CropOverlayStyle = {
  left: number;
  top: number;
  width: number;
  height: number;
};

const CROP_EDGE_CONNECTIONS: { edge: ResizeEdge; startIndex: number; endIndex: number }[] = [
  { edge: "top", startIndex: 0, endIndex: 1 },
  { edge: "right", startIndex: 1, endIndex: 2 },
  { edge: "bottom", startIndex: 2, endIndex: 3 },
  { edge: "left", startIndex: 3, endIndex: 0 }
];

function toNaturalPoint(
  event: PointerEvent<Element>,
  overlayElement: HTMLDivElement | null,
  scale: number,
  naturalWidth: number,
  naturalHeight: number
): Point {
  if (!overlayElement) {
    return {
      x: 0,
      y: 0
    };
  }

  const rect = overlayElement.getBoundingClientRect();
  return {
    x: clampNumber((event.clientX - rect.left) / scale, 0, naturalWidth),
    y: clampNumber((event.clientY - rect.top) / scale, 0, naturalHeight)
  };
}

function isMainPointer(event: PointerEvent<Element>) {
  if (event.pointerType === "touch") {
    return true;
  }
  return event.button === 0;
}

function beginPointerCapture(overlay: HTMLDivElement | null, pointerId: number) {
  if (!overlay || overlay.hasPointerCapture(pointerId)) {
    return;
  }
  overlay.setPointerCapture(pointerId);
}

function endPointerCapture(overlay: HTMLDivElement | null, pointerId: number) {
  if (!overlay || !overlay.hasPointerCapture(pointerId)) {
    return;
  }
  overlay.releasePointerCapture(pointerId);
}

function getHandleCursor(edge: ResizeEdge) {
  if (edge === "left" || edge === "right") {
    return "ew-resize";
  }
  return "ns-resize";
}

function updateDraftForDragState(
  dragState: CropDragState,
  point: Point,
  naturalWidth: number,
  naturalHeight: number,
  frameRatio: number,
  zoom: number
): CropDraft {
  if (dragState.kind === "move") {
    const deltaX = point.x - dragState.startPoint.x;
    const deltaY = point.y - dragState.startPoint.y;
    return moveVisibleCropWithinBounds(dragState.startCrop, deltaX, deltaY, naturalWidth, naturalHeight, frameRatio, zoom);
  }

  return resizeVisibleCropFromEdgeWithRatio(dragState.startCrop, dragState.edge, point, naturalWidth, naturalHeight, frameRatio, zoom);
}

function createScaledStyle(draft: CropDraft, scale: number) {
  return {
    left: draft.x * scale,
    top: draft.y * scale,
    width: Math.max(1, draft.width * scale),
    height: Math.max(1, draft.height * scale)
  };
}

function getEdgeMidpoint(start: Point, end: Point): Point {
  return {
    x: (start.x + end.x) / 2,
    y: (start.y + end.y) / 2
  };
}

function buildCropEdges(normalizedPoints: Point[]): CropEdge[] {
  return CROP_EDGE_CONNECTIONS.map(({ edge, startIndex, endIndex }) => {
    const start = normalizedPoints[startIndex];
    const end = normalizedPoints[endIndex];

    return {
      edge,
      start,
      end,
      mid: getEdgeMidpoint(start, end)
    };
  });
}

function getCropDisplaySize(naturalWidth: number, naturalHeight: number) {
  const scale = Math.min(1, 920 / naturalWidth, 560 / naturalHeight);

  return {
    scale,
    displayWidth: Math.max(1, Math.round(naturalWidth * scale)),
    displayHeight: Math.max(1, Math.round(naturalHeight * scale))
  };
}

function formatCropDraft(label: string, crop: CropDraft): string {
  return `${label}: X ${Math.round(crop.x)} Y ${Math.round(crop.y)} W ${Math.round(crop.width)} H ${Math.round(crop.height)}`;
}

function getCropShapePreview(panel: Pick<Panel, "width" | "height" | "shape" | "gap">): CropShapePreview {
  const clipPoints = getPanelImageClipPoints(panel);
  const clipBounds = getPanelImageClipBounds(panel);
  const normalizedPoints = clipPoints.map((point) => ({
    x: (point.x - clipBounds.minX) / Math.max(1, clipBounds.width),
    y: (point.y - clipBounds.minY) / Math.max(1, clipBounds.height)
  }));

  return {
    clipBounds,
    normalizedPoints,
    svgPoints: normalizedPoints.map((point) => `${point.x * 100},${point.y * 100}`).join(" ")
  };
}

function CropPreviewFrame({ style, svgPoints }: { style: CropOverlayStyle; svgPoints: string }) {
  return (
    <div className="pointer-events-none absolute" style={style}>
      <svg className={cropOverlaySvgClass} viewBox="0 0 100 100" preserveAspectRatio="none">
        <polygon
          points={svgPoints}
          fill="rgba(34, 211, 238, 0.08)"
          stroke="rgb(165 243 252)"
          strokeWidth="1.5"
          strokeDasharray="5 4"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  );
}

function EditableCropFrame({
  style,
  svgPoints,
  cropEdges,
  onMoveStart,
  onResizeStart
}: {
  style: CropOverlayStyle;
  svgPoints: string;
  cropEdges: CropEdge[];
  onMoveStart: (event: PointerEvent<Element>) => void;
  onResizeStart: (edge: ResizeEdge) => (event: PointerEvent<Element>) => void;
}) {
  return (
    <div className="absolute" style={style}>
      <svg className={cropOverlaySvgClass} viewBox="0 0 100 100" preserveAspectRatio="none">
        <polygon
          points={svgPoints}
          fill="rgba(34, 211, 238, 0.10)"
          className="cursor-move"
          onPointerDown={onMoveStart}
        />
        <polygon
          points={svgPoints}
          fill="none"
          stroke="rgb(103 232 249)"
          strokeWidth="1.8"
          vectorEffect="non-scaling-stroke"
        />
        {cropEdges.map(({ edge, start, end }) => (
          <line
            key={edge}
            x1={start.x * 100}
            y1={start.y * 100}
            x2={end.x * 100}
            y2={end.y * 100}
            stroke="transparent"
            strokeWidth="14"
            vectorEffect="non-scaling-stroke"
            style={{ cursor: getHandleCursor(edge) }}
            onPointerDown={onResizeStart(edge)}
          />
        ))}
      </svg>
      {cropEdges.map(({ edge, mid }) => (
        <div
          key={`${edge}-handle`}
          className={cropHandleClass}
          style={{
            left: `${mid.x * 100}%`,
            top: `${mid.y * 100}%`,
            cursor: getHandleCursor(edge)
          }}
          onPointerDown={onResizeStart(edge)}
        />
      ))}
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step = 1
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <label className={fieldClass}>
      <span className={labelClass}>{label}</span>
      <NumberInput className={`${inputClass} max-w-36`} value={value} min={min} max={max} step={step} onChange={onChange} />
    </label>
  );
}

function ShapePercentField({
  label,
  value,
  onChange
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <NumberField
      label={label}
      value={Math.round(value * 100)}
      min={Math.round(PANEL_SHAPE_MIN_RATIO * 100)}
      max={Math.round(PANEL_SHAPE_MAX_RATIO * 100)}
      step={1}
      onChange={(nextValue) => onChange(nextValue / 100)}
    />
  );
}

type PanelShapePreset = {
  label: string;
  shape: PanelShape;
};

const PANEL_SHAPE_PRESETS: PanelShapePreset[] = [
  {
    label: "Reset",
    shape: RECT_PANEL_SHAPE
  },
  {
    label: "Parallelogram /",
    shape: {
      topLeft: 0.16,
      topRight: 1,
      bottomRight: 0.84,
      bottomLeft: 0
    }
  },
  {
    label: "Parallelogram \\",
    shape: {
      topLeft: 0,
      topRight: 0.84,
      bottomRight: 1,
      bottomLeft: 0.16
    }
  },
  {
    label: "Narrow Top",
    shape: {
      topLeft: 0.14,
      topRight: 0.86,
      bottomRight: 1,
      bottomLeft: 0
    }
  },
  {
    label: "Narrow Bottom",
    shape: {
      topLeft: 0,
      topRight: 1,
      bottomRight: 0.86,
      bottomLeft: 0.14
    }
  }
];

function TextField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="space-y-1">
      <span className={labelClass}>{label}</span>
      <input className={inputClass} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function getToggleButtonClass(active: boolean) {
  return `${buttonClass} ${active ? "studio-btn-primary" : ""}`;
}

function getColorSwatchButtonClass(active: boolean) {
  return `${colorSwatchClass} ${active ? "border-cyan-300 shadow-[0_0_0_2px_rgba(34,211,238,0.3)]" : ""}`;
}

function isTransparentBubbleBackground(value: string) {
  const normalized = value.trim().toLowerCase();
  return normalized === "transparent" || normalized === TRANSPARENT_BUBBLE_BACKGROUND;
}

function isWhiteBubbleBackground(value: string) {
  const normalized = value.trim().toLowerCase();
  return normalized === "#ffffff" || normalized === "#fff" || normalized === "white" || normalized === "rgb(255,255,255)";
}

function VisualCropModal({ panel, open, onClose }: { panel: Panel; open: boolean; onClose: () => void }) {
  const setPanelCrop = useEditorStore((state) => state.setPanelCrop);
  const resetPanelCrop = useEditorStore((state) => state.resetPanelCrop);

  const naturalWidth = panel.image?.naturalWidth ?? panel.width;
  const naturalHeight = panel.image?.naturalHeight ?? panel.height;
  const cropZoom = clampNumber(panel.image?.crop?.scale ?? 1, 0.1, 4);
  const visibleCropZoom = Math.max(1, cropZoom);
  const cropShapePreview = useMemo(() => getCropShapePreview(panel), [panel.gap, panel.height, panel.shape, panel.width]);
  const frameRatio = cropShapePreview.clipBounds.width / cropShapePreview.clipBounds.height;
  const frameRatioText = `${Math.round(cropShapePreview.clipBounds.width)}:${Math.round(cropShapePreview.clipBounds.height)}`;
  const storedCrop = useMemo(
    () => createStoredCropDraft(panel.image?.crop, naturalWidth, naturalHeight),
    [naturalHeight, naturalWidth, panel.image?.crop]
  );
  const initialCrop: CropDraft = useMemo(
    () =>
      getVisibleCropFromStoredCrop(
        storedCrop,
        cropShapePreview.clipBounds.width,
        cropShapePreview.clipBounds.height,
        visibleCropZoom
      ),
    [cropShapePreview.clipBounds.height, cropShapePreview.clipBounds.width, storedCrop, visibleCropZoom]
  );
  const maxVisibleCrop = useMemo(
    () => createCenteredVisibleCropWithRatio(naturalWidth, naturalHeight, frameRatio, visibleCropZoom),
    [frameRatio, naturalHeight, naturalWidth, visibleCropZoom]
  );
  const cropEdges = useMemo(() => buildCropEdges(cropShapePreview.normalizedPoints), [cropShapePreview.normalizedPoints]);
  const imagePreservesTransparency = shouldPreserveImageTransparency(panel.image);

  const [draft, setDraft] = useState<CropDraft>(initialCrop);
  const [dragState, setDragState] = useState<CropDragState | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setDraft(initialCrop);
    setDragState(null);
  }, [initialCrop, open]);

  if (!open || !panel.image?.original) {
    return null;
  }

  if (typeof document === "undefined") {
    return null;
  }

  const { scale, displayWidth, displayHeight } = getCropDisplaySize(naturalWidth, naturalHeight);
  const draftStyle = createScaledStyle(draft, scale);
  // When the panel is zoomed in, we visualize the larger stored crop that preserves the visible frame.
  const storedPreview = Math.abs(visibleCropZoom - 1) > 0.001 ? expandCropAroundCenter(draft, visibleCropZoom) : null;
  const storedPreviewStyle = storedPreview ? createScaledStyle(storedPreview, scale) : null;

  const toPoint = (event: PointerEvent<Element>) =>
    toNaturalPoint(event, overlayRef.current, scale, naturalWidth, naturalHeight);
  const resolveDraft = (activeDragState: CropDragState, point: Point) =>
    updateDraftForDragState(activeDragState, point, naturalWidth, naturalHeight, frameRatio, visibleCropZoom);
  const updateDraftFromPoint = (activeDragState: CropDragState, point: Point) => setDraft(resolveDraft(activeDragState, point));

  const startMove = (event: PointerEvent<Element>) => {
    if (!isMainPointer(event)) {
      return;
    }

    event.preventDefault();
    const point = toPoint(event);
    setDragState({
      kind: "move",
      pointerId: event.pointerId,
      startPoint: point,
      startCrop: draft
    });
    beginPointerCapture(overlayRef.current, event.pointerId);
  };

  const startResize = (edge: ResizeEdge) => (event: PointerEvent<Element>) => {
    if (!isMainPointer(event)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    const point = toPoint(event);
    const nextDragState: CropDragState = {
      kind: "resize",
      pointerId: event.pointerId,
      edge,
      startCrop: draft
    };
    updateDraftFromPoint(nextDragState, point);
    setDragState(nextDragState);
    beginPointerCapture(overlayRef.current, event.pointerId);
  };

  const onOverlayPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragState || dragState.pointerId !== event.pointerId) {
      return;
    }

    event.preventDefault();
    const point = toPoint(event);
    updateDraftFromPoint(dragState, point);
  };

  const stopDrag = (pointerId: number) => {
    endPointerCapture(overlayRef.current, pointerId);
    setDragState((current) => {
      if (!current || current.pointerId !== pointerId) {
        return current;
      }
      return null;
    });
  };

  const onOverlayPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragState || dragState.pointerId !== event.pointerId) {
      return;
    }

    event.preventDefault();
    const point = toPoint(event);
    updateDraftFromPoint(dragState, point);
    stopDrag(event.pointerId);
  };

  const onOverlayPointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragState || dragState.pointerId !== event.pointerId) {
      return;
    }
    stopDrag(event.pointerId);
  };

  const applyCrop = () => {
    const storedDraft = expandCropAroundCenter(draft, visibleCropZoom);
    setPanelCrop(panel.id, {
      x: storedDraft.x,
      y: storedDraft.y,
      width: storedDraft.width,
      height: storedDraft.height,
      scale: cropZoom
    });
    onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(2,8,14,0.82)] p-4 backdrop-blur-sm">
      <div
        className="absolute inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="studio-surface relative w-full max-w-6xl p-4 md:p-5" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-[0.16em] text-[var(--text-secondary)]">Crop Editor</p>
            <h4 className="text-base font-semibold text-[var(--text-primary)]">Manual Image Crop</h4>
          </div>
          <button className={buttonClass} onClick={onClose}>
            Close
          </button>
        </div>

        <p className="mt-2 text-xs text-[var(--text-secondary)]">
          The blue main trapezoid represents the area of the image visible inside the panel. Drag the interior to move it, or drag the controls along its four edges to resize it. The shape follows the current panel trapezoid, and the visible area ratio remains fixed at {frameRatioText}.
        </p>
        {storedPreviewStyle ? (
          <p className="mt-1 text-xs text-[var(--text-secondary)]">The current image is scaled to {cropZoom.toFixed(2)}x. The outer dashed trapezoid shows the saved crop buffer that preserves this visible area.</p>
        ) : null}

        <div
          className="relative mx-auto mt-4 overflow-hidden rounded-xl border border-[var(--line-soft)] bg-slate-950 shadow-[0_16px_46px_rgba(2,6,23,0.55)]"
          style={{
            width: displayWidth,
            height: displayHeight,
            ...(imagePreservesTransparency ? TRANSPARENCY_GRID_STYLE : {})
          }}
        >
          <img
            src={panel.image.original}
            alt="crop-source"
            className="block select-none"
            draggable={false}
            style={{ width: displayWidth, height: displayHeight }}
          />

          <div
            ref={overlayRef}
            className="absolute inset-0 touch-none"
            onPointerMove={onOverlayPointerMove}
            onPointerUp={onOverlayPointerUp}
            onPointerCancel={onOverlayPointerCancel}
          >
            {storedPreviewStyle ? <CropPreviewFrame style={storedPreviewStyle} svgPoints={cropShapePreview.svgPoints} /> : null}
            <EditableCropFrame
              style={draftStyle}
              svgPoints={cropShapePreview.svgPoints}
              cropEdges={cropEdges}
              onMoveStart={startMove}
              onResizeStart={startResize}
            />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-[var(--text-primary)]">
          <span>{formatCropDraft("Visible", draft)}</span>
          {storedPreview ? (
            <>
              <span className="text-[var(--text-secondary)]">|</span>
              <span>{formatCropDraft("Saved", storedPreview)}</span>
            </>
          ) : null}
          <span className="text-[var(--text-secondary)]">|</span>
          <span>
            Original: {naturalWidth} x {naturalHeight}
          </span>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button className={buttonClass} onClick={() => setDraft(initialCrop)}>
            Restore Current Crop
          </button>
          <button
            className={buttonClass}
            onClick={() => setDraft(maxVisibleCrop)}
          >
            Maximize Matching Ratio
          </button>
          <button
            className={dangerButtonClass}
            onClick={() => {
              resetPanelCrop(panel.id);
              onClose();
            }}
          >
            Clear Crop
          </button>
          <button className={primaryButtonClass} onClick={applyCrop}>
            Apply Crop
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function CropEditor({ panel }: { panel: Panel }) {
  const setPanelCrop = useEditorStore((state) => state.setPanelCrop);
  const resetPanelCrop = useEditorStore((state) => state.resetPanelCrop);

  if (!panel.image?.original) {
    return null;
  }

  const naturalWidth = panel.image.naturalWidth ?? panel.width;
  const naturalHeight = panel.image.naturalHeight ?? panel.height;
  const crop: CropConfig = panel.image.crop ?? {
    x: 0,
    y: 0,
    width: naturalWidth,
    height: naturalHeight,
    scale: 1
  };

  const update = (patch: Partial<CropConfig>) => {
    setPanelCrop(panel.id, {
      ...crop,
      ...patch
    });
  };

  return (
    <div className={sectionClass}>
      <h4 className="text-sm font-semibold text-[var(--text-primary)]">Fine Crop Parameters (Non-destructive)</h4>
      <p className="text-xs text-[var(--text-secondary)]">
        Original dimensions: {naturalWidth} x {naturalHeight}
      </p>

      <NumberField label="Crop X" value={crop.x} min={0} onChange={(value) => update({ x: value })} />
      <NumberField label="Crop Y" value={crop.y} min={0} onChange={(value) => update({ y: value })} />
      <NumberField
        label="Crop Width"
        value={crop.width}
        min={1}
        max={naturalWidth}
        onChange={(value) => update({ width: value })}
      />
      <NumberField
        label="Crop Height"
        value={crop.height}
        min={1}
        max={naturalHeight}
        onChange={(value) => update({ height: value })}
      />
      <NumberField label="Scale" value={crop.scale} min={0.1} max={4} step={0.05} onChange={(value) => update({ scale: value })} />

      <button className={buttonClass} onClick={() => resetPanelCrop(panel.id)}>
        Reset Crop
      </button>
    </div>
  );
}

function PanelInspector({ panel }: { panel: Panel }) {
  const updatePanel = useEditorStore((state) => state.updatePanel);
  const importLocalImagesToPanel = useEditorStore((state) => state.importLocalImagesToPanel);
  const updatePanelImageLayer = useEditorStore((state) => state.updatePanelImageLayer);
  const movePanelImageLayer = useEditorStore((state) => state.movePanelImageLayer);
  const removePanelImageLayer = useEditorStore((state) => state.removePanelImageLayer);
  const setPanelPlaceholder = useEditorStore((state) => state.setPanelPlaceholder);
  const removePanelBaseImage = useEditorStore((state) => state.removePanelBaseImage);
  const activeLayerId = useEditorStore((state) => state.activeLayerId);
  const setActiveLayer = useEditorStore((state) => state.setActiveLayer);
  const uploadingPanelId = useEditorStore((state) => state.busy.uploadingPanelId);

  const [cropModalOpen, setCropModalOpen] = useState(false);
  const localImageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceImageInputRef = useRef<HTMLInputElement | null>(null);
  const { missing: baseImageMissing } = usePanelBaseImage(panel);
  const panelRotation = normalizePanelRotation(panel.rotation);
  const panelShape = normalizePanelShape(panel.shape, panel.width);
  const isUploading = uploadingPanelId === panel.id;
  const isImageBusy = isUploading;
  const imagePreservesTransparency = shouldPreserveImageTransparency(panel.image);

  useEffect(() => {
    setCropModalOpen(false);
  }, [panel.id]);

  const patch = (key: keyof Panel) => (value: string | number) => {
    updatePanel(panel.id, {
      [key]: value
    } as Partial<Panel>);
  };

  const onLocalImagesSelected = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    if (files.length === 0) {
      return;
    }

    void importLocalImagesToPanel(panel.id, files);
    event.target.value = "";
  };

  const onReplacementImageSelected = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    if (files.length === 0) {
      return;
    }

    void importLocalImagesToPanel(panel.id, files.slice(0, 1), { replaceBase: true });
    event.target.value = "";
  };

  const adjustRotation = (delta: number) => {
    updatePanel(panel.id, {
      rotation: normalizePanelRotation(panelRotation + delta)
    });
  };

  const updateShape = (patchShape: Partial<PanelShape>) => {
    updatePanel(panel.id, {
      shape: normalizePanelShape(
        {
          ...panelShape,
          ...patchShape
        },
        panel.width
      )
    });
  };

  const applyShapePreset = (shape: PanelShape) => {
    updatePanel(panel.id, {
      shape: normalizePanelShape(shape, panel.width)
    });
  };

  return (
    <div className="space-y-3">
      <div className={sectionClass}>
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Panel Properties</h3>
          <span className="studio-chip px-2.5 py-1 text-[11px]">Panel</span>
        </div>
        <NumberField label="X" value={panel.x} onChange={patch("x") as (v: number) => void} />
        <NumberField label="Y" value={panel.y} onChange={patch("y") as (v: number) => void} />
        <NumberField label="Width" value={panel.width} min={24} onChange={patch("width") as (v: number) => void} />
        <NumberField label="Height" value={panel.height} min={24} onChange={patch("height") as (v: number) => void} />
        <NumberField
          label="Tilt"
          value={panelRotation}
          min={-180}
          max={180}
          onChange={(value) => patch("rotation")(normalizePanelRotation(value))}
        />
        <NumberField label="BorderWidth" value={panel.borderWidth} min={0} onChange={patch("borderWidth") as (v: number) => void} />
        <NumberField label="Radius" value={panel.borderRadius} min={0} onChange={patch("borderRadius") as (v: number) => void} />
        <NumberField label="Gap" value={panel.gap} min={0} onChange={patch("gap") as (v: number) => void} />

        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <button className={buttonClass} onClick={() => adjustRotation(-10)}>
              -10°
            </button>
            <button className={buttonClass} onClick={() => adjustRotation(-5)}>
              -5°
            </button>
            <button
              className={buttonClass}
              onClick={() => {
                updatePanel(panel.id, {
                  rotation: 0
                });
              }}
            >
              Reset
            </button>
            <button className={buttonClass} onClick={() => adjustRotation(5)}>
              +5°
            </button>
            <button className={buttonClass} onClick={() => adjustRotation(10)}>
              +10°
            </button>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">You can also drag the blue rotation handle directly on the canvas. Rotation snaps to 5-degree increments.</p>
        </div>

        <label className={fieldClass}>
          <span className={labelClass}>BorderColor</span>
          <input
            className={colorInputClass}
            type="color"
            value={panel.borderColor}
            onChange={(event) => patch("borderColor")(event.target.value)}
          />
        </label>
      </div>

      <div className={sectionClass}>
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Skew</h3>
          <span className="studio-chip px-2.5 py-1 text-[11px]">Skew</span>
        </div>

        <p className="text-xs text-[var(--text-secondary)]">
          The recommended editing method is to drag the four blue corner points directly on the canvas. This section is better for fine-tuning percentages or applying common presets.
        </p>
        <p className="text-xs text-[var(--text-secondary)]">Negative values and values above 100% are supported, allowing corners to extend outward.</p>

        <ShapePercentField label="Top Left" value={panelShape.topLeft} onChange={(value) => updateShape({ topLeft: value })} />
        <ShapePercentField label="Top Right" value={panelShape.topRight} onChange={(value) => updateShape({ topRight: value })} />
        <ShapePercentField
          label="Bottom Right"
          value={panelShape.bottomRight}
          onChange={(value) => updateShape({ bottomRight: value })}
        />
        <ShapePercentField
          label="Bottom Left"
          value={panelShape.bottomLeft}
          onChange={(value) => updateShape({ bottomLeft: value })}
        />

        <div className="flex flex-wrap gap-2">
          {PANEL_SHAPE_PRESETS.map((preset) => (
            <button key={preset.label} className={buttonClass} onClick={() => applyShapePreset(preset.shape)}>
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <div className={sectionClass}>
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Image Source</h3>
          <span className="studio-chip px-2.5 py-1 text-[11px]">Image</span>
        </div>

        <input
          ref={localImageInputRef}
          className="hidden"
          type="file"
          accept="image/*"
          multiple
          onChange={onLocalImagesSelected}
        />
        <input ref={replaceImageInputRef} className="hidden" type="file" accept="image/*" onChange={onReplacementImageSelected} />

        <label className="block space-y-1">
          <span className={labelClass}>Placeholder Label</span>
          <input
            className={inputClass}
            value={panel.placeholder ?? ""}
            placeholder="e.g. Hero close-up, angry"
            maxLength={200}
            onChange={(event) => setPanelPlaceholder(panel.id, event.target.value)}
          />
          <span className="block text-xs text-[var(--text-secondary)]">
            Shown inside the panel (and in exports) until an image is added, so you can plan pages before the art exists.
          </span>
        </label>

        {baseImageMissing ? (
          <div className="space-y-2 rounded-xl border border-[var(--danger)] px-3 py-2">
            <p className="text-xs text-[var(--danger)]">
              The base image file is missing. The panel shows a red placeholder until you replace or remove it.
            </p>
            <div className="flex flex-wrap gap-2">
              <button className={primaryButtonClass} disabled={isImageBusy} onClick={() => replaceImageInputRef.current?.click()}>
                Replace Image
              </button>
              <button className={dangerButtonClass} disabled={isImageBusy} onClick={() => removePanelBaseImage(panel.id)}>
                Remove
              </button>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <button
            className={primaryButtonClass}
            disabled={isImageBusy}
            onClick={() => localImageInputRef.current?.click()}
          >
            {isUploading ? "Importing..." : "Add Image Layers"}
          </button>

          {panel.image?.original && !baseImageMissing ? (
            <>
              <button className={buttonClass} disabled={isImageBusy} onClick={() => setCropModalOpen(true)}>
                Crop Base Image
              </button>
              <button
                className={buttonClass}
                disabled={isImageBusy}
                onClick={() => replaceImageInputRef.current?.click()}
                title="Swap the base image for another file. Image layers stay as they are."
              >
                Replace
              </button>
              <button
                className={dangerButtonClass}
                disabled={isImageBusy}
                onClick={() => removePanelBaseImage(panel.id)}
                title="Remove the base image. Image layers stay as they are."
              >
                Remove
              </button>
            </>
          ) : null}
        </div>

        {panel.image?.original ? (
          <div className="space-y-1">
            <p className="text-xs text-[var(--text-secondary)]">
              Current image size: {panel.image.naturalWidth ?? "?"} x {panel.image.naturalHeight ?? "?"}
            </p>
            {imagePreservesTransparency ? (
              <p className="text-xs text-[var(--text-secondary)]">Transparency is preserved; translucent pixels in PNG, WebP, GIF, SVG, and AVIF files are displayed unchanged.</p>
            ) : null}
            <p className="text-xs text-[var(--text-secondary)]">Additional images are composited as layers above the base image. Drag image files onto this panel or use the button to add one or more files.</p>
          </div>
        ) : (
          <p className="text-xs text-[var(--text-secondary)]">The first imported image becomes the base image. Additional images are added as layers above it.</p>
        )}

        {(panel.imageLayers?.length ?? 0) > 0 ? (
          <div className="space-y-2 border-t border-[var(--line-soft)] pt-3">
            <p className={labelClass}>Image Layers (topmost layer renders last)</p>
            <p className="text-xs text-[var(--text-secondary)]">
              To move a layer, double-click it on the canvas or press Move, then drag it. Press Esc when done.
            </p>
            {panel.imageLayers?.map((layer, index) => (
              <PanelImageLayerControls
                key={layer.id}
                layer={layer}
                index={index}
                total={panel.imageLayers?.length ?? 0}
                onChange={(patch) => updatePanelImageLayer(panel.id, layer.id, patch)}
                onMove={(direction) => movePanelImageLayer(panel.id, layer.id, direction)}
                onRemove={() => removePanelImageLayer(panel.id, layer.id)}
                active={activeLayerId === layer.id}
                onToggleMove={() => setActiveLayer(activeLayerId === layer.id ? undefined : layer.id)}
              />
            ))}
          </div>
        ) : null}
      </div>

      <CropEditor panel={panel} />

      <VisualCropModal panel={panel} open={cropModalOpen} onClose={() => setCropModalOpen(false)} />
    </div>
  );
}

function PanelImageLayerControls({
  layer,
  index,
  total,
  onChange,
  onMove,
  onRemove,
  active,
  onToggleMove
}: {
  layer: PanelImageLayer;
  index: number;
  total: number;
  onChange: (patch: Partial<Pick<PanelImageLayer, "x" | "y" | "scale" | "opacity">>) => void;
  onMove: (direction: "up" | "down") => void;
  onRemove: () => void;
  active: boolean;
  onToggleMove: () => void;
}) {
  return (
    <div className={`${sectionClass} space-y-2 ${active ? "ring-2 ring-[var(--accent)]" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-xs font-medium text-[var(--text-primary)]" title={layer.name}>
          {index + 1}. {layer.name}
        </span>
        <div className="flex shrink-0 gap-1">
          <button
            className={getToggleButtonClass(active)}
            type="button"
            onClick={onToggleMove}
            title={active ? "Stop moving this layer (Esc)" : "Move this layer by dragging it on the canvas"}
            aria-pressed={active}
          >
            {active ? "Done" : "Move"}
          </button>
          <button
            className={buttonClass}
            type="button"
            disabled={index === total - 1}
            onClick={() => onMove("up")}
            title="Move layer up"
            aria-label={`Move ${layer.name} up`}
          >
            ↑
          </button>
          <button
            className={buttonClass}
            type="button"
            disabled={index === 0}
            onClick={() => onMove("down")}
            title="Move layer down"
            aria-label={`Move ${layer.name} down`}
          >
            ↓
          </button>
          <button
            className={dangerButtonClass}
            type="button"
            onClick={onRemove}
            title="Remove layer"
            aria-label={`Remove ${layer.name}`}
          >
            ×
          </button>
        </div>
      </div>
      <NumberField label="Offset X" value={layer.x} onChange={(value) => onChange({ x: value })} />
      <NumberField label="Offset Y" value={layer.y} onChange={(value) => onChange({ y: value })} />
      <NumberField
        label="Scale"
        value={layer.scale}
        min={0.1}
        max={4}
        step={0.05}
        onChange={(value) => onChange({ scale: value })}
      />
      <NumberField
        label="Opacity"
        value={layer.opacity}
        min={0}
        max={1}
        step={0.05}
        onChange={(value) => onChange({ opacity: value })}
      />
    </div>
  );
}

function BubbleInspector({ bubble }: { bubble: Bubble }) {
  const updateBubble = useEditorStore((state) => state.updateBubble);
  const recentTextColors = useEditorStore((state) => state.recentTextColors);
  const currentTextColor = normalizeHexColor(bubble.textColor);

  const patch = (next: Partial<Bubble>) => {
    updateBubble(bubble.id, next);
  };

  return (
    <div className="space-y-3">
      <div className={sectionClass}>
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Text Properties</h3>
          <span className="studio-chip px-2.5 py-1 text-[11px]">Text</span>
        </div>
        <p className="text-xs leading-5 text-[var(--text-secondary)]">After selecting a text box on the canvas, use this section to change its shape, background, border, and text direction.</p>
      </div>

      <div className={sectionClass}>
        <label className="space-y-1">
          <span className={labelClass}>Content</span>
          <textarea
            rows={6}
            className={textareaClass}
            value={bubble.text}
            onChange={(event: ChangeEvent<HTMLTextAreaElement>) => patch({ text: event.target.value })}
          />
        </label>
      </div>

      <div className={sectionClass}>
        <div className="space-y-1">
          <span className={labelClass}>Shape</span>
          <div className="grid grid-cols-3 gap-2">
            {[
              { value: "rect", label: "Rectangle" },
              { value: "rounded", label: "Rounded" },
              { value: "circle", label: "Circle" }
            ].map((option) => (
              <button
                key={option.value}
                type="button"
                className={getToggleButtonClass(bubble.type === option.value)}
                onClick={() => patch({ type: option.value as BubbleType })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <span className={labelClass}>Speech Tail</span>
            <button
              type="button"
              className={getToggleButtonClass(Boolean(bubble.tail))}
              onClick={() => patch({ tail: bubble.tail ? undefined : createDefaultBubbleTail(bubble) })}
              aria-pressed={Boolean(bubble.tail)}
            >
              {bubble.tail ? "On" : "Off"}
            </button>
          </div>
          {bubble.tail ? (
            <>
              <NumberField
                label="Tail Width"
                value={bubble.tail.width}
                min={4}
                onChange={(value) => bubble.tail && patch({ tail: { ...bubble.tail, width: value } })}
              />
              <p className="text-xs text-[var(--text-secondary)]">Drag the blue dot on the canvas to point the tail at the speaker.</p>
            </>
          ) : (
            <p className="text-xs text-[var(--text-secondary)]">Turn on to add a pointed tail that shows who is speaking.</p>
          )}
        </div>

        <div className="space-y-1">
          <span className={labelClass}>Background</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className={getToggleButtonClass(isTransparentBubbleBackground(bubble.background))}
              onClick={() => patch({ background: TRANSPARENT_BUBBLE_BACKGROUND })}
            >
              Transparent
            </button>
            <button
              type="button"
              className={getToggleButtonClass(isWhiteBubbleBackground(bubble.background))}
              onClick={() => patch({ background: WHITE_BUBBLE_BACKGROUND })}
            >
              White
            </button>
          </div>
        </div>

        <div className="space-y-1">
          <span className={labelClass}>Text Direction</span>
          <div className="grid grid-cols-2 gap-2">
            {[
              { value: "horizontal", label: "Horizontal" },
              { value: "vertical", label: "Vertical" }
            ].map((option) => (
              <button
                key={option.value}
                type="button"
                className={getToggleButtonClass(bubble.direction === option.value)}
                onClick={() => patch({ direction: option.value as BubbleDirection })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <NumberField label="Font Size" value={bubble.fontSize} min={8} onChange={(value) => patch({ fontSize: value })} />
        <TextField label="Font" value={bubble.fontFamily} onChange={(value) => patch({ fontFamily: value })} />

        <div className="space-y-2">
          <label className={fieldClass}>
            <span className={labelClass}>Text Color</span>
            <div className="flex items-center gap-2">
              <input
                className={colorInputClass}
                type="color"
                value={currentTextColor}
                onChange={(event) => patch({ textColor: event.target.value })}
              />
              <span className="min-w-20 text-right text-xs font-medium tracking-[0.08em] text-[var(--text-secondary)]">
                {currentTextColor.toUpperCase()}
              </span>
            </div>
          </label>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-3">
              <span className={labelClass}>Recent</span>
              <span className="text-[11px] text-[var(--text-secondary)]">Up to 5 colors</span>
            </div>

            <div className="flex flex-wrap gap-2">
              {recentTextColors.map((color, index) => {
                const active = color === currentTextColor;
                return (
                  <button
                    key={`${color}-${index}`}
                    type="button"
                    className={getColorSwatchButtonClass(active)}
                    style={{ backgroundColor: color }}
                    title={color.toUpperCase()}
                    aria-label={`Use color ${color.toUpperCase()}`}
                    onClick={() => patch({ textColor: color })}
                  >
                    {active ? <span className="h-2.5 w-2.5 rounded-full bg-white shadow-[0_0_0_1px_rgba(15,23,42,0.35)]" /> : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className={sectionClass}>
        <NumberField label="Border Width" value={bubble.borderWidth} min={0} onChange={(value) => patch({ borderWidth: value })} />

        <label className={fieldClass}>
          <span className={labelClass}>Border Color</span>
          <input
            className={colorInputClass}
            type="color"
            value={bubble.borderColor}
            onChange={(event) => patch({ borderColor: event.target.value })}
          />
        </label>

        <NumberField label="X" value={bubble.x} onChange={(value) => patch({ x: value })} />
        <NumberField label="Y" value={bubble.y} onChange={(value) => patch({ y: value })} />
        <NumberField label="Width" value={bubble.width} min={30} onChange={(value) => patch({ width: value })} />
        <NumberField label="Height" value={bubble.height} min={30} onChange={(value) => patch({ height: value })} />
      </div>
    </div>
  );
}

export default function InspectorPanel() {
  const activePage = useEditorStore((state) => getActivePage(state.project));
  const selection = useEditorStore((state) => state.selection);

  const selectedPanel =
    selection?.kind === "panel" ? activePage.panels.find((panel) => panel.id === selection.id) : undefined;
  const selectedBubble =
    selection?.kind === "bubble" ? activePage.bubbles.find((bubble) => bubble.id === selection.id) : undefined;

  return (
    <aside className={containerClass}>
      <div className="mb-4">
        <p className="text-[11px] uppercase tracking-[0.18em] text-[var(--text-secondary)]">Inspector</p>
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">Properties Inspector</h2>
      </div>

      {!selection && (
        <p className="studio-subtle rounded-xl px-3 py-2 text-sm text-[var(--text-secondary)]">
          Select a panel or text box to edit it.
        </p>
      )}

      {selectedPanel && <PanelInspector panel={selectedPanel} />}
      {selectedBubble && <BubbleInspector bubble={selectedBubble} />}
    </aside>
  );
}
