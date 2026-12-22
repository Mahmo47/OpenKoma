import { v4 as uuidv4 } from "uuid";
import type {
  Bubble,
  BubbleType,
  ClaudeSuggestion,
  ImageItem,
  ImageStyle,
  LayoutBox,
  LayoutChange,
  LayoutSuggestion,
  Panel,
  PanelImage,
  Project,
  ProjectPage,
  TextSuggestion,
  TextStyle
} from "../types";
import {
  convertPage,
  createChapterPage,
  fitChapter,
  getChapterGraph,
  getContentBottom,
  isChapter,
  resetPanelNext,
  setChoiceText,
  setPanelNext,
  splitAfterPanel
} from "./chapter";
import { cropImage, fillPanelWithImage, reorderImage, splitPanel, toPageImage, toPanelImage, unfillImage } from "./pageEdits";
import { fitInside, fitReplacementIntoBox, getFillLayout } from "./panelRender";
import { CANVAS_PRESETS, createBubble, createCanvasFromPreset, createPanel, createProjectPage } from "./project";
import { createPlaceholderImage, renamePlaceholderImage } from "./placeholderImage";

/** Claude's suggestions (text and layout): pure helpers used by the store, the canvas, and the Claude link. */

export const MAX_SUGGESTION_OPTIONS = 3;

/** Applies a size or position patch to a panel the way the editor does (fill images keep covering it). */
export type PanelPatcher = (panels: Panel[], id: string, patch: Partial<Panel>) => Panel[];

/** A text suggestion as Claude sends it: which text box, and the new text(s). */
export type TextSuggestionInput = {
  pageId: string;
  bubbleId: string;
  options: string[];
  reason: string;
  label?: string;
};

export type LayoutSuggestionInput = Pick<LayoutSuggestion, "pageId" | "newPage" | "changes" | "reason" | "label">;

export function getSuggestions(project: Project): ClaudeSuggestion[] {
  return project.suggestions ?? [];
}

export function getPendingSuggestions(project: Project): ClaudeSuggestion[] {
  return getSuggestions(project).filter((suggestion) => suggestion.status === "pending");
}

export function findSuggestionTarget(
  project: Project,
  suggestion: Pick<TextSuggestion, "pageId" | "bubbleId">
): { page: ProjectPage; pageIndex: number; bubble: Bubble; bubbleIndex: number } | null {
  const pageIndex = project.pages.findIndex((page) => page.id === suggestion.pageId);
  if (pageIndex < 0) {
    return null;
  }
  const page = project.pages[pageIndex];
  const bubbleIndex = page.bubbles.findIndex((bubble) => bubble.id === suggestion.bubbleId);
  if (bubbleIndex < 0) {
    return null;
  }
  return { page, pageIndex, bubble: page.bubbles[bubbleIndex], bubbleIndex };
}

/** The page a suggestion is about: the page it changes, or for a new page the page it goes after. */
export function getSuggestionPageIndex(project: Project, suggestion: ClaudeSuggestion): number {
  const pageId = suggestion.kind === "text" ? suggestion.pageId : suggestion.pageId ?? suggestion.newPage?.afterPageId;
  return project.pages.findIndex((page) => page.id === pageId);
}

const sameNumber = (a: number, b: number) => Math.abs(a - b) < 0.5;
const sameBox = (a: LayoutBox, b: LayoutBox) =>
  sameNumber(a.x, b.x) && sameNumber(a.y, b.y) && sameNumber(a.width, b.width) && sameNumber(a.height, b.height);

function findImage(page: ProjectPage, imageId: string, panelId?: string): ImageItem | undefined {
  const list = panelId ? page.panels.find((panel) => panel.id === panelId)?.images : page.images;
  return list?.find((item) => item.id === imageId);
}

/** Claude may only swap or remove stand-ins (missing assets and temporary images), never the user's final art. */
export function isStandIn(item: ImageItem): boolean {
  return Boolean(item.image.placeholder) || item.temporary === true;
}

/** The panels a panel leads to when that was set by hand, or null when it runs on by itself. */
export function getManualNext(page: ProjectPage, panelId: string): string[] | null {
  return page.flow?.next[panelId] ?? null;
}

/** The panels a suggestion adds, in order (without the extra first panel that a split sometimes makes). */
function getNewPanelIds(changes: LayoutChange[]): string[] {
  return changes.flatMap((change) => {
    switch (change.op) {
      case "add_panel":
        return [change.panelId];
      case "split_path":
      case "duplicate_panel":
        return [change.newPanelId];
      case "split_panel":
        return change.newPanelIds;
      default:
        return [];
    }
  });
}

/** Whether a panel holds pictures that are not just missing assets. */
export function holdsArt(panel: Panel): boolean {
  return panel.images.some((item) => !item.image.placeholder);
}

