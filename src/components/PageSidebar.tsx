import { useMemo } from "react";
import { Group, Layer, Rect, Shape, Stage, Text } from "react-konva";
import { Panel, ProjectPage } from "../types";
import { shouldPreserveImageTransparency } from "../lib/imageFormat";
import { getPanelRenderTransform } from "../lib/panelGeometry";
import { drawPanelPath } from "../lib/panelRender";
import { isChapter } from "../lib/chapter";
import { isLocalSite } from "../lib/site";
import { useEditorStore } from "../lib/store";
import { getPendingSuggestions } from "../lib/suggestions";
import BubbleShape from "./BubbleShape";
import ClaudePanel from "./ClaudePanel";
import FolderPanel from "./FolderPanel";
import ImageItemNode, { PanelImages } from "./ImageItemNode";

const buttonClass =
  "studio-btn h-8 px-2.5 text-xs tracking-[0.01em] disabled:cursor-not-allowed disabled:opacity-40";
const dangerButtonClass = `${buttonClass} studio-btn-danger`;

function PreviewPanelFill({ panel }: { panel: Panel }) {
  const bottom = panel.images[0];
  if (bottom?.fill && shouldPreserveImageTransparency(bottom.image)) {
    return null;
  }

  return (
    <Shape
      sceneFunc={(context, shape) => {
        context.beginPath();
        drawPanelPath(context, panel);
        context.closePath();
        context.fillStrokeShape(shape);
      }}
      fill="#ffffff"
      listening={false}
    />
  );
}

function PreviewPanelBorder({ panel }: { panel: Panel }) {
  return (
    <Shape
      sceneFunc={(context, shape) => {
        context.beginPath();
        drawPanelPath(context, panel);
        context.closePath();
        context.fillStrokeShape(shape);
      }}
      fillEnabled={false}
      stroke={panel.borderColor}
      strokeWidth={panel.borderWidth}
      listening={false}
    />
  );
}

function toVerticalText(text: string) {
  return text
    .split("\n")
    .map((line) => line.split("").join("\n"))
    .join("\n\n");
}



function PageMiniPreview({ page }: { page: ProjectPage }) {
  const preview = useMemo(() => {
    // A chapter is very tall: its thumbnail shows the top part at full thumbnail width.
    const chapter = isChapter(page);
    const scale = chapter ? Math.min(1, 140 / page.canvas.width) : Math.min(1, 140 / page.canvas.width, 198 / page.canvas.height);
    const width = Math.max(70, Math.round(page.canvas.width * scale));
    const height = chapter ? Math.min(198, Math.round(page.canvas.height * scale)) : Math.max(100, Math.round(page.canvas.height * scale));
    return {
      scale,
      width,
      height
    };
  }, [page]);

  return (
    <div
      className="overflow-hidden rounded-lg border border-slate-300/90 bg-slate-100 shadow-[0_8px_22px_rgba(2,6,23,0.24)]"
      style={{ width: preview.width, height: preview.height }}
    >
      <Stage
        width={preview.width}
        height={preview.height}
        scaleX={preview.scale}
        scaleY={preview.scale}
        className="pointer-events-none"
      >
        <Layer listening={false}>
          <Rect x={0} y={0} width={page.canvas.width} height={page.canvas.height} fill="#f8fafc" listening={false} />

          {page.panels.map((panel) => {
            const transform = getPanelRenderTransform(panel);
            return (
              <Group
                key={panel.id}
                x={transform.x}
                y={transform.y}
                width={panel.width}
                height={panel.height}
                offsetX={transform.offsetX}
                offsetY={transform.offsetY}
                rotation={transform.rotation}
                listening={false}
              >
                <PreviewPanelFill panel={panel} />
                <PanelImages panel={panel} />
                <PreviewPanelBorder panel={panel} />
              </Group>
            );
          })}

          {page.images.map((item) => (
            <ImageItemNode key={item.id} item={item} listening={false} />
          ))}

          {page.bubbles.map((bubble) => (
            <Group key={bubble.id} x={bubble.x} y={bubble.y} width={bubble.width} height={bubble.height} listening={false}>
              <BubbleShape bubble={bubble} />
              <Text
                x={10}
                y={10}
                width={Math.max(10, bubble.width - 20)}
                height={Math.max(10, bubble.height - 20)}
                text={bubble.direction === "vertical" ? toVerticalText(bubble.text) : bubble.text}
                align="center"
                verticalAlign="middle"
                fontSize={bubble.fontSize}
                fontFamily={bubble.fontFamily}
                fill={bubble.textColor}
                lineHeight={1.2}
                listening={false}
              />
            </Group>
          ))}
        </Layer>
      </Stage>
    </div>
  );
}

