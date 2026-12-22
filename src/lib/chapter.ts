import type { Bubble, ChapterFlow, ImageItem, Panel, Project, ProjectPage } from "../types";
import { getPanelCanvasPoint, getPanelLocalPoints } from "./panelGeometry";
import { CANVAS_PRESETS, createCanvasFromPreset, createPanel, createProjectPage } from "./project";

/**
 * Webtoon chapters: pages that are one long vertical strip. Their height follows their content,
 * and exports cut them into page-sized slices so browsers can draw them.
 */

export const CHAPTER_DEFAULT_WIDTH = 800;
/** Space between stacked panels, and between panels and the chapter's sides. */
export const CHAPTER_GAP = 40;
/** Free space below the lowest item. */
export const CHAPTER_BOTTOM_SPACE = 200;
/** Browsers cannot draw much taller canvases, so a chapter stops growing here. */
export const CHAPTER_MAX_HEIGHT = 30000;
/** An A4 page's shape: slices for PNG/PDF and the shortest chapter. */
const A4_RATIO = 3508 / 2480;

export function isChapter(page: Pick<ProjectPage, "kind">): boolean {
  return page.kind === "chapter";
}

/** How tall one PNG/PDF slice of a chapter is (an A4 page at the chapter's width). */
export function getChapterSliceHeight(width: number): number {
  return Math.floor(width * A4_RATIO);
}

/**
 * Where each slice of a page starts: one slice for a normal page, A4-sized slices for a chapter.
 * With `mainOnly` (PNG/PDF), a chapter with paths is cut only as far down as its first column (the main path) goes.
 */
export function getPageSlices(page: ProjectPage, mainOnly = false): { y: number; height: number }[] {
  if (!isChapter(page)) {
    return [{ y: 0, height: page.canvas.height }];
  }
  const sliceHeight = getChapterSliceHeight(getLaneWidth(page));
  const total = mainOnly && hasPaths(page) ? getMainPathHeight(page) : page.canvas.height;
  const slices: { y: number; height: number }[] = [];
  for (let y = 0; y < total; y += sliceHeight) {
    slices.push({ y, height: Math.min(sliceHeight, total - y) });
  }
  return slices;
}

/** How far down the first column (the main path) of a chapter goes, with the usual free space below. */
export function getMainPathHeight(page: ProjectPage): number {
  const inMain = (x: number) => getLaneAt(page, x) === 0;
  const bottom = Math.max(
    0,
    ...page.panels.filter((panel) => getPanelLane(page, panel) === 0).map(panelBottom),
    ...page.images.filter((item) => inMain(centerX(item))).map((item) => item.y + item.height),
    ...page.bubbles.filter((bubble) => inMain(centerX(bubble))).map(bubbleBottom)
  );
  const wanted = Math.max(getChapterSliceHeight(getLaneWidth(page)), Math.ceil(bottom + CHAPTER_BOTTOM_SPACE));
  return Math.min(page.canvas.height, wanted);
}

/** The highest point of anything in one column of a chapter. */
export function getLaneTop(page: ProjectPage, lane: number): number {
  const inLane = (x: number) => getLaneAt(page, x) === lane;
  return Math.min(
    page.canvas.height,
    ...page.panels.filter((panel) => getPanelLane(page, panel) === lane).map((panel) => getPanelBox(panel).y),
    ...page.images.filter((item) => inLane(centerX(item))).map((item) => item.y),
    ...page.bubbles.filter((bubble) => inLane(centerX(bubble))).map((bubble) => Math.min(bubble.y, bubble.tail ? bubble.y + bubble.tail.y : bubble.y))
  );
}

/** The lowest point of anything in one column of a chapter. */
export function getLaneBottom(page: ProjectPage, lane: number): number {
  const inLane = (x: number) => getLaneAt(page, x) === lane;
  return Math.max(
    0,
    ...page.panels.filter((panel) => getPanelLane(page, panel) === lane).map(panelBottom),
    ...page.images.filter((item) => inLane(centerX(item))).map((item) => item.y + item.height),
    ...page.bubbles.filter((bubble) => inLane(centerX(bubble))).map(bubbleBottom)
  );
}