/** Whether an existing item a change is about still looks like it did when Claude suggested the change. */
function isChangeCurrent(page: ProjectPage, change: LayoutChange, newPanelIds: Set<string>): boolean {
  switch (change.op) {
    case "update_panel":
    case "split_panel":
    case "remove_panel": {
      const panel = page.panels.find((entry) => entry.id === change.panelId);
      return Boolean(panel && sameBox(panel, change.before) && sameNumber(panel.rotation, change.before.rotation));
    }
    case "update_text":
    case "remove_text": {
      const bubble = page.bubbles.find((entry) => entry.id === change.bubbleId);
      if (!bubble || !sameBox(bubble, change.before) || bubble.text !== change.before.text) {
        return false;
      }
      return change.op === "remove_text" || change.patch.fontSize === undefined || bubble.fontSize === (change.before.fontSize ?? bubble.fontSize);
    }
    case "update_image":
    case "remove_placeholder": {
      const item = findImage(page, change.imageId, change.panelId);
      return Boolean(item && sameBox(item, change.before));
    }
    case "replace_image": {
      const item = findImage(page, change.imageId, change.panelId);
      return Boolean(item && isStandIn(item) && sameBox(item, change.before));
    }
    case "remove_image": {
      const item = findImage(page, change.imageId, change.panelId);
      return Boolean(item && (change.force || isStandIn(item)) && sameBox(item, change.before));
    }
    case "duplicate_image":
    case "order_image":
      return Boolean(findImage(page, change.imageId, change.panelId));
    case "move_image": {
      const { toPanelId } = change;
      const isThere = !toPanelId || newPanelIds.has(toPanelId) || page.panels.some((panel) => panel.id === toPanelId);
      return isThere && Boolean(findImage(page, change.imageId, change.panelId));
    }
    case "duplicate_panel":
      return page.panels.some((panel) => panel.id === change.panelId);
    case "set_chapter":
      return isChapter(page) !== change.chapter;
    case "split_path":
    case "set_next":
    case "reset_next":
    case "set_choice": {
      const isThere = (id: string) => newPanelIds.has(id) || page.panels.some((panel) => panel.id === id);
      if (!isThere(change.panelId) || (change.op === "set_next" && !change.next.every(isThere))) {
        return false;
      }
      if (change.before === undefined) {
        return true;
      }
      return change.op === "set_choice"
        ? (page.flow?.choices[change.panelId] ?? "") === change.before
        : JSON.stringify(getManualNext(page, change.panelId)) === JSON.stringify(change.before);
    }
    case "add_image":
    case "add_placeholder":
      // Into an existing panel: it must still be there (new panels come with the suggestion).
      return !change.panelId || newPanelIds.has(change.panelId) || page.panels.some((panel) => panel.id === change.panelId);
    default:
      return true;
  }
}

/** "ok", "outdated" (the user changed things since Claude suggested), or "gone" (the text box or page was deleted). */
export function getSuggestionState(project: Project, suggestion: ClaudeSuggestion): "ok" | "outdated" | "gone" {
  if (suggestion.kind === "text") {
    const target = findSuggestionTarget(project, suggestion);
    if (!target) {
      return "gone";
    }
    return target.bubble.text === suggestion.oldText ? "ok" : "outdated";
  }
  if (suggestion.newPage) {
    return "ok";
  }
  const page = project.pages.find((entry) => entry.id === suggestion.pageId);
  if (!page) {
    return "gone";
  }
  const newPanelIds = new Set(getNewPanelIds(suggestion.changes));
  return suggestion.changes.every((change) => isChangeCurrent(page, change, newPanelIds)) ? "ok" : "outdated";
}

/** Adds suggestions. A new pending suggestion for a text box replaces the older pending one for it. */
export function addTextSuggestions(project: Project, inputs: TextSuggestionInput[]): { project: Project; added: TextSuggestion[] } {
  const createdAt = new Date().toISOString();
  const added: TextSuggestion[] = [];
  for (const input of inputs) {
    const target = findSuggestionTarget(project, input);
    if (!target) {
      continue;
    }
    const options = input.options
      .map((option) => option.trim())
      .filter((option, index, all) => option.length > 0 && all.indexOf(option) === index)
      .slice(0, MAX_SUGGESTION_OPTIONS);
    if (options.length === 0) {
      continue;
    }
    added.push({
      id: uuidv4(),
      kind: "text",
      pageId: input.pageId,
      bubbleId: input.bubbleId,
      oldText: target.bubble.text,
      options,
      reason: input.reason.trim(),
      ...(input.label?.trim() ? { label: input.label.trim() } : {}),
      status: "pending",
      createdAt
    });
  }
  const replaced = new Set(added.map((suggestion) => suggestion.bubbleId));
  const kept = getSuggestions(project).filter(
    (suggestion) => !(suggestion.kind === "text" && suggestion.status === "pending" && replaced.has(suggestion.bubbleId))
  );
  return { project: { ...project, suggestions: [...kept, ...added] }, added };
}

export function addLayoutSuggestion(project: Project, input: LayoutSuggestionInput): { project: Project; added: LayoutSuggestion } {
  const added: LayoutSuggestion = {
    id: uuidv4(),
    kind: "layout",
    ...(input.pageId ? { pageId: input.pageId } : {}),
    ...(input.newPage ? { newPage: input.newPage } : {}),
    changes: input.changes,
    reason: input.reason.trim(),
    ...(input.label?.trim() ? { label: input.label.trim() } : {}),
    status: "pending",
    createdAt: new Date().toISOString()
  };
  return { project: { ...project, suggestions: [...getSuggestions(project), added] }, added };
}

const placeholderImages = new Map<string, ReturnType<typeof createPlaceholderImage>>();

