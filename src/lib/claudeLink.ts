import { create } from "zustand";
import { v4 as uuidv4 } from "uuid";
import type {
  Bubble,
  BubbleType,
  ImageItem,
  ImageStyle,
  LayoutChange,
  Panel,
  PanelImage,
  PanelShape,
  PanelStyle,
  Project,
  ProjectPage,
  TextStyle
} from "../types";
import { getChapterGraph, hasPaths, isChapter } from "./chapter";
import { uploadLocalImage } from "./imageImport";
import { normalizePanelShape, RECT_PANEL_SHAPE } from "./panelGeometry";
import {
  describeLayoutChanges,
  findSuggestionTarget,
  getPendingSuggestions,
  getSuggestionPageIndex,
  getSuggestions,
  getManualNext,
  getSuggestionState,
  holdsArt,
  isStandIn,
  LayoutSuggestionInput,
  TextSuggestionInput
} from "./suggestions";
import { applyPageChanges, prepareSvg } from "./claudeProject";
import { isLocalSite } from "./site";
import { waitForStageRefresh } from "./stageRefresh";
import { getLayoutPreview, SavedExport, selectHasUnsavedChanges, useEditorStore } from "./store";
import { ensureFolderPermission, FolderFile, listWorkspaceFolder, writeNewAsset } from "./workspaceFolder";

/**
 * The live link to the Claude MCP server (`mcp/openkoma-mcp.mjs`), which Claude Code starts on this computer.
 * The app connects to it, answers its requests (list pages, read a page, take a page picture), and reconnects
 * by itself when the server stops or starts later. Nothing leaves this computer.
 */

/** The MCP server's port. `VITE_CLAUDE_LINK_PORT` changes it (must match `OPENKOMA_MCP_PORT` of the server). */
export const CLAUDE_LINK_PORT = Number(import.meta.env.VITE_CLAUDE_LINK_PORT) || 5199;
const CLAUDE_LINK_URL = `ws://127.0.0.1:${CLAUDE_LINK_PORT}`;
/** Retry quickly at first, then slower (each failed try logs one line in the browser console). */
const RETRY_DELAY_MIN_MS = 3000;
const RETRY_DELAY_MAX_MS = 15000;
let retryDelay = RETRY_DELAY_MIN_MS;

function retryLater() {
  window.setTimeout(connect, retryDelay);
  retryDelay = Math.min(RETRY_DELAY_MAX_MS, retryDelay * 1.5);
}

/** "elsewhere": another OpenKoma tab took the link; this tab takes it back when it gets focus. */
type ClaudeLinkStatus = "connected" | "disconnected" | "elsewhere";

export const useClaudeLinkStore = create<{ status: ClaudeLinkStatus }>(() => ({ status: "disconnected" }));

/**
 * Makes a PNG of a page (as a data URL), switching to it for a moment if needed. Set by the canvas.
 * A long chapter comes in page-sized parts: `part` picks one (from 1), and the answer says how many there are.
 */
export type PagePictureProvider = (
  pageId: string,
  maxSide: number,
  part?: number
) => Promise<{ dataUrl: string; part: number; parts: number }>;

let pagePictureProvider: PagePictureProvider | null = null;

export function setPagePictureProvider(provider: PagePictureProvider | null) {
  pagePictureProvider = provider;
}

/** Exports the open page or all pages, like the Export menu. Set by the app. Returns the files, or none when it failed. */
export type ExportProvider = (format: "png" | "pdf" | "html", scope: "current" | "all") => Promise<SavedExport[]>;

let exportProvider: ExportProvider | null = null;

export function setExportProvider(provider: ExportProvider | null) {
  exportProvider = provider;
}

type LinkRequest = { id: number; method: string; params?: Record<string, unknown> };

let started = false;
let lastRequest: Promise<unknown> = Promise.resolve();

/** Starts connecting to the Claude MCP server. Safe to call more than once. Does nothing on the website (it only works locally). */
export function startClaudeLink() {
  if (started || typeof WebSocket === "undefined" || !isLocalSite()) {
    return;
  }
  started = true;
  connect();
}

function connect() {
  let replaced = false;
  let socket: WebSocket;
  try {
    socket = new WebSocket(CLAUDE_LINK_URL);
  } catch {
    retryLater();
    return;
  }

  socket.addEventListener("open", () => {
    retryDelay = RETRY_DELAY_MIN_MS;
    socket.send(JSON.stringify({ type: "hello", app: "openkoma" }));
    useClaudeLinkStore.setState({ status: "connected" });
  });

  socket.addEventListener("message", (event) => {
    let request: LinkRequest;
    try {
      request = JSON.parse(String(event.data)) as LinkRequest;
    } catch {
      return;
    }
    if ((request as { type?: string }).type === "replaced") {
      replaced = true;
      return;
    }
    if (typeof request.id !== "number" || typeof request.method !== "string") {
      return;
    }
    // One after the other: pictures and exports open other pages for a moment, which must not mix with changes.
    const answer = lastRequest.then(() => handleRequest(request));
    lastRequest = answer.catch(() => undefined);
    void answer.then(
      (result) => socket.send(JSON.stringify({ id: request.id, result })),
      (error: unknown) =>
        socket.send(JSON.stringify({ id: request.id, error: error instanceof Error ? error.message : String(error) }))
    );
  });

  socket.addEventListener("close", () => {
    if (replaced) {
      // Another tab is linked now. Retrying at once would take the link back and forth between the tabs,
      // so wait until the user works in this tab again.
      useClaudeLinkStore.setState({ status: "elsewhere" });
      window.addEventListener("focus", () => connect(), { once: true });
      return;
    }
    useClaudeLinkStore.setState({ status: "disconnected" });
    retryLater();
  });
}

async function handleRequest(request: LinkRequest): Promise<unknown> {
  const project = useEditorStore.getState().project;
  switch (request.method) {
    case "list_pages":
      return describeProject(project);
    case "read_page":
      return describePage(project, findPage(project, request.params?.page));
    case "page_picture": {
      if (!pagePictureProvider) {
        throw new Error("The OpenKoma canvas is not ready yet");
      }
      const page = findPage(project, request.params?.page);
      const maxSide = Number(request.params?.maxSide) || 1600;
      const part = Number(request.params?.part) || 1;
      const picture = await pagePictureProvider(page.id, Math.max(200, Math.min(maxSide, 4000)), part);
      return { page: pageLabel(project, page), ...picture };
    }
    case "suggest_text":
      return suggestText(project, request.params);
    case "suggest_layout":
      return suggestLayoutWithImages(request.params);
    case "list_folder_images":
      return listFolderImages(request.params);
    case "folder_image_picture":
      return folderImagePicture(request.params);
    case "edit_pages":
      return editPages(project, request.params);
    case "undo_redo":
      return undoRedo(request.params);
    case "save_project":
      return saveProject();
    case "export_project":
      return exportProject(project, request.params);
    case "add_temp_drawing":
      return addTempDrawing(request.params);
    case "list_suggestions":
      return listSuggestions(project);
    default:
      throw new Error(`Unknown request: ${request.method}`);
  }
}