function panelBottom(panel: Panel): number {
  return Math.max(...getPanelLocalPoints(panel).map((point) => getPanelCanvasPoint(panel, point).y));
}

function bubbleBottom(bubble: Bubble): number {
  return Math.max(bubble.y + bubble.height, bubble.tail ? bubble.y + bubble.tail.y : -Infinity);
}

/** The lowest point of anything on the page (panels, page images, text boxes and their tails). */
export function getContentBottom(page: ProjectPage): number {
  return Math.max(
    0,
    ...page.panels.map(panelBottom),
    ...page.images.map((item) => item.y + item.height),
    ...page.bubbles.map(bubbleBottom)
  );
}

/** The height a chapter should have for its content, and whether its content goes past the limit. */
export function getChapterHeight(page: ProjectPage): { height: number; overLimit: boolean } {
  const wanted = Math.max(getChapterSliceHeight(page.canvas.width), Math.ceil(getContentBottom(page) + CHAPTER_BOTTOM_SPACE));
  return { height: Math.min(CHAPTER_MAX_HEIGHT, wanted), overLimit: wanted > CHAPTER_MAX_HEIGHT };
}

/** Sets every chapter's height to fit its content. Returns the same project when nothing changed. */
export function fitChapterHeights(project: Project): { project: Project; overLimit: boolean } {
  let changed = false;
  let overLimit = false;
  const pages = project.pages.map((page) => {
    const fit = fitChapter(page);
    overLimit = overLimit || fit.overLimit;
    changed = changed || fit.page !== page;
    return fit.page;
  });
  return { project: changed ? { ...project, pages } : project, overLimit };
}

/** Sets one chapter's width and height to fit its content. Returns the same page when nothing changed. */
export function fitChapter(page: ProjectPage): { page: ProjectPage; overLimit: boolean } {
  if (!isChapter(page)) {
    return { page, overLimit: false };
  }
  const widthFitted = fitChapterWidth(page);
  const { height, overLimit } = getChapterHeight(widthFitted);
  if (height === widthFitted.canvas.height && widthFitted === page) {
    return { page, overLimit };
  }
  return { page: { ...widthFitted, canvas: { ...widthFitted.canvas, height } }, overLimit };
}

const scaleBox = <T extends { x: number; y: number; width: number; height: number }>(box: T, factor: number): T => ({
  ...box,
  x: box.x * factor,
  y: box.y * factor,
  width: box.width * factor,
  height: box.height * factor
});

function scaleImage(item: ImageItem, factor: number): ImageItem {
  return scaleBox(item, factor);
}

/** Scales everything on a page (used when a page turns into a chapter or back, so the layout keeps its look). */
export function scalePageContent(page: ProjectPage, factor: number): ProjectPage {
  return {
    ...page,
    panels: page.panels.map((panel) => ({
      ...scaleBox(panel, factor),
      borderWidth: Math.max(1, Math.round(panel.borderWidth * factor * 10) / 10),
      images: panel.images.map((item) => scaleImage(item, factor))
    })),
    images: page.images.map((item) => scaleImage(item, factor)),
    bubbles: page.bubbles.map((bubble) => ({
      ...scaleBox(bubble, factor),
      fontSize: Math.max(8, Math.round(bubble.fontSize * factor)),
      borderWidth: Math.max(0, Math.round(bubble.borderWidth * factor * 10) / 10),
      tail: bubble.tail ? { x: bubble.tail.x * factor, y: bubble.tail.y * factor, width: bubble.tail.width * factor } : undefined
    }))
  };
}