/** Placeholder pictures are rebuilt for every preview, so keep them (they only depend on name and shape). */
function placeholderImage(name: string, width: number, height: number) {
  const ratio = Math.round((width / Math.max(1, height)) * 100) / 100;
  const key = `${name}\u0000${ratio}`;
  let image = placeholderImages.get(key);
  if (!image) {
    image = createPlaceholderImage(name, ratio);
    placeholderImages.set(key, image);
  }
  return image;
}

function newPlaceholderItem(change: Extract<LayoutChange, { op: "add_placeholder" }>): ImageItem {
  return {
    id: change.imageId,
    name: change.name,
    image: placeholderImage(change.name, change.width, change.height),
    x: change.x,
    y: change.y,
    width: Math.max(1, change.width),
    height: Math.max(1, change.height),
    rotation: 0,
    flipX: false,
    flipY: false,
    opacity: 1
  };
}

/** A picture from the project folder: covers its panel (`fill`), or fits inside the given box without stretching. */
function newImageItem(change: Extract<LayoutChange, { op: "add_image" }>, image: PanelImage, panel: Panel | undefined): ImageItem {
  const box =
    change.fill && panel
      ? getFillLayout(panel, image) ?? { x: 0, y: 0, width: panel.width, height: panel.height }
      : fitInside(change, image.naturalWidth ?? change.width, image.naturalHeight ?? change.height);
  return {
    id: change.imageId,
    name: change.name,
    image,
    x: box.x,
    y: box.y,
    width: Math.max(1, box.width),
    height: Math.max(1, box.height),
    rotation: 0,
    flipX: false,
    flipY: false,
    opacity: 1,
    fill: (change.fill && Boolean(panel)) || undefined,
    temporary: change.temporary || undefined
  };
}

function updateImageList(page: ProjectPage, panelId: string | undefined, update: (images: ImageItem[]) => ImageItem[]): ProjectPage {
  if (!panelId) {
    return { ...page, images: update(page.images) };
  }
  return { ...page, panels: page.panels.map((panel) => (panel.id === panelId ? { ...panel, images: update(panel.images) } : panel)) };
}

/** Changes a text box. Its tail keeps its place next to the box, unless `tailTo` points it at a spot on the page. */
function patchBubble(bubble: Bubble, patch: Partial<LayoutBox & { text: string } & TextStyle>): Bubble {
  const { tailTo, ...rest } = patch;
  const next: Bubble = {
    ...bubble,
    ...rest,
    width: Math.max(30, patch.width ?? bubble.width),
    height: Math.max(30, patch.height ?? bubble.height),
    fontSize: Math.max(8, patch.fontSize ?? bubble.fontSize),
    borderWidth: Math.max(0, patch.borderWidth ?? bubble.borderWidth)
  };
  if (tailTo !== undefined) {
    next.tail = tailTo ? { x: tailTo.x - next.x, y: tailTo.y - next.y, width: tailTo.width } : undefined;
  }
  return next;
}

/** Changes an image. Moving, resizing, or turning it turns off "fill panel", like in the editor. */
function patchImage(item: ImageItem, patch: Partial<LayoutBox & { rotation: number } & ImageStyle>, panel: Panel | undefined): ImageItem {
  const { crop, fill, name, temporary, ...rest } = patch;
  const moves = [patch.x, patch.y, patch.width, patch.height, patch.rotation].some((value) => value !== undefined);
  let next: ImageItem = { ...(moves ? unfillImage(item, panel) : item), ...rest };
  next.width = Math.max(1, next.width);
  next.height = Math.max(1, next.height);
  if (name !== undefined) {
    next.name = name;
    if (next.image.placeholder !== undefined) {
      next.image = renamePlaceholderImage(next.image, name);
    }
  }
  if (temporary !== undefined) {
    next.temporary = temporary || undefined;
  }
  if (crop !== undefined) {
    next = crop ? cropImage(next, crop) : { ...next, image: { ...next.image, crop: undefined } };
  }
  return fill && panel ? fillPanelWithImage(next, panel) : next;
}

/** How far a copy without a given place lands from the original. */
const COPY_OFFSET = 40;