/** Finds a page by its number (1-based), id, or name. Without one, the page that is open. */
function findPage(project: Project, ref: unknown): ProjectPage {
  if (ref === undefined || ref === null || ref === "") {
    const active = project.pages.find((page) => page.id === project.activePageId);
    if (active) {
      return active;
    }
  }
  const text = String(ref ?? "").trim();
  const number = Number(text);
  if (Number.isInteger(number) && number >= 1 && number <= project.pages.length) {
    return project.pages[number - 1];
  }
  const found =
    project.pages.find((page) => page.id === text) ??
    project.pages.find((page) => page.name.trim().toLowerCase() === text.toLowerCase());
  if (!found) {
    throw new Error(`No page "${text}". The project has ${project.pages.length} page(s): use a number from 1 to ${project.pages.length}, or a page name.`);
  }
  return found;
}

function pageLabel(project: Project, page: ProjectPage) {
  return { number: project.pages.indexOf(page) + 1, name: page.name };
}

const round = (value: number) => Math.round(value);
const round2 = (value: number) => Math.round(value * 100) / 100;

function describeProject(project: Project) {
  return {
    project: project.name,
    auto: useEditorStore.getState().claudeAuto
      ? "on: your changes happen right away, and you may also change final art"
      : "off: your changes wait in OpenKoma until the user accepts them",
    folder: useEditorStore.getState().workspaceFolder?.name ?? "none open",
    unsavedChanges: selectHasUnsavedChanges(useEditorStore.getState()),
    openPage: pageLabel(project, project.pages.find((page) => page.id === project.activePageId) ?? project.pages[0]),
    pages: project.pages.map((page, index) => ({
      number: index + 1,
      name: page.name,
      size: `${page.canvas.width}x${page.canvas.height}`,
      ...(isChapter(page) ? { chapter: true } : {}),
      panels: page.panels.length,
      textBoxes: page.bubbles.length,
      images: page.images.length + page.panels.reduce((sum, panel) => sum + panel.images.length, 0),
      firstText: page.bubbles.find((bubble) => bubble.text.trim())?.text.trim().slice(0, 80)
    }))
  };
}

/** Image details without the picture data itself (which can be megabytes). */
function describeImage(image: ImageItem, index: number) {
  return {
    image: index + 1,
    name: image.name,
    ...(image.image.placeholder ? { missingAsset: image.image.placeholder } : {}),
    ...(image.temporary ? { temporary: true } : {}),
    ...(image.fill ? { fillsPanel: true } : {}),
    ...(image.image.naturalWidth && !image.image.placeholder ? { pictureSize: `${image.image.naturalWidth}x${image.image.naturalHeight}` } : {}),
    ...(image.image.crop
      ? {
          crop: {
            x: round(image.image.crop.x),
            y: round(image.image.crop.y),
            width: round(image.image.crop.width),
            height: round(image.image.crop.height)
          }
        }
      : {}),
    x: round(image.x),
    y: round(image.y),
    width: round(image.width),
    height: round(image.height),
    ...(image.rotation ? { rotation: round(image.rotation) } : {}),
    ...(image.flipX ? { flipX: true } : {}),
    ...(image.flipY ? { flipY: true } : {}),
    ...(image.opacity < 1 ? { opacity: image.opacity } : {})
  };
}

/** A chapter's paths for Claude: each panel's column and where it leads, with the choice texts at splits. */
function describePaths(page: ProjectPage) {
  const graph = getChapterGraph(page);
  return {
    note: "The chapter splits into paths that run side by side in columns (column 1 is the main path). Each panel leads to the panels listed in leadsTo; several mean the reader chooses, by the choice texts. An empty list ends the path.",
    panels: graph.panels.map((panel) => ({
      panel: panel.number,
      column: panel.lane + 1,
      leadsTo: (graph.next.get(panel.id) ?? []).map((id) => graph.byId.get(id)!.number),
      ...(page.flow?.choices[panel.id]?.trim() ? { choiceText: page.flow.choices[panel.id].trim() } : {})
    }))
  };
}

function describePanel(panel: Panel, index: number) {
  const skewed = (Object.keys(RECT_PANEL_SHAPE) as (keyof typeof RECT_PANEL_SHAPE)[]).some(
    (key) => Math.abs(panel.shape[key] - RECT_PANEL_SHAPE[key]) > 0.001
  );
  return {
    panel: index + 1,
    x: round(panel.x),
    y: round(panel.y),
    width: round(panel.width),
    height: round(panel.height),
    ...(panel.rotation ? { rotation: round(panel.rotation) } : {}),
    ...(skewed
      ? {
          skew: {
            top_left: round2(panel.shape.topLeft),
            top_right: round2(panel.shape.topRight),
            bottom_right: round2(panel.shape.bottomRight),
            bottom_left: round2(panel.shape.bottomLeft)
          }
        }
      : {}),
    border: `${panel.borderWidth}px ${panel.borderColor}`,
    ...(panel.borderRadius ? { cornerRadius: panel.borderRadius } : {}),
    gap: panel.gap,
    images: panel.images.map(describeImage)
  };
}

/** The panel whose box holds the text box's center, if any (rotation and skew are ignored). */
function panelOfBubble(page: ProjectPage, bubble: Bubble): number | undefined {
  const cx = bubble.x + bubble.width / 2;
  const cy = bubble.y + bubble.height / 2;
  for (let index = page.panels.length - 1; index >= 0; index -= 1) {
    const panel = page.panels[index];
    if (cx >= panel.x && cx <= panel.x + panel.width && cy >= panel.y && cy <= panel.y + panel.height) {
      return index + 1;
    }
  }
  return undefined;
}

function describePage(project: Project, page: ProjectPage) {
  return {
    ...pageLabel(project, page),
    size: { width: page.canvas.width, height: page.canvas.height },
    ...(isChapter(page)
      ? {
          chapter:
            "This page is a webtoon chapter: one long strip of panels stacked downward. Its height follows its content. page_picture shows it in parts."
        }
      : {}),
    note: "Positions are in page pixels from the top-left corner; images inside a panel use the panel's own coordinates. Lists go bottom to top (later items are drawn on top). Panels, text boxes, and images are numbered from 1 in list order.",
    panels: page.panels.map(describePanel),
    ...(hasPaths(page) ? { paths: describePaths(page) } : {}),
    textBoxes: page.bubbles.map((bubble, index) => {
      const panel = panelOfBubble(page, bubble);
      const pending = getPendingSuggestions(project).some((suggestion) => suggestion.kind === "text" && suggestion.bubbleId === bubble.id);
      return {
        textBox: index + 1,
        text: bubble.text,
        ...(panel ? { inPanel: panel } : {}),
        shape: bubble.type,
        ...(bubble.direction === "vertical" ? { direction: "vertical" } : {}),
        ...(bubble.tail ? { tailTo: { x: round(bubble.x + bubble.tail.x), y: round(bubble.y + bubble.tail.y), width: round(bubble.tail.width) } } : {}),
        x: round(bubble.x),
        y: round(bubble.y),
        width: round(bubble.width),
        height: round(bubble.height),
        fontSize: bubble.fontSize,
        font: bubble.fontFamily,
        textColor: bubble.textColor,
        background: bubble.background,
        border: `${bubble.borderWidth}px ${bubble.borderColor}`,
        ...(pending ? { pendingSuggestion: true } : {})
      };
    }),
    pageImages: page.images.map(describeImage)
  };
}