/** A new webtoon chapter: empty, or with one panel at the top. Its height is fitted when it is added to the project. */
export function createChapterPage(input: { id?: string; name: string; width?: number; withPanel: boolean }): ProjectPage {
  const canvas = { ...createCanvasFromPreset("custom"), width: input.width ?? CHAPTER_DEFAULT_WIDTH };
  const page: ProjectPage = {
    ...createProjectPage({ id: input.id, name: input.name, canvas, withDefaultPanel: false }),
    kind: "chapter"
  };
  return input.withPanel ? { ...page, panels: [createPanel(getNextLanePanelBox(page, 0))] } : page;
}

/** Turns a page into a webtoon chapter (800 px wide) or back into an A4 page, scaling its content to fit. */
export function convertPage(page: ProjectPage, chapter: boolean): ProjectPage {
  if (isChapter(page) === chapter) {
    return page;
  }
  const a4 = CANVAS_PRESETS.A4;
  const width = chapter ? CHAPTER_DEFAULT_WIDTH : a4.width;
  // Paths only exist in chapters; a page turned back keeps its panels but not the connections.
  const { kind: _kind, laneWidth: _laneWidth, flow: _flow, ...rest } = scalePageContent(page, width / page.canvas.width);
  return chapter
    ? { ...rest, kind: "chapter", canvas: { ...page.canvas, width, preset: "custom" } }
    : { ...rest, canvas: { ...page.canvas, width: a4.width, height: a4.height, preset: "A4", dpi: a4.dpi } };
}

/* ------------------------------------------------------------------------------------------------------------------
 * Paths: a chapter can split into paths that run side by side in columns ("lanes"), and paths can join again.
 * ------------------------------------------------------------------------------------------------------------------ */

/** Space between two columns of panels. */
export const CHAPTER_LANE_GAP = 80;

export const EMPTY_FLOW: ChapterFlow = { next: {}, choices: {} };

/** How wide one column of a chapter is. */
export function getLaneWidth(page: ProjectPage): number {
  return page.laneWidth ?? page.canvas.width;
}

/** Where a column starts (its left edge). */
export function getLaneX(page: ProjectPage, lane: number): number {
  return lane * (getLaneWidth(page) + CHAPTER_LANE_GAP);
}

/** The column an x position belongs to (the gap between two columns is split in the middle). */
export function getLaneAt(page: ProjectPage, x: number): number {
  const step = getLaneWidth(page) + CHAPTER_LANE_GAP;
  return Math.max(0, Math.floor((x + CHAPTER_LANE_GAP / 2) / step));
}

export type Box = { x: number; y: number; width: number; height: number };

