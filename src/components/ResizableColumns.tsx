import { PointerEvent as ReactPointerEvent, ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

/** Width limits of the side panels, in CSS pixels. */
const LEFT = { min: 200, max: 480, default: 274 };
const RIGHT = { min: 280, max: 640, default: 400 };
/** The canvas keeps at least this width; the side panels shrink first. */
const MIN_CENTER = 400;
/** Below this the canvas may shrink further (very small windows). */
const SMALLEST_CENTER = 260;
/** Width of a folded side panel (the strip you click to open it again). */
const COLLAPSED_WIDTH = 40;
/** Width of each drag handle between the columns (it also works as the gap). */
const HANDLE_WIDTH = 12;
const STORAGE_KEY = "openkoma-layout";

type Side = "left" | "right";

type LayoutState = { leftWidth: number; rightWidth: number; leftCollapsed: boolean; rightCollapsed: boolean };

const DEFAULT_STATE: LayoutState = { leftWidth: LEFT.default, rightWidth: RIGHT.default, leftCollapsed: false, rightCollapsed: false };

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function loadState(): LayoutState {
  try {
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<LayoutState> | null;
    if (!stored) {
      return DEFAULT_STATE;
    }
    return {
      leftWidth: clamp(Number(stored.leftWidth) || LEFT.default, LEFT.min, LEFT.max),
      rightWidth: clamp(Number(stored.rightWidth) || RIGHT.default, RIGHT.min, RIGHT.max),
      leftCollapsed: stored.leftCollapsed === true,
      rightCollapsed: stored.rightCollapsed === true
    };
  } catch {
    return DEFAULT_STATE;
  }
}

/**
 * The widths actually shown. When the window is too narrow for the chosen widths, both side panels shrink
 * (in proportion, down to their minimum) so the canvas keeps at least MIN_CENTER pixels.
 */
function fitWidths(state: LayoutState, total: number) {
  const left = state.leftCollapsed ? COLLAPSED_WIDTH : state.leftWidth;
  const right = state.rightCollapsed ? COLLAPSED_WIDTH : state.rightWidth;
  const room = total - HANDLE_WIDTH * 2 - MIN_CENTER;
  const overflow = left + right - room;
  if (total <= 0 || overflow <= 0) {
    return { left, right };
  }
  const leftSpare = state.leftCollapsed ? 0 : left - LEFT.min;
  const rightSpare = state.rightCollapsed ? 0 : right - RIGHT.min;
  const spare = leftSpare + rightSpare;
  if (spare <= 0) {
    return { left, right };
  }
  const cut = Math.min(overflow, spare);
  return { left: Math.round(left - (cut * leftSpare) / spare), right: Math.round(right - (cut * rightSpare) / spare) };
}

function CollapsedStrip({ label, side, onOpen }: { label: string; side: Side; onOpen: () => void }) {
  return (
    <button
      type="button"
      className="studio-surface flex h-full w-full flex-col items-center gap-3 py-3 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      onClick={onOpen}
      title={`Show ${label}`}
      aria-label={`Show ${label}`}
    >
      <span aria-hidden>{side === "left" ? "›" : "‹"}</span>
      <span className="[writing-mode:vertical-rl]">{label}</span>
    </button>
  );
}

/** The drag handle between two columns. Drag to resize, double-click to reset, click the tab to fold the panel. */
function ResizeHandle({
  side,
  label,
  collapsed,
  onDrag,
  onReset,
  onToggle
}: {
  side: Side;
  label: string;
  collapsed: boolean;
  onDrag: (deltaX: number, startWidth: number) => void;
  onReset: () => void;
  onToggle: () => void;
}) {
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const handleRef = useRef<HTMLDivElement | null>(null);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (collapsed || event.button !== 0 || (event.target as HTMLElement).closest("button")) {
      return;
    }
    const column = side === "left" ? handleRef.current?.previousElementSibling : handleRef.current?.nextElementSibling;
    dragRef.current = { startX: event.clientX, startWidth: column?.getBoundingClientRect().width ?? 0 };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    event.preventDefault();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag) {
      onDrag(event.clientX - drag.startX, drag.startWidth);
    }
  };

  const endDrag = () => {
    dragRef.current = null;
    setDragging(false);
  };

  // While dragging, the whole page shows the resize cursor and text does not get selected.
  useEffect(() => {
    if (!dragging) {
      return;
    }
    const previous = document.body.style.cursor;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    return () => {
      document.body.style.cursor = previous;
      document.body.style.userSelect = "";
    };
  }, [dragging]);

  const foldLabel = collapsed ? `Show ${label}` : `Hide ${label}`;
  const arrowPointsLeft = side === "left" ? !collapsed : collapsed;

  return (
    <div
      ref={handleRef}
      className={`group relative flex h-full justify-center ${collapsed ? "" : "cursor-col-resize"}`}
      style={{ width: HANDLE_WIDTH, touchAction: "none" }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={(event) => {
        if (!collapsed && !(event.target as HTMLElement).closest("button")) {
          onReset();
        }
      }}
      title={collapsed ? undefined : `Drag to resize ${label}. Double-click to reset`}
    >
      <span
        className={`h-full w-[3px] rounded-full transition-colors ${
          dragging ? "bg-[var(--accent)]" : collapsed ? "" : "group-hover:bg-[var(--line-strong)]"
        }`}
      />
      <button
        type="button"
        className="studio-btn absolute top-1/2 z-10 flex h-10 w-4 -translate-y-1/2 items-center justify-center rounded-full p-0 text-[11px] opacity-60 hover:opacity-100"
        onClick={onToggle}
        title={foldLabel}
        aria-label={foldLabel}
      >
        {arrowPointsLeft ? "‹" : "›"}
      </button>
    </div>
  );
}