/** Applies a layout suggestion's changes to a page. Changes whose item is gone are skipped. */
export function applyLayoutChanges(page: ProjectPage, changes: LayoutChange[], patchPanel: PanelPatcher): ProjectPage {
  let next = page;
  for (const change of changes) {
    switch (change.op) {
      case "add_panel":
        if (!next.panels.some((panel) => panel.id === change.panelId)) {
          next = {
            ...next,
            panels: [
              ...next.panels,
              createPanel({
                ...change.style,
                id: change.panelId,
                x: change.x,
                y: change.y,
                width: change.width,
                height: change.height,
                rotation: change.rotation
              })
            ]
          };
        }
        break;
      case "update_panel":
        if (next.panels.some((panel) => panel.id === change.panelId)) {
          next = { ...next, panels: patchPanel(next.panels, change.panelId, change.patch) };
        }
        break;
      case "remove_panel":
        next = { ...next, panels: next.panels.filter((panel) => panel.id !== change.panelId || (!change.force && holdsArt(panel))) };
        break;
      case "add_text":
        if (!next.bubbles.some((bubble) => bubble.id === change.bubbleId)) {
          const bubble = createBubble(change.shape, {
            id: change.bubbleId,
            x: change.x,
            y: change.y,
            width: change.width,
            height: change.height,
            text: change.text,
            fontSize: change.fontSize
          });
          const withTail = change.tail ? { ...bubble, tail: { x: change.tail.x, y: change.tail.y, width: 60 } } : bubble;
          next = { ...next, bubbles: [...next.bubbles, patchBubble(withTail, change.style ?? {})] };
        }
        break;
      case "update_text":
        next = {
          ...next,
          bubbles: next.bubbles.map((bubble) => (bubble.id === change.bubbleId ? patchBubble(bubble, change.patch) : bubble))
        };
        break;
      case "remove_text":
        next = { ...next, bubbles: next.bubbles.filter((bubble) => bubble.id !== change.bubbleId) };
        break;
      case "add_placeholder":
        if (change.panelId && !next.panels.some((panel) => panel.id === change.panelId)) {
          break;
        }
        if (!findImage(next, change.imageId, change.panelId)) {
          next = updateImageList(next, change.panelId, (images) => [...images, newPlaceholderItem(change)]);
        }
        break;
      case "update_image": {
        const panel = next.panels.find((entry) => entry.id === change.panelId);
        next = updateImageList(next, change.panelId, (images) =>
          images.map((item) => (item.id === change.imageId ? patchImage(item, change.patch, panel) : item))
        );
        break;
      }
      case "remove_image":
        next = updateImageList(next, change.panelId, (images) =>
          images.filter((item) => item.id !== change.imageId || (!change.force && !isStandIn(item)))
        );
        break;
      case "order_image":
        next = updateImageList(next, change.panelId, (images) => reorderImage(images, change.imageId, change.to));
        break;
      case "duplicate_image": {
        const source = findImage(next, change.imageId, change.panelId);
        if (source && !findImage(next, change.newImageId, change.panelId)) {
          const panel = next.panels.find((entry) => entry.id === change.panelId);
          const item = unfillImage(source, panel);
          const copy = { ...item, id: change.newImageId, x: change.x ?? item.x + COPY_OFFSET, y: change.y ?? item.y + COPY_OFFSET };
          next = updateImageList(next, change.panelId, (images) => [...images, copy]);
        }
        break;
      }
      case "move_image": {
        const item = findImage(next, change.imageId, change.panelId);
        const from = next.panels.find((entry) => entry.id === change.panelId);
        const to = next.panels.find((entry) => entry.id === change.toPanelId);
        if (!item || (change.toPanelId && !to)) {
          break;
        }
        const onPage = toPageImage(item, from);
        const moved = patchImage(to ? toPanelImage(onPage, to) : onPage, { ...change.box, ...(change.fill ? { fill: true as const } : {}) }, to);
        next = updateImageList(next, change.panelId, (images) => images.filter((entry) => entry.id !== item.id));
        next = updateImageList(next, change.toPanelId, (images) => [...images, moved]);
        break;
      }
      case "split_panel": {
        const target = next.panels.find((panel) => panel.id === change.panelId);
        if (target && (change.force || !holdsArt(target))) {
          const children = splitPanel(target, change.rows, change.cols, change.newPanelIds);
          next = { ...next, panels: [...next.panels.filter((panel) => panel.id !== target.id), ...children] };
        }
        break;
      }
      case "duplicate_panel": {
        const source = next.panels.find((panel) => panel.id === change.panelId);
        if (source && !next.panels.some((panel) => panel.id === change.newPanelId)) {
          const copy: Panel = {
            ...source,
            id: change.newPanelId,
            x: change.x ?? source.x + COPY_OFFSET,
            y: change.y ?? source.y + COPY_OFFSET,
            parentId: undefined,
            images: source.images.map((item, index) => ({ ...item, id: `${change.newPanelId}-${index + 1}` }))
          };
          next = { ...next, panels: [...next.panels, copy] };
        }
        break;
      }
      case "remove_placeholder":
        next = updateImageList(next, change.panelId, (images) =>
          images.filter((item) => item.id !== change.imageId || !item.image.placeholder)
        );
        break;
      case "add_image": {
        const { image } = change;
        const panel = next.panels.find((entry) => entry.id === change.panelId);
        if (!image || (change.panelId && !panel) || findImage(next, change.imageId, change.panelId)) {
          break;
        }
        next = updateImageList(next, change.panelId, (images) => [...images, newImageItem(change, image, panel)]);
        break;
      }
      case "replace_image": {
        const { image } = change;
        if (!image) {
          break;
        }
        const panel = next.panels.find((entry) => entry.id === change.panelId);
        next = updateImageList(next, change.panelId, (images) =>
          images.map((item) =>
            item.id === change.imageId && (change.force || isStandIn(item))
              ? { ...fitReplacementIntoBox(item, panel, image), name: change.name, temporary: change.temporary || undefined }
              : item
          )
        );
        break;
      }
      case "set_chapter":
        next = convertPage(next, change.chapter);
        break;
      case "split_path": {
        if (!isChapter(next) || next.panels.some((panel) => panel.id === change.newPanelId)) {
          break;
        }
        // Without a following panel, the split also makes one below, for the first path (it is made first).
        const follows = (getChapterGraph(next).next.get(change.panelId) ?? []).length > 0;
        const ids = follows ? [change.newPanelId] : [change.firstPanelId, change.newPanelId];
        next = splitAfterPanel(next, change.panelId, (box) => createPanel({ ...box, id: ids.shift() }))?.page ?? next;
        break;
      }
      case "set_next":
      case "reset_next":
      case "set_choice": {
        const hasPanel = (id: string) => next.panels.some((panel) => panel.id === id);
        if (!isChapter(next) || !hasPanel(change.panelId)) {
          break;
        }
        if (change.op === "set_choice") {
          next = setChoiceText(next, change.panelId, change.text);
        } else if (change.op === "reset_next") {
          next = resetPanelNext(next, change.panelId);
        } else {
          const targets = change.next.filter(hasPanel);
          // When all of its targets are gone, leave the panel alone instead of ending the path.
          if (targets.length > 0 || change.next.length === 0) {
            next = setPanelNext(next, change.panelId, targets);
          }
        }
        break;
      }
    }
  }
  return next;
}