/** The box around a panel (tilted panels included). */
export function getPanelBox(panel: Panel): Box {
  const points = getPanelLocalPoints(panel).map((point) => getPanelCanvasPoint(panel, point));
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

const centerX = (box: Box) => box.x + box.width / 2;

/** The column of a panel, image or text box (by its middle). */
export function getPanelLane(page: ProjectPage, panel: Panel): number {
  return getLaneAt(page, centerX(getPanelBox(panel)));
}

/** How many columns the chapter's content uses. */
export function getLaneCount(page: ProjectPage): number {
  const lanes = [
    ...page.panels.map((panel) => getPanelLane(page, panel)),
    ...page.images.map((item) => getLaneAt(page, centerX(item))),
    ...page.bubbles.map((bubble) => getLaneAt(page, centerX(bubble)))
  ];
  return Math.max(1, ...lanes.map((lane) => lane + 1));
}

/** One panel of a chapter, as the path logic sees it. */
export type FlowPanel = { id: string; number: number; lane: number; top: number; bottom: number; centerX: number };

export type ChapterGraph = {
  /** All panels, by column and then from top to bottom. */
  panels: FlowPanel[];
  byId: Map<string, FlowPanel>;
  /** The panels each panel leads to, in order. */
  next: Map<string, string[]>;
  /** The panels that lead to each panel. */
  previous: Map<string, string[]>;
  /** The next panel below in the same column, if there is one. */
  below: Map<string, string>;
  /** Panels whose next panels were set by hand (a split, join, or end). */
  manual: Set<string>;
};

/** Works out how the chapter's panels connect. */
export function getChapterGraph(page: ProjectPage): ChapterGraph {
  const flow = page.flow ?? EMPTY_FLOW;
  const panels: FlowPanel[] = page.panels
    .map((panel, index) => {
      const box = getPanelBox(panel);
      return {
        id: panel.id,
        number: index + 1,
        lane: getLaneAt(page, centerX(box)),
        top: box.y,
        bottom: box.y + box.height,
        centerX: centerX(box)
      };
    })
    .sort((a, b) => a.lane - b.lane || a.top - b.top || a.number - b.number);
  const byId = new Map(panels.map((panel) => [panel.id, panel]));
  const below = new Map<string, string>();
  panels.forEach((panel, index) => {
    const following = panels[index + 1];
    if (following && following.lane === panel.lane) {
      below.set(panel.id, following.id);
    }
  });
  const next = new Map<string, string[]>();
  const previous = new Map<string, string[]>();
  const manual = new Set<string>();
  for (const panel of panels) {
    const set = flow.next[panel.id];
    let targets: string[];
    if (Array.isArray(set)) {
      manual.add(panel.id);
      targets = set.filter((id, index) => id !== panel.id && byId.has(id) && set.indexOf(id) === index);
    } else {
      const auto = below.get(panel.id);
      targets = auto ? [auto] : [];
    }
    next.set(panel.id, targets);
    targets.forEach((id) => previous.set(id, [...(previous.get(id) ?? []), panel.id]));
  }
  return { panels, byId, next, previous, below, manual };
}

/** True when the chapter has paths (more than one column, or splits and joins set by hand). */
export function hasPaths(page: ProjectPage): boolean {
  return isChapter(page) && (getLaneCount(page) > 1 || Object.keys(page.flow?.next ?? {}).length > 0);
}

/** The choice text for the path that starts with a panel: the text set by hand, or "Panel N". */
export function getChoiceLabel(page: ProjectPage, panel: FlowPanel): string {
  return page.flow?.choices[panel.id]?.trim() || `Panel ${panel.number}`;
}

/**
 * The name of the path a panel is on: the choice text of the panel where its path split off (walking up the path),
 * or "Panel N" of the first panel when there is none.
 */
export function getPathName(page: ProjectPage, graph: ChapterGraph, panelId: string): string {
  let current = graph.byId.get(panelId);
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    const previous = graph.previous.get(current.id) ?? [];
    if (previous.some((id) => (graph.next.get(id)?.length ?? 0) > 1) || previous.length === 0) {
      return getChoiceLabel(page, current);
    }
    current = graph.byId.get(previous[0]);
  }
  return current ? getChoiceLabel(page, current) : "a path";
}

/** A box of text for a PNG/PDF export, in page coordinates. */
export type PathNote = { x: number; y: number; width: number; height: number; text: string };

/** The notes PNG/PDF show on the main path: where other paths split off it and where they join it again. */
export function getMainPathNotes(page: ProjectPage): PathNote[] {
  const graph = getChapterGraph(page);
  const width = getLaneWidth(page) - CHAPTER_GAP * 2;
  const height = CHAPTER_GAP - 8;
  const quote = (names: string[]) => names.map((name) => `'${name}'`).join(", ");
  const notes: PathNote[] = [];
  for (const panel of graph.panels.filter((entry) => entry.lane === 0)) {
    const away = (graph.next.get(panel.id) ?? []).map((id) => graph.byId.get(id)!).filter((target) => target.lane !== 0);
    if (away.length > 0) {
      const names = quote(away.map((target) => getChoiceLabel(page, target)));
      notes.push({
        x: CHAPTER_GAP,
        y: panel.bottom + 4,
        width,
        height,
        text: `${away.length > 1 ? "Paths" : "Path"} ${names} ${away.length > 1 ? "split" : "splits"} off here. All paths are in the HTML export.`
      });
    }
    const joining = (graph.previous.get(panel.id) ?? []).filter((id) => graph.byId.get(id)!.lane !== 0);
    if (joining.length > 0) {
      const names = quote(joining.map((id) => getPathName(page, graph, id)));
      notes.push({
        x: CHAPTER_GAP,
        y: panel.top - height - 4,
        width,
        height,
        text: `${joining.length > 1 ? "Paths" : "Path"} ${names} ${joining.length > 1 ? "join" : "joins"} here.`
      });
    }
  }
  return notes;
}

