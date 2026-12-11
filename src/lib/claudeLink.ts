import { create } from "zustand";
import type { Bubble, ImageItem, Panel, Project, ProjectPage } from "../types";
import { RECT_PANEL_SHAPE } from "./panelGeometry";
import { getPendingSuggestions, getSuggestions, getSuggestionState, findSuggestionTarget, TextSuggestionInput } from "./suggestions";
import { useEditorStore } from "./store";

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

/** Makes a PNG of a page (as a data URL), switching to it for a moment if needed. Set by the canvas. */
export type PagePictureProvider = (pageId: string, maxSide: number) => Promise<string>;

let pagePictureProvider: PagePictureProvider | null = null;

export function setPagePictureProvider(provider: PagePictureProvider | null) {
  pagePictureProvider = provider;
}

type LinkRequest = { id: number; method: string; params?: Record<string, unknown> };

let started = false;

/** Starts connecting to the Claude MCP server. Safe to call more than once. */
export function startClaudeLink() {
  if (started || typeof WebSocket === "undefined") {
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
    void handleRequest(request).then(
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
      const dataUrl = await pagePictureProvider(page.id, Math.max(200, Math.min(maxSide, 4000)));
      return { page: pageLabel(project, page), dataUrl };
    }
    case "suggest_text":
      return suggestText(project, request.params);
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

function describeProject(project: Project) {
  return {
    project: project.name,
    openPage: pageLabel(project, project.pages.find((page) => page.id === project.activePageId) ?? project.pages[0]),
    pages: project.pages.map((page, index) => ({
      number: index + 1,
      name: page.name,
      size: `${page.canvas.width}x${page.canvas.height}`,
      panels: page.panels.length,
      textBoxes: page.bubbles.length,
      images: page.images.length + page.panels.reduce((sum, panel) => sum + panel.images.length, 0),
      firstText: page.bubbles.find((bubble) => bubble.text.trim())?.text.trim().slice(0, 80)
    }))
  };
}

/** Image details without the picture data itself (which can be megabytes). */
function describeImage(image: ImageItem) {
  return {
    name: image.name,
    ...(image.image.placeholder ? { missingAsset: image.image.placeholder } : {}),
    ...(image.temporary ? { temporary: true } : {}),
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
    ...(skewed ? { skewed: true } : {}),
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
    note: "Positions are in page pixels from the top-left corner; images inside a panel use the panel's own coordinates. Lists go bottom to top (later items are drawn on top).",
    panels: page.panels.map(describePanel),
    textBoxes: page.bubbles.map((bubble, index) => {
      const panel = panelOfBubble(page, bubble);
      const pending = getPendingSuggestions(project).some((suggestion) => suggestion.bubbleId === bubble.id);
      return {
        textBox: index + 1,
        text: bubble.text,
        ...(panel ? { inPanel: panel } : {}),
        shape: bubble.type,
        ...(bubble.direction === "vertical" ? { direction: "vertical" } : {}),
        ...(bubble.tail ? { hasTail: true } : {}),
        x: round(bubble.x),
        y: round(bubble.y),
        width: round(bubble.width),
        height: round(bubble.height),
        fontSize: bubble.fontSize,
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

/** All suggestions with what the user decided, so Claude can learn what the user likes. */
function listSuggestions(project: Project) {
  return getSuggestions(project).map((suggestion) => {
    const target = findSuggestionTarget(project, suggestion);
    const state = getSuggestionState(project, suggestion);
    return {
      status: suggestion.status,
      ...(suggestion.label ? { label: suggestion.label } : {}),
      ...(target ? { page: target.pageIndex + 1, textBox: target.bubbleIndex + 1 } : {}),
      ...(suggestion.status === "pending" && state !== "ok" ? { state } : {}),
      oldText: suggestion.oldText,
      options: suggestion.options,
      ...(suggestion.status === "accepted" ? { chosenOption: (suggestion.chosen ?? 0) + 1 } : {}),
      ...(target && suggestion.status !== "pending" ? { textNow: target.bubble.text } : {}),
      reason: suggestion.reason
    };
  });
}