/** A page box for an image: images inside a panel are in the panel's coordinates (rotation is ignored). */
function imagePageBox(page: ProjectPage, imageId: string, panelId?: string): LayoutBox | null {
  const item = findImage(page, imageId, panelId);
  if (!item) {
    return null;
  }
  const panel = panelId ? page.panels.find((entry) => entry.id === panelId) : undefined;
  if (item.fill && panel) {
    // The picture covers the panel and is cut off at its edges, so the panel is what the user sees.
    return { x: panel.x, y: panel.y, width: panel.width, height: panel.height };
  }
  return { x: item.x + (panel?.x ?? 0), y: item.y + (panel?.y ?? 0), width: item.width, height: item.height };
}

export type LayoutPreview = {
  /** The page as it would look after accepting. */
  page: ProjectPage;
  /** New or changed items, as page boxes on the "after" page. */
  added: LayoutBox[];
  changed: LayoutBox[];
  /** Items that would be removed, as page boxes on the current page. */
  removed: LayoutBox[];
};

/** The base page a layout suggestion applies to: the existing page, or a new empty page. */
function getLayoutBasePage(project: Project, suggestion: LayoutSuggestion): ProjectPage | null {
  if (suggestion.newPage) {
    const after = project.pages.find((page) => page.id === suggestion.newPage?.afterPageId) ?? project.pages[project.pages.length - 1];
    const { pageId: id, name, chapter } = suggestion.newPage;
    if (chapter) {
      return createChapterPage({ id, name, withPanel: false });
    }
    // A chapter's long canvas is no good for a normal page.
    const canvas = isChapter(after) ? createCanvasFromPreset("A4") : { ...after.canvas };
    return createProjectPage({ id, name, canvas, withDefaultPanel: false });
  }
  return project.pages.find((page) => page.id === suggestion.pageId) ?? null;
}

export function getLayoutPreview(project: Project, suggestion: LayoutSuggestion, patchPanel: PanelPatcher): LayoutPreview | null {
  const original = getLayoutBasePage(project, suggestion);
  if (!original) {
    return null;
  }
  // Accepting also fits a chapter's size to its content, so the preview does too.
  const { page } = fitChapter(applyLayoutChanges(original, suggestion.changes, patchPanel));
  // Removed items are marked where they would be on the switched page.
  const mode = suggestion.changes.find((change) => change.op === "set_chapter");
  const base = mode ? convertPage(original, mode.chapter) : original;
  const added: LayoutBox[] = [];
  const changed: LayoutBox[] = [];
  const removed: LayoutBox[] = [];
  const push = (list: LayoutBox[], box: LayoutBox | null | undefined) => {
    if (box) {
      list.push({ x: box.x, y: box.y, width: box.width, height: box.height });
    }
  };
  for (const change of suggestion.changes) {
    switch (change.op) {
      case "add_panel":
        push(added, page.panels.find((panel) => panel.id === change.panelId));
        break;
      case "split_panel":
        change.newPanelIds.forEach((id) => push(added, page.panels.find((panel) => panel.id === id)));
        break;
      case "duplicate_panel":
        push(added, page.panels.find((panel) => panel.id === change.newPanelId));
        break;
      case "duplicate_image":
        push(added, imagePageBox(page, change.newImageId, change.panelId));
        break;
      case "order_image":
        push(changed, imagePageBox(page, change.imageId, change.panelId));
        break;
      case "move_image":
        push(changed, imagePageBox(page, change.imageId, change.toPanelId));
        break;
      case "split_path":
        for (const id of [change.firstPanelId, change.newPanelId]) {
          push(added, page.panels.find((panel) => panel.id === id));
        }
        break;
      case "update_panel":
        push(changed, page.panels.find((panel) => panel.id === change.panelId));
        break;
      case "remove_panel":
        if (!page.panels.some((panel) => panel.id === change.panelId)) {
          push(removed, base.panels.find((panel) => panel.id === change.panelId));
        }
        break;
      case "add_text":
        push(added, page.bubbles.find((bubble) => bubble.id === change.bubbleId));
        break;
      case "update_text":
        push(changed, page.bubbles.find((bubble) => bubble.id === change.bubbleId));
        break;
      case "remove_text":
        push(removed, base.bubbles.find((bubble) => bubble.id === change.bubbleId));
        break;
      case "add_placeholder":
      case "add_image":
        push(added, imagePageBox(page, change.imageId, change.panelId));
        break;
      case "update_image":
      case "replace_image":
        push(changed, imagePageBox(page, change.imageId, change.panelId));
        break;
      case "remove_image":
      case "remove_placeholder":
        if (!findImage(page, change.imageId, change.panelId)) {
          push(removed, imagePageBox(base, change.imageId, change.panelId));
        }
        break;
    }
  }
  return { page, added, changed, removed };
}

