import { type DragEvent, Fragment, forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import Konva from "konva";
import { Circle, Group, Image as KonvaImage, Layer, Line, Rect, Shape, Stage, Text, Transformer } from "react-konva";
import useImage from "use-image";
import { Bubble, Panel, PanelImageLayer as PanelImageLayerData } from "../types";
import { shouldPreserveImageTransparency } from "../lib/imageFormat";
import {
  PANEL_EDGE_HANDLE_KEYS,
  PANEL_SHAPE_HANDLE_KEYS,
  PanelEdgeKey,
  PanelShapeKey,
  Point,
  getPanelCanvasPoint,
  getPanelEdgeHandlePoint,
  getPanelRenderTransform,
  getPanelShapeGuideLines,
  getPanelShapeHandlePoint,
  normalizePanelRotation,
  normalizePanelShape,
  updatePanelEdgeHandle,
  updatePanelShapeHandle
} from "../lib/panelGeometry";
import { drawPanelPath, getPanelImageLayerLayout, getPanelImageLayout } from "../lib/panelRender";
import { getActivePage, useEditorStore } from "../lib/store";
import BubbleShape from "./BubbleShape";
import { PanelPlaceholder, getPanelPlaceholderText, usePanelBaseImage } from "./PanelPlaceholder";

type DraftRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type CanvasEditorHandle = {
  exportPng: (scope?: "current" | "all") => Promise<void>;
  exportHtml: (scope: "current" | "all") => Promise<void>;
  exportPdf: () => Promise<void>;
};

const ROTATION_SNAP_ANGLES = Array.from({ length: 72 }, (_value, index) => index * 5);
const ALL_TRANSFORMER_ANCHORS: string[] = [
  "top-left",
  "top-center",
  "top-right",
  "middle-left",
  "middle-right",
  "bottom-left",
  "bottom-center",
  "bottom-right"
];
const BUBBLE_TRANSFORMER_ANCHORS: string[] = ["top-center", "middle-left", "middle-right", "bottom-center"];

function formatFilename(projectName: string, ext: "png" | "pdf" | "html") {
  const safe = projectName.trim().replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, "_") || "panelcraft";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${safe}_${stamp}.${ext}`;
}

function triggerDownload(dataUrl: string, filename: string) {
  const anchor = document.createElement("a");
  anchor.href = dataUrl;
  anchor.download = filename;
  anchor.click();
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };
    return entities[character];
  });
}

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 2;
/** Space kept around the page when fitting it to the view (workspace padding plus a little air). */
const FIT_MARGIN = 80;

function clampZoom(value: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

function snapSize(value: number, minValue: number, step = 16) {
  const minMultiple = Math.ceil(minValue / step) * step;
  const snapped = Math.round(value / step) * step;
  return Math.max(minMultiple, snapped);
}

function getOrientation(width: number, height: number): "landscape" | "portrait" {
  return width >= height ? "landscape" : "portrait";
}

function waitForStageRefresh(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}

const SKEW_HANDLE_RADIUS = 15;
const SKEW_HANDLE_HIT_RADIUS = 30;
const SKEW_HANDLE_HIT_STROKE_WIDTH = 42;
const EDGE_HANDLE_SIZE = 42;
const EDGE_HANDLE_HIT_STROKE_WIDTH = 42;
const EDGE_HANDLE_CORNER_RADIUS = 8;
const SKEW_HANDLE_COLOR = "#2563eb";
const SKEW_GUIDE_COLOR = "rgba(37, 99, 235, 0.35)";
const TRANSFORMER_ANCHOR_SIZE = 18;

function PanelFillShape({ panel }: { panel: Panel }) {
  const fill = shouldPreserveImageTransparency(panel.image) ? "rgba(255, 255, 255, 0)" : "#ffffff";

  return (
    <Shape
      // Even transparent panels need a fill so Konva can build a hit area for selection and dragging.
      sceneFunc={(context, shape) => {
        context.beginPath();
        drawPanelPath(context, panel);
        context.closePath();
        context.fillStrokeShape(shape);
      }}
      fill={fill}
    />
  );
}

function PanelBorderShape({
  panel,
  selected
}: {
  panel: Panel;
  selected: boolean;
}) {
  return (
    <Shape
      sceneFunc={(context, shape) => {
        context.beginPath();
        drawPanelPath(context, panel);
        context.closePath();
        context.fillStrokeShape(shape);
      }}
      fillEnabled={false}
      stroke={selected ? SKEW_HANDLE_COLOR : panel.borderColor}
      strokeWidth={selected ? panel.borderWidth + 1 : panel.borderWidth}
      listening={false}
    />
  );
}

function PanelImageLayer({ panel }: { panel: Panel }) {
  const { image, missing } = usePanelBaseImage(panel);
  const placeholderText = getPanelPlaceholderText(panel, missing);

  if (placeholderText) {
    return <PanelPlaceholder panel={panel} text={placeholderText} missing={missing} />;
  }

  if (!image || !panel.image) {
    return null;
  }

  const imageLayout = getPanelImageLayout(panel, {
    width: image.width,
    height: image.height
  });
  if (!imageLayout) {
    return null;
  }

  return (
    <Group
      clipFunc={(context) => {
        context.beginPath();
        drawPanelPath(context, panel, panel.gap);
        context.closePath();
      }}
      listening={false}
    >
      <KonvaImage
        image={image}
        x={imageLayout.offsetX}
        y={imageLayout.offsetY}
        width={imageLayout.drawWidth}
        height={imageLayout.drawHeight}
        crop={imageLayout.cropRect}
        listening={false}
      />
    </Group>
  );
}

function PanelOverlayImage({ panel, layer, active = false }: { panel: Panel; layer: PanelImageLayerData; active?: boolean }) {
  const [image] = useImage(layer.image.original, "anonymous");

  if (!image) {
    return null;
  }

  const imageLayout = getPanelImageLayerLayout(panel, layer, {
    width: image.width,
    height: image.height
  });
  if (!imageLayout) {
    return null;
  }

  return (
    <Group
      clipFunc={(context) => {
        context.beginPath();
        drawPanelPath(context, panel, panel.gap);
        context.closePath();
      }}
      listening={false}
    >
      <KonvaImage
        image={image}
        x={imageLayout.x}
        y={imageLayout.y}
        width={imageLayout.width}
        height={imageLayout.height}
        crop={imageLayout.cropRect}
        opacity={layer.opacity}
        listening={false}
      />
      {active ? (
        <Rect
          x={imageLayout.x}
          y={imageLayout.y}
          width={imageLayout.width}
          height={imageLayout.height}
          stroke={SKEW_HANDLE_COLOR}
          strokeWidth={2}
          strokeScaleEnabled={false}
          dash={[8, 5]}
          listening={false}
        />
      ) : null}
    </Group>
  );
}

/** Topmost image layer whose box contains the point (in panel-local coordinates). */
function findLayerAtPoint(panel: Panel, point: Point): PanelImageLayerData | undefined {
  const layers = panel.imageLayers ?? [];
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    const layer = layers[index];
    const layout = getPanelImageLayerLayout(panel, layer, {
      width: layer.image.naturalWidth ?? panel.width,
      height: layer.image.naturalHeight ?? panel.height
    });
    if (
      layout &&
      point.x >= layout.x &&
      point.x <= layout.x + layout.width &&
      point.y >= layout.y &&
      point.y <= layout.y + layout.height
    ) {
      return layer;
    }
  }
  return undefined;
}

type LayerDrag = {
  panelId: string;
  layerId: string;
  startPointer: Point;
  startX: number;
  startY: number;
  x: number;
  y: number;
};

function PanelSkewHandles({
  panel,
  onDraftChange,
  onCommit
}: {
  panel: Panel;
  onDraftChange: (patch: Partial<Panel>) => void;
  onCommit: (patch: Partial<Panel>) => void;
}) {
  const shape = normalizePanelShape(panel.shape, panel.width);
  const transform = getPanelRenderTransform(panel);
  const guideLines = getPanelShapeGuideLines(panel);

  const getLocalPointer = (node: Konva.Node): Point | null => {
    const parent = node.getParent();
    const stage = node.getStage();
    const pointer = stage?.getPointerPosition();
    if (!parent || !pointer) {
      return null;
    }
    return parent.getAbsoluteTransform().copy().invert().point(pointer);
  };

  const createBoundFunc =
    (key: PanelShapeKey) =>
    function dragBoundFunc(this: Konva.Node, position: Konva.Vector2d) {
      const localPoint = getLocalPointer(this);
      if (!localPoint) {
        return position;
      }

      const nextShape = updatePanelShapeHandle(shape, key, panel.width, localPoint.x);
      const nextLocalPoint = getPanelShapeHandlePoint({ width: panel.width, height: panel.height, shape: nextShape }, key);

      return getPanelCanvasPoint(panel, nextLocalPoint);
    };

  const createEdgeBoundFunc =
    (key: PanelEdgeKey) =>
    function dragBoundFunc(this: Konva.Node, position: Konva.Vector2d) {
      const localPoint = getLocalPointer(this);
      if (!localPoint) {
        return position;
      }

      const nextPanel = updatePanelEdgeHandle(panel, key, localPoint);
      const nextLocalPoint = getPanelEdgeHandlePoint(nextPanel, key);

      return getPanelCanvasPoint({ ...panel, ...nextPanel }, nextLocalPoint);
    };

  return (
    <Group
      name="panel-skew-overlay"
      x={transform.x}
      y={transform.y}
      offsetX={transform.offsetX}
      offsetY={transform.offsetY}
      rotation={transform.rotation}
    >
      <Line points={guideLines.top} stroke={SKEW_GUIDE_COLOR} strokeWidth={2} dash={[8, 5]} listening={false} />
      <Line points={guideLines.bottom} stroke={SKEW_GUIDE_COLOR} strokeWidth={2} dash={[8, 5]} listening={false} />

      {PANEL_EDGE_HANDLE_KEYS.map((key) => {
        const handlePoint = getPanelEdgeHandlePoint(panel, key);

        return (
          <Rect
            key={key}
            name="panel-skew-handle panel-edge-handle"
            x={handlePoint.x - EDGE_HANDLE_SIZE / 2}
            y={handlePoint.y - EDGE_HANDLE_SIZE / 2}
            width={EDGE_HANDLE_SIZE}
            height={EDGE_HANDLE_SIZE}
            cornerRadius={EDGE_HANDLE_CORNER_RADIUS}
            hitStrokeWidth={EDGE_HANDLE_HIT_STROKE_WIDTH}
            fill="#eff6ff"
            stroke={SKEW_HANDLE_COLOR}
            strokeWidth={2}
            draggable
            dragBoundFunc={createEdgeBoundFunc(key)}
            onMouseDown={(event) => {
              event.cancelBubble = true;
            }}
            onTouchStart={(event) => {
              event.cancelBubble = true;
            }}
            onDragMove={(event) => {
              event.cancelBubble = true;
              const localPointer = getLocalPointer(event.target);
              if (!localPointer) {
                return;
              }
              onDraftChange(updatePanelEdgeHandle(panel, key, localPointer));
            }}
            onDragEnd={(event) => {
              event.cancelBubble = true;
              const localPointer = getLocalPointer(event.target);
              if (!localPointer) {
                return;
              }
              onCommit(updatePanelEdgeHandle(panel, key, localPointer));
            }}
          />
        );
      })}

      {PANEL_SHAPE_HANDLE_KEYS.map((key) => {
        const handlePoint = getPanelShapeHandlePoint(panel, key);

        return (
          <Circle
            key={key}
            name="panel-skew-handle"
            x={handlePoint.x}
            y={handlePoint.y}
            radius={SKEW_HANDLE_RADIUS}
            hitStrokeWidth={SKEW_HANDLE_HIT_STROKE_WIDTH}
            hitFunc={(context, shape) => {
              context.beginPath();
              context.arc(0, 0, SKEW_HANDLE_HIT_RADIUS, 0, Math.PI * 2);
              context.closePath();
              context.fillStrokeShape(shape);
            }}
            fill="#dbeafe"
            stroke={SKEW_HANDLE_COLOR}
            strokeWidth={2}
            draggable
            dragBoundFunc={createBoundFunc(key)}
            onMouseDown={(event) => {
              event.cancelBubble = true;
            }}
            onTouchStart={(event) => {
              event.cancelBubble = true;
            }}
            onDragMove={(event) => {
              event.cancelBubble = true;
              const localPointer = getLocalPointer(event.target);
              if (!localPointer) {
                return;
              }
              onDraftChange({
                shape: updatePanelShapeHandle(shape, key, panel.width, localPointer.x)
              });
            }}
            onDragEnd={(event) => {
              event.cancelBubble = true;
              const localPointer = getLocalPointer(event.target);
              if (!localPointer) {
                return;
              }
              onCommit({
                shape: updatePanelShapeHandle(shape, key, panel.width, localPointer.x)
              });
            }}
          />
        );
      })}
    </Group>
  );
}

function toVerticalText(text: string) {
  return text
    .split("\n")
    .map((line) => line.split("").join("\n"))
    .join("\n\n");
}

function BubbleText({ bubble }: { bubble: Bubble }) {
  const text = bubble.direction === "vertical" ? toVerticalText(bubble.text) : bubble.text;

  return (
    <Text
      x={10}
      y={10}
      width={Math.max(10, bubble.width - 20)}
      height={Math.max(10, bubble.height - 20)}
      text={text}
      align="center"
      verticalAlign="middle"
      fontSize={bubble.fontSize}
      fontFamily={bubble.fontFamily}
      fill={bubble.textColor}
      lineHeight={1.2}
      listening={false}
    />
  );
}

const CanvasEditor = forwardRef<CanvasEditorHandle>(function CanvasEditor(_props, ref) {
  const project = useEditorStore((state) => state.project);
  const activePage = useEditorStore((state) => getActivePage(state.project));
  const selection = useEditorStore((state) => state.selection);
  const manualPanelMode = useEditorStore((state) => state.manualPanelMode);
  const snapSizeTo16 = useEditorStore((state) => state.snapSizeTo16);

  const setNotice = useEditorStore((state) => state.setNotice);
  const setActivePage = useEditorStore((state) => state.setActivePage);
  const selectPanel = useEditorStore((state) => state.selectPanel);
  const selectBubble = useEditorStore((state) => state.selectBubble);
  const clearSelection = useEditorStore((state) => state.clearSelection);
  const updatePanel = useEditorStore((state) => state.updatePanel);
  const updateBubble = useEditorStore((state) => state.updateBubble);
  const createPanelFromRect = useEditorStore((state) => state.createPanelFromRect);
  const importLocalImagesToPanel = useEditorStore((state) => state.importLocalImagesToPanel);
  const activeLayerId = useEditorStore((state) => state.activeLayerId);
  const setActiveLayer = useEditorStore((state) => state.setActiveLayer);
  const updatePanelImageLayer = useEditorStore((state) => state.updatePanelImageLayer);

  const stageRef = useRef<Konva.Stage | null>(null);
  const transformerRef = useRef<Konva.Transformer | null>(null);
  const [zoom, setZoom] = useState(0.27);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const zoomAnchorRef = useRef<{ pointerX: number; pointerY: number; contentX: number; contentY: number; ratio: number } | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const [draftRect, setDraftRect] = useState<DraftRect | null>(null);
  const [draftStart, setDraftStart] = useState<{ x: number; y: number } | null>(null);
  const [panelDraft, setPanelDraft] = useState<{ panelId: string; patch: Partial<Panel> } | null>(null);
  const [dragOverPanelId, setDragOverPanelId] = useState<string | null>(null);
  const [layerDrag, setLayerDrag] = useState<LayerDrag | null>(null);
  const [tailDraft, setTailDraft] = useState<{ bubbleId: string; x: number; y: number } | null>(null);
  const layerDragRef = useRef<LayerDrag | null>(null);
  layerDragRef.current = layerDrag;

  const selectedNodeId = useMemo(() => {
    if (!selection) {
      return null;
    }

    if (selection.kind === "panel") {
      return `panel-${selection.id}`;
    }

    return `bubble-${selection.id}`;
  }, [selection]);

  const selectedPanel = useMemo(() => {
    if (!selection || selection.kind !== "panel") {
      return undefined;
    }

    return activePage.panels.find((panel) => panel.id === selection.id);
  }, [activePage.panels, selection]);

  // The panel whose image layer is being moved, if any.
  const layerEditPanelId =
    selection?.kind === "panel" && activeLayerId && selectedPanel?.imageLayers?.some((layer) => layer.id === activeLayerId)
      ? selection.id
      : null;

  const getPanelLocalPointer = (panelId: string): Point | null => {
    const stage = stageRef.current;
    const node = stage?.findOne(`#panel-${panelId}`);
    const pointer = stage?.getPointerPosition();
    if (!node || !pointer) {
      return null;
    }
    return node.getAbsoluteTransform().copy().invert().point(pointer);
  };

  const startLayerDrag = (panel: Panel) => {
    const layer = panel.imageLayers?.find((entry) => entry.id === activeLayerId);
    const pointer = getPanelLocalPointer(panel.id);
    if (!layer || !pointer) {
      return;
    }
    setLayerDrag({ panelId: panel.id, layerId: layer.id, startPointer: pointer, startX: layer.x, startY: layer.y, x: layer.x, y: layer.y });
  };

  // While a layer is being dragged, follow the mouse everywhere (also outside the canvas) and save on release.
  const layerDragging = layerDrag !== null;
  useEffect(() => {
    if (!layerDragging) {
      return;
    }
    const onMove = (event: MouseEvent) => {
      const drag = layerDragRef.current;
      const stage = stageRef.current;
      if (!drag || !stage) {
        return;
      }
      stage.setPointersPositions(event);
      const pointer = getPanelLocalPointer(drag.panelId);
      if (!pointer) {
        return;
      }
      setLayerDrag({
        ...drag,
        x: Math.round(drag.startX + pointer.x - drag.startPointer.x),
        y: Math.round(drag.startY + pointer.y - drag.startPointer.y)
      });
    };
    const onUp = () => {
      const drag = layerDragRef.current;
      setLayerDrag(null);
      if (drag && (drag.x !== drag.startX || drag.y !== drag.startY)) {
        updatePanelImageLayer(drag.panelId, drag.layerId, { x: drag.x, y: drag.y });
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    // getPanelLocalPointer only reads refs, so it is safe to leave out of the dependencies.
  }, [layerDragging, updatePanelImageLayer]);

  const setStageCursor = (cursor: string) => {
    const container = stageRef.current?.container();
    if (container) {
      container.style.cursor = cursor;
    }
  };

  const liveSnapEnabled =
    snapSizeTo16 &&
    (selection?.kind !== "panel" || !selectedPanel || Math.abs(normalizePanelRotation(selectedPanel.rotation)) < 0.001);
  const styleTransformerAnchor = (anchor: Konva.Rect) => {
    if (selection?.kind !== "panel") {
      return;
    }

    if (!anchor.hasName("rotater")) {
      anchor.visible(false);
      anchor.listening(false);
      anchor.width(0);
      anchor.height(0);
      return;
    }

    anchor.visible(true);
    anchor.listening(true);
    anchor.width(TRANSFORMER_ANCHOR_SIZE);
    anchor.height(TRANSFORMER_ANCHOR_SIZE);
    anchor.cornerRadius(TRANSFORMER_ANCHOR_SIZE / 2);
    anchor.fill("#eff6ff");
    anchor.stroke(SKEW_HANDLE_COLOR);
    anchor.strokeWidth(2);
  };

  useEffect(() => {
    if (!selection || selection.kind !== "panel") {
      setPanelDraft(null);
      return;
    }

    setPanelDraft((current) => (current?.panelId === selection.id ? current : null));
  }, [selection, activePage.id]);

  useEffect(() => {
    if (!transformerRef.current || !stageRef.current) {
      return;
    }

    if (!selectedNodeId) {
      transformerRef.current.nodes([]);
      transformerRef.current.getLayer()?.batchDraw();
      return;
    }

    const node = stageRef.current.findOne(`#${selectedNodeId}`);
    if (!node) {
      transformerRef.current.nodes([]);
      transformerRef.current.getLayer()?.batchDraw();
      return;
    }

    transformerRef.current.nodes([node]);
    transformerRef.current.getLayer()?.batchDraw();
  }, [selectedNodeId, activePage.id, activePage.panels, activePage.bubbles]);

  useEffect(() => {
    const transformer = transformerRef.current;
    if (!transformer || selection?.kind !== "panel") {
      return;
    }

    ALL_TRANSFORMER_ANCHORS.forEach((anchorName) => {
      const anchor = transformer.findOne<Konva.Rect>(`.${anchorName}`);
      if (!anchor) {
        return;
      }

      anchor.setAttrs({
        visible: false,
        listening: false,
        width: 0,
        height: 0
      });
    });

    transformer.getLayer()?.batchDraw();
  }, [selection?.kind, selectedNodeId, activePage.id, activePage.panels, activePage.bubbles]);

  const captureStageDataUrl = async (exportWidth: number, exportHeight: number) => {
    const stage = stageRef.current;
    if (!stage) {
      throw new Error("Canvas has not been initialized");
    }

    setIsExporting(true);
    await waitForStageRefresh();

    const prevWidth = stage.width();
    const prevHeight = stage.height();
    const prevScale = stage.scale();
    const prevNodes = transformerRef.current ? [...transformerRef.current.nodes()] : [];

    try {
      if (transformerRef.current) {
        transformerRef.current.nodes([]);
      }

      stage.width(exportWidth);
      stage.height(exportHeight);
      stage.scale({ x: 1, y: 1 });
      stage.batchDraw();

      return stage.toDataURL({
        mimeType: "image/png",
        pixelRatio: 2
      });
    } finally {
      stage.width(prevWidth);
      stage.height(prevHeight);
      stage.scale(prevScale);

      if (transformerRef.current) {
        transformerRef.current.nodes(prevNodes);
        transformerRef.current.getLayer()?.batchDraw();
      }

      stage.batchDraw();
      setIsExporting(false);
    }
  };

  useImperativeHandle(
    ref,
    () => ({
      exportPng: async (scope = "current") => {
        const pages = scope === "all" ? project.pages : [activePage];
        const originalPageId = project.activePageId;
        try {
          for (let index = 0; index < pages.length; index += 1) {
            const page = pages[index];
            if (useEditorStore.getState().project.activePageId !== page.id) {
              setActivePage(page.id);
              await waitForStageRefresh();
            }
            const dataUrl = await captureStageDataUrl(page.canvas.width, page.canvas.height);
            const suffix = scope === "all" ? `_page_${String(index + 1).padStart(2, "0")}` : "";
            triggerDownload(dataUrl, formatFilename(`${project.name}${suffix}`, "png"));
          }
          setNotice(scope === "all" ? `Exported ${pages.length} PNG pages` : "PNG export complete");
        } catch (error) {
          const message = error instanceof Error ? error.message : "PNG export failed";
          setNotice(message);
        } finally {
          if (useEditorStore.getState().project.activePageId !== originalPageId) {
            setActivePage(originalPageId);
            await waitForStageRefresh();
          }
        }
      },

      exportHtml: async (scope) => {
        const pages = scope === "all" ? project.pages : [activePage];
        const originalPageId = project.activePageId;
        try {
          const renderedPages: Array<{ name: string; dataUrl: string }> = [];
          for (const page of pages) {
            if (useEditorStore.getState().project.activePageId !== page.id) {
              setActivePage(page.id);
              await waitForStageRefresh();
            }
            renderedPages.push({
              name: page.name,
              dataUrl: await captureStageDataUrl(page.canvas.width, page.canvas.height)
            });
          }

          const title = escapeHtml(project.name);
          const pageMarkup = renderedPages
            .map(
              (page, index) => `<section class="page">
  <h2>${escapeHtml(page.name || `Page ${index + 1}`)}</h2>
  <img src="${page.dataUrl}" alt="${escapeHtml(page.name || `Page ${index + 1}`)}">
</section>`
            )
            .join("\n");
          const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    body { margin: 0; padding: 2rem; background: #e5e7eb; color: #111827; font: 16px system-ui, sans-serif; }
    main { max-width: 1200px; margin: 0 auto; }
    .page { margin: 0 auto 2rem; }
    h2 { font-size: 1rem; font-weight: 600; }
    img { display: block; width: auto; max-width: 100%; max-height: 90vh; margin: 0 auto; background: white; box-shadow: 0 8px 30px #0003; }
    @media print { body { padding: 0; background: white; } .page { break-after: page; } img { max-height: 100vh; box-shadow: none; } }
  </style>
</head>
<body>
  <main>
    <h1>${title}</h1>
    ${pageMarkup}
  </main>
</body>
</html>`;
          triggerBlobDownload(new Blob([html], { type: "text/html;charset=utf-8" }), formatFilename(project.name, "html"));
          setNotice(scope === "all" ? `Exported ${renderedPages.length} pages as standalone HTML` : "Standalone HTML export complete");
        } catch (error) {
          const message = error instanceof Error ? error.message : "HTML export failed";
          setNotice(message);
        } finally {
          if (useEditorStore.getState().project.activePageId !== originalPageId) {
            setActivePage(originalPageId);
            await waitForStageRefresh();
          }
        }
      },

      exportPdf: async () => {
        if (project.pages.length === 0) {
          setNotice("There are no exportable pages");
          return;
        }

        const originalPageId = project.activePageId;

        try {
          const filename = formatFilename(project.name, "pdf");
          const { jsPDF } = await import("jspdf");

          let doc: InstanceType<typeof jsPDF> | null = null;

          for (let index = 0; index < project.pages.length; index += 1) {
            const page = project.pages[index];

            if (useEditorStore.getState().project.activePageId !== page.id) {
              setActivePage(page.id);
              await waitForStageRefresh();
            }

            const dataUrl = await captureStageDataUrl(page.canvas.width, page.canvas.height);
            const orientation = getOrientation(page.canvas.width, page.canvas.height);

            if (!doc) {
              doc = new jsPDF({
                orientation,
                unit: "px",
                format: [page.canvas.width, page.canvas.height],
                compress: true
              });
            } else {
              doc.addPage([page.canvas.width, page.canvas.height], orientation);
            }

            doc.addImage(dataUrl, "PNG", 0, 0, page.canvas.width, page.canvas.height, undefined, "FAST");
          }

          doc?.save(filename);
          setNotice("PDF export complete (in page order)");
        } catch (error) {
          const message = error instanceof Error ? error.message : "PDF export failed";
          setNotice(message);
        } finally {
          if (useEditorStore.getState().project.activePageId !== originalPageId) {
            setActivePage(originalPageId);
            await waitForStageRefresh();
          }
        }
      }
    }),
    [activePage, project.activePageId, project.name, project.pages, setActivePage, setNotice]
  );

  const toScene = (screen: { x: number; y: number }) => ({
    x: screen.x / zoom,
    y: screen.y / zoom
  });

  const beginManualPanel = (position: { x: number; y: number }) => {
    const scenePoint = toScene(position);
    setDraftStart(scenePoint);
    setDraftRect({ x: scenePoint.x, y: scenePoint.y, width: 0, height: 0 });
  };

  const handleMouseDown = (event: any) => {
    const stage = stageRef.current;
    if (!stage) {
      return;
    }

    const target = event.target;
    const onPanel = Boolean(target?.findAncestor?.(".panel-node", true));
    const onBubble = Boolean(target?.findAncestor?.(".bubble-node", true));
    const onTransformer = Boolean(target?.findAncestor?.(".selection-transformer", true));
    const onSkewHandle = Boolean(target?.findAncestor?.(".panel-skew-handle", true) || target?.findAncestor?.(".panel-skew-overlay", true));
    const onTailHandle = Boolean(target?.hasName?.("bubble-tail-handle"));
    if (onPanel || onBubble || onTransformer || onSkewHandle || onTailHandle) {
      return;
    }

    if (manualPanelMode) {
      const pointer = stage.getPointerPosition();
      if (!pointer) {
        return;
      }
      beginManualPanel(pointer);
      return;
    }

    clearSelection();
  };

  const handleMouseMove = () => {
    if (!manualPanelMode || !draftStart || !stageRef.current) {
      return;
    }

    const pointer = stageRef.current.getPointerPosition();
    if (!pointer) {
      return;
    }

    const scenePoint = toScene(pointer);
    setDraftRect({
      x: draftStart.x,
      y: draftStart.y,
      width: scenePoint.x - draftStart.x,
      height: scenePoint.y - draftStart.y
    });
  };

  const handleMouseUp = () => {
    if (!manualPanelMode || !draftRect) {
      setDraftStart(null);
      return;
    }

    createPanelFromRect(draftRect.x, draftRect.y, draftRect.width, draftRect.height);
    setDraftRect(null);
    setDraftStart(null);
  };

  const adjustZoom = (delta: number) => {
    setZoom((current) => clampZoom(current + delta));
  };

  const fitToScreen = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      return;
    }
    const availableWidth = container.clientWidth - FIT_MARGIN;
    const availableHeight = container.clientHeight - FIT_MARGIN;
    if (availableWidth <= 0 || availableHeight <= 0) {
      return;
    }
    const next = Math.min(availableWidth / activePage.canvas.width, availableHeight / activePage.canvas.height);
    setZoom(clampZoom(Math.floor(next * 100) / 100));
  }, [activePage.canvas.height, activePage.canvas.width]);

  // Fit the page into view on start and whenever the page size changes (before paint, so there is no zoom flicker).
  useLayoutEffect(() => {
    fitToScreen();
  }, [fitToScreen]);

  // Ctrl/Cmd + mouse wheel (or trackpad pinch) zooms around the mouse pointer.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) {
        return;
      }
      event.preventDefault();
      const rect = container.getBoundingClientRect();
      const pointerX = event.clientX - rect.left;
      const pointerY = event.clientY - rect.top;
      const factor = Math.exp(-event.deltaY * 0.0015);
      setZoom((current) => {
        const next = clampZoom(current * factor);
        zoomAnchorRef.current = {
          pointerX,
          pointerY,
          contentX: container.scrollLeft + pointerX,
          contentY: container.scrollTop + pointerY,
          ratio: next / current
        };
        return next;
      });
    };
    container.addEventListener("wheel", onWheel, { passive: false });
    return () => container.removeEventListener("wheel", onWheel);
  }, []);

  // Keep the point under the mouse in place after a wheel zoom.
  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    const container = scrollContainerRef.current;
    zoomAnchorRef.current = null;
    if (!anchor || !container) {
      return;
    }
    container.scrollLeft = anchor.contentX * anchor.ratio - anchor.pointerX;
    container.scrollTop = anchor.contentY * anchor.ratio - anchor.pointerY;
  }, [zoom]);

  const handleImageDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) {
      return;
    }
    event.preventDefault();
    const stage = stageRef.current;
    if (!stage) {
      return;
    }
    stage.setPointersPositions(event.nativeEvent);
    const pointer = stage.getPointerPosition();
    const target = pointer ? stage.getIntersection(pointer) : null;
    const panelNode = target?.findAncestor(".panel-node", true);
    setDragOverPanelId(panelNode?.id()?.replace(/^panel-/, "") ?? null);
  };

  const handleImageDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.files.length) {
      return;
    }
    event.preventDefault();
    const stage = stageRef.current;
    if (!stage) {
      return;
    }
    stage.setPointersPositions(event.nativeEvent);
    const pointer = stage.getPointerPosition();
    const target = pointer ? stage.getIntersection(pointer) : null;
    const panelNode = target?.findAncestor(".panel-node", true);
    const panelId = panelNode?.id()?.replace(/^panel-/, "");
    const imageFiles = Array.from(event.dataTransfer.files).filter((file) => file.type.startsWith("image/"));
    setDragOverPanelId(null);
    if (!panelId || imageFiles.length === 0) {
      setNotice("Drop image files onto a panel to add them as layers");
      return;
    }
    void importLocalImagesToPanel(panelId, imageFiles);
  };

  return (
    <div className="studio-surface flex h-full w-full min-h-0 flex-col overflow-hidden">
      <div className="shrink-0 border-b border-[var(--panel-border)] px-3 py-2">
        <div className="flex items-center justify-end gap-2">
          <span className="mr-auto text-[11px] text-[var(--text-secondary)]">
            {layerEditPanelId
              ? "Moving image layer: drag inside the panel or use the arrow keys. Esc when done"
              : manualPanelMode
                ? "Draw mode: drag on an empty area to create a panel"
                : "Tip: drag image files onto a panel. Double-click an image layer to move it"}
          </span>
          <button
            type="button"
            className="studio-btn h-7 w-7 px-0 text-sm leading-none"
            onClick={() => adjustZoom(-0.05)}
            title="Zoom out"
            aria-label="Zoom out"
          >
            -
          </button>
          <label className="w-[72px] text-[11px] text-[var(--text-secondary)]">Zoom {Math.round(zoom * 100)}%</label>
          <input
            type="range"
            aria-label="Zoom"
            title="Zoom (or hold Ctrl and use the mouse wheel)"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step={0.01}
            value={zoom}
            onChange={(event) => setZoom(clampZoom(Number(event.target.value)))}
            className="w-28 accent-[var(--accent)]"
          />
          <button
            type="button"
            className="studio-btn h-7 w-7 px-0 text-sm leading-none"
            onClick={() => adjustZoom(0.05)}
            title="Zoom in"
            aria-label="Zoom in"
          >
            +
          </button>
          <button type="button" className="studio-btn h-7 px-2 text-[11px]" onClick={fitToScreen} title="Fit the whole page in view">
            Fit
          </button>
          <button type="button" className="studio-btn h-7 px-2 text-[11px]" onClick={() => setZoom(1)} title="Show the page at actual size">
            100%
          </button>
        </div>
      </div>

      <div ref={scrollContainerRef} className="min-h-0 flex-1 overflow-auto">
        <div className="studio-workspace min-w-fit p-6 lg:p-8">
          <div
            className="relative overflow-hidden rounded-xl border border-slate-300/90 bg-slate-100 shadow-[0_28px_70px_rgba(2,6,23,0.4)]"
            onDragOver={handleImageDragOver}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setDragOverPanelId(null);
              }
            }}
            onDrop={handleImageDrop}
            style={{
              width: Math.ceil(activePage.canvas.width * zoom),
              height: Math.ceil(activePage.canvas.height * zoom)
            }}
          >
            <Stage
              ref={stageRef}
              width={Math.ceil(activePage.canvas.width * zoom)}
              height={Math.ceil(activePage.canvas.height * zoom)}
              scaleX={zoom}
              scaleY={zoom}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              className="bg-slate-200"
            >
              <Layer>
                <Rect name="canvas-bg" x={0} y={0} width={activePage.canvas.width} height={activePage.canvas.height} fill="#f8fafc" />

              {activePage.panels.map((panel) => {
                const selected = !isExporting && selection?.kind === "panel" && selection.id === panel.id;
                const emphasized = selected || dragOverPanelId === panel.id;
                const draftedPanel =
                  panelDraft?.panelId === panel.id
                    ? {
                        ...panel,
                        ...panelDraft.patch,
                        shape: panelDraft.patch.shape ?? panel.shape
                      }
                    : panel;
                const displayPanel =
                  layerDrag?.panelId === panel.id
                    ? {
                        ...draftedPanel,
                        imageLayers: draftedPanel.imageLayers?.map((layer) =>
                          layer.id === layerDrag.layerId ? { ...layer, x: layerDrag.x, y: layerDrag.y } : layer
                        )
                      }
                    : draftedPanel;
                const editingLayer = layerEditPanelId === panel.id;
                const transform = getPanelRenderTransform(displayPanel);

                return (
                  <Fragment key={panel.id}>
                    <Group
                      id={`panel-${panel.id}`}
                      name="panel-node"
                      x={transform.x}
                      y={transform.y}
                      width={displayPanel.width}
                      height={displayPanel.height}
                      offsetX={transform.offsetX}
                      offsetY={transform.offsetY}
                      rotation={transform.rotation}
                      draggable={!editingLayer}
                      onClick={(event) => {
                        event.cancelBubble = true;
                        selectPanel(panel.id);
                      }}
                      onTap={(event) => {
                        event.cancelBubble = true;
                        selectPanel(panel.id);
                      }}
                      onMouseDown={(event) => {
                        if (editingLayer && event.evt.button === 0) {
                          startLayerDrag(panel);
                        }
                      }}
                      onDblClick={(event) => {
                        event.cancelBubble = true;
                        const pointer = getPanelLocalPointer(panel.id);
                        const layer = pointer ? findLayerAtPoint(panel, pointer) : undefined;
                        selectPanel(panel.id);
                        if (layer) {
                          setActiveLayer(layer.id);
                        }
                      }}
                      onMouseEnter={() => {
                        if (editingLayer) {
                          setStageCursor("move");
                        }
                      }}
                      onMouseLeave={() => setStageCursor("")}
                      onDragEnd={(event) => {
                        const nextWidth = snapSizeTo16 ? snapSize(panel.width, 24) : panel.width;
                        const nextHeight = snapSizeTo16 ? snapSize(panel.height, 24) : panel.height;
                        updatePanel(panel.id, {
                          x: event.target.x() - nextWidth / 2,
                          y: event.target.y() - nextHeight / 2,
                          width: nextWidth,
                          height: nextHeight
                        });
                      }}
                      onTransformEnd={(event) => {
                        const node = event.target;
                        let nextWidth = Math.max(24, node.width() * node.scaleX());
                        let nextHeight = Math.max(24, node.height() * node.scaleY());
                        if (snapSizeTo16) {
                          nextWidth = snapSize(nextWidth, 24);
                          nextHeight = snapSize(nextHeight, 24);
                        }
                        node.scaleX(1);
                        node.scaleY(1);
                        updatePanel(panel.id, {
                          x: node.x() - nextWidth / 2,
                          y: node.y() - nextHeight / 2,
                          width: nextWidth,
                          height: nextHeight,
                          rotation: normalizePanelRotation(node.rotation())
                        });
                      }}
                    >
                      <PanelFillShape panel={displayPanel} />
                      <PanelImageLayer panel={displayPanel} />
                      {displayPanel.imageLayers?.map((layer) => (
                        <PanelOverlayImage
                          key={layer.id}
                          panel={displayPanel}
                          layer={layer}
                          active={editingLayer && !isExporting && layer.id === activeLayerId}
                        />
                      ))}
                      <PanelBorderShape panel={displayPanel} selected={emphasized} />
                    </Group>

                    {selected ? (
                      <PanelSkewHandles
                        panel={displayPanel}
                        onDraftChange={(patch) => {
                          setPanelDraft({
                            panelId: panel.id,
                            patch
                          });
                        }}
                        onCommit={(patch) => {
                          setPanelDraft(null);
                          updatePanel(panel.id, patch);
                        }}
                      />
                    ) : null}
                  </Fragment>
                );
              })}

              {activePage.bubbles.map((storedBubble) => {
                const bubble =
                  tailDraft?.bubbleId === storedBubble.id && storedBubble.tail
                    ? { ...storedBubble, tail: { ...storedBubble.tail, x: tailDraft.x, y: tailDraft.y } }
                    : storedBubble;
                const selected = !isExporting && selection?.kind === "bubble" && selection.id === bubble.id;
                return (
                  <Group
                    key={bubble.id}
                    id={`bubble-${bubble.id}`}
                    name="bubble-node"
                    x={bubble.x}
                    y={bubble.y}
                    width={bubble.width}
                    height={bubble.height}
                    draggable
                    onClick={(event) => {
                      event.cancelBubble = true;
                      selectBubble(bubble.id);
                    }}
                    onTap={(event) => {
                      event.cancelBubble = true;
                      selectBubble(bubble.id);
                    }}
                    onDragEnd={(event) => {
                      const nextWidth = snapSizeTo16 ? snapSize(bubble.width, 30) : bubble.width;
                      const nextHeight = snapSizeTo16 ? snapSize(bubble.height, 30) : bubble.height;
                      updateBubble(bubble.id, {
                        x: event.target.x(),
                        y: event.target.y(),
                        width: nextWidth,
                        height: nextHeight
                      });
                    }}
                    onTransformEnd={(event) => {
                      const node = event.target;
                      let nextWidth = Math.max(30, node.width() * node.scaleX());
                      let nextHeight = Math.max(30, node.height() * node.scaleY());
                      if (snapSizeTo16) {
                        nextWidth = snapSize(nextWidth, 30);
                        nextHeight = snapSize(nextHeight, 30);
                      }
                      node.scaleX(1);
                      node.scaleY(1);
                      updateBubble(bubble.id, {
                        x: node.x(),
                        y: node.y(),
                        width: nextWidth,
                        height: nextHeight
                      });
                    }}
                  >
                    <BubbleShape bubble={bubble} />
                    <BubbleText bubble={bubble} />
                    {selected && <Rect width={bubble.width} height={bubble.height} stroke="#2563eb" strokeWidth={2} dash={[8, 5]} />}
                  </Group>
                );
              })}

              {(() => {
                // Handle for pointing the selected speech bubble's tail.
                if (isExporting || selection?.kind !== "bubble") {
                  return null;
                }
                const bubble = activePage.bubbles.find((entry) => entry.id === selection.id);
                if (!bubble?.tail) {
                  return null;
                }
                const tip = tailDraft?.bubbleId === bubble.id ? tailDraft : bubble.tail;
                const tail = bubble.tail;
                return (
                  <Circle
                    name="bubble-tail-handle"
                    x={bubble.x + tip.x}
                    y={bubble.y + tip.y}
                    radius={9 / zoom}
                    strokeWidth={2}
                    strokeScaleEnabled={false}
                    fill="#dbeafe"
                    stroke={SKEW_HANDLE_COLOR}
                    hitStrokeWidth={12}
                    draggable
                    onMouseDown={(event) => {
                      event.cancelBubble = true;
                    }}
                    onMouseEnter={() => setStageCursor("crosshair")}
                    onMouseLeave={() => setStageCursor("")}
                    onDragMove={(event) => {
                      setTailDraft({ bubbleId: bubble.id, x: event.target.x() - bubble.x, y: event.target.y() - bubble.y });
                    }}
                    onDragEnd={(event) => {
                      setTailDraft(null);
                      updateBubble(bubble.id, {
                        tail: { ...tail, x: Math.round(event.target.x() - bubble.x), y: Math.round(event.target.y() - bubble.y) }
                      });
                    }}
                  />
                );
              })()}

              {draftRect && manualPanelMode && (
                <Rect
                  x={draftRect.width >= 0 ? draftRect.x : draftRect.x + draftRect.width}
                  y={draftRect.height >= 0 ? draftRect.y : draftRect.y + draftRect.height}
                  width={Math.abs(draftRect.width)}
                  height={Math.abs(draftRect.height)}
                  fill="rgba(37, 99, 235, 0.2)"
                  stroke="#1d4ed8"
                  strokeWidth={2}
                  dash={[8, 6]}
                />
              )}

              <Transformer
                ref={transformerRef}
                name="selection-transformer"
                rotateEnabled={!isExporting && selection?.kind === "panel"}
                resizeEnabled={!isExporting && selection?.kind === "bubble"}
                flipEnabled={false}
                enabledAnchors={!isExporting && selection?.kind === "bubble" ? BUBBLE_TRANSFORMER_ANCHORS : []}
                anchorSize={TRANSFORMER_ANCHOR_SIZE}
                keepRatio={false}
                anchorStyleFunc={styleTransformerAnchor}
                borderEnabled={!isExporting && selection?.kind === "bubble"}
                borderStroke="#2563eb"
                anchorStroke="#2563eb"
                anchorFill="#bfdbfe"
                rotateAnchorOffset={28}
                rotationSnaps={selection?.kind === "panel" ? ROTATION_SNAP_ANGLES : undefined}
                rotationSnapTolerance={2}
                boundBoxFunc={(oldBox, newBox) => {
                  const minSize = selection?.kind === "bubble" ? 30 : 24;
                  if (newBox.width < minSize || newBox.height < minSize) {
                    return oldBox;
                  }

                  if (liveSnapEnabled) {
                    return {
                      ...newBox,
                      width: snapSize(newBox.width, minSize),
                      height: snapSize(newBox.height, minSize)
                    };
                  }

                  return newBox;
                }}
              />
              </Layer>
            </Stage>
          </div>
        </div>
      </div>
    </div>
  );
});

export default CanvasEditor;