/**
 * Three columns: a left panel, the main area, and a right panel. The side panels can be resized by dragging the
 * handles, folded to a thin strip, and shrink by themselves when the window gets narrow. Sizes are remembered.
 */
export default function ResizableColumns({
  left,
  center,
  right,
  leftLabel,
  rightLabel
}: {
  left: ReactNode;
  center: ReactNode;
  right: ReactNode;
  leftLabel: string;
  rightLabel: string;
}) {
  const containerRef = useRef<HTMLElement | null>(null);
  const [state, setState] = useState<LayoutState>(loadState);
  const [totalWidth, setTotalWidth] = useState(0);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    setTotalWidth(container.clientWidth);
    const observer = new ResizeObserver(() => setTotalWidth(container.clientWidth));
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Not important when storage is unavailable.
    }
  }, [state]);

  const widths = fitWidths(state, totalWidth);

  /** Largest width a side panel may be dragged to, so the canvas keeps its minimum. */
  const maxDragWidth = (side: Side) => {
    const other = side === "left" ? widths.right : widths.left;
    const limit = side === "left" ? LEFT.max : RIGHT.max;
    return Math.min(limit, totalWidth - HANDLE_WIDTH * 2 - MIN_CENTER - other);
  };

  const drag = (side: Side, deltaX: number, startWidth: number) => {
    const limits = side === "left" ? LEFT : RIGHT;
    const wanted = side === "left" ? startWidth + deltaX : startWidth - deltaX;
    const next = Math.round(clamp(wanted, limits.min, Math.max(limits.min, maxDragWidth(side))));
    setState((current) => (side === "left" ? { ...current, leftWidth: next } : { ...current, rightWidth: next }));
  };

  const toggle = (side: Side) =>
    setState((current) =>
      side === "left" ? { ...current, leftCollapsed: !current.leftCollapsed } : { ...current, rightCollapsed: !current.rightCollapsed }
    );

  const reset = (side: Side) =>
    setState((current) => (side === "left" ? { ...current, leftWidth: LEFT.default } : { ...current, rightWidth: RIGHT.default }));

  return (
    <section
      ref={containerRef}
      className="grid min-h-0 flex-1"
      style={{
        gridTemplateColumns: `${widths.left}px ${HANDLE_WIDTH}px minmax(${SMALLEST_CENTER}px, 1fr) ${HANDLE_WIDTH}px ${widths.right}px`
      }}
    >
      <div className="min-h-0 min-w-0">
        {state.leftCollapsed ? <CollapsedStrip label={leftLabel} side="left" onOpen={() => toggle("left")} /> : null}
        <div className={state.leftCollapsed ? "hidden" : "h-full"}>{left}</div>
      </div>
      <ResizeHandle
        side="left"
        label={leftLabel}
        collapsed={state.leftCollapsed}
        onDrag={(deltaX, startWidth) => drag("left", deltaX, startWidth)}
        onReset={() => reset("left")}
        onToggle={() => toggle("left")}
      />
      <div className="min-h-0 min-w-0">{center}</div>
      <ResizeHandle
        side="right"
        label={rightLabel}
        collapsed={state.rightCollapsed}
        onDrag={(deltaX, startWidth) => drag("right", deltaX, startWidth)}
        onReset={() => reset("right")}
        onToggle={() => toggle("right")}
      />
      <div className="min-h-0 min-w-0">
        {state.rightCollapsed ? <CollapsedStrip label={rightLabel} side="right" onOpen={() => toggle("right")} /> : null}
        <div className={state.rightCollapsed ? "hidden" : "h-full"}>{right}</div>
      </div>
    </section>
  );
}