/** Lines between connected panels (page coordinates), choice texts at splits, and path ends. */
export type PathLines = {
  links: { key: string; points: number[] }[];
  labels: { key: string; x: number; y: number; text: string }[];
  ends: { key: string; x: number; y: number }[];
};

/** Where to draw the lines between connected panels. A panel that simply runs on to the one below gets no line. */
export function getPathLines(page: ProjectPage, graph = getChapterGraph(page)): PathLines {
  const laneWidth = getLaneWidth(page);
  const lines: PathLines = { links: [], labels: [], ends: [] };
  for (const panel of graph.panels) {
    const targets = graph.next.get(panel.id) ?? [];
    if (graph.manual.has(panel.id) && targets.length === 0) {
      lines.ends.push({ key: panel.id, x: panel.centerX, y: panel.bottom });
    }
    for (const id of targets) {
      const target = graph.byId.get(id)!;
      if (!graph.manual.has(panel.id) && graph.below.get(panel.id) === id) {
        continue;
      }
      let points: number[];
      if (target.top > panel.bottom) {
        const middle = panel.bottom + Math.min(CHAPTER_GAP / 2, (target.top - panel.bottom) / 2);
        points = [panel.centerX, panel.bottom, panel.centerX, middle, target.centerX, middle, target.centerX, target.top];
      } else {
        // Up the page: through the gap between the two columns (or the margin, within one column).
        const side =
          panel.lane === target.lane
            ? getLaneX(page, panel.lane) + CHAPTER_GAP / 2
            : getLaneX(page, Math.min(panel.lane, target.lane)) + laneWidth + CHAPTER_LANE_GAP / 2;
        points = [
          panel.centerX, panel.bottom, panel.centerX, panel.bottom + 20, side, panel.bottom + 20,
          side, target.top - 20, target.centerX, target.top - 20, target.centerX, target.top
        ];
      }
      lines.links.push({ key: `${panel.id}-${id}`, points });
      if (targets.length > 1) {
        lines.labels.push({ key: `${panel.id}-${id}`, x: target.centerX, y: target.top, text: getChoiceLabel(page, target) });
      }
    }
  }
  return lines;
}

/** One panel for the HTML reader: which part of its column it shows (from cropTop to cropBottom). */
export type ReaderPanel = { id: string; lane: number; cropTop: number; cropBottom: number };

/**
 * The parts of their columns that the HTML reader shows for each panel. Panels that follow each other in a column
 * share the middle of the gap between them, so a run of panels shows as one piece without seams.
 */
export function getReaderPanels(page: ProjectPage, graph = getChapterGraph(page)): ReaderPanel[] {
  return graph.panels.map((panel, index) => {
    const before = graph.panels[index - 1];
    const after = graph.panels[index + 1];
    const prevInLane = before && before.lane === panel.lane ? before : undefined;
    const nextInLane = after && after.lane === panel.lane ? after : undefined;
    // The first panel of a column also shows text boxes and images above it in that column.
    const cropTop = prevInLane
      ? (prevInLane.bottom + panel.top) / 2
      : panel.lane === 0
        ? 0
        : Math.max(0, Math.min(panel.top, getLaneTop(page, panel.lane)) - CHAPTER_GAP);
    const cropBottom = nextInLane
      ? (panel.bottom + nextInLane.top) / 2
      : Math.min(page.canvas.height, Math.max(panel.bottom, getLaneBottom(page, panel.lane)) + CHAPTER_GAP);
    return { id: panel.id, lane: panel.lane, cropTop, cropBottom };
  });
}

