import {
  type DragEvent,
  Fragment,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";
import Konva from "konva";
import { Arrow, Circle, Group, Label, Layer, Line, Rect, Shape, Stage, Tag, Text, Transformer } from "react-konva";
import { Bubble, ImageItem, Panel, ProjectPage } from "../types";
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
import { drawPanelPath, getImageItemBox } from "../lib/panelRender";
import {
  addMissingAssetsPages,
  groupAssetNames,
  addPdfImageTooltips,
  collectAssetMarkers,
  collectTemporaryImageNames,
  MissingAssetsByPage
} from "../lib/assetExport";
import { HtmlPage, HtmlPiece, measureImageHoverAreas, renderHtmlDocument, renderPagePieces } from "../lib/htmlExport";
import {
  CHAPTER_LANE_GAP,
  getChapterGraph,
  getChoiceLabel,
  getLaneCount,
  getLaneWidth,
  getLaneX,
  getMainPathNotes,
  getPageSlices,
  getPathLines,
  getReaderPanels,
  hasPaths,
  isChapter
} from "../lib/chapter";
import { PagePictureProvider, setPagePictureProvider } from "../lib/claudeLink";
import { getActivePage, getLayoutPreview, saveExportFile, useEditorStore } from "../lib/store";
import BubbleShape from "./BubbleShape";
import ImageItemNode, { PanelImages } from "./ImageItemNode";

type DraftRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type CanvasEditorHandle = {
  exportPng: (scope?: "current" | "all") => Promise<void>;
  exportHtml: (scope: "current" | "all") => Promise<void>;
  exportPdf: (scope?: "current" | "all") => Promise<void>;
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
  const safe = projectName.trim().replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, "_") || "openkoma";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${safe}_${stamp}.${ext}`;
}

/** "2 missing assets and 1 temporary image" (empty when there are none), for export messages. */
function describeToDoCounts(missing: number, temporary: number) {
  const parts = [];
  if (missing > 0) {
    parts.push(`${missing} missing asset${missing === 1 ? "" : "s"}`);
  }
  if (temporary > 0) {
    parts.push(`${temporary} temporary image${temporary === 1 ? "" : "s"}`);
  }
  return parts.join(" and ");
}

/** End of an export message: where the file went (the folder's Export subfolder, or Downloads). */
function describeSaved(saved: { inFolder: boolean; where: string }) {
  return saved.inFolder ? ` (saved to ${saved.where})` : "";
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
  // A transparent image that fills the panel lets the page show through, like before.
  const bottom = panel.images[0];
  const fill = bottom?.fill && shouldPreserveImageTransparency(bottom.image) ? "rgba(255, 255, 255, 0)" : "#ffffff";

  return (
    <Shape
      // Even transparent panels need a fill so Konva can build a hit area for selection and dragging.
      sceneFunc={(context, shape) => {
        context.beginPath();
        drawPanelPath(context, panel);
        context.closePath();
        context.fillStrokeShape(shape);
      }}
      name="panel-fill"
      fill={fill}
    />
  );
}

function PanelBorderShape({ panel, selected }: { panel: Panel; selected: boolean }) {
  return (
    <Shape
      sceneFunc={(context, shape) => {
        context.beginPath();
        drawPanelPath(context, panel);
        context.closePath();
        context.fillStrokeShape(shape);
      }}
      name="panel-border"
      fillEnabled={false}
      stroke={selected ? SKEW_HANDLE_COLOR : panel.borderColor}
      strokeWidth={selected ? panel.borderWidth + 1 : panel.borderWidth}
      listening={false}
    />
  );
}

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

  const createBoundFunc = (key: PanelShapeKey) =>
    function dragBoundFunc(this: Konva.Node, position: Konva.Vector2d) {
      const localPoint = getLocalPointer(this);
      if (!localPoint) {
        return position;
      }

      const nextShape = updatePanelShapeHandle(shape, key, panel.width, localPoint.x);
      const nextLocalPoint = getPanelShapeHandlePoint({ width: panel.width, height: panel.height, shape: nextShape }, key);

      return getPanelCanvasPoint(panel, nextLocalPoint);
    };

  const createEdgeBoundFunc = (key: PanelEdgeKey) =>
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
  const suggestions = useEditorStore((state) => state.project.suggestions);
  const previewSuggestion = useEditorStore((state) => state.previewSuggestion);
  const previewShowBefore = useEditorStore((state) => state.previewShowBefore);
  const manualPanelMode = useEditorStore((state) => state.manualPanelMode);
  const snapSizeTo16 = useEditorStore((state) => state.snapSizeTo16);

  const setNotice = useEditorStore((state) => state.setNotice);
  const setActivePage = useEditorStore((state) => state.setActivePage);
  const selectPanel = useEditorStore((state) => state.selectPanel);
  const connectFromPanelId = useEditorStore((state) => state.connectFromPanelId);
  const connectPanels = useEditorStore((state) => state.connectPanels);
  const setConnectFrom = useEditorStore((state) => state.setConnectFrom);
  const selectBubble = useEditorStore((state) => state.selectBubble);
  const clearSelection = useEditorStore((state) => state.clearSelection);
  const updatePanel = useEditorStore((state) => state.updatePanel);
  const updateBubble = useEditorStore((state) => state.updateBubble);
  const createPanelFromRect = useEditorStore((state) => state.createPanelFromRect);
  const importLocalImagesToPanel = useEditorStore((state) => state.importLocalImagesToPanel);
  const selectImage = useEditorStore((state) => state.selectImage);
  const updateImage = useEditorStore((state) => state.updateImage);
  const importImagesToPage = useEditorStore((state) => state.importImagesToPage);

  const stageRef = useRef<Konva.Stage | null>(null);
  const transformerRef = useRef<Konva.Transformer | null>(null);
  const imageTransformerRef = useRef<Konva.Transformer | null>(null);
  const [zoom, setZoom] = useState(0.27);

  const pendingSuggestionBubbleIds = useMemo(
    () =>
      new Set(
        (suggestions ?? []).flatMap((entry) => (entry.kind === "text" && entry.status === "pending" ? [entry.bubbleId] : []))
      ),
    [suggestions]
  );
  const previewedSuggestion = useMemo(() => {
    const suggestion = previewSuggestion && suggestions?.find((entry) => entry.id === previewSuggestion.id && entry.status === "pending");
    return previewSuggestion && suggestion?.kind === "text"
      ? { bubbleId: suggestion.bubbleId, text: suggestion.options[previewSuggestion.option] ?? suggestion.options[0] }
      : undefined;
  }, [previewSuggestion, suggestions]);
  // A selected layout suggestion shows its page as it would look after accepting (read-only, never exported).
  const layoutPreview = useMemo(() => {
    const suggestion = previewSuggestion && suggestions?.find((entry) => entry.id === previewSuggestion.id && entry.status === "pending");
    if (suggestion?.kind !== "layout" || previewShowBefore) {
      return undefined;
    }
    const onThisPage = suggestion.newPage ? suggestion.newPage.afterPageId === activePage.id : suggestion.pageId === activePage.id;
    return onThisPage ? getLayoutPreview(project, suggestion) ?? undefined : undefined;
  }, [previewSuggestion, previewShowBefore, suggestions, project, activePage.id]);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  /** True while the page is fitted to the view; then resizing the view refits it. */
  const autoFitRef = useRef(true);
  const zoomAnchorRef = useRef<{ pointerX: number; pointerY: number; contentX: number; contentY: number; ratio: number } | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  // PNG/PDF of a chapter with paths: show notes where other paths split off and join the main path.
  const [showPathNotes, setShowPathNotes] = useState(false);

  // Chapters with paths: lines between connected panels, choice texts, column gaps (editor only), and export notes.
  const chapterPaths = useMemo(() => {
    if (!hasPaths(activePage)) {
      return null;
    }
    const page = activePage;
    const gaps = Array.from({ length: getLaneCount(page) - 1 }, (_, index) => getLaneX(page, index + 1) - CHAPTER_LANE_GAP);
    return { gaps, ...getPathLines(page), notes: getMainPathNotes(page) };
  }, [activePage]);

  // Esc stops waiting for the panel to connect to.
  useEffect(() => {
    if (!connectFromPanelId) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setConnectFrom(undefined);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [connectFromPanelId, setConnectFrom]);
  const shownLayoutPreview = isExporting ? undefined : layoutPreview;
  const renderPage = shownLayoutPreview?.page ?? activePage;

  const [draftRect, setDraftRect] = useState<DraftRect | null>(null);
  const [draftStart, setDraftStart] = useState<{ x: number; y: number } | null>(null);
  const [panelDraft, setPanelDraft] = useState<{ panelId: string; patch: Partial<Panel> } | null>(null);
  const [dragOverPanelId, setDragOverPanelId] = useState<string | null>(null);
  const [tailDraft, setTailDraft] = useState<{ bubbleId: string; x: number; y: number } | null>(null);

  const selectedNodeId = useMemo(() => {
    if (!selection) {
      return null;
    }

    if (selection.kind === "panel") {
      return `panel-${selection.id}`;
    }

    if (selection.kind === "image") {
      return null;
    }

    return `bubble-${selection.id}`;
  }, [selection]);

  const selectedPanel = useMemo(() => {
    if (!selection || selection.kind !== "panel") {
      return undefined;
    }

    return activePage.panels.find((panel) => panel.id === selection.id);
  }, [activePage.panels, selection]);

  const selectedImageId = selection?.kind === "image" ? selection.id : null;
  // Assets can be stretched freely; real pictures keep their shape when resized from a corner.
  const selectedImageIsAsset = useMemo(() => {
    if (selection?.kind !== "image") {
      return false;
    }
    const list = selection.panelId ? activePage.panels.find((panel) => panel.id === selection.panelId)?.images : activePage.images;
    return list?.find((item) => item.id === selection.id)?.image.placeholder !== undefined;
  }, [selection, activePage]);

  // Image events: a click selects the image, dragging moves it, and the blue box resizes and rotates it.
  // Like panels and text boxes, an image can only be dragged once it is selected (first click selects it).
  const getImageNodeProps = (item: ImageItem, panel?: Panel) => {
    const ref = { panelId: panel?.id, imageId: item.id };
    const isSelected = selectedImageId === item.id;
    const choose = (event: Konva.KonvaEventObject<Event>) => {
      event.cancelBubble = true;
      if (!isSelected) {
        selectImage(ref);
      }
    };
    return {
      id: `image-${item.id}`,
      name: "image-node",
      // The TEMP badge keeps the same size on screen at any zoom, and is left out of exports.
      tempBadgeScale: isExporting ? undefined : 1 / zoom,
      draggable: !isExporting && isSelected,
      onMouseDown: (event: Konva.KonvaEventObject<MouseEvent>) => {
        // Pressing on the selected image drags only the image, not the panel below it.
        if (isSelected) {
          event.cancelBubble = true;
        }
      },
      onClick: choose,
      onTap: choose,
      onDragMove: (event: Konva.KonvaEventObject<globalThis.DragEvent>) => {
        event.cancelBubble = true;
      },
      onDragEnd: (event: Konva.KonvaEventObject<globalThis.DragEvent>) => {
        event.cancelBubble = true;
        const box = getImageItemBox(item, panel);
        updateImage(ref, { x: Math.round(event.target.x() - box.width / 2), y: Math.round(event.target.y() - box.height / 2) });
      },
      onTransformEnd: (event: Konva.KonvaEventObject<Event>) => {
        event.cancelBubble = true;
        const node = event.target;
        const box = getImageItemBox(item, panel);
        const width = Math.max(1, Math.round(box.width * Math.abs(node.scaleX())));
        const height = Math.max(1, Math.round(box.height * Math.abs(node.scaleY())));
        // The new size goes into the image's width and height instead of the scale (flips live on an inner group).
        node.scaleX(1);
        node.scaleY(1);
        updateImage(ref, {
          x: Math.round(node.x() - width / 2),
          y: Math.round(node.y() - height / 2),
          width,
          height,
          rotation: normalizePanelRotation(node.rotation())
        });
      }
    };
  };

  const setStageCursor = (cursor: string) => {
    const container = stageRef.current?.container();
    if (container) {
      container.style.cursor = cursor;
    }
  };

  const liveSnapEnabled =
    snapSizeTo16 && (selection?.kind !== "panel" || !selectedPanel || Math.abs(normalizePanelRotation(selectedPanel.rotation)) < 0.001);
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

  useEffect(() => {
    const transformer = imageTransformerRef.current;
    if (!transformer || !stageRef.current) {
      return;
    }
    const node = selectedImageId ? stageRef.current.findOne(`#image-${selectedImageId}`) : undefined;
    transformer.nodes(node ? [node] : []);
    transformer.getLayer()?.batchDraw();
  }, [selectedImageId, activePage]);

  /**
   * Puts the stage in export mode (page size, scale 1, no selection handles), runs `draw`, and restores everything.
   * With `offsetY`, the stage shows the part of the page that starts there (`exportHeight` tall): long chapters are
   * drawn in slices, because browsers cannot draw very tall pictures.
   */
  const withExportStage = async <T,>(
    exportWidth: number,
    exportHeight: number,
    draw: (stage: Konva.Stage) => T,
    offsetY = 0,
    offsetX = 0
  ): Promise<T> => {
    const stage = stageRef.current;
    if (!stage) {
      throw new Error("Canvas has not been initialized");
    }

    setIsExporting(true);
    await waitForStageRefresh();

    const prevWidth = stage.width();
    const prevHeight = stage.height();
    const prevScale = stage.scale();
    const prevPosition = stage.position();
    const prevNodes = transformerRef.current ? [...transformerRef.current.nodes()] : [];
    const prevImageNodes = imageTransformerRef.current ? [...imageTransformerRef.current.nodes()] : [];

    try {
      if (transformerRef.current) {
        transformerRef.current.nodes([]);
      }
      imageTransformerRef.current?.nodes([]);

      stage.width(exportWidth);
      stage.height(exportHeight);
      stage.scale({ x: 1, y: 1 });
      stage.position({ x: -offsetX, y: -offsetY });
      stage.batchDraw();

      return draw(stage);
    } finally {
      stage.width(prevWidth);
      stage.height(prevHeight);
      stage.scale(prevScale);
      stage.position(prevPosition);

      if (transformerRef.current) {
        transformerRef.current.nodes(prevNodes);
        transformerRef.current.getLayer()?.batchDraw();
      }
      imageTransformerRef.current?.nodes(prevImageNodes);

      stage.batchDraw();
      setIsExporting(false);
    }
  };

  /**
   * A chapter with paths for the HTML export: each column is drawn on its own (band by band), and the page gets
   * how the panels connect, so the reader can choose a path at each split.
   */
  const renderChapterPaths = async (page: ProjectPage): Promise<HtmlPage> => {
    const laneWidth = getLaneWidth(page);
    const slices = getPageSlices(page);
    const lanes: HtmlPiece[][] = [];
    let background = "#ffffff";
    for (let lane = 0; lane < getLaneCount(page); lane += 1) {
      const laneX = getLaneX(page, lane);
      const pieces: HtmlPiece[] = [];
      for (const slice of slices) {
        const band = { ...slice, x: laneX, width: laneWidth };
        const rendered = await withExportStage(laneWidth, slice.height, (stage) => renderPagePieces(stage, page, band), slice.y, laneX);
        background = rendered.background;
        pieces.push(...rendered.pieces.map((piece) => ({ ...piece, rect: { ...piece.rect, x: piece.rect.x - laneX } })));
      }
      lanes.push(pieces);
    }
    const graph = getChapterGraph(page);
    const choices: Record<string, string> = {};
    graph.panels.forEach((panel) => {
      choices[panel.id] = getChoiceLabel(page, panel);
    });
    const start = graph.panels.find((panel) => panel.lane === 0) ?? graph.panels[0];
    return {
      name: page.name,
      width: page.canvas.width,
      height: page.canvas.height,
      background,
      pieces: [],
      chapter: true,
      paths: {
        laneWidth,
        laneGap: CHAPTER_LANE_GAP,
        lanes,
        panels: getReaderPanels(page, graph),
        next: Object.fromEntries(graph.next),
        choices,
        start: start?.id ?? null,
        lines: getPathLines(page, graph)
      }
    };
  };

  const captureStageDataUrl = (exportWidth: number, exportHeight: number, offsetY = 0) =>
    withExportStage(exportWidth, exportHeight, (stage) => stage.toDataURL({ mimeType: "image/png", pixelRatio: 2 }), offsetY);

  // Page pictures for Claude (through the Claude MCP link): like a PNG export, but scaled so the longest side is at most `maxSide`.
  const capturePagePictureRef = useRef<PagePictureProvider>();
  capturePagePictureRef.current = async (pageId, maxSide, part) => {
    const page = useEditorStore.getState().project.pages.find((item) => item.id === pageId);
    if (!page) {
      throw new Error("That page no longer exists");
    }
    const originalPageId = useEditorStore.getState().project.activePageId;
    try {
      if (originalPageId !== page.id) {
        setActivePage(page.id);
        await waitForStageRefresh();
      }
      // A chapter is shown one page-sized part at a time.
      const slices = getPageSlices(page);
      const index = Math.max(0, Math.min(slices.length - 1, (part ?? 1) - 1));
      const slice = slices[index];
      const pixelRatio = Math.min(2, maxSide / Math.max(page.canvas.width, slice.height));
      const dataUrl = await withExportStage(
        page.canvas.width,
        slice.height,
        (stage) => stage.toDataURL({ mimeType: "image/png", pixelRatio }),
        slice.y
      );
      return { dataUrl, part: index + 1, parts: slices.length };
    } finally {
      if (useEditorStore.getState().project.activePageId !== originalPageId) {
        setActivePage(originalPageId);
        await waitForStageRefresh();
      }
    }
  };

  useEffect(() => {
    setPagePictureProvider((pageId, maxSide, part) => capturePagePictureRef.current!(pageId, maxSide, part));
    return () => setPagePictureProvider(null);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      exportPng: async (scope = "current") => {
        const pages = scope === "all" ? project.pages : [activePage];
        const originalPageId = project.activePageId;
        try {
          let saved = { inFolder: false, where: "Downloads" };
          for (let index = 0; index < pages.length; index += 1) {
            const page = pages[index];
            if (useEditorStore.getState().project.activePageId !== page.id) {
              setActivePage(page.id);
              await waitForStageRefresh();
            }
            // A chapter is saved as page-sized slices (_part_01, _part_02, ...), because browsers cannot draw very tall pictures.
            // A chapter with paths: only the main path (first column), with notes where other paths split off and join.
            const mainOnly = hasPaths(page);
            const exportWidth = mainOnly ? getLaneWidth(page) : page.canvas.width;
            const slices = getPageSlices(page, true);
            setShowPathNotes(mainOnly);
            for (let part = 0; part < slices.length; part += 1) {
              const slice = slices[part];
              const dataUrl = await captureStageDataUrl(exportWidth, slice.height, slice.y);
              const pageSuffix = scope === "all" ? `_page_${String(index + 1).padStart(2, "0")}` : "";
              const partSuffix = slices.length > 1 ? `_part_${String(part + 1).padStart(2, "0")}` : "";
              const blob = await (await fetch(dataUrl)).blob();
              saved = await saveExportFile(blob, formatFilename(`${project.name}${pageSuffix}${partSuffix}`, "png"));
            }
          }
          setNotice(`${scope === "all" ? `Exported ${pages.length} PNG pages` : "PNG export complete"}${describeSaved(saved)}`);
        } catch (error) {
          const message = error instanceof Error ? error.message : "PNG export failed";
          setNotice(message);
        } finally {
          setShowPathNotes(false);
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
          // Each panel background, image, panel border, and text box becomes its own picture, so images can show their names.
          const renderedPages: HtmlPage[] = [];
          let assetCount = 0;
          let temporaryCount = 0;
          for (const page of pages) {
            if (useEditorStore.getState().project.activePageId !== page.id) {
              setActivePage(page.id);
              await waitForStageRefresh();
            }
            assetCount += collectAssetMarkers(page).length;
            temporaryCount += collectTemporaryImageNames(page).length;
            if (hasPaths(page)) {
              renderedPages.push(await renderChapterPaths(page));
              continue;
            }
            // A chapter is drawn band by band (browsers cannot draw very tall pictures), then put back together.
            const slices = getPageSlices(page);
            const bands: HtmlPage[] = [];
            for (const slice of slices) {
              const band = slices.length > 1 ? slice : undefined;
              bands.push(await withExportStage(page.canvas.width, slice.height, (stage) => renderPagePieces(stage, page, band), slice.y));
            }
            renderedPages.push({
              ...bands[0],
              pieces: bands.flatMap((entry) => entry.pieces),
              ...(isChapter(page) ? { chapter: true } : {})
            });
          }
          const html = renderHtmlDocument(project.name, renderedPages);
          const saved = await saveExportFile(new Blob([html], { type: "text/html;charset=utf-8" }), formatFilename(project.name, "html"));
          const done = `${scope === "all" ? `Exported ${renderedPages.length} pages as standalone HTML` : "Standalone HTML export complete"}${describeSaved(saved)}`;
          const listed = describeToDoCounts(assetCount, temporaryCount);
          setNotice(`${done}. Hover an image to see its name${listed ? ` (${listed})` : ""}`);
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

      exportPdf: async (scope = "all") => {
        const pages = scope === "all" ? project.pages : [activePage];
        if (pages.length === 0) {
          setNotice("There are no exportable pages");
          return;
        }

        const originalPageId = project.activePageId;

        try {
          const filename = formatFilename(project.name, "pdf");
          const pdf = await import("jspdf");
          const { jsPDF } = pdf;
          const missingAssets: MissingAssetsByPage = [];

          let doc: InstanceType<typeof jsPDF> | null = null;

          for (let index = 0; index < pages.length; index += 1) {
            const page = pages[index];

            if (useEditorStore.getState().project.activePageId !== page.id) {
              setActivePage(page.id);
              await waitForStageRefresh();
            }

            // A chapter becomes several PDF pages (page-sized slices); a normal page is one slice.
            const pageNumber = project.pages.indexOf(page) + 1;
            // A chapter with paths: only the main path (first column), with notes where other paths split off and join.
            const mainOnly = hasPaths(page);
            const exportWidth = mainOnly ? getLaneWidth(page) : page.canvas.width;
            const slices = getPageSlices(page, true);
            setShowPathNotes(mainOnly);
            for (let part = 0; part < slices.length; part += 1) {
              const slice = slices[part];
              const band = slices.length > 1 || mainOnly ? { ...slice, x: 0, width: exportWidth } : undefined;
              // The picture, plus where each image can be hovered (measured from its visible pixels).
              const { dataUrl, hoverAreas } = await withExportStage(
                exportWidth,
                slice.height,
                (stage) => ({
                  dataUrl: stage.toDataURL({ mimeType: "image/png", pixelRatio: 2 }),
                  hoverAreas: measureImageHoverAreas(stage, page, band).map((area) => ({
                    ...area,
                    rect: { ...area.rect, y: area.rect.y - slice.y }
                  }))
                }),
                slice.y
              );
              const orientation = getOrientation(exportWidth, slice.height);

              if (!doc) {
                doc = new jsPDF({
                  orientation,
                  unit: "px",
                  format: [exportWidth, slice.height],
                  // No compression: jsPDF then stores form fields in a way PDF viewers ignore, which hides the asset tooltips.
                  // The page images are compressed PNGs anyway, so the file is barely larger.
                  compress: false
                });
              } else {
                doc.addPage([exportWidth, slice.height], orientation);
              }

              doc.addImage(dataUrl, "PNG", 0, 0, exportWidth, slice.height, undefined, "FAST");

              // Hovering an image shows its name (PDF tooltip). Field names must be unique, so slices count on.
              addPdfImageTooltips(pdf, doc, hoverAreas, slices.length > 1 ? pageNumber * 1000 + part + 1 : pageNumber);
            }

            // The list at the end collects the missing assets.
            const missing = collectAssetMarkers(page).map((marker) => marker.name);
            const temporary = collectTemporaryImageNames(page);
            if (missing.length > 0 || temporary.length > 0) {
              missingAssets.push({ pageNumber, pageName: page.name, missing, temporary });
            }
          }

          if (doc && missingAssets.length > 0) {
            addMissingAssetsPages(doc, missingAssets, getLaneWidth(pages[0]), getPageSlices(pages[0])[0].height);
          }

          const saved = doc ? await saveExportFile(doc.output("blob"), filename) : { inFolder: false, where: "Downloads" };
          // Each asset counts once, even when it is used several times.
          const assetCount = groupAssetNames(missingAssets, (entry) => entry.missing).length;
          const temporaryCount = groupAssetNames(missingAssets, (entry) => entry.temporary).length;
          const done = `${scope === "all" ? `Exported ${pages.length} pages as PDF (in page order)` : "PDF export complete"}${describeSaved(saved)}`;
          const listed = describeToDoCounts(assetCount, temporaryCount);
          setNotice(listed ? `${done}. Hover an image to see its name. ${listed} listed on the last page` : `${done}. Hover an image to see its name`);
        } catch (error) {
          const message = error instanceof Error ? error.message : "PDF export failed";
          setNotice(message);
        } finally {
          setShowPathNotes(false);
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
    // After "Connect to...", the next click picks the panel to connect to (anything else stops waiting).
    const connectFrom = useEditorStore.getState().connectFromPanelId;
    if (connectFrom) {
      const panelNode = target?.findAncestor?.(".panel-node", true);
      const panelId = typeof panelNode?.id?.() === "string" ? panelNode.id().replace(/^panel-/, "") : undefined;
      if (panelId && panelId !== connectFrom) {
        connectPanels(connectFrom, panelId);
      } else {
        setConnectFrom(undefined);
      }
      return;
    }
    const onPanel = Boolean(target?.findAncestor?.(".panel-node", true));
    const onBubble = Boolean(target?.findAncestor?.(".bubble-node", true));
    const onTransformer = Boolean(target?.findAncestor?.(".selection-transformer", true));
    const onSkewHandle = Boolean(target?.findAncestor?.(".panel-skew-handle", true) || target?.findAncestor?.(".panel-skew-overlay", true));
    const onTailHandle = Boolean(target?.hasName?.("bubble-tail-handle"));
    const onPageImage = Boolean(target?.findAncestor?.(".image-node", true));
    if (onPanel || onBubble || onTransformer || onSkewHandle || onTailHandle || onPageImage) {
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

  /** Set zoom by hand (buttons, slider, wheel). The view then stops refitting itself when the window size changes. */
  const setManualZoom: typeof setZoom = (value) => {
    autoFitRef.current = false;
    setZoom(value);
  };

  const adjustZoom = (delta: number) => {
    setManualZoom((current) => clampZoom(current + delta));
  };

  const fitToScreen = useCallback(() => {
    autoFitRef.current = true;
    const container = scrollContainerRef.current;
    if (!container) {
      return;
    }
    const availableWidth = container.clientWidth - FIT_MARGIN;
    const availableHeight = container.clientHeight - FIT_MARGIN;
    if (availableWidth <= 0 || availableHeight <= 0) {
      return;
    }
    // A chapter is a long strip: fit its width and scroll down.
    const next = isChapter(activePage)
      ? availableWidth / activePage.canvas.width
      : Math.min(availableWidth / activePage.canvas.width, availableHeight / activePage.canvas.height);
    setZoom(clampZoom(Math.floor(next * 100) / 100));
  }, [activePage]);

  // Browsers cannot draw canvases taller (or wider) than about 32,000 pixels. A long chapter on a sharp screen or zoomed
  // in would go blank, so lower the drawing sharpness just enough to stay under that.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) {
      return;
    }
    const longestSide = Math.max(activePage.canvas.width, activePage.canvas.height) * zoom;
    const ratio = Math.min(window.devicePixelRatio || 1, 32000 / Math.max(1, longestSide));
    stage.getLayers().forEach((layer) => {
      if (Math.abs(layer.getCanvas().getPixelRatio() - ratio) > 0.001) {
        layer.getCanvas().setPixelRatio(ratio);
        layer.batchDraw();
      }
    });
  }, [zoom, activePage.canvas.width, activePage.canvas.height, shownLayoutPreview]);

  // Fit the page into view on start and whenever the page size changes (before paint, so there is no zoom flicker).
  useLayoutEffect(() => {
    fitToScreen();
  }, [fitToScreen]);

  // While the page is fitted (not zoomed by hand), keep it fitted when the canvas area changes size
  // (window resized, side panels resized or folded).
  const fitToScreenRef = useRef(fitToScreen);
  fitToScreenRef.current = fitToScreen;
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      return;
    }
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (autoFitRef.current) {
          fitToScreenRef.current();
        }
      });
    });
    observer.observe(container);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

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
      autoFitRef.current = false;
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
    if (imageFiles.length === 0) {
      setNotice("Only image files can be dropped onto the page");
      return;
    }
    if (!panelId) {
      void importImagesToPage(imageFiles);
      return;
    }
    void importLocalImagesToPanel(panelId, imageFiles);
  };

  const canvasTip = selectedImageId
    ? "Image selected: drag, resize, or rotate it. Esc selects the panel"
    : manualPanelMode
      ? "Draw mode: drag on an empty area to create a panel"
      : "Tip: drag image files onto a panel. Click an image to select it";

  return (
    <div className="studio-surface flex h-full w-full min-h-0 flex-col overflow-hidden">
      <div className="shrink-0 border-b border-[var(--panel-border)] px-3 py-2">
        {/* One row: the tip shortens (…) and the zoom slider shrinks when the canvas is narrow. */}
        <div className="flex items-center justify-end gap-1.5 whitespace-nowrap [&>button]:shrink-0">
          <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-secondary)]" title={canvasTip}>
            {canvasTip}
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
          <label className="w-[72px] shrink-0 text-[11px] text-[var(--text-secondary)]">Zoom {Math.round(zoom * 100)}%</label>
          {/* The wrapper clips the slider, so it can shrink away completely on a narrow canvas. */}
          <div className="w-28 min-w-0 shrink overflow-hidden">
            <input
              type="range"
              aria-label="Zoom"
              title="Zoom (or hold Ctrl and use the mouse wheel)"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.01}
              value={zoom}
              onChange={(event) => setManualZoom(clampZoom(Number(event.target.value)))}
              className="block w-full accent-[var(--accent)]"
            />
          </div>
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
          <button
            type="button"
            className="studio-btn h-7 px-2 text-[11px]"
            onClick={() => setManualZoom(1)}
            title="Show the page at actual size"
          >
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
              <Layer listening={!shownLayoutPreview}>
                <Rect name="canvas-bg" x={0} y={0} width={activePage.canvas.width} height={activePage.canvas.height} fill="#f8fafc" />

                {renderPage.panels.map((panel) => {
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
                  const displayPanel = draftedPanel;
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
                        // Only the selected panel can be dragged; the first click selects it.
                        draggable={selected}
                        onClick={(event) => {
                          event.cancelBubble = true;
                          selectPanel(panel.id);
                        }}
                        onTap={(event) => {
                          event.cancelBubble = true;
                          selectPanel(panel.id);
                        }}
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
                        <PanelImages panel={displayPanel} itemProps={(item) => getImageNodeProps(item, displayPanel)} />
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

                {renderPage.images.map((item) => (
                  // Images on the page: above panels, below text.
                  <ImageItemNode key={item.id} item={item} {...getImageNodeProps(item)} />
                ))}

                {renderPage.bubbles.map((storedBubble) => {
                  const bubble =
                    tailDraft?.bubbleId === storedBubble.id && storedBubble.tail
                      ? { ...storedBubble, tail: { ...storedBubble.tail, x: tailDraft.x, y: tailDraft.y } }
                      : storedBubble;
                  const selected = !isExporting && selection?.kind === "bubble" && selection.id === bubble.id;
                  // Claude suggestions: a violet outline, and the previewed option's text while the text box is selected (never exported).
                  const hasSuggestion = !isExporting && pendingSuggestionBubbleIds.has(bubble.id);
                  const shownBubble =
                    selected && previewedSuggestion?.bubbleId === bubble.id ? { ...bubble, text: previewedSuggestion.text } : bubble;
                  return (
                    <Group
                      key={bubble.id}
                      id={`bubble-${bubble.id}`}
                      name="bubble-node"
                      x={bubble.x}
                      y={bubble.y}
                      width={bubble.width}
                      height={bubble.height}
                      draggable={selected}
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
                      <BubbleText bubble={shownBubble} />
                      {hasSuggestion && (
                        <Rect
                          x={-6 / zoom}
                          y={-6 / zoom}
                          width={bubble.width + 12 / zoom}
                          height={bubble.height + 12 / zoom}
                          stroke="#8b5cf6"
                          strokeWidth={3 / zoom}
                          dash={[10 / zoom, 6 / zoom]}
                          cornerRadius={8 / zoom}
                          listening={false}
                        />
                      )}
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
                  ref={imageTransformerRef}
                  name="selection-transformer"
                  visible={!isExporting}
                  rotateEnabled
                  flipEnabled={false}
                  keepRatio={!selectedImageIsAsset}
                  enabledAnchors={[
                    "top-left",
                    "top-center",
                    "top-right",
                    "middle-right",
                    "middle-left",
                    "bottom-left",
                    "bottom-center",
                    "bottom-right"
                  ]}
                  anchorSize={12}
                  anchorCornerRadius={2}
                  borderStroke="#2563eb"
                  borderStrokeWidth={2}
                  anchorStroke="#2563eb"
                  anchorFill="#ffffff"
                  rotateAnchorOffset={28}
                  rotationSnaps={[0, 90, 180, 270]}
                  rotationSnapTolerance={4}
                  ignoreStroke
                  boundBoxFunc={(oldBox, newBox) => (Math.abs(newBox.width) < 8 || Math.abs(newBox.height) < 8 ? oldBox : newBox)}
                />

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
              {chapterPaths && !isExporting && !shownLayoutPreview ? (
                // Chapter paths (editor only): column gaps, lines between connected panels, choice texts, and path ends.
                <Layer listening={false}>
                  {chapterPaths.gaps.map((x) => (
                    <Rect key={`gap-${x}`} x={x} y={0} width={CHAPTER_LANE_GAP} height={activePage.canvas.height} fill="rgba(100,116,139,0.14)" />
                  ))}
                  {chapterPaths.links.map((link) => (
                    <Arrow
                      key={link.key}
                      points={link.points}
                      stroke="#8b5cf6"
                      fill="#8b5cf6"
                      strokeWidth={3 / zoom}
                      pointerLength={10 / zoom}
                      pointerWidth={10 / zoom}
                      lineJoin="round"
                    />
                  ))}
                  {chapterPaths.labels.map((label) => (
                    <Label key={`label-${label.key}`} x={label.x} y={label.y - 6 / zoom} opacity={0.95}>
                      <Tag fill="#8b5cf6" cornerRadius={8 / zoom} pointerDirection="down" pointerWidth={8 / zoom} pointerHeight={5 / zoom} />
                      <Text text={label.text} fontSize={13 / zoom} padding={5 / zoom} fill="#ffffff" fontStyle="bold" />
                    </Label>
                  ))}
                  {chapterPaths.ends.map((end) => (
                    <Label key={`end-${end.key}`} x={end.x} y={end.y + 22 / zoom}>
                      <Tag fill="#64748b" cornerRadius={8 / zoom} pointerDirection="up" pointerWidth={8 / zoom} pointerHeight={5 / zoom} />
                      <Text text="Path ends" fontSize={12 / zoom} padding={4 / zoom} fill="#ffffff" />
                    </Label>
                  ))}
                </Layer>
              ) : null}
              {chapterPaths && isExporting && showPathNotes ? (
                // PNG/PDF of the main path: where other paths split off and join.
                <Layer listening={false}>
                  {chapterPaths.notes.map((note, index) => (
                    <Group key={`note-${index}`} x={note.x} y={note.y}>
                      <Rect width={note.width} height={note.height} fill="#ede9fe" stroke="#8b5cf6" strokeWidth={1.5} cornerRadius={8} />
                      <Text
                        width={note.width}
                        height={note.height}
                        text={note.text}
                        fontSize={14}
                        fill="#4c1d95"
                        align="center"
                        verticalAlign="middle"
                        wrap="none"
                        ellipsis
                        padding={6}
                      />
                    </Group>
                  ))}
                </Layer>
              ) : null}
              {shownLayoutPreview ? (
                // Marks for the previewed layout suggestion: new items violet, changed items light violet, removed items red.
                <Layer listening={false}>
                  {shownLayoutPreview.removed.map((box, index) => (
                    <Rect
                      key={`removed-${index}`}
                      {...box}
                      fill="rgba(239,68,68,0.18)"
                      stroke="#ef4444"
                      strokeWidth={3 / zoom}
                      dash={[10 / zoom, 6 / zoom]}
                    />
                  ))}
                  {shownLayoutPreview.changed.map((box, index) => (
                    <Rect key={`changed-${index}`} {...box} stroke="#a78bfa" strokeWidth={3 / zoom} dash={[4 / zoom, 4 / zoom]} />
                  ))}
                  {shownLayoutPreview.added.map((box, index) => (
                    <Rect
                      key={`added-${index}`}
                      {...box}
                      fill="rgba(139,92,246,0.08)"
                      stroke="#8b5cf6"
                      strokeWidth={4 / zoom}
                      dash={[12 / zoom, 6 / zoom]}
                    />
                  ))}
                </Layer>
              ) : null}
            </Stage>
          </div>
        </div>
      </div>
    </div>
  );
});

export default CanvasEditor;
