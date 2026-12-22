import { v4 as uuidv4 } from "uuid";
import type { Project, ProjectPage } from "../types";
import { createChapterPage, isChapter, setLaneWidth } from "./chapter";
import { CANVAS_PRESETS, createCanvasFromPreset, createProjectPage } from "./project";

/** Auto mode: Claude's changes to the project's pages, and the SVG drawings it puts into the folder. */

/** A copy of a page with new ids everywhere, so both can be changed on their own. */
export function duplicatePage(page: ProjectPage, name: string): ProjectPage {
  const panelIds = new Map(page.panels.map((panel) => [panel.id, uuidv4()]));
  const idOf = (id: string) => panelIds.get(id) ?? id;
  const copy = structuredClone(page);
  return {
    ...copy,
    id: uuidv4(),
    name,
    panels: copy.panels.map((panel) => ({
      ...panel,
      id: idOf(panel.id),
      parentId: undefined,
      images: panel.images.map((item) => ({ ...item, id: uuidv4() }))
    })),
    images: copy.images.map((item) => ({ ...item, id: uuidv4() })),
    bubbles: copy.bubbles.map((bubble) => ({ ...bubble, id: uuidv4() })),
    ...(copy.flow
      ? {
          flow: {
            next: Object.fromEntries(Object.entries(copy.flow.next).map(([id, next]) => [idOf(id), next.map(idOf)])),
            choices: Object.fromEntries(Object.entries(copy.flow.choices).map(([id, text]) => [idOf(id), text]))
          }
        }
      : {})
  };
}

type RawPageChange = {
  op?: unknown;
  ref?: unknown;
  page?: unknown;
  after?: unknown;
  name?: unknown;
  chapter?: unknown;
  width?: unknown;
  height?: unknown;
  preset?: unknown;
};

const sizeOf = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.max(240, Math.round(value)) : undefined);
const MAX_PAGE_SIDE = 20_000;

/**
 * Applies Claude's page changes in order. Pages are named as they were before the first change (`findPage`), or by the
 * `ref` of a page added earlier. Any problem refuses all of them.
 */