/** Drops links to panels that are gone, so the saved flow stays tidy. Returns the same flow when nothing changed. */
function cleanFlow(page: ProjectPage): ChapterFlow | undefined {
  const flow = page.flow;
  if (!flow) {
    return undefined;
  }
  const ids = new Set(page.panels.map((panel) => panel.id));
  let changed = false;
  const next: Record<string, string[]> = {};
  for (const [id, targets] of Object.entries(flow.next)) {
    if (!ids.has(id)) {
      changed = true;
      continue;
    }
    const kept = targets.filter((target) => ids.has(target));
    changed = changed || kept.length !== targets.length;
    next[id] = kept;
  }
  const choices: Record<string, string> = {};
  for (const [id, text] of Object.entries(flow.choices)) {
    if (ids.has(id) && text.trim()) {
      choices[id] = text;
    } else {
      changed = true;
    }
  }
  if (!changed) {
    return flow;
  }
  return Object.keys(next).length === 0 && Object.keys(choices).length === 0 ? undefined : { next, choices };
}

/** A chapter's width for its columns: one column wide, plus a column (and gap) for every path beside it. */
function fitChapterWidth(page: ProjectPage): ProjectPage {
  const laneWidth = getLaneWidth(page);
  const lanes = getLaneCount(page);
  const width = lanes * laneWidth + (lanes - 1) * CHAPTER_LANE_GAP;
  const flow = cleanFlow(page);
  if (width === page.canvas.width && flow === page.flow && (lanes === 1 || page.laneWidth === laneWidth)) {
    return page;
  }
  const { flow: _flow, ...rest } = page;
  return {
    ...rest,
    ...(flow ? { flow } : {}),
    laneWidth,
    canvas: { ...page.canvas, width }
  };
}

/** Where a new panel goes in a column of a chapter: full column width, below the lowest panel of that column. */
export function getNextLanePanelBox(page: ProjectPage, lane: number, belowY?: number): Box {
  const laneWidth = getLaneWidth(page);
  const width = Math.max(24, laneWidth - CHAPTER_GAP * 2);
  const bottoms = page.panels.filter((panel) => getPanelLane(page, panel) === lane).map(panelBottom);
  const lowest = belowY ?? (bottoms.length > 0 ? Math.max(...bottoms) : 0);
  return { x: getLaneX(page, lane) + CHAPTER_GAP, y: Math.round(lowest + CHAPTER_GAP), width, height: Math.round(width * 0.75) };
}

/** Moves the columns apart or together when the column width changes (content keeps its place in its column). */
export function setLaneWidth(page: ProjectPage, laneWidth: number): ProjectPage {
  const oldWidth = getLaneWidth(page);
  const delta = laneWidth - oldWidth;
  if (delta === 0) {
    return page;
  }
  const shift = (x: number, lane: number) => x + lane * delta;
  return {
    ...page,
    laneWidth,
    panels: page.panels.map((panel) => ({ ...panel, x: shift(panel.x, getPanelLane(page, panel)) })),
    images: page.images.map((item) => ({ ...item, x: shift(item.x, getLaneAt(page, centerX(item))) })),
    bubbles: page.bubbles.map((bubble) => ({ ...bubble, x: shift(bubble.x, getLaneAt(page, centerX(bubble))) })),
    canvas: { ...page.canvas, width: laneWidth }
  };
}

/** The first column, from `lane` on, that has no panel reaching below `y` (where a new path can start). */
function findFreeLane(page: ProjectPage, fromLane: number, y: number): number {
  for (let lane = fromLane; ; lane += 1) {
    const busy = page.panels.some((panel) => getPanelLane(page, panel) === lane && panelBottom(panel) > y);
    if (!busy) {
      return lane;
    }
  }
}