/** A decided suggestion does not need its pictures anymore (accepted ones are on the page now). */
function dropPictures(suggestion: LayoutSuggestion): LayoutSuggestion {
  return {
    ...suggestion,
    changes: suggestion.changes.map((change) => {
      if (change.op !== "add_image" && change.op !== "replace_image") {
        return change;
      }
      const { image: _image, ...rest } = change;
      return rest;
    })
  };
}

/** Accepts suggestions. Text: puts the chosen text into the text box. Layout: applies the changes (or adds the page). */
export function acceptSuggestions(
  project: Project,
  choices: { id: string; option: number }[],
  patchPanel: PanelPatcher
): { project: Project; count: number; newPageId?: string } {
  const byId = new Map(choices.map((choice) => [choice.id, choice.option]));
  let next = project;
  let count = 0;
  let newPageId: string | undefined;
  const suggestions = getSuggestions(project).map((suggestion): ClaudeSuggestion => {
    const option = byId.get(suggestion.id);
    if (option === undefined || suggestion.status !== "pending") {
      return suggestion;
    }
    if (suggestion.kind === "text") {
      const target = findSuggestionTarget(next, suggestion);
      if (!target) {
        return suggestion;
      }
      const chosen = Math.max(0, Math.min(option, suggestion.options.length - 1));
      const text = suggestion.options[chosen];
      next = {
        ...next,
        pages: next.pages.map((page, pageIndex) =>
          pageIndex !== target.pageIndex
            ? page
            : { ...page, bubbles: page.bubbles.map((bubble) => (bubble.id === suggestion.bubbleId ? { ...bubble, text } : bubble)) }
        )
      };
      count += 1;
      return { ...suggestion, status: "accepted", chosen };
    }

    const base = getLayoutBasePage(next, suggestion);
    if (!base) {
      return suggestion;
    }
    const page = applyLayoutChanges(base, suggestion.changes, patchPanel);
    if (suggestion.newPage) {
      if (next.pages.some((entry) => entry.id === page.id)) {
        return suggestion;
      }
      const afterIndex = next.pages.findIndex((entry) => entry.id === suggestion.newPage?.afterPageId);
      const insertAt = afterIndex < 0 ? next.pages.length : afterIndex + 1;
      next = { ...next, pages: [...next.pages.slice(0, insertAt), page, ...next.pages.slice(insertAt)] };
      newPageId = page.id;
    } else {
      next = { ...next, pages: next.pages.map((entry) => (entry.id === page.id ? page : entry)) };
    }
    count += 1;
    return { ...dropPictures(suggestion), status: "accepted" };
  });
  return { project: { ...next, suggestions }, count, newPageId };
}

export function rejectSuggestions(project: Project, ids: string[]): Project {
  const rejected = new Set(ids);
  return {
    ...project,
    suggestions: getSuggestions(project).map((suggestion) =>
      rejected.has(suggestion.id) && suggestion.status === "pending"
        ? { ...(suggestion.kind === "layout" ? dropPictures(suggestion) : suggestion), status: "rejected" as const }
        : suggestion
    )
  };
}

/** Removes accepted and rejected suggestions from the list. */
export function clearDecidedSuggestions(project: Project): Project {
  return { ...project, suggestions: getPendingSuggestions(project) };
}

/** What gets lost when a chapter turns back into an A4 page, for example " (its paths are lost)". */
function describeLosses(page: ProjectPage | undefined): string {
  if (!page || !isChapter(page)) {
    return "";
  }
  const losses = [
    page.flow ? "its paths are lost" : "",
    getContentBottom(convertPage(page, false)) > CANVAS_PRESETS.A4.height ? "what is below the page's edge is cut off" : ""
  ].filter(Boolean);
  return losses.length > 0 ? ` (${losses.join(", ")})` : "";
}

/** What a change to a panel or image does, for example "Move/resize" or "Restyle". */
function describePatch(patch: object): string {
  const keys = Object.keys(patch);
  const places = ["x", "y", "width", "height", "rotation"];
  const moves = keys.some((key) => places.includes(key));
  const styles = keys.some((key) => !places.includes(key));
  return moves && styles ? "Move and restyle" : moves ? "Move/resize" : "Restyle";
}

/** "Rewrite text 2, font size 28 → 40" */
function describeTextChange({ patch, before }: Extract<LayoutChange, { op: "update_text" }>, name: string): string {
  const moved = [patch.x, patch.y, patch.width, patch.height].some((value) => value !== undefined);
  const { x: _x, y: _y, width: _width, height: _height, text: _text, fontSize: _fontSize, ...style } = patch;
  const parts = [patch.text !== undefined ? "rewrite" : "", moved ? "move/resize" : "", Object.keys(style).length > 0 ? "restyle" : ""].filter(Boolean);
  const size = patch.fontSize === undefined ? "" : `font size ${before.fontSize ? `${before.fontSize} → ` : ""}${patch.fontSize}`;
  if (parts.length === 0) {
    return `Change ${name}: ${size}`;
  }
  const verb = parts.join(" and ");
  return `${verb[0].toUpperCase()}${verb.slice(1)} ${name}${size ? `, ${size}` : ""}`;
}