type SuggestTextParams = {
  label?: unknown;
  suggestions?: unknown;
};

/** Adds Claude's text suggestions. Each one names a page and a text box number, as read_page shows them. */
function suggestText(project: Project, params: Record<string, unknown> | undefined) {
  const { label, suggestions } = (params ?? {}) as SuggestTextParams;
  if (!Array.isArray(suggestions) || suggestions.length === 0) {
    throw new Error("No suggestions were given.");
  }
  const inputs: TextSuggestionInput[] = [];
  const problems: string[] = [];
  suggestions.forEach((raw, index) => {
    const item = (raw ?? {}) as { page?: unknown; text_box?: unknown; options?: unknown; reason?: unknown };
    try {
      const page = findPage(project, item.page);
      const number = Number(item.text_box);
      const bubble = Number.isInteger(number) ? page.bubbles[number - 1] : undefined;
      if (!bubble) {
        throw new Error(`page ${project.pages.indexOf(page) + 1} has no text box ${String(item.text_box)} (it has ${page.bubbles.length})`);
      }
      const options = Array.isArray(item.options) ? item.options.filter((option): option is string => typeof option === "string") : [];
      if (!options.some((option) => option.trim())) {
        throw new Error("no new text was given");
      }
      inputs.push({
        pageId: page.id,
        bubbleId: bubble.id,
        options,
        reason: typeof item.reason === "string" ? item.reason : "",
        label: typeof label === "string" ? label : undefined
      });
    } catch (error) {
      problems.push(`Suggestion ${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  if (useEditorStore.getState().claudeAuto) {
    // All or nothing, like a layout: the user does not see the list of what went wrong.
    if (problems.length > 0) {
      throw new Error(`Nothing was changed, because:\n- ${problems.join("\n- ")}`);
    }
    const changed = useEditorStore.getState().applyClaudeTexts(inputs);
    return { changed, note: "Auto is on: the first option of each text is in the project now (one undo step)." };
  }
  const added = inputs.length > 0 ? useEditorStore.getState().addTextSuggestions(inputs) : [];
  if (added.length > 0) {
    useEditorStore.getState().setSidebarMode("claude");
  }
  return {
    added: added.length,
    ...(problems.length > 0 ? { problems } : {}),
    note: added.length > 0 ? "The suggestions are in the Claude list in OpenKoma. The user accepts or rejects them there." : undefined
  };
}

/* ---------- Auto mode: pages, undo, saving, and exports ---------- */

function requireAuto() {
  if (!useEditorStore.getState().claudeAuto) {
    throw new Error("This only works with Auto on. Ask the user to turn on Auto in OpenKoma's Claude tab.");
  }
}

/** The open folder, when the browser may write to it without asking (asking needs a click from the user). */
async function getWritableFolder(): Promise<FileSystemDirectoryHandle> {
  const { workspaceFolder, projectJsonFileHandle, projectDirectoryHandle } = useEditorStore.getState();
  if (!workspaceFolder?.handle) {
    throw new Error("No project folder is open that OpenKoma can write to. Ask the user to open one with Open Folder in the Folder tab.");
  }
  for (const handle of [workspaceFolder.handle, projectJsonFileHandle, projectDirectoryHandle]) {
    if (handle && !(await ensureFolderPermission(handle, false))) {
      throw new Error(`The browser does not let OpenKoma write to "${handle.name}" yet. Ask the user to press Save Project once and allow it.`);
    }
  }
  return workspaceFolder.handle;
}

function editPages(project: Project, params: Record<string, unknown> | undefined) {
  requireAuto();
  const result = applyPageChanges(project, params?.changes, (ref) => findPage(project, ref));
  const label = typeof params?.label === "string" ? params.label : "changed the pages";
  if (!useEditorStore.getState().applyClaudePages(result.project, label)) {
    throw new Error("Nothing changed: the project already looks like this.");
  }
  return { ...describeProject(useEditorStore.getState().project), note: "Done, as one undo step. These are the pages now." };
}

/** The most steps one call may undo or redo. */
const MAX_UNDO_STEPS = 50;

function undoRedo(params: Record<string, unknown> | undefined) {
  requireAuto();
  const redo = params?.action === "redo";
  const steps = Math.max(1, Math.min(MAX_UNDO_STEPS, Math.floor(num(params?.steps) ?? 1)));
  const done: string[] = [];
  for (let step = 0; step < steps; step += 1) {
    const state = useEditorStore.getState();
    const entry = redo ? state.historyFuture[0] : state.historyPast[state.historyPast.length - 1];
    if (!entry) {
      break;
    }
    if (redo) {
      state.redo();
    } else {
      state.undo();
    }
    done.push(entry.message);
  }
  if (done.length === 0) {
    throw new Error(`There is nothing to ${redo ? "redo" : "undo"}.`);
  }
  const { historyPast, historyFuture } = useEditorStore.getState();
  return {
    [redo ? "redone" : "undone"]: done,
    nextUndo: historyPast[historyPast.length - 1]?.message ?? "nothing",
    nextRedo: historyFuture[0]?.message ?? "nothing"
  };
}

async function saveProject() {
  requireAuto();
  await getWritableFolder();
  if (useEditorStore.getState().busy.savingProject) {
    throw new Error("OpenKoma is saving right now. Try again in a moment.");
  }
  const saved = await useEditorStore.getState().saveProject();
  const state = useEditorStore.getState();
  if (!saved) {
    throw new Error(`The project was not saved: ${state.notice}`);
  }
  return { saved: state.projectFileName ?? state.project.name, folder: state.workspaceFolder?.name };
}

async function exportProject(project: Project, params: Record<string, unknown> | undefined) {
  requireAuto();
  await getWritableFolder();
  const formats = (Array.isArray(params?.formats) ? params.formats : []).filter(
    (format): format is "png" | "pdf" | "html" | "json" => format === "png" || format === "pdf" || format === "html" || format === "json"
  );
  if (formats.length === 0) {
    throw new Error("formats is needed: png, pdf, html, or json.");
  }
  const page = params?.page === undefined ? undefined : findPage(project, params.page);
  const openPageId = project.activePageId;
  const files: SavedExport[] = [];
  const problems: string[] = [];
  try {
    if (page) {
      useEditorStore.getState().setActivePage(page.id);
    }
    await waitForStageRefresh();
    for (const format of new Set(formats)) {
      const json = format === "json" ? await useEditorStore.getState().exportProjectJson() : undefined;
      const made = format === "json" ? (json ? [json] : []) : ((await exportProvider?.(format, page ? "current" : "all")) ?? []);
      if (made.length === 0) {
        problems.push(`${format}: ${useEditorStore.getState().notice ?? "it did not work"}`);
      }
      files.push(...made);
    }
  } finally {
    useEditorStore.getState().setActivePage(openPageId);
  }
  if (files.length === 0) {
    throw new Error(`Nothing was exported, because:\n- ${problems.join("\n- ")}`);
  }
  return {
    files: files.map((file) => `${file.where}/${file.name}${file.replaced ? " (updated)" : ""}`),
    ...(problems.length > 0 ? { problems } : {})
  };
}

/** Saves Claude's SVG drawing as a stand-in ("Temp - name.svg") into the folder, so add_image can place it. */
async function addTempDrawing(params: Record<string, unknown> | undefined) {
  requireAuto();
  const folder = await getWritableFolder();
  const name = String(params?.name ?? "")
    .replace(/\.svg$/i, "")
    .replace(/^\s*temp\s*-\s*/i, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/, "")
    .trim()
    .slice(0, 100);
  if (!name) {
    throw new Error("name is needed (what the drawing shows).");
  }
  const drawing = prepareSvg(params?.svg);
  const path = await writeNewAsset(
    folder,
    typeof params?.folder === "string" ? params.folder : "assets",
    `Temp - ${name}`,
    ".svg",
    new Blob([drawing.text], { type: "image/svg+xml" })
  );
  useEditorStore.setState((state) => ({ folderRevision: state.folderRevision + 1 }));
  return {
    file: path,
    width: drawing.width,
    height: drawing.height,
    note: "Look at it with folder_image_picture, then place it with add_image or replace_image and temporary: true."
  };
}

/** All suggestions with what the user decided, so Claude can learn what the user likes. */
function listSuggestions(project: Project) {
  return getSuggestions(project).map((suggestion) => {
    const state = getSuggestionState(project, suggestion);
    const common = {
      status: suggestion.status,
      kind: suggestion.kind,
      ...(suggestion.label ? { label: suggestion.label } : {}),
      ...(suggestion.status === "pending" && state !== "ok" ? { state } : {}),
      reason: suggestion.reason
    };
    if (suggestion.kind === "layout") {
      const pageIndex = getSuggestionPageIndex(project, suggestion);
      return {
        ...common,
        ...(suggestion.newPage
          ? { newPage: suggestion.newPage.name, afterPage: pageIndex >= 0 ? pageIndex + 1 : undefined }
          : pageIndex >= 0
            ? { page: pageIndex + 1 }
            : {}),
        changes: describeLayoutChanges(project, suggestion)
      };
    }
    const target = findSuggestionTarget(project, suggestion);
    return {
      ...common,
      ...(target ? { page: target.pageIndex + 1, textBox: target.bubbleIndex + 1 } : {}),
      oldText: suggestion.oldText,
      options: suggestion.options,
      ...(suggestion.status === "accepted" ? { chosenOption: (suggestion.chosen ?? 0) + 1 } : {}),
      ...(target && suggestion.status !== "pending" ? { textNow: target.bubble.text } : {})
    };
  });
}

/* ---------- Images of the open project folder ---------- */

const MAX_LISTED_IMAGES = 300;

/** The images of the open project folder, the same ones as in the Folder tab. */
async function getFolderImages(): Promise<{ folder: string; images: FolderFile[] }> {
  const folder = useEditorStore.getState().workspaceFolder;
  if (!folder) {
    throw new Error("No project folder is open in OpenKoma. Ask the user to open one with Open Folder in the Folder tab.");
  }
  try {
    return { folder: folder.name, images: (await listWorkspaceFolder(folder)).assets };
  } catch (error) {
    throw new Error(
      `OpenKoma could not read the folder "${folder.name}" (${error instanceof Error ? error.message : String(error)}). Ask the user to open it again.`
    );
  }
}

async function listFolderImages(params: Record<string, unknown> | undefined) {
  const { folder, images } = await getFolderImages();
  const search = typeof params?.search === "string" ? params.search.trim().toLowerCase() : "";
  const found = search ? images.filter((file) => file.path.toLowerCase().includes(search)) : images;
  return {
    folder,
    found: found.length,
    images: found.slice(0, MAX_LISTED_IMAGES).map((file) => file.path),
    ...(found.length > MAX_LISTED_IMAGES ? { note: `Only the first ${MAX_LISTED_IMAGES} are listed. Use search to narrow it down.` } : {})
  };
}

/** Finds a folder image by its path, or by its file name when only one image has that name. */
function findFolderImage(images: FolderFile[], ref: unknown): FolderFile {
  const text = String(ref ?? "").trim().replace(/^\.?\//, "");
  const lower = text.toLowerCase();
  const exact = images.find((file) => file.path === text);
  if (exact) {
    return exact;
  }
  const matches = [
    images.filter((file) => file.path.toLowerCase() === lower),
    images.filter((file) => file.name.toLowerCase() === lower)
  ].find((list) => list.length > 0);
  if (!matches) {
    throw new Error(`no image "${text}" in the project folder (see list_folder_images)`);
  }
  if (matches.length > 1) {
    throw new Error(`several images are named "${text}"; give the path: ${matches.slice(0, 5).map((file) => file.path).join(", ")}`);
  }
  return matches[0];
}

async function loadPicture(file: File) {
  try {
    return await uploadLocalImage(file);
  } catch {
    throw new Error(`"${file.name}" could not be read as a picture (the file may be damaged)`);
  }
}

/** Shows one folder image to Claude, scaled down to `maxSide`. */
async function folderImagePicture(params: Record<string, unknown> | undefined) {
  const { images } = await getFolderImages();
  const file = findFolderImage(images, params?.file);
  const maxSide = Math.max(100, Math.min(Number(params?.maxSide) || 1000, 2000));
  const loaded = await loadPicture(await file.getFile());
  try {
    const picture = new Image();
    picture.src = loaded.url;
    await picture.decode();
    const width = loaded.naturalWidth || maxSide;
    const height = loaded.naturalHeight || maxSide;
    const scale = Math.min(1, maxSide / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext("2d")?.drawImage(picture, 0, 0, canvas.width, canvas.height);
    return { file: file.path, width: loaded.naturalWidth, height: loaded.naturalHeight, dataUrl: canvas.toDataURL("image/png") };
  } finally {
    URL.revokeObjectURL(loaded.url);
  }
}

/** A picture loaded for a suggestion, or why it could not be loaded. */
type LoadedPicture = { name: string; image: PanelImage } | { problem: string };

/** Loads the folder images a layout suggestion uses, then makes the suggestion. */
async function suggestLayoutWithImages(params: Record<string, unknown> | undefined) {
  const files = new Set<string>();
  for (const change of Array.isArray(params?.changes) ? (params.changes as (RawLayoutChange | null)[]) : []) {
    if ((change?.op === "add_image" || change?.op === "replace_image") && typeof change.file === "string") {
      files.add(change.file);
    }
  }
  const pictures = new Map<string, LoadedPicture>();
  if (files.size > 0) {
    const { images } = await getFolderImages();
    for (const ref of files) {
      try {
        const file = await findFolderImage(images, ref).getFile();
        const { url, ...details } = await loadPicture(file);
        pictures.set(ref, { name: file.name, image: { original: url, ...details } });
      } catch (error) {
        pictures.set(ref, { problem: error instanceof Error ? error.message : String(error) });
      }
    }
  }
  try {
    // Read the project now: the user may have changed it while the pictures loaded.
    return suggestLayout(useEditorStore.getState().project, params, pictures);
  } catch (error) {
    for (const picture of pictures.values()) {
      if ("image" in picture) {
        URL.revokeObjectURL(picture.image.original);
      }
    }
    throw error;
  }
}

type RawLayoutChange = {
  op?: unknown;
  ref?: unknown;
  panel?: unknown;
  text_box?: unknown;
  image?: unknown;
  x?: unknown;
  y?: unknown;
  width?: unknown;
  height?: unknown;
  rotation?: unknown;
  text?: unknown;
  shape?: unknown;
  tail_to?: unknown;
  name?: unknown;
  file?: unknown;
  font_size?: unknown;
  temporary?: unknown;
  chapter?: unknown;
  to?: unknown;
  to_panel?: unknown;
  order?: unknown;
  rows?: unknown;
  cols?: unknown;
  skew?: unknown;
  border_width?: unknown;
  border_color?: unknown;
  corner_radius?: unknown;
  gap?: unknown;
  font?: unknown;
  text_color?: unknown;
  background?: unknown;
  direction?: unknown;
  flip_x?: unknown;
  flip_y?: unknown;
  opacity?: unknown;
  crop?: unknown;
  fill?: unknown;
};

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

const TRANSPARENT = "rgba(255,255,255,0)";
/** The most cells one split may make. */
const MAX_SPLIT_CELLS = 100;

/** A color like "#1a2b3c", or undefined when none was given. Throws when it is not a color. */
function colorOf(value: unknown, field: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const match = typeof value === "string" ? /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim()) : null;
  if (!match) {
    throw new Error(`${field} must be a color like "#1a2b3c"`);
  }
  const hex = match[1].length === 3 ? [...match[1]].map((digit) => digit + digit).join("") : match[1];
  return `#${hex.toLowerCase()}`;
}

/** Leaves out the fields that were not given. */
function given<T extends object>(fields: T): Partial<T> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>;
}

const atLeastZero = (value: unknown) => (num(value) === undefined ? undefined : Math.max(0, num(value)!));

function panelStyleOf(raw: RawLayoutChange, panel: { shape: PanelShape; width: number }): Partial<PanelStyle> {
  const skew = raw.skew && typeof raw.skew === "object" ? (raw.skew as Record<string, unknown>) : undefined;
  return given({
    shape: skew
      ? normalizePanelShape(
          {
            topLeft: num(skew.top_left) ?? panel.shape.topLeft,
            topRight: num(skew.top_right) ?? panel.shape.topRight,
            bottomRight: num(skew.bottom_right) ?? panel.shape.bottomRight,
            bottomLeft: num(skew.bottom_left) ?? panel.shape.bottomLeft
          },
          num(raw.width) ?? panel.width
        )
      : undefined,
    borderWidth: atLeastZero(raw.border_width),
    borderColor: colorOf(raw.border_color, "border_color"),
    borderRadius: atLeastZero(raw.corner_radius),
    gap: atLeastZero(raw.gap)
  }) as Partial<PanelStyle>;
}

/** The looks of a text box, without its size, shape, and tail (adding and changing treat those differently). */
function textStyleOf(raw: RawLayoutChange): Partial<TextStyle> {
  return given({
    direction: raw.direction === "vertical" || raw.direction === "horizontal" ? raw.direction : undefined,
    fontFamily: typeof raw.font === "string" && raw.font.trim() ? raw.font.trim() : undefined,
    textColor: colorOf(raw.text_color, "text_color"),
    background: raw.background === "transparent" ? TRANSPARENT : colorOf(raw.background, "background"),
    borderColor: colorOf(raw.border_color, "border_color"),
    borderWidth: atLeastZero(raw.border_width)
  }) as Partial<TextStyle>;
}

function imageStyleOf(raw: RawLayoutChange, inPanel: boolean): Partial<ImageStyle> {
  const crop = raw.crop && typeof raw.crop === "object" ? (raw.crop as Record<string, unknown>) : raw.crop;
  let cropBox: ImageStyle["crop"] | undefined;
  if (crop === null) {
    cropBox = null;
  } else if (crop !== undefined) {
    const { x, y, width, height } = crop as Record<string, unknown>;
    if (num(x) === undefined || num(y) === undefined || num(width) === undefined || num(height) === undefined) {
      throw new Error("crop needs x, y, width, and height (in pixels of the picture), or null for the whole picture");
    }
    cropBox = { x: num(x)!, y: num(y)!, width: num(width)!, height: num(height)!, scale: 1 };
  }
  if (raw.fill === true && !inPanel) {
    throw new Error("only images in a panel can fill it");
  }
  const opacity = num(raw.opacity);
  return given({
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : undefined,
    flipX: typeof raw.flip_x === "boolean" ? raw.flip_x : undefined,
    flipY: typeof raw.flip_y === "boolean" ? raw.flip_y : undefined,
    opacity: opacity === undefined ? undefined : Math.max(0, Math.min(1, opacity)),
    temporary: typeof raw.temporary === "boolean" ? raw.temporary : undefined,
    fill: raw.fill === true ? (true as const) : undefined,
    crop: cropBox
  }) as Partial<ImageStyle>;
}

/**
 * Turns Claude's layout request into one layout suggestion, or applies it right away in Auto mode. Items are named by number, as read_page shows them;
 * new panels can get a `ref` name that later changes use as their `panel`. Any problem refuses the whole suggestion,
 * because its changes depend on each other.
 */
function suggestLayout(project: Project, params: Record<string, unknown> | undefined, pictures: Map<string, LoadedPicture>) {
  const { label, reason, page: pageRef, new_page: newPageRaw, changes: rawChanges } = (params ?? {}) as {
    label?: unknown;
    reason?: unknown;
    page?: unknown;
    new_page?: unknown;
    changes?: unknown;
  };
  if (!Array.isArray(rawChanges) || rawChanges.length === 0) {
    throw new Error("No changes were given.");
  }
  const newPageInput = newPageRaw && typeof newPageRaw === "object" ? (newPageRaw as { after_page?: unknown; name?: unknown; chapter?: unknown }) : undefined;
  const basePage: ProjectPage | undefined = newPageInput ? undefined : findPage(project, pageRef);
  const afterPage = newPageInput ? findPage(project, newPageInput.after_page) : undefined;
  const auto = useEditorStore.getState().claudeAuto;
  /** Set on changes to final art, which only Auto mode allows. */
  const forced = auto ? { force: true } : {};
  const askForAuto = "the user can allow this by turning on Auto in OpenKoma's Claude tab";
  const problems: string[] = [];
  const refs = new Map<string, string>();
  const changes: LayoutChange[] = [];
  const newPageIsChapter = newPageInput?.chapter === true;
  let onChapter = basePage ? isChapter(basePage) : newPageIsChapter;

  const panelIdOf = (value: unknown, where: string): string | undefined => {
    if (typeof value === "string" && refs.has(value)) {
      return refs.get(value);
    }
    const number = Number(value);
    const panel = basePage && Number.isInteger(number) ? basePage.panels[number - 1] : undefined;
    if (!panel) {
      problems.push(`${where}: no panel ${String(value)}${basePage ? ` (the page has ${basePage.panels.length})` : ""}`);
    }
    return panel?.id;
  };
  const boxOf = (raw: RawLayoutChange, where: string) => {
    const box = { x: num(raw.x), y: num(raw.y), width: num(raw.width), height: num(raw.height) };
    if (box.x === undefined || box.y === undefined || box.width === undefined || box.height === undefined) {
      problems.push(`${where}: x, y, width, and height are needed`);
      return undefined;
    }
    return box as { x: number; y: number; width: number; height: number };
  };
  const pictureOf = (raw: RawLayoutChange, where: string) => {
    const picture = typeof raw.file === "string" ? pictures.get(raw.file) : undefined;
    if (!picture || "problem" in picture) {
      problems.push(`${where}: ${picture ? picture.problem : "a file is needed (a path from list_folder_images)"}`);
      return undefined;
    }
    return picture;
  };
  const patchOf = (raw: RawLayoutChange) => {
    const patch: Record<string, number> = {};
    for (const key of ["x", "y", "width", "height", "rotation"] as const) {
      const value = num(raw[key]);
      if (value !== undefined) {
        patch[key] = value;
      }
    }
    return patch;
  };

  const readChange = (raw: RawLayoutChange, index: number, where: string) => {
    switch (raw.op) {
      case "add_panel": {
        const box = boxOf(raw, where);
        if (!box) {
          return;
        }
        const style = panelStyleOf(raw, { shape: RECT_PANEL_SHAPE, width: box.width });
        const panelId = uuidv4();
        if (typeof raw.ref === "string" && raw.ref) {
          refs.set(raw.ref, panelId);
        }
        changes.push({ op: "add_panel", panelId, ...box, ...(num(raw.rotation) !== undefined ? { rotation: num(raw.rotation) } : {}), style });
        return;
      }
      case "update_panel":
      case "split_panel":
      case "duplicate_panel":
      case "remove_panel": {
        if (raw.op === "update_panel" && raw.panel === "all") {
          const { panel: _all, ...rest } = raw;
          if (Object.keys(patchOf(raw)).length > 0 || !basePage?.panels.length) {
            problems.push(`${where}: "all" only works on a page with panels, and only for skew, border, corner_radius, and gap`);
            return;
          }
          basePage.panels.forEach((_, panelIndex) => readChange({ ...rest, panel: panelIndex + 1 }, index, where));
          return;
        }
        const panelId = panelIdOf(raw.panel, where);
        const panel = basePage?.panels.find((entry) => entry.id === panelId);
        if (!panel) {
          if (panelId) {
            problems.push(`${where}: only panels that exist already can be changed or removed`);
          }
          return;
        }
        const before = { x: panel.x, y: panel.y, width: panel.width, height: panel.height, rotation: panel.rotation };
        if (raw.op === "duplicate_panel") {
          const newPanelId = uuidv4();
          if (typeof raw.ref === "string" && raw.ref) {
            refs.set(raw.ref, newPanelId);
          }
          changes.push({ op: "duplicate_panel", panelId: panel.id, newPanelId, ...given({ x: num(raw.x), y: num(raw.y) }) });
        } else if (raw.op === "remove_panel" || raw.op === "split_panel") {
          if (!auto && holdsArt(panel)) {
            problems.push(
              `${where}: panel ${String(raw.panel)} has the user's art in it, so it cannot be ${raw.op === "split_panel" ? "split" : "removed"} (${askForAuto})`
            );
            return;
          }
          if (raw.op === "remove_panel") {
            changes.push({ op: "remove_panel", panelId: panel.id, before, ...forced });
            return;
          }
          const rows = Math.floor(num(raw.rows) ?? 1);
          const cols = Math.floor(num(raw.cols) ?? 1);
          if (rows < 1 || cols < 1 || rows * cols < 2 || rows * cols > MAX_SPLIT_CELLS) {
            problems.push(`${where}: rows and cols must make 2 to ${MAX_SPLIT_CELLS} panels`);
            return;
          }
          const newPanelIds = Array.from({ length: rows * cols }, () => uuidv4());
          if (typeof raw.ref === "string" && raw.ref) {
            newPanelIds.forEach((id, cell) => refs.set(`${String(raw.ref)}${cell + 1}`, id));
          }
          changes.push({ op: "split_panel", panelId: panel.id, rows, cols, newPanelIds, before, ...forced });
        } else {
          const patch = { ...patchOf(raw), ...panelStyleOf(raw, panel) };
          if (Object.keys(patch).length === 0) {
            problems.push(`${where}: nothing to change (give a position, size, rotation, skew, border, corner_radius, or gap)`);
            return;
          }
          changes.push({ op: "update_panel", panelId: panel.id, patch, before });
        }
        return;
      }
      case "add_text": {
        const box = boxOf(raw, where);
        if (!box) {
          return;
        }
        if (typeof raw.text !== "string") {
          problems.push(`${where}: text is needed`);
          return;
        }
        const shape: BubbleType = raw.shape === "rect" || raw.shape === "circle" ? raw.shape : "rounded";
        const tail = raw.tail_to && typeof raw.tail_to === "object" ? (raw.tail_to as { x?: unknown; y?: unknown; width?: unknown }) : undefined;
        const tailX = num(tail?.x);
        const tailY = num(tail?.y);
        changes.push({
          op: "add_text",
          bubbleId: uuidv4(),
          text: raw.text,
          shape,
          ...(num(raw.font_size) !== undefined ? { fontSize: Math.max(8, num(raw.font_size)!) } : {}),
          ...box,
          ...(tailX !== undefined && tailY !== undefined ? { tail: { x: tailX - box.x, y: tailY - box.y } } : {}),
          style: {
            ...textStyleOf(raw),
            ...(tailX !== undefined && tailY !== undefined && num(tail?.width) !== undefined
              ? { tailTo: { x: tailX, y: tailY, width: Math.max(1, num(tail?.width)!) } }
              : {})
          }
        });
        return;
      }
      case "update_text":
      case "remove_text": {
        const number = Number(raw.text_box);
        const bubble = basePage && Number.isInteger(number) ? basePage.bubbles[number - 1] : undefined;
        if (!bubble) {
          problems.push(`${where}: no text box ${String(raw.text_box)}${basePage ? ` (the page has ${basePage.bubbles.length})` : ""}`);
          return;
        }
        const before = { x: bubble.x, y: bubble.y, width: bubble.width, height: bubble.height, text: bubble.text, fontSize: bubble.fontSize };
        if (raw.op === "remove_text") {
          changes.push({ op: "remove_text", bubbleId: bubble.id, before });
          return;
        }
        const { rotation: _rotation, ...place } = patchOf(raw);
        const patch: Extract<LayoutChange, { op: "update_text" }>["patch"] = { ...place, ...textStyleOf(raw) };
        if (raw.shape === "rect" || raw.shape === "rounded" || raw.shape === "circle") {
          patch.type = raw.shape;
        }
        if (raw.tail_to === null) {
          patch.tailTo = null;
        } else if (raw.tail_to && typeof raw.tail_to === "object") {
          const tail = raw.tail_to as { x?: unknown; y?: unknown; width?: unknown };
          if (num(tail.x) === undefined || num(tail.y) === undefined) {
            problems.push(`${where}: tail_to needs x and y (or null for no tail)`);
            return;
          }
          patch.tailTo = { x: num(tail.x)!, y: num(tail.y)!, width: Math.max(1, num(tail.width) ?? bubble.tail?.width ?? 60) };
        }
        if (typeof raw.text === "string") {
          patch.text = raw.text;
        }
        const fontSize = num(raw.font_size);
        if (fontSize !== undefined) {
          patch.fontSize = Math.max(8, fontSize);
        }
        if (Object.keys(patch).length === 0) {
          problems.push(`${where}: nothing to change (give text, a position, a size, or a style such as font_size)`);
          return;
        }
        changes.push({ op: "update_text", bubbleId: bubble.id, patch, before });
        return;
      }
      case "add_placeholder": {
        const box = boxOf(raw, where);
        if (!box) {
          return;
        }
        if (typeof raw.name !== "string" || !raw.name.trim()) {
          problems.push(`${where}: a name is needed (what the missing art shows)`);
          return;
        }
        const panelId = raw.panel === undefined || raw.panel === null ? undefined : panelIdOf(raw.panel, where);
        if (raw.panel !== undefined && raw.panel !== null && !panelId) {
          return;
        }
        changes.push({ op: "add_placeholder", imageId: uuidv4(), name: raw.name.trim(), ...(panelId ? { panelId } : {}), ...box });
        return;
      }
      case "set_chapter": {
        if (typeof raw.chapter !== "boolean") {
          problems.push(`${where}: chapter must be true or false`);
        } else if (!basePage) {
          problems.push(`${where}: for a new page, set chapter in new_page instead`);
        } else if (index !== 0) {
          problems.push(`${where}: it must be the first change, because the other positions count on the switched page`);
        } else if (onChapter === raw.chapter) {
          problems.push(`${where}: the page is ${raw.chapter ? "already a chapter" : "not a chapter"}`);
        } else {
          onChapter = raw.chapter;
          changes.push({ op: "set_chapter", chapter: raw.chapter });
        }
        return;
      }
      case "split_path":
      case "set_next":
      case "reset_next":
      case "set_choice": {
        if (!onChapter) {
          problems.push(`${where}: paths only work in webtoon chapters (use set_chapter first)`);
          return;
        }
        const panelId = panelIdOf(raw.panel, where);
        if (!panelId) {
          return;
        }
        const isExisting = basePage?.panels.some((panel) => panel.id === panelId);
        const before = basePage && isExisting ? { before: getManualNext(basePage, panelId) } : {};
        if (raw.op === "split_path") {
          const newPanelId = uuidv4();
          if (typeof raw.ref === "string" && raw.ref) {
            refs.set(raw.ref, newPanelId);
          }
          changes.push({ op: "split_path", panelId, newPanelId, firstPanelId: uuidv4(), ...before });
        } else if (raw.op === "reset_next") {
          changes.push({ op: "reset_next", panelId, ...before });
        } else if (raw.op === "set_choice") {
          if (typeof raw.text !== "string") {
            problems.push(`${where}: text is needed (empty removes the choice text)`);
            return;
          }
          changes.push({
            op: "set_choice",
            panelId,
            text: raw.text.trim().slice(0, 200),
            ...(basePage && isExisting ? { before: basePage.flow?.choices[panelId] ?? "" } : {})
          });
        } else {
          if (!Array.isArray(raw.to)) {
            problems.push(`${where}: "to" is needed (a list of panels; an empty list ends the path)`);
            return;
          }
          const next = raw.to.map((target) => panelIdOf(target, where));
          if (next.includes(panelId)) {
            problems.push(`${where}: a panel cannot lead to itself`);
            return;
          }
          changes.push({ op: "set_next", panelId, next: [...new Set(next.filter((id): id is string => Boolean(id)))], ...before });
        }
        return;
      }
      case "add_image": {
        const picture = pictureOf(raw, where);
        const inPanel = raw.panel !== undefined && raw.panel !== null;
        const panelId = inPanel ? panelIdOf(raw.panel, where) : undefined;
        // Without a box, the picture covers its panel.
        const fill = inPanel && [raw.x, raw.y, raw.width, raw.height].every((value) => value === undefined || value === null);
        const box = fill ? { x: 0, y: 0, width: 0, height: 0 } : boxOf(raw, where);
        if (!picture || !box || (inPanel && !panelId)) {
          return;
        }
        changes.push({
          op: "add_image",
          imageId: uuidv4(),
          name: picture.name,
          image: picture.image,
          ...(panelId ? { panelId } : {}),
          ...(fill ? { fill: true } : {}),
          ...(raw.temporary === true ? { temporary: true } : {}),
          ...box
        });
        return;
      }
      case "replace_image":
      case "remove_image":
      case "duplicate_image":
      case "order_image":
      case "move_image":
      case "update_image":
      case "remove_placeholder": {
        const panelId = raw.panel === undefined || raw.panel === null ? undefined : panelIdOf(raw.panel, where);
        if (raw.panel !== undefined && raw.panel !== null && !panelId) {
          return;
        }
        const list = panelId ? basePage?.panels.find((panel) => panel.id === panelId)?.images : basePage?.images;
        const number = Number(raw.image);
        const item = list && Number.isInteger(number) ? list[number - 1] : undefined;
        if (!item) {
          problems.push(`${where}: no image ${String(raw.image)} ${panelId ? `in panel ${String(raw.panel)}` : "on the page"}`);
          return;
        }
        const before = { x: item.x, y: item.y, width: item.width, height: item.height, rotation: item.rotation };
        const from = panelId ? { panelId } : {};
        if ((raw.op === "replace_image" || raw.op === "remove_image") && !auto && !isStandIn(item)) {
          const verb = raw.op === "replace_image" ? "replaced" : "removed";
          problems.push(`${where}: "${item.name}" is the user's final art, so it cannot be ${verb} (only missing assets and temporary images can; ${askForAuto})`);
          return;
        }
        if (raw.op === "remove_image") {
          changes.push({ op: "remove_image", imageId: item.id, ...from, name: item.name, before, ...forced });
          return;
        }
        if (raw.op === "duplicate_image") {
          changes.push({ op: "duplicate_image", imageId: item.id, ...from, newImageId: uuidv4(), ...given({ x: num(raw.x), y: num(raw.y) }) });
          return;
        }
        if (raw.op === "order_image") {
          const { order } = raw;
          if (order !== "front" && order !== "back" && order !== "forward" && order !== "backward") {
            problems.push(`${where}: order must be front, back, forward, or backward`);
            return;
          }
          changes.push({ op: "order_image", imageId: item.id, ...from, to: order });
          return;
        }
        if (raw.op === "move_image") {
          const toPage = raw.to_panel === "page";
          const toPanelId = toPage ? undefined : panelIdOf(raw.to_panel, where);
          if (!toPage && !toPanelId) {
            return;
          }
          if (toPanelId === panelId) {
            problems.push(`${where}: the image is already there (use update_image to move it around)`);
            return;
          }
          if (raw.fill === true && toPage) {
            problems.push(`${where}: only images in a panel can fill it`);
            return;
          }
          const { rotation: _rotation, ...box } = patchOf(raw);
          changes.push({
            op: "move_image",
            imageId: item.id,
            ...from,
            ...(toPanelId ? { toPanelId } : {}),
            ...(Object.keys(box).length > 0 ? { box } : {}),
            ...(raw.fill === true ? { fill: true } : {})
          });
          return;
        }
        if (raw.op === "replace_image") {
          const picture = pictureOf(raw, where);
          if (picture) {
            changes.push({
              op: "replace_image",
              imageId: item.id,
              ...(panelId ? { panelId } : {}),
              name: picture.name,
              oldName: item.image.placeholder || item.name,
              image: picture.image,
              ...(raw.temporary === true ? { temporary: true } : {}),
              before,
              ...forced
            });
          }
          return;
        }
        if (raw.op === "remove_placeholder") {
          if (!item.image.placeholder) {
            problems.push(`${where}: "${item.name}" is the user's art, not a missing asset, so use remove_image`);
            return;
          }
          changes.push({ op: "remove_placeholder", imageId: item.id, ...(panelId ? { panelId } : {}), before });
          return;
        }
        const patch = { ...patchOf(raw), ...imageStyleOf(raw, Boolean(panelId)) };
        if (Object.keys(patch).length === 0) {
          problems.push(`${where}: nothing to change (give a position, size, rotation, flip, opacity, crop, fill, name, or temporary)`);
          return;
        }
        changes.push({ op: "update_image", imageId: item.id, ...(panelId ? { panelId } : {}), patch, before });
        return;
      }
      default:
        problems.push(`${where}: unknown op`);
    }
  };
  rawChanges.forEach((entry, index) => {
    const raw = (entry ?? {}) as RawLayoutChange;
    const where = `Change ${index + 1} (${String(raw.op)})`;
    try {
      readChange(raw, index, where);
    } catch (error) {
      problems.push(`${where}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });

  if (problems.length > 0) {
    throw new Error(`Nothing was ${auto ? "changed" : "suggested"}, because:\n- ${problems.join("\n- ")}`);
  }

  const input: LayoutSuggestionInput = {
    ...(basePage ? { pageId: basePage.id } : {}),
    ...(afterPage
      ? {
          newPage: {
            pageId: uuidv4(),
            name: typeof newPageInput?.name === "string" && newPageInput.name.trim() ? newPageInput.name.trim() : `Page ${project.pages.length + 1}`,
            afterPageId: afterPage.id,
            ...(newPageIsChapter ? { chapter: true } : {})
          }
        }
      : {}),
    changes,
    reason: typeof reason === "string" ? reason : "",
    label: typeof label === "string" ? label : undefined
  };

  if (auto) {
    const pageId = useEditorStore.getState().applyClaudeLayout(input);
    const now = useEditorStore.getState().project;
    const page = now.pages.find((entry) => entry.id === pageId);
    if (!page) {
      throw new Error("Nothing changed: the page already looks like this.");
    }
    const newPanels = [...refs].flatMap(([ref, id]) => {
      const panelIndex = page.panels.findIndex((entry) => entry.id === id);
      const panel = page.panels[panelIndex];
      return panel
        ? [{ ref, panel: panelIndex + 1, x: round(panel.x), y: round(panel.y), width: round(panel.width), height: round(panel.height) }]
        : [];
    });
    return {
      changed: changes.length,
      page: pageLabel(now, page),
      pageSize: `${page.canvas.width}x${page.canvas.height}`,
      ...(newPanels.length > 0 ? { newPanels } : {}),
      note: "Auto is on: the changes are in the project now, as one undo step. The numbers of panels, text boxes, and images may have changed; read the page again before the next change."
    };
  }

  const added = useEditorStore.getState().addLayoutSuggestion(input);
  useEditorStore.getState().setSidebarMode("claude");
  // Where the new panels end up, so Claude can place text on them in its next suggestion.
  const preview = added ? getLayoutPreview(useEditorStore.getState().project, added) : null;
  const newPanels = [...refs].flatMap(([ref, id]) => {
    const panel = preview?.page.panels.find((entry) => entry.id === id);
    return panel ? [{ ref, x: round(panel.x), y: round(panel.y), width: round(panel.width), height: round(panel.height) }] : [];
  });
  return {
    added: added ? 1 : 0,
    changes: changes.length,
    ...(preview ? { pageSizeAfter: `${preview.page.canvas.width}x${preview.page.canvas.height}` } : {}),
    ...(newPanels.length > 0 ? { newPanels } : {}),
    note: "The layout suggestion is in the Claude list in OpenKoma. The user previews it (Before/After) and accepts or rejects it as a whole."
  };
}