/**
 * Splits the path after a panel: the panel then leads to its current next panel (or a new one below it) and to a
 * new panel in a free column beside it. On a panel that already splits, it adds one more path.
 * Returns the changed page and the new panel's id.
 */
export function splitAfterPanel(
  page: ProjectPage,
  panelId: string,
  makePanel: (box: Box) => Panel
): { page: ProjectPage; newPanelId: string } | null {
  const graph = getChapterGraph(page);
  const source = graph.byId.get(panelId);
  if (!source) {
    return null;
  }
  let panels = page.panels;
  let targets = graph.next.get(panelId) ?? [];
  // The first path: the panel that already follows, or a new one right below.
  if (targets.length === 0) {
    const first = makePanel(getNextLanePanelBox(page, source.lane, source.bottom));
    panels = [...panels, first];
    targets = [first.id];
  }
  const firstTarget = graph.byId.get(targets[0]);
  const rowY = firstTarget && targets.length === 1 ? firstTarget.top : source.bottom + CHAPTER_GAP;
  const lane = findFreeLane({ ...page, panels }, source.lane + 1, source.bottom);
  const added = makePanel({ ...getNextLanePanelBox(page, lane, rowY - CHAPTER_GAP) });
  const next: Record<string, string[]> = { ...(page.flow?.next ?? {}), [panelId]: [...targets, added.id] };
  // The panel above in that column must not run on into the new path by itself.
  const aboveInLane = graph.panels.filter((panel) => panel.lane === lane && panel.bottom <= rowY).pop();
  if (aboveInLane && !graph.manual.has(aboveInLane.id)) {
    next[aboveInLane.id] = [];
  }
  return {
    page: { ...page, panels: [...panels, added], flow: { next, choices: page.flow?.choices ?? {} } },
    newPanelId: added.id
  };
}

/** Sets the panels a panel leads to by hand. */
export function setPanelNext(page: ProjectPage, panelId: string, targets: string[]): ProjectPage {
  return { ...page, flow: { next: { ...(page.flow?.next ?? {}), [panelId]: targets }, choices: page.flow?.choices ?? {} } };
}

/** Lets a panel lead to the next panel below it again, by itself. */
export function resetPanelNext(page: ProjectPage, panelId: string): ProjectPage {
  if (!page.flow || !(panelId in page.flow.next)) {
    return page;
  }
  const { [panelId]: _removed, ...next } = page.flow.next;
  return { ...page, flow: { ...page.flow, next } };
}

/** Sets the choice text of the path that starts with a panel. */
export function setChoiceText(page: ProjectPage, panelId: string, text: string): ProjectPage {
  const choices = { ...(page.flow?.choices ?? {}) };
  if (text.trim()) {
    choices[panelId] = text;
  } else {
    delete choices[panelId];
  }
  return { ...page, flow: { next: page.flow?.next ?? {}, choices } };
}

/** Reads a saved flow safely (old or broken files give no flow). */
export function sanitizeFlow(value: unknown): ChapterFlow | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const raw = value as { next?: unknown; choices?: unknown };
  const next: Record<string, string[]> = {};
  if (raw.next && typeof raw.next === "object") {
    for (const [id, targets] of Object.entries(raw.next as Record<string, unknown>)) {
      if (Array.isArray(targets)) {
        next[id] = targets.filter((target): target is string => typeof target === "string");
      }
    }
  }
  const choices: Record<string, string> = {};
  if (raw.choices && typeof raw.choices === "object") {
    for (const [id, text] of Object.entries(raw.choices as Record<string, unknown>)) {
      if (typeof text === "string" && text.trim()) {
        choices[id] = text.slice(0, 200);
      }
    }
  }
  return Object.keys(next).length === 0 && Object.keys(choices).length === 0 ? undefined : { next, choices };
}