/** Short lines that describe a layout suggestion's changes, for the list. */
export function describeLayoutChanges(project: Project, suggestion: LayoutSuggestion): string[] {
  const page = project.pages.find((entry) => entry.id === suggestion.pageId);
  const newPanelIds = getNewPanelIds(suggestion.changes);
  const panelName = (id?: string) => {
    if (!id) {
      return "the page";
    }
    const index = page?.panels.findIndex((panel) => panel.id === id) ?? -1;
    if (index >= 0) {
      return `panel ${index + 1}`;
    }
    const added = newPanelIds.indexOf(id);
    return added >= 0 ? `new panel ${added + 1}` : "a panel";
  };
  const textName = (id: string) => {
    const index = page?.bubbles.findIndex((bubble) => bubble.id === id) ?? -1;
    return index >= 0 ? `text ${index + 1}` : "a text box";
  };
  const imageName = (id: string, panelId?: string) => {
    const list = panelId ? page?.panels.find((panel) => panel.id === panelId)?.images : page?.images;
    const item = list?.find((entry) => entry.id === id);
    return item ? `"${item.name}"` : "an image";
  };
  return suggestion.changes.map((change) => {
    switch (change.op) {
      case "add_panel":
        return `+ New panel ${newPanelIds.indexOf(change.panelId) + 1}`;
      case "update_panel":
        return `${describePatch(change.patch)} ${panelName(change.panelId)}`;
      case "remove_panel":
        return `− Remove ${panelName(change.panelId)}`;
      case "add_text":
        return `+ Text "${change.text.length > 30 ? `${change.text.slice(0, 30)}…` : change.text}"`;
      case "update_text":
        return describeTextChange(change, textName(change.bubbleId));
      case "remove_text":
        return `− Remove ${textName(change.bubbleId)}`;
      case "add_placeholder":
        return `+ Missing asset "${change.name}" ${change.panelId ? "in" : "on"} ${panelName(change.panelId)}`;
      case "update_image":
        return `${describePatch(change.patch)} ${imageName(change.imageId, change.panelId)}`;
      case "remove_image":
        return `− Remove "${change.name}"`;
      case "order_image":
        return `Bring ${imageName(change.imageId, change.panelId)} ${change.to === "front" || change.to === "back" ? `to the ${change.to}` : change.to}`;
      case "duplicate_image":
        return `+ Copy of ${imageName(change.imageId, change.panelId)}`;
      case "move_image":
        return `Move ${imageName(change.imageId, change.panelId)} ${change.toPanelId ? `into ${panelName(change.toPanelId)}` : "out onto the page"}`;
      case "split_panel":
        return `Split ${panelName(change.panelId)} into ${change.rows} x ${change.cols}`;
      case "duplicate_panel":
        return `+ Copy of ${panelName(change.panelId)}`;
      case "remove_placeholder":
        return `− Remove ${imageName(change.imageId, change.panelId)}`;
      case "add_image":
        return `+ Image "${change.name}" ${change.panelId ? "in" : "on"} ${panelName(change.panelId)}${change.temporary ? " (temporary)" : ""}`;
      case "replace_image":
        return `Replace "${change.oldName}" with "${change.name}"${change.temporary ? " (temporary)" : ""}`;
      case "set_chapter":
        return change.chapter ? "Turn the page into a webtoon chapter" : `Turn the chapter back into an A4 page${describeLosses(page)}`;
      case "split_path":
        return `+ Path after ${panelName(change.panelId)}, starting with ${panelName(change.newPanelId)}`;
      case "set_next":
        return change.next.length === 0
          ? `End the path at ${panelName(change.panelId)}`
          : `Lead ${panelName(change.panelId)} to ${change.next.map(panelName).join(" and ")}`;
      case "reset_next":
        return `Lead ${panelName(change.panelId)} to the panel below it again`;
      case "set_choice":
        return change.text.trim() ? `Choice text for ${panelName(change.panelId)}: "${change.text}"` : `Remove the choice text of ${panelName(change.panelId)}`;
    }
  });
}

/* ---------- Loading from a project file ---------- */

const isNum = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isStr = (value: unknown): value is string => typeof value === "string";
const isBox = (value: Record<string, unknown>) => isNum(value.x) && isNum(value.y) && isNum(value.width) && isNum(value.height);
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object";
const isNextList = (value: unknown) => value === undefined || value === null || (Array.isArray(value) && value.every(isStr));
const BUBBLE_TYPES: BubbleType[] = ["rect", "rounded", "circle"];