export default function PageSidebar() {
  const project = useEditorStore((state) => state.project);
  const setActivePage = useEditorStore((state) => state.setActivePage);
  const addPage = useEditorStore((state) => state.addPage);
  const deletePage = useEditorStore((state) => state.deletePage);
  const movePage = useEditorStore((state) => state.movePage);
  const sidebarMode = useEditorStore((state) => state.sidebarMode);
  const setSidebarMode = useEditorStore((state) => state.setSidebarMode);
  const showFolder = sidebarMode === "folder";
  const showClaude = sidebarMode === "claude";
  const showPages = sidebarMode === "pages";
  const pendingCount = getPendingSuggestions(project).length;

  return (
    <aside className="studio-surface flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-2 whitespace-nowrap border-b border-[var(--line-soft)] px-2 py-3">
        {/* Switches the sidebar between the page list, the project folder, and Claude's suggestions. */}
        <div className="studio-subtle flex h-8 shrink-0 items-center gap-0.5 rounded-full p-0.5" role="tablist">
          {(
            [
              ["pages", "Pages", "Show the pages"],
              ["folder", "Folder", "Show the project folder"],
              ["claude", "Claude", "Show Claude's suggestions"]
            ] as const
          )
            // The Claude tab only exists when OpenKoma runs on this computer (the Claude link does not work on the website).
            .filter(([mode]) => mode !== "claude" || isLocalSite())
            .map(([mode, label, title]) => {
            const active = sidebarMode === mode;
            return (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={active}
                className={`flex h-7 items-center rounded-full px-1.5 text-xs font-semibold transition ${
                  active ? "bg-[var(--panel-0)] text-[var(--text-primary)] shadow-sm" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
                onClick={() => setSidebarMode(mode)}
                title={title}
              >
                {label}
                {mode === "claude" && pendingCount > 0 ? (
                  <span className="ml-1 inline-flex min-w-[1rem] justify-center rounded-full bg-violet-500 px-1 text-[10px] leading-4 text-white">{pendingCount}</span>
                ) : null}
              </button>
            );
          })}
        </div>
        {showPages ? (
          <button className={`${buttonClass} studio-btn-primary shrink-0`} onClick={() => addPage()} title="Add a page" aria-label="Add a page">
            +
          </button>
        ) : null}
      </div>

      {showFolder ? <FolderPanel /> : null}
      {showClaude ? <ClaudePanel /> : null}
      <div className={showPages ? "space-y-2.5 overflow-auto p-2.5" : "hidden"}>
        {project.pages.map((page, index) => {
          const isActive = project.activePageId === page.id;
          const canMoveUp = index > 0;
          const canMoveDown = index < project.pages.length - 1;
          const canDelete = project.pages.length > 1;

          return (
            <div
              key={page.id}
              className={`rounded-2xl border p-2.5 transition ${
                isActive
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] shadow-[0_12px_26px_rgba(2,42,56,0.35)]"
                  : "border-[var(--line-soft)] bg-[var(--panel-1)] hover:border-[var(--line-strong)] hover:bg-[var(--panel-0)]"
              }`}
            >
              <button
                className="w-full space-y-2.5 rounded-xl p-1 text-left"
                onClick={() => setActivePage(page.id)}
                type="button"
                title={page.name}
              >
                <div className="flex items-center justify-between">
                  <span className="studio-chip px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)]">
                    P{index + 1}
                  </span>
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    {isChapter(page) ? "Chapter · " : ""}
                    {page.canvas.width}x{page.canvas.height}
                  </span>
                </div>
                <div className="flex justify-center">
                  <PageMiniPreview page={page} />
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  Panels {page.panels.length} · Text {page.bubbles.length}
                </div>
              </button>

              <div className="mt-2 flex items-center gap-1 whitespace-nowrap [&>button]:min-w-0 [&>button]:flex-1 [&>button]:px-1">
                <button
                  className={buttonClass}
                  disabled={!canMoveUp}
                  onClick={() => movePage(page.id, "up")}
                  type="button"
                  title="Move this page up"
                  aria-label="Move page up"
                >
                  ↑ Up
                </button>
                <button
                  className={buttonClass}
                  disabled={!canMoveDown}
                  onClick={() => movePage(page.id, "down")}
                  type="button"
                  title="Move this page down"
                  aria-label="Move page down"
                >
                  ↓ Down
                </button>
                <button
                  className={dangerButtonClass}
                  disabled={!canDelete}
                  onClick={() => deletePage(page.id)}
                  type="button"
                >
                  Delete
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
