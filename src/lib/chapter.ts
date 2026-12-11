import type { Bubble, ImageItem, Panel, Project, ProjectPage } from "../types";
import { getPanelCanvasPoint, getPanelLocalPoints } from "./panelGeometry";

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

/** Where each slice of a page starts: one slice for a normal page, A4-sized slices for a chapter. */
export function getPageSlices(page: ProjectPage): { y: number; height: number }[] {
  if (!isChapter(page)) {
    return [{ y: 0, height: page.canvas.height }];
  }
  const sliceHeight = getChapterSliceHeight(page.canvas.width);
  const slices: { y: number; height: number }[] = [];
  for (let y = 0; y < page.canvas.height; y += sliceHeight) {
    slices.push({ y, height: Math.min(sliceHeight, page.canvas.height - y) });
  }
  return slices;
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
    if (!isChapter(page)) {
      return page;
    }
    const fit = getChapterHeight(page);
    overLimit = overLimit || fit.overLimit;
    if (fit.height === page.canvas.height) {
      return page;
    }
    changed = true;
    return { ...page, canvas: { ...page.canvas, height: fit.height } };
  });
  return { project: changed ? { ...project, pages } : project, overLimit };
}

/** Where "Add panel" puts a new panel in a chapter: full width, below the lowest panel. */
export function getNextChapterPanelBox(page: ProjectPage) {
  const width = Math.max(24, page.canvas.width - CHAPTER_GAP * 2);
  const lowest = page.panels.length > 0 ? Math.max(...page.panels.map(panelBottom)) : 0;
  return { x: CHAPTER_GAP, y: Math.round(lowest + CHAPTER_GAP), width, height: Math.round(width * 0.75) };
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