function isValidChange(raw: unknown): raw is LayoutChange {
  // Only Auto mode may touch final art, and it never leaves its changes in the list.
  if (isRecord(raw) && raw.force !== undefined) {
    return false;
  }
  if (!isRecord(raw) || !isStr(raw.op)) {
    return false;
  }
  const hasBefore = isRecord(raw.before) && isBox(raw.before);
  const hasPatch = isRecord(raw.patch);
  switch (raw.op) {
    case "add_panel":
      return isStr(raw.panelId) && isBox(raw);
    case "update_panel":
    case "remove_panel":
      return isStr(raw.panelId) && hasBefore && (raw.op === "remove_panel" || hasPatch);
    case "add_text":
      return isStr(raw.bubbleId) && isStr(raw.text) && BUBBLE_TYPES.includes(raw.shape as BubbleType) && isBox(raw);
    case "update_text":
    case "remove_text":
      return isStr(raw.bubbleId) && hasBefore && (raw.op === "remove_text" || hasPatch);
    case "add_placeholder":
      return isStr(raw.imageId) && isStr(raw.name) && isBox(raw);
    case "update_image":
    case "remove_placeholder":
      return isStr(raw.imageId) && hasBefore && (raw.op === "remove_placeholder" || hasPatch);
    case "add_image":
      return isStr(raw.imageId) && isStr(raw.name) && isBox(raw);
    case "replace_image":
      return isStr(raw.imageId) && isStr(raw.name) && isStr(raw.oldName) && hasBefore;
    case "remove_image":
      return isStr(raw.imageId) && isStr(raw.name) && hasBefore;
    case "duplicate_image":
      return isStr(raw.imageId) && isStr(raw.newImageId);
    case "order_image":
      return isStr(raw.imageId) && isStr(raw.to);
    case "move_image":
      return isStr(raw.imageId);
    case "split_panel":
      return isStr(raw.panelId) && isNum(raw.rows) && isNum(raw.cols) && Array.isArray(raw.newPanelIds) && raw.newPanelIds.every(isStr) && hasBefore;
    case "duplicate_panel":
      return isStr(raw.panelId) && isStr(raw.newPanelId);
    case "set_chapter":
      return typeof raw.chapter === "boolean";
    case "split_path":
      return isStr(raw.panelId) && isStr(raw.newPanelId) && isStr(raw.firstPanelId) && isNextList(raw.before);
    case "set_next":
      return isStr(raw.panelId) && Array.isArray(raw.next) && raw.next.every(isStr) && isNextList(raw.before);
    case "reset_next":
      return isStr(raw.panelId) && isNextList(raw.before);
    case "set_choice":
      return isStr(raw.panelId) && isStr(raw.text) && (raw.before === undefined || isStr(raw.before));
    default:
      return false;
  }
}

/** Checks the pictures of a loaded suggestion. A waiting change whose picture is missing is dropped. */
function sanitizePictures(changes: LayoutChange[], isPending: boolean, sanitizeImage: ImageSanitizer): LayoutChange[] {
  return changes.flatMap((change): LayoutChange[] => {
    if (change.op !== "add_image" && change.op !== "replace_image") {
      return [change];
    }
    const { image: rawImage, ...rest } = change;
    const image = isPending ? sanitizeImage(rawImage) : undefined;
    return image ? [{ ...rest, image }] : isPending ? [] : [rest];
  });
}

type ImageSanitizer = (image: PanelImage | undefined) => PanelImage | undefined;

/** Keeps only well-formed suggestions from a loaded project file. */
export function sanitizeSuggestions(raw: unknown, sanitizeImage: ImageSanitizer): ClaudeSuggestion[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: ClaudeSuggestion[] = [];
  for (const entry of raw) {
    if (!isRecord(entry) || !isStr(entry.id)) {
      continue;
    }
    const status = entry.status === "accepted" || entry.status === "rejected" ? entry.status : "pending";
    const base = {
      id: entry.id,
      reason: isStr(entry.reason) ? entry.reason : "",
      ...(isStr(entry.label) && entry.label ? { label: entry.label } : {}),
      status,
      createdAt: isStr(entry.createdAt) ? entry.createdAt : new Date(0).toISOString()
    } as const;

    if (entry.kind === "text") {
      const options = Array.isArray(entry.options) ? entry.options.filter(isStr) : [];
      if (!isStr(entry.pageId) || !isStr(entry.bubbleId) || options.length === 0) {
        continue;
      }
      result.push({
        ...base,
        kind: "text",
        pageId: entry.pageId,
        bubbleId: entry.bubbleId,
        oldText: isStr(entry.oldText) ? entry.oldText : "",
        options: options.slice(0, MAX_SUGGESTION_OPTIONS),
        ...(status === "accepted" && isNum(entry.chosen) ? { chosen: entry.chosen } : {})
      });
    } else if (entry.kind === "layout") {
      const changes = Array.isArray(entry.changes)
        ? sanitizePictures(entry.changes.filter(isValidChange), status === "pending", sanitizeImage)
        : [];
      const newPage =
        isRecord(entry.newPage) && isStr(entry.newPage.pageId) && isStr(entry.newPage.name) && isStr(entry.newPage.afterPageId)
          ? { pageId: entry.newPage.pageId, name: entry.newPage.name, afterPageId: entry.newPage.afterPageId, ...(entry.newPage.chapter === true ? { chapter: true } : {}) }
          : undefined;
      if (changes.length === 0 || (!isStr(entry.pageId) && !newPage)) {
        continue;
      }
      result.push({
        ...base,
        kind: "layout",
        ...(newPage ? { newPage } : { pageId: entry.pageId as string }),
        changes
      });
    }
  }
  return result;
}