export function applyPageChanges(
  project: Project,
  rawChanges: unknown,
  findPage: (ref: unknown) => ProjectPage
): { project: Project; refs: Map<string, string> } {
  if (!Array.isArray(rawChanges) || rawChanges.length === 0) {
    throw new Error("No changes were given.");
  }
  const refs = new Map<string, string>();
  const problems: string[] = [];
  let next = project;

  const change = (raw: RawPageChange) => {
    const indexOf = (ref: unknown): number => {
      if (ref === undefined || ref === null || ref === "") {
        throw new Error("page is needed");
      }
      const id = typeof ref === "string" && refs.has(ref) ? refs.get(ref) : findPage(ref).id;
      const index = next.pages.findIndex((page) => page.id === id);
      if (index < 0) {
        throw new Error(`page ${String(ref)} was deleted by an earlier change`);
      }
      return index;
    };
    const nameOf = (): string | undefined => (typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 200) : undefined);
    /** Where a page goes: behind the page `after`, at the "start", or at the end. */
    const placeOf = (): number => (raw.after === undefined ? next.pages.length : raw.after === "start" ? 0 : indexOf(raw.after) + 1);
    const insert = (page: ProjectPage, at: number) => {
      next = { ...next, pages: [...next.pages.slice(0, at), page, ...next.pages.slice(at)], activePageId: page.id };
      if (typeof raw.ref === "string" && raw.ref) {
        refs.set(raw.ref, page.id);
      }
    };
    const width = sizeOf(raw.width);
    const height = sizeOf(raw.height);
    const preset = raw.preset === "A4" || raw.preset === "A3" ? raw.preset : undefined;
    if ((width ?? 0) > MAX_PAGE_SIDE || (height ?? 0) > MAX_PAGE_SIDE) {
      throw new Error(`a page can be at most ${MAX_PAGE_SIDE} px wide and tall`);
    }

    switch (raw.op) {
      case "add_page": {
        const name = nameOf() ?? `Page ${next.pages.length + 1}`;
        if (raw.chapter === true) {
          if (height !== undefined || preset) {
            throw new Error("a chapter's height follows its content; give only a width");
          }
          insert(createChapterPage({ name, width, withPanel: false }), placeOf());
          return;
        }
        const base = createCanvasFromPreset(preset ?? "A4");
        const canvas = width || height ? { ...base, width: width ?? base.width, height: height ?? base.height, preset: "custom" as const } : base;
        insert(createProjectPage({ name, canvas, withDefaultPanel: false }), placeOf());
        return;
      }
      case "duplicate_page": {
        const index = indexOf(raw.page);
        const source = next.pages[index];
        insert(duplicatePage(source, nameOf() ?? `${source.name} copy`), raw.after === undefined ? index + 1 : placeOf());
        return;
      }
      case "delete_page": {
        const index = indexOf(raw.page);
        const pages = next.pages.filter((_, pageIndex) => pageIndex !== index);
        const wasOpen = next.pages[index].id === next.activePageId;
        next = { ...next, pages, activePageId: wasOpen ? (pages[Math.min(index, pages.length - 1)]?.id ?? "") : next.activePageId };
        return;
      }
      case "move_page": {
        const page = next.pages[indexOf(raw.page)];
        if (raw.after === undefined) {
          throw new Error('after is needed (a page, or "start")');
        }
        if (raw.after !== "start" && next.pages[indexOf(raw.after)].id === page.id) {
          throw new Error("a page cannot go behind itself");
        }
        const target = raw.after === "start" ? undefined : next.pages[indexOf(raw.after)].id;
        const rest = next.pages.filter((entry) => entry.id !== page.id);
        const at = target ? rest.findIndex((entry) => entry.id === target) + 1 : 0;
        next = { ...next, pages: [...rest.slice(0, at), page, ...rest.slice(at)] };
        return;
      }
      case "rename_page": {
        const index = indexOf(raw.page);
        const name = nameOf();
        if (!name) {
          throw new Error("name is needed");
        }
        next = { ...next, pages: next.pages.map((page, pageIndex) => (pageIndex === index ? { ...page, name } : page)) };
        return;
      }
      case "resize_page": {
        const index = indexOf(raw.page);
        const page = next.pages[index];
        if (!width && !height && !preset) {
          throw new Error("give a width, a height, or a preset");
        }
        let resized: ProjectPage;
        if (isChapter(page)) {
          if (!width || height || preset) {
            throw new Error("a chapter only takes a width (of one column); its height follows its content");
          }
          resized = setLaneWidth(page, width);
        } else if (preset) {
          const { width: presetWidth, height: presetHeight, dpi } = CANVAS_PRESETS[preset];
          resized = { ...page, canvas: { width: presetWidth, height: presetHeight, dpi, preset } };
        } else {
          resized = { ...page, canvas: { ...page.canvas, width: width ?? page.canvas.width, height: height ?? page.canvas.height, preset: "custom" } };
        }
        next = { ...next, pages: next.pages.map((entry, pageIndex) => (pageIndex === index ? resized : entry)) };
        return;
      }
      case "open_page":
        next = { ...next, activePageId: next.pages[indexOf(raw.page)].id };
        return;
      case "rename_project": {
        const name = nameOf();
        if (!name) {
          throw new Error("name is needed");
        }
        next = { ...next, name };
        return;
      }
      default:
        throw new Error("unknown op");
    }
  };

  rawChanges.forEach((entry, index) => {
    const raw = (entry ?? {}) as RawPageChange;
    try {
      change(raw);
    } catch (error) {
      problems.push(`Change ${index + 1} (${String(raw.op)}): ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  if (problems.length === 0 && next.pages.length === 0) {
    problems.push("a project needs at least one page");
  }
  if (problems.length > 0) {
    throw new Error(`Nothing was changed, because:\n- ${problems.join("\n- ")}`);
  }
  return { project: next, refs };
}

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const MAX_SVG_LENGTH = 1_000_000;

/** Checks an SVG drawing (only shapes, nothing that runs or loads something) and gives it a fixed size in pixels. */
export function prepareSvg(source: unknown): { text: string; width: number; height: number } {
  if (typeof source !== "string" || !source.trim()) {
    throw new Error("svg is needed (the drawing as SVG code)");
  }
  if (source.length > MAX_SVG_LENGTH) {
    throw new Error("the SVG is too big (at most 1 MB)");
  }
  const document = new DOMParser().parseFromString(source.trim(), "image/svg+xml");
  const problem = document.querySelector("parsererror");
  if (problem) {
    throw new Error(`the SVG code has a mistake: ${(problem.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 200)}`);
  }
  const root = document.documentElement;
  if (root.localName !== "svg" || root.namespaceURI !== SVG_NAMESPACE) {
    throw new Error(`the code must start with <svg xmlns="${SVG_NAMESPACE}" ...>`);
  }
  for (const element of [root, ...root.querySelectorAll("*")]) {
    if (["script", "foreignObject", "iframe"].includes(element.localName)) {
      throw new Error(`<${element.localName}> is not allowed in a drawing`);
    }
    for (const { name, localName, value } of element.attributes) {
      if (/^on/i.test(name) || (localName === "href" && !/^(#|data:image\/)/i.test(value.trim()))) {
        throw new Error(`the attribute ${name}="${value.slice(0, 40)}" is not allowed in a drawing`);
      }
    }
  }
  if (/@import|url\(\s*["']?(?!["'#]|data:)/i.test(source)) {
    throw new Error("the drawing must not load anything from outside");
  }

  const pixels = (name: string) => {
    const match = /^\s*([\d.]+)(px)?\s*$/.exec(root.getAttribute(name) ?? "");
    return match && Number(match[1]) > 0 ? Number(match[1]) : undefined;
  };
  const box = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const hasBox = box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0;
  const width = pixels("width") ?? (hasBox ? box[2] : undefined);
  const height = pixels("height") ?? (hasBox ? box[3] : undefined);
  if (!width || !height) {
    throw new Error("the SVG needs a viewBox, or a width and height in pixels");
  }
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));
  if (!hasBox) {
    root.setAttribute("viewBox", `0 0 ${width} ${height}`);
  }
  return { text: new XMLSerializer().serializeToString(root), width, height };
}
