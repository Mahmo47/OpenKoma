import { create } from "zustand";
import { v4 as uuidv4 } from "uuid";
import { applyPatch, compare, type Operation } from "fast-json-patch";
import { readIntoMemory, uploadLocalImage } from "./imageImport";
import { isLocalSite } from "./site";
import {
  DEFAULT_BUBBLE_TEXT_COLOR,
  mergeRecentHexColors,
  normalizeHexColor,
  pushRecentHexColor,
  sanitizeRecentHexColors
} from "./colors";
import { shouldPreserveImageTransparency } from "./imageFormat";
import { fitInside, fitReplacementIntoBox, getFillLayout, getImageItemBox, getPanelImageLayerLayout, getPanelImageLayout } from "./panelRender";
import {
  cropImage,
  fillPanelWithImage,
  pagePointToPanel,
  panelPointToPage,
  reorderImage,
  splitPanel,
  toPageImage,
  toPanelImage,
  unfillImage
} from "./pageEdits";
import { createPlaceholderImage, normalizePlaceholderName, renamePlaceholderImage } from "./placeholderImage";
import {
  createReadOnlyDirectory,
  ensureFolderPermission,
  findFreeFileName,
  FolderFile,
  listWorkspaceFolder,
  pickWorkspaceFolder,
  rememberFolder,
  RememberedFolder,
  WorkspaceFolder,
  writeBackupFile,
  writeExportFile
} from "./workspaceFolder";
import {
  clamp,
  createBubble as createBubbleFactory,
  createCanvasFromPreset,
  createDefaultPanelForCanvas,
  createEmptyProject,
  createPanel,
  createProjectPage,
  splitGridPanels
} from "./project";
import { getPanelCenter, getPanelImageClipBounds, normalizePanelRotation, normalizePanelShape, rotatePointAround } from "./panelGeometry";
import {
  Bubble,
  BubbleType,
  CanvasPreset,
  ClaudeSuggestion,
  LayoutSuggestion,
  CropConfig,
  ImageItem,
  Panel,
  PanelImageLayer,
  PanelShape,
  Project,
  ProjectPage,
  Selection
} from "../types";

import {
  CHAPTER_MAX_HEIGHT,
  convertPage,
  createChapterPage,
  fitChapter,
  fitChapterHeights,
  getChapterGraph,
  getLaneAt,
  getLaneWidth,
  getNextLanePanelBox,
  getPanelLane,
  isChapter,
  resetPanelNext as resetFlowNext,
  sanitizeFlow,
  setChoiceText,
  setLaneWidth,
  setPanelNext as setFlowNext,
  splitAfterPanel
} from "./chapter";
import {
  acceptSuggestions as acceptSuggestionsInProject,
  addLayoutSuggestion as addLayoutSuggestionToProject,
  addTextSuggestions as addTextSuggestionsToProject,
  clearDecidedSuggestions as clearDecidedSuggestionsInProject,
  getPendingSuggestions,
  rejectSuggestions as rejectSuggestionsInProject,
  getLayoutPreview as getLayoutPreviewWith,
  getSuggestions as getSuggestionsList,
  LayoutSuggestionInput,
  sanitizeSuggestions,
  TextSuggestionInput
} from "./suggestions";

type HistoryEntry = {
  forward: Operation[];
  backward: Operation[];
  message: string;
};

export type NoticeEntry = {
  id: string;
  text: string;
  time: string;
  timestamp: number;
};

export type ThemeMode = "dark" | "light";

/** What the left sidebar shows: the page list, the project folder, or Claude's suggestions. */
export type SidebarMode = "pages" | "folder" | "claude";

type EditorStore = {
  project: Project;
  projectDirectoryHandle?: FileSystemDirectoryHandle;
  projectDirectoryName?: string;
  projectJsonFileHandle?: FileSystemFileHandle;
  /** File name of the open project (for example "Prolog.openkoma.json" or "project.json"), to mark it in the Folder view. */
  projectFileName?: string;
  /** The folder shown in the sidebar's Folder view. */
  workspaceFolder?: WorkspaceFolder;
  /** Goes up whenever the folder's files may have changed (save, export), so the Folder view reads it again. */
  folderRevision: number;
  sidebarMode: SidebarMode;
  assetRefMap: Record<string, string>;
  transientObjectUrls: string[];
  themeMode: ThemeMode;
  recentTextColors: string[];
  selection?: Selection;
  manualPanelMode: boolean;
  snapSizeTo16: boolean;
  historyPast: HistoryEntry[];
  historyFuture: HistoryEntry[];
  /** The newest history entry at the last save or load. If it differs from the current one, there are unsaved changes. */
  savedHistoryMarker: HistoryEntry | null;
  clipboard?: ClipboardItem;
  /** Image layer of the selected panel that is being moved on the canvas (drag or arrow keys). */
  noticeHistory: NoticeEntry[];
  busy: {
    uploadingPanelId?: string;
    loadingProject: boolean;
    savingProject: boolean;
  };
  notice?: string;
  /** The Claude suggestion selected in the list: its text box shows that option as a preview (never exported). */
  previewSuggestion?: { id: string; option: number };
  /** Layout suggestions only: show the page as it is now instead of the suggested layout. */
  previewShowBefore: boolean;
  /** Chapters: after "Connect to...", the panel that the next clicked panel gets connected from. */
  connectFromPanelId?: string;

  setNotice: (notice?: string) => void;
  setPreviewSuggestion: (preview?: { id: string; option: number }) => void;
  setPreviewShowBefore: (showBefore: boolean) => void;
  /** Adds one layout suggestion from Claude (one undo step). */
  addLayoutSuggestion: (input: LayoutSuggestionInput) => LayoutSuggestion | undefined;
  /**
   * Auto mode: Claude's changes happen right away instead of waiting for Accept, and it may also change final art.
   * Off after every reload and when another project opens.
   */
  claudeAuto: boolean;
  /** Turning Auto on first saves a copy of the project into the folder's Backup subfolder. */
  setClaudeAuto: (on: boolean) => Promise<void>;
  /** Auto mode: applies Claude's layout changes right away (one undo step) and opens the page. Returns its id, or undefined when nothing changed. */
  applyClaudeLayout: (input: LayoutSuggestionInput) => string | undefined;
  /** Auto mode: puts Claude's first text option into each text box right away (one undo step). Returns how many changed. */
  applyClaudeTexts: (inputs: TextSuggestionInput[]) => number;
  /** Auto mode: takes over Claude's changes to pages and the project name (one undo step). Returns false when nothing changed. */
  applyClaudePages: (project: Project, label: string) => boolean;
  /** Adds Claude's text suggestions (one undo step). Returns the ones that were added. */
  addTextSuggestions: (inputs: TextSuggestionInput[]) => ClaudeSuggestion[];
  acceptSuggestion: (id: string, option: number) => void;
  /** Accepts every pending suggestion that still has its text box, each with its previewed or first option. */
  acceptAllSuggestions: () => void;
  rejectSuggestion: (id: string) => void;
  clearDecidedSuggestions: () => void;
  setThemeMode: (mode: ThemeMode) => void;
  setSidebarMode: (mode: SidebarMode) => void;

  undo: () => void;
  redo: () => void;

  setProjectName: (name: string) => void;
  setCanvasPreset: (preset: CanvasPreset) => void;
  setCanvasSize: (width: number, height: number) => void;
  /** Turns the open page into a webtoon chapter (800 px wide) or back into an A4 page, scaling its content to fit. */
  setPageIsChapter: (chapter: boolean) => void;
  /** Chapters: splits the path after a panel into one more path beside it (selects the new panel). */
  splitPanelPath: (panelId: string) => void;
  /** Chapters: waits for a click on the panel to connect from `panelId` to (undefined stops waiting). */
  setConnectFrom: (panelId: string | undefined) => void;
  /** Chapters: `from` then also leads to `to` (a join; a panel that ran on by itself now leads only to `to`). */
  connectPanels: (from: string, to: string) => void;
  /** Chapters: sets by hand which panels a panel leads to (empty: the path ends there). */
  setPanelNext: (panelId: string, targets: string[]) => void;
  /** Chapters: the panel leads to the next panel below it again, by itself. */
  resetPanelNext: (panelId: string) => void;
  /** Chapters: the choice text for the path that starts with this panel. */
  setPanelChoiceText: (panelId: string, text: string) => void;
  setAllPanelsStyle: (style: { borderRadius?: number; borderWidth?: number }) => void;

  setActivePage: (id: string) => void;
  addPage: () => void;
  deletePage: (id: string) => void;
  movePage: (id: string, direction: "up" | "down") => void;

  splitGrid: (rows: number, cols: number) => void;
  splitSelectedPanel: (rows: number, cols: number) => void;
  addDefaultPanel: () => void;
  createPanelFromRect: (x: number, y: number, width: number, height: number) => void;

  selectPanel: (id: string) => void;
  selectBubble: (id: string) => void;
  clearSelection: () => void;
  deleteSelection: () => void;
  copySelection: () => void;
  pasteClipboard: () => void;
  duplicateSelection: () => void;
  nudgeSelection: (dx: number, dy: number) => void;
  selectImage: (ref: ImageRef) => void;

  updatePanel: (id: string, patch: Partial<Panel>) => void;
  updateBubble: (id: string, patch: Partial<Bubble>) => void;

  addBubble: (type: BubbleType) => void;

  toggleManualPanelMode: (enabled?: boolean) => void;
  toggleSnapSizeTo16: (enabled?: boolean) => void;

  /** Adds a placeholder asset to the panel, or to the page when `panelId` is undefined. */
  addPlaceholderImage: (panelId: string | undefined, name: string) => void;
  renamePlaceholderImage: (ref: ImageRef, name: string) => void;

  importLocalImagesToPanel: (id: string, files: File[]) => Promise<void>;
  importImagesToPage: (files: File[]) => Promise<void>;
  updateImage: (ref: ImageRef, patch: Partial<Omit<ImageItem, "id" | "image">>) => void;
  moveImageOrder: (ref: ImageRef, direction: "up" | "down") => void;
  removeImage: (ref: ImageRef) => void;
  replaceImage: (ref: ImageRef, file: File) => Promise<void>;
  setImageFill: (ref: ImageRef) => void;
  moveImageIntoPanel: (ref: ImageRef) => void;
  moveImageOutOfPanel: (ref: ImageRef) => void;
  setImageCrop: (ref: ImageRef, crop: CropConfig) => void;
  resetImageCrop: (ref: ImageRef) => void;

  /**
   * Starts an empty project with one webtoon chapter (after asking about unsaved changes). The open folder stays open,
   * and the first save makes a new file. Returns false when the user cancels.
   */
  newProject: () => boolean;
  /** Returns whether it was saved; the message says why not. */
  saveProject: () => Promise<boolean>;
  saveProjectAs: () => Promise<void>;
  /** Returns the file it made, or undefined when it failed (the message says why). */
  exportProjectJson: () => Promise<SavedExport | undefined>;
  importProjectJson: () => Promise<void>;
  /** Asks for a folder, shows it in the Folder view, and opens its project when there is one clear choice. */
  loadProject: () => Promise<void>;
  /** Opens a project file from the Folder view. Save then writes back to that file. */
  openFolderProject: (file: FolderFile) => Promise<void>;
  /** Opens the folder from the last visit again (asks the browser for permission), and its last project. */
  reopenFolder: (remembered: RememberedFolder) => Promise<void>;
  /** Reads the Folder view again. */
  refreshFolder: () => void;
};

/** Points at an image: inside a panel (`panelId`) or on the active page (no `panelId`). */
export type ImageRef = { panelId?: string; imageId: string };

type ClipboardItem =
  | { kind: "panel"; panel: Panel; pasteCount: number }
  | { kind: "bubble"; bubble: Bubble; pasteCount: number }
  /** An image or missing asset, in page coordinates: pasted copies always go onto the page (outside panels). */
  | { kind: "image"; item: ImageItem; pasteCount: number };

type EditorStoreSetter = (partial: Partial<EditorStore> | ((state: EditorStore) => Partial<EditorStore>)) => void;
type EditorStoreGetter = () => EditorStore;

type LegacyProject = {
  suggestions?: unknown;
  id?: string;
  name?: string;
  canvas?: ProjectPage["canvas"];
  panels?: Panel[];
  bubbles?: Bubble[];
  pages?: ProjectPage[];
  activePageId?: string;
};

type StoredHistoryPayload = {
  past?: unknown;
  future?: unknown;
};

type StoredProjectDocument = {
  format?: string;
  version?: number;
  savedAt?: string;
  layout?: LegacyProject;
  history?: StoredHistoryPayload;
  memories?: unknown;
  project?: LegacyProject;
  historyPast?: unknown;
  historyFuture?: unknown;
  noticeHistory?: unknown;
};

type StoredHistoryLogDocument = {
  format?: string;
  version?: number;
  savedAt?: string;
  history?: StoredHistoryPayload;
  memories?: unknown;
  historyPast?: unknown;
  historyFuture?: unknown;
  noticeHistory?: unknown;
};

type NormalizedLoadedState = {
  project: Project;
  historyPast: HistoryEntry[];
  historyFuture: HistoryEntry[];
  noticeHistory: NoticeEntry[];
  source: "legacy" | "v2";
};

type PersistedProjectDocumentV2 = {
  format: "openkoma-project";
  version: number;
  savedAt: string;
  layout: Project;
  history: {
    past: HistoryEntry[];
    future: HistoryEntry[];
  };
  memories: NoticeEntry[];
};

type PersistedProjectLayoutDocument = {
  format: "openkoma-project";
  version: number;
  savedAt: string;
  layout: Project;
};

type PersistedHistoryLogDocument = {
  format: "openkoma-history-log";
  version: number;
  savedAt: string;
  history: {
    past: HistoryEntry[];
    future: HistoryEntry[];
  };
  memories: NoticeEntry[];
};

const HISTORY_LIMIT = 80;
const NOTICE_HISTORY_LIMIT = 300;
const PROJECT_FILE_FORMAT = "openkoma-project";
const PROJECT_FILE_VERSION = 7;
const HISTORY_LOG_FORMAT = "openkoma-history-log";
const HISTORY_LOG_VERSION = 1;
const PROJECT_JSON_FILENAME = "project.json";
const HISTORY_LOG_FILENAME = "history.log";
const PROJECT_JSON_EXPORT_SUFFIX = ".openkoma.json";
const THEME_STORAGE_KEY = "openkoma-theme-mode";
const RECENT_TEXT_COLORS_STORAGE_KEY = "openkoma-recent-text-colors";

type ProjectDirectoryPickerWindow = Window & {
  showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
};

type ProjectJsonFilePickerWindow = Window & {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<FileSystemFileHandle[]>;
};

function getHistoryMarker(historyPast: HistoryEntry[]): HistoryEntry | null {
  return historyPast[historyPast.length - 1] ?? null;
}

/** True when the project changed since it was last saved or loaded. */
export function selectHasUnsavedChanges(state: Pick<EditorStore, "historyPast" | "savedHistoryMarker">): boolean {
  return getHistoryMarker(state.historyPast) !== state.savedHistoryMarker;
}

function cloneProject(project: Project): Project {
  return structuredClone(project);
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function hasDirectoryPicker(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const picker = (window as ProjectDirectoryPickerWindow).showDirectoryPicker;
  return typeof picker === "function";
}

function normalizeThemeMode(value: unknown): ThemeMode | undefined {
  if (value === "dark" || value === "light") {
    return value;
  }
  return undefined;
}

function getInitialThemeMode(): ThemeMode {
  if (typeof window === "undefined") {
    return "dark";
  }

  try {
    const stored = normalizeThemeMode(window.localStorage.getItem(THEME_STORAGE_KEY));
    if (stored) {
      return stored;
    }
  } catch {
    // ignored
  }

  if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches) {
    return "dark";
  }

  return "light";
}

function persistThemeMode(mode: ThemeMode) {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // ignored
  }
}

function getInitialRecentTextColors(): string[] {
  if (typeof window === "undefined") {
    return [DEFAULT_BUBBLE_TEXT_COLOR];
  }

  try {
    const stored = window.localStorage.getItem(RECENT_TEXT_COLORS_STORAGE_KEY);
    if (!stored) {
      return [DEFAULT_BUBBLE_TEXT_COLOR];
    }

    const parsed = JSON.parse(stored) as unknown;
    const normalized = sanitizeRecentHexColors(parsed);
    return normalized.length > 0 ? normalized : [DEFAULT_BUBBLE_TEXT_COLOR];
  } catch {
    return [DEFAULT_BUBBLE_TEXT_COLOR];
  }
}

function persistRecentTextColors(colors: string[]) {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(RECENT_TEXT_COLORS_STORAGE_KEY, JSON.stringify(sanitizeRecentHexColors(colors)));
  } catch {
    // ignored
  }
}

function areColorListsEqual(left: string[], right: string[]) {
  if (left.length !== right.length) {
    return false;
  }

  return left.every((color, index) => color === right[index]);
}

async function pickProjectDirectory(): Promise<FileSystemDirectoryHandle | null> {
  if (!hasDirectoryPicker()) {
    return null;
  }

  const picker = (window as ProjectDirectoryPickerWindow).showDirectoryPicker;
  if (!picker) {
    return null;
  }

  try {
    return await picker.call(window);
  } catch (error) {
    if (isAbortError(error)) {
      return null;
    }
    throw error;
  }
}

function sanitizeDownloadFilename(value: string): string {
  const sanitized = sanitizeFilenameSegment(value);
  return sanitized || "openkoma-project";
}

function createProjectDownloadFilename(projectName: string): string {
  return `${sanitizeDownloadFilename(projectName)}${PROJECT_JSON_EXPORT_SUFFIX}`;
}

function triggerJsonDownload(filename: string, payload: unknown): void {
  if (typeof document === "undefined") {
    throw new Error("Downloading project files is not supported in this environment");
  }

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json"
  });
  const downloadUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = downloadUrl;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(downloadUrl);
  }, 0);
}

async function pickProjectJsonFile(): Promise<{ file: File; handle?: FileSystemFileHandle } | null> {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return null;
  }

  const picker = (window as ProjectJsonFilePickerWindow).showOpenFilePicker;
  if (picker) {
    try {
      const [handle] = await picker.call(window, {
        multiple: false,
        types: [{ description: "OpenKoma project", accept: { "application/json": [".json"] } }]
      });
      return handle ? { file: await handle.getFile(), handle } : null;
    } catch (error) {
      if (isAbortError(error)) {
        return null;
      }
      throw error;
    }
  }

  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.style.display = "none";
    document.body.appendChild(input);

    const cleanup = () => {
      input.removeEventListener("change", handleChange);
      window.removeEventListener("focus", handleWindowFocus);
      input.remove();
    };

    const handleChange = () => {
      const file = input.files?.[0] ?? null;
      cleanup();
      resolve(file ? { file } : null);
    };

    const handleWindowFocus = () => {
      window.setTimeout(() => {
        if (input.files?.length) {
          return;
        }
        cleanup();
        resolve(null);
      }, 240);
    };

    input.addEventListener("change", handleChange, { once: true });
    window.addEventListener("focus", handleWindowFocus, { once: true });
    input.click();
  });
}

/** Asks before replacing a project that has unsaved changes. True means go ahead. */
function confirmReplaceUnsaved(get: EditorStoreGetter, question = "Open the other project anyway?"): boolean {
  if (!selectHasUnsavedChanges(get()) || typeof window === "undefined") {
    return true;
  }
  return window.confirm(`You have unsaved changes. ${question} Your unsaved changes will be lost.`);
}

async function loadProjectJsonFromFile(set: EditorStoreSetter, get: EditorStoreGetter): Promise<void> {
  if (!confirmReplaceUnsaved(get)) {
    get().setNotice("Load canceled");
    return;
  }
  const selectedFile = await pickProjectJsonFile();
  if (!selectedFile) {
    get().setNotice("Load canceled");
    return;
  }

  await applyLoadedProjectJson(set, get, await selectedFile.file.text(), selectedFile.handle, selectedFile.file.name);
}

/**
 * Opens a single-file project (`.openkoma.json`). With a file handle, Save Project writes back to that same file;
 * without one (Firefox), Save Project downloads a copy. Returns false when the file is not an OpenKoma project.
 */
async function applyLoadedProjectJson(
  set: EditorStoreSetter,
  get: EditorStoreGetter,
  text: string,
  handle: FileSystemFileHandle | undefined,
  fileName: string
): Promise<boolean> {
  let loaded: unknown;
  try {
    loaded = JSON.parse(text) as unknown;
  } catch {
    get().setNotice("This file is not a valid project (it is not JSON)");
    return false;
  }
  const normalized = normalizeLoadedState(loaded);
  if (!normalized) {
    get().setNotice("Invalid project data format");
    return false;
  }

  revokeObjectUrls(get().transientObjectUrls);

  const baseLoadNotice =
    normalized.source === "v2"
      ? `Project loaded: restored ${normalized.historyPast.length} undo records, ${normalized.historyFuture.length} redo records, and ${normalized.noticeHistory.length} messages`
      : "Project loaded: legacy project contains no restorable editing history";
  const loadNotice = handle
    ? `${baseLoadNotice}. Save Project writes back to ${handle.name}`
    : `${baseLoadNotice}; this browser cannot overwrite the imported JSON file, so Save Project will download a copy`;

  const nextNoticeHistory = appendNoticeToHistory(normalized.noticeHistory, loadNotice);
  const nextRecentTextColors = mergeRecentHexColors(collectProjectTextColors(normalized.project), get().recentTextColors);
  persistRecentTextColors(nextRecentTextColors);

  set({
    project: {
      ...normalized.project,
      id: normalized.project.id || uuidv4()
    },
    historyPast: normalized.historyPast,
    historyFuture: normalized.historyFuture,
    savedHistoryMarker: getHistoryMarker(normalized.historyPast),
    recentTextColors: nextRecentTextColors,
    noticeHistory: nextNoticeHistory,
    selection: undefined,
    notice: loadNotice,
    projectDirectoryHandle: undefined,
    projectDirectoryName: undefined,
    projectJsonFileHandle: handle,
    projectFileName: fileName,
    assetRefMap: {},
    transientObjectUrls: [],
    claudeAuto: false
  });
  return true;
}

/** Opens a folder-format project (`project.json`, `history.log`, and `images/`). Save Project then writes back to the folder. */
async function loadFolderFormatProject(set: EditorStoreSetter, get: EditorStoreGetter, selectedDirectory: FileSystemDirectoryHandle): Promise<void> {
  const loadedProject = await readJsonFromDirectory(selectedDirectory, PROJECT_JSON_FILENAME);
  const loadedHistoryLog = await tryReadJsonFromDirectory(selectedDirectory, HISTORY_LOG_FILENAME);
  const normalized = normalizeLoadedState(mergeProjectAndHistoryDocuments(loadedProject, loadedHistoryLog));
  if (!normalized) {
    get().setNotice("Invalid project data format");
    return;
  }

  const materialized = await materializeProjectAssetsForLoad(normalized, selectedDirectory);
  revokeObjectUrls(get().transientObjectUrls);

  const baseNotice =
    normalized.source === "v2"
      ? `Project loaded: restored ${normalized.historyPast.length} undo records, ${normalized.historyFuture.length} redo records, and ${normalized.noticeHistory.length} messages`
      : "Project loaded: legacy project contains no restorable editing history";
  const loadNotice =
    materialized.missingAssetRefs.length > 0 ? `${baseNotice}; ${materialized.missingAssetRefs.length} images are missing` : baseNotice;

  const nextNoticeHistory = appendNoticeToHistory(normalized.noticeHistory, loadNotice);
  const nextRecentTextColors = mergeRecentHexColors(collectProjectTextColors(materialized.project), get().recentTextColors);
  persistRecentTextColors(nextRecentTextColors);

  set({
    project: {
      ...materialized.project,
      id: materialized.project.id || uuidv4()
    },
    historyPast: materialized.historyPast,
    historyFuture: materialized.historyFuture,
    savedHistoryMarker: getHistoryMarker(materialized.historyPast),
    recentTextColors: nextRecentTextColors,
    noticeHistory: nextNoticeHistory,
    selection: undefined,
    notice: loadNotice,
    projectDirectoryHandle: selectedDirectory,
    projectDirectoryName: selectedDirectory.name,
    projectJsonFileHandle: undefined,
    projectFileName: PROJECT_JSON_FILENAME,
    assetRefMap: materialized.runtimeAssetRefMap,
    transientObjectUrls: materialized.objectUrls,
    claudeAuto: false
  });
}

/** Opens one project file of the folder (after asking about unsaved changes) and remembers it for the next visit. */
async function openProjectFileFromFolder(
  set: EditorStoreSetter,
  get: EditorStoreGetter,
  folder: WorkspaceFolder,
  file: FolderFile
): Promise<void> {
  if (!confirmReplaceUnsaved(get)) {
    get().setNotice("Open canceled. Your current project stays open");
    return;
  }
  if (file.name === PROJECT_JSON_FILENAME) {
    // A folder-format project: its images are in images/ next to project.json.
    await loadFolderFormatProject(set, get, folder.handle ?? createReadOnlyDirectory(folder.uploadedFiles ?? []));
  } else if (!(await applyLoadedProjectJson(set, get, await (await file.getFile()).text(), file.handle, file.name))) {
    return;
  }
  if (folder.handle) {
    void rememberFolder({ handle: folder.handle, projectFileName: file.name });
  }
}

/**
 * After a folder is opened: opens `project.json`, the remembered project, or the only project in it.
 * With several projects (or none) nothing is replaced; the Folder view lists them to pick from.
 */
async function openBestProjectInFolder(
  set: EditorStoreSetter,
  get: EditorStoreGetter,
  folder: WorkspaceFolder,
  preferredFileName?: string
): Promise<void> {
  const { projects } = await listWorkspaceFolder(folder);
  const choice =
    projects.find((file) => file.name === preferredFileName) ??
    projects.find((file) => file.name === PROJECT_JSON_FILENAME) ??
    (projects.length === 1 ? projects[0] : undefined);
  if (choice) {
    await openProjectFileFromFolder(set, get, folder, choice);
    return;
  }
  if (projects.length > 1) {
    get().setNotice(`Opened folder ${folder.name}. It has ${projects.length} projects: click one in the Folder view to open it`);
    return;
  }
  get().setNotice(
    folder.handle
      ? `Opened folder ${folder.name}. It has no project yet: Save Project saves the current one here`
      : `Opened folder ${folder.name} (read-only in this browser). It has no project file`
  );
}

/** Saves a project that has no file yet as a new `.openkoma.json` in the open folder. */
async function runSaveNewJsonIntoFolder(set: EditorStoreSetter, get: EditorStoreGetter, folder: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    if (!(await ensureFolderPermission(folder, true))) {
      get().setNotice(`OpenKoma may not write to ${folder.name}. Allow it when the browser asks, or use Save As`);
      return false;
    }
    const fileName = await findFreeFileName(folder, sanitizeDownloadFilename(get().project.name), PROJECT_JSON_EXPORT_SUFFIX);
    const handle = await folder.getFileHandle(fileName, { create: true });
    set({ projectJsonFileHandle: handle, projectFileName: fileName, projectDirectoryHandle: undefined, projectDirectoryName: undefined });
    const saved = await runSaveImportedJsonFlow(set, get, handle);
    void rememberFolder({ handle: folder, projectFileName: fileName });
    return saved;
  } catch (error) {
    get().setNotice(error instanceof Error ? error.message : "Save failed");
    return false;
  }
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Where an export file went: the folder's Export subfolder (and whether it replaced a file there) or Downloads. */
export type SavedExport = { name: string; inFolder: boolean; where: string; replaced: boolean };

/**
 * Saves an export file: into the open folder's Export subfolder when the browser can write there (a file with the
 * same name is replaced), otherwise as a download. Returns where it went, for the message.
 */
export async function saveExportFile(blob: Blob, filename: string): Promise<SavedExport> {
  const folder = useEditorStore.getState().workspaceFolder;
  try {
    const written = await writeExportFile(folder, filename, blob);
    if (written) {
      useEditorStore.setState((state) => ({ folderRevision: state.folderRevision + 1 }));
      return { name: filename, inFolder: true, where: `${folder?.name}/Export`, replaced: written === "updated" };
    }
  } catch (error) {
    console.warn("Could not write the export into the folder; downloading it instead", error);
  }
  triggerBlobDownload(blob, filename);
  return { name: filename, inFolder: false, where: "Downloads", replaced: false };
}

/** " (updated 3 files and added 1 in game/Export)" for export messages; empty when the files were downloaded. */
export function describeSavedExports(results: SavedExport[]): string {
  const inFolder = results.filter((entry) => entry.inFolder);
  if (inFolder.length === 0) {
    return "";
  }
  const updated = inFolder.filter((entry) => entry.replaced).length;
  const added = inFolder.length - updated;
  const files = (count: number) => `${count} file${count === 1 ? "" : "s"}`;
  const parts = [];
  if (updated > 0) {
    parts.push(`updated ${files(updated)}`);
  }
  if (added > 0) {
    parts.push(updated > 0 ? `added ${added}` : `added ${files(added)}`);
  }
  return ` (${parts.join(" and ")} in ${inFolder[0].where})`;
}

const SIDEBAR_MODE_STORAGE_KEY = "openkoma-sidebar-mode";

function persistSidebarMode(mode: SidebarMode) {
  try {
    window.localStorage.setItem(SIDEBAR_MODE_STORAGE_KEY, mode);
  } catch {
    // Not important when storage is unavailable.
  }
}

function getInitialSidebarMode(): SidebarMode {
  try {
    const stored = window.localStorage.getItem(SIDEBAR_MODE_STORAGE_KEY);
    // The Claude tab only exists when the app runs on this computer.
    return stored === "folder" || (stored === "claude" && isLocalSite()) ? stored : "pages";
  } catch {
    return "pages";
  }
}

async function readJsonFromDirectory(directory: FileSystemDirectoryHandle, fileName: string): Promise<unknown> {
  const fileHandle = await directory.getFileHandle(fileName, { create: false });
  const file = await fileHandle.getFile();
  const text = await file.text();
  return JSON.parse(text) as unknown;
}

async function tryReadJsonFromDirectory(directory: FileSystemDirectoryHandle, fileName: string): Promise<unknown | null> {
  try {
    return await readJsonFromDirectory(directory, fileName);
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") {
      return null;
    }
    throw error;
  }
}

async function writeJsonToDirectory(directory: FileSystemDirectoryHandle, fileName: string, payload: unknown): Promise<void> {
  const fileHandle = await directory.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(JSON.stringify(payload, null, 2));
  await writable.close();
}

async function writeJsonToFileHandle(fileHandle: FileSystemFileHandle, payload: unknown): Promise<void> {
  const writable = await fileHandle.createWritable();
  await writable.write(JSON.stringify(payload, null, 2));
  await writable.close();
}

function sanitizePathSegments(relativePath: string): string[] | null {
  const cleaned = relativePath.replace(/\\/g, "/").trim();
  if (!cleaned) {
    return null;
  }
  const segments = cleaned.split("/").filter((segment) => segment.length > 0 && segment !== ".");
  if (segments.length === 0 || segments.some((segment) => segment === "..")) {
    return null;
  }
  return segments;
}

async function getDirectoryBySegments(
  root: FileSystemDirectoryHandle,
  segments: string[],
  create: boolean
): Promise<FileSystemDirectoryHandle> {
  let current = root;
  for (const segment of segments) {
    current = await current.getDirectoryHandle(segment, { create });
  }
  return current;
}

async function readBlobFromDirectoryByPath(
  root: FileSystemDirectoryHandle,
  relativePath: string
): Promise<Blob | null> {
  const segments = sanitizePathSegments(relativePath);
  if (!segments || segments.length === 0) {
    return null;
  }

  const fileName = segments[segments.length - 1];
  const directories = segments.slice(0, -1);

  try {
    const folder = directories.length > 0 ? await getDirectoryBySegments(root, directories, false) : root;
    const fileHandle = await folder.getFileHandle(fileName, { create: false });
    const file = await fileHandle.getFile();
    return await readIntoMemory(file);
  } catch {
    return null;
  }
}

async function writeBlobToDirectoryByPath(
  root: FileSystemDirectoryHandle,
  relativePath: string,
  blob: Blob
): Promise<void> {
  const segments = sanitizePathSegments(relativePath);
  if (!segments || segments.length === 0) {
    throw new Error("Invalid image path");
  }

  const fileName = segments[segments.length - 1];
  const directories = segments.slice(0, -1);
  const folder = directories.length > 0 ? await getDirectoryBySegments(root, directories, true) : root;
  const fileHandle = await folder.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();
}

function normalizeProjectAssetRef(ref: string | undefined): string | null {
  const raw = ref?.trim();
  if (!raw) {
    return null;
  }

  const withoutLeading = raw.replace(/^\.?\//, "");
  if (!withoutLeading.startsWith("images/") && !withoutLeading.startsWith("assets/")) {
    return null;
  }
  const segments = sanitizePathSegments(withoutLeading);
  if (!segments) {
    return null;
  }
  return segments.join("/");
}

function sanitizeFilenameSegment(value: string): string {
  const compact = safeDecodeURIComponent(value).replace(/[^\w.-]+/g, "_");
  return compact.replace(/^_+|_+$/g, "");
}

function splitFilename(value: string): { stem: string; ext: string } {
  const idx = value.lastIndexOf(".");
  if (idx <= 0 || idx === value.length - 1) {
    return { stem: value, ext: "" };
  }
  return {
    stem: value.slice(0, idx),
    ext: value.slice(idx).toLowerCase()
  };
}

function extensionFromMimeType(mimeType: string): string {
  const map: Record<string, string> = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/svg+xml": ".svg"
  };
  return map[mimeType.toLowerCase()] ?? ".png";
}

function inferFilenameFromRef(ref: string, blobType: string): string {
  let candidate = "";
  try {
    const url = new URL(ref, "http://localhost");
    const segment = url.pathname.split("/").filter(Boolean).pop() ?? "";
    candidate = segment;
  } catch {
    candidate = "";
  }

  const sanitized = sanitizeFilenameSegment(candidate || "image");
  const split = splitFilename(sanitized);
  const safeStem = split.stem || "image";
  const safeExt = split.ext || extensionFromMimeType(blobType);
  return `${safeStem}${safeExt}`;
}

function ensureUniqueAssetRef(
  preferred: string | undefined,
  ref: string,
  blobType: string,
  used: Set<string>
): string {
  const normalizedPreferred = normalizeProjectAssetRef(preferred);
  if (normalizedPreferred && !used.has(normalizedPreferred)) {
    used.add(normalizedPreferred);
    return normalizedPreferred;
  }

  const rawName = inferFilenameFromRef(ref, blobType);
  const split = splitFilename(rawName);
  const stem = split.stem || "image";
  const ext = split.ext || ".png";

  let index = 0;
  while (true) {
    const suffix = index === 0 ? "" : `_${index}`;
    const next = `images/${stem}${suffix}${ext}`;
    if (!used.has(next)) {
      used.add(next);
      return next;
    }
    index += 1;
  }
}

function collectImageOriginalRefs(value: unknown, output: Set<string>, key?: string): void {
  if (typeof value === "string") {
    if (key === "original") {
      const normalized = value.trim();
      if (normalized) {
        output.add(normalized);
      }
    }
    return;
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      collectImageOriginalRefs(entry, output);
    }
    return;
  }

  if (!isRecord(value)) {
    return;
  }

  for (const [entryKey, entryValue] of Object.entries(value)) {
    collectImageOriginalRefs(entryValue, output, entryKey);
  }
}

function mapImageOriginalRefs<T>(value: T, replacement: Map<string, string>, key?: string): T {
  if (typeof value === "string") {
    if (key === "original" && replacement.has(value)) {
      return replacement.get(value) as T;
    }
    return value as T;
  }

  if (Array.isArray(value)) {
    return value.map((entry) => mapImageOriginalRefs(entry, replacement)) as T;
  }

  if (!isRecord(value)) {
    return value;
  }

  const next: Record<string, unknown> = {};
  for (const [entryKey, entryValue] of Object.entries(value)) {
    next[entryKey] = mapImageOriginalRefs(entryValue, replacement, entryKey);
  }
  return next as T;
}

async function resolveImageBlobForSave(
  ref: string,
  sourceDirectory: FileSystemDirectoryHandle | undefined
): Promise<Blob | null> {
  const normalizedAssetRef = normalizeProjectAssetRef(ref);
  if (normalizedAssetRef && sourceDirectory) {
    const localBlob = await readBlobFromDirectoryByPath(sourceDirectory, normalizedAssetRef);
    if (localBlob) {
      return localBlob;
    }
  }

  if (!(ref.startsWith("blob:") || ref.startsWith("data:"))) {
    return null;
  }

  try {
    const response = await fetch(ref);
    if (!response.ok) {
      return null;
    }
    return await response.blob();
  } catch {
    return null;
  }
}

function revokeObjectUrls(urls: string[]): void {
  for (const url of urls) {
    if (!url.startsWith("blob:")) {
      continue;
    }
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignored
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeHistoryMessage(message: string | undefined): string {
  const trimmed = message?.trim();
  if (!trimmed) {
    return "Project modified";
  }
  return trimmed;
}

function createHistoryEntry(previous: Project, next: Project, message?: string): HistoryEntry | null {
  const forward = compare(previous, next);
  if (forward.length === 0) {
    return null;
  }
  const backward = compare(next, previous);
  return {
    forward,
    backward,
    message: normalizeHistoryMessage(message)
  };
}

function applyHistory(project: Project, operations: Operation[]): Project {
  const nextProject = applyPatch(cloneProject(project), operations, false, true).newDocument as Project;
  return normalizeLoadedProject(nextProject);
}

function normalizeNoticeText(notice: string | undefined): string | undefined {
  const trimmed = notice?.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed;
}

function formatNoticeTime(timestamp: number): string {
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}:${String(
    date.getSeconds()
  ).padStart(2, "0")}`;
}

function createNoticeEntry(text: string, timestamp = Date.now()): NoticeEntry {
  const safeTimestamp = Number.isFinite(timestamp) && timestamp > 0 ? Math.round(timestamp) : Date.now();
  return {
    id: `${safeTimestamp}-${Math.random().toString(36).slice(2, 10)}`,
    text,
    time: formatNoticeTime(safeTimestamp),
    timestamp: safeTimestamp
  };
}

function appendNoticeToHistory(noticeHistory: NoticeEntry[], notice: string | undefined): NoticeEntry[] {
  const normalized = normalizeNoticeText(notice);
  if (!normalized) {
    return noticeHistory;
  }
  return [createNoticeEntry(normalized), ...noticeHistory].slice(0, NOTICE_HISTORY_LIMIT);
}

function withNotice(state: Pick<EditorStore, "noticeHistory">, notice: string | undefined) {
  const normalized = normalizeNoticeText(notice);
  return {
    notice: normalized,
    noticeHistory: appendNoticeToHistory(state.noticeHistory, normalized)
  };
}

function sanitizeOperation(operation: unknown): Operation | null {
  if (!isRecord(operation)) {
    return null;
  }
  if (typeof operation.op !== "string" || typeof operation.path !== "string") {
    return null;
  }
  const normalized: Record<string, unknown> = {
    op: operation.op,
    path: operation.path
  };
  if ("value" in operation) {
    normalized.value = operation.value;
  }
  if (typeof operation.from === "string") {
    normalized.from = operation.from;
  }
  return normalized as unknown as Operation;
}

function sanitizeHistoryEntries(entries: unknown): HistoryEntry[] {
  if (!Array.isArray(entries)) {
    return [];
  }

  const output: HistoryEntry[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) {
      continue;
    }

    const forward = Array.isArray(entry.forward)
      ? entry.forward.map((operation) => sanitizeOperation(operation)).filter((operation): operation is Operation => Boolean(operation))
      : [];
    const backward = Array.isArray(entry.backward)
      ? entry.backward.map((operation) => sanitizeOperation(operation)).filter((operation): operation is Operation => Boolean(operation))
      : [];
    if (forward.length === 0 || backward.length === 0) {
      continue;
    }

    output.push({
      forward,
      backward,
      message: normalizeHistoryMessage(typeof entry.message === "string" ? entry.message : undefined)
    });
  }

  return output;
}

function sanitizeNoticeHistory(input: unknown): NoticeEntry[] {
  if (!Array.isArray(input)) {
    return [];
  }

  const output: NoticeEntry[] = [];
  for (const entry of input) {
    if (!isRecord(entry)) {
      continue;
    }

    const text = normalizeNoticeText(
      typeof entry.text === "string" ? entry.text : typeof entry.message === "string" ? entry.message : undefined
    );
    if (!text) {
      continue;
    }

    const rawTimestamp =
      typeof entry.timestamp === "number"
        ? entry.timestamp
        : typeof entry.createdAt === "number"
          ? entry.createdAt
          : typeof entry.at === "string"
            ? Date.parse(entry.at)
            : Number.NaN;

    const timestamp = Number.isFinite(rawTimestamp) && rawTimestamp > 0 ? Math.round(rawTimestamp) : Date.now();
    const id = typeof entry.id === "string" && entry.id.trim() ? entry.id : `${timestamp}-${output.length}`;
    const time = typeof entry.time === "string" && entry.time.trim() ? entry.time : formatNoticeTime(timestamp);

    output.push({
      id,
      text,
      time,
      timestamp
    });
  }

  return output.slice(0, NOTICE_HISTORY_LIMIT);
}

function usesLegacyImageFormat(layout: LegacyProject): boolean {
  const pages = Array.isArray(layout.pages) ? layout.pages : [{ panels: layout.panels }];
  return pages.some((page) => Array.isArray(page?.panels) && page.panels.some((panel) => isRecord(panel) && !Array.isArray(panel.images)));
}

function normalizeLoadedState(raw: unknown): NormalizedLoadedState | null {
  if (!isRecord(raw)) {
    return null;
  }

  const stored = raw as StoredProjectDocument;
  const hasV2Envelope =
    stored.format === PROJECT_FILE_FORMAT ||
    "layout" in stored ||
    "history" in stored ||
    "memories" in stored ||
    "historyPast" in stored ||
    "historyFuture" in stored;

  if (!hasV2Envelope) {
    return {
      project: normalizeLoadedProject(stored as LegacyProject),
      historyPast: [],
      historyFuture: [],
      noticeHistory: [],
      source: "legacy"
    };
  }

  const layoutCandidate = (isRecord(stored.layout) ? stored.layout : isRecord(stored.project) ? stored.project : stored) as LegacyProject;
  const historyContainer = isRecord(stored.history) ? stored.history : undefined;
  const historyPast = sanitizeHistoryEntries(historyContainer?.past ?? stored.historyPast).slice(-HISTORY_LIMIT);
  const historyFuture = sanitizeHistoryEntries(historyContainer?.future ?? stored.historyFuture).slice(0, HISTORY_LIMIT);
  const memories = sanitizeNoticeHistory(stored.memories ?? stored.noticeHistory);
  // Undo steps from the old image format would point at data that no longer exists, so they are dropped.
  const convertedFromOldImages = usesLegacyImageFormat(layoutCandidate);

  return {
    project: normalizeLoadedProject(layoutCandidate),
    historyPast: convertedFromOldImages ? [] : historyPast,
    historyFuture: convertedFromOldImages ? [] : historyFuture,
    noticeHistory: memories,
    source: "v2"
  };
}

function mergeProjectAndHistoryDocuments(layoutRaw: unknown, historyRaw: unknown | null): unknown {
  if (!isRecord(layoutRaw) || !isRecord(historyRaw)) {
    return layoutRaw;
  }

  const historyLog = historyRaw as StoredHistoryLogDocument;
  const merged: StoredProjectDocument = {
    ...(layoutRaw as StoredProjectDocument)
  };

  const hasHistoryPayload = "history" in historyLog || "historyPast" in historyLog || "historyFuture" in historyLog;
  if (hasHistoryPayload) {
    const historyContainer = isRecord(historyLog.history) ? historyLog.history : undefined;
    if (historyContainer) {
      merged.history = historyContainer;
    } else {
      delete merged.history;
    }
    merged.historyPast = historyLog.historyPast;
    merged.historyFuture = historyLog.historyFuture;
  }

  const hasNoticePayload = "memories" in historyLog || "noticeHistory" in historyLog;
  if (hasNoticePayload) {
    merged.memories = historyLog.memories ?? historyLog.noticeHistory;
  }

  return merged;
}

function createPersistedProjectDocument(state: Pick<EditorStore, "project" | "historyPast" | "historyFuture" | "noticeHistory">): PersistedProjectDocumentV2 {
  return {
    format: PROJECT_FILE_FORMAT,
    version: PROJECT_FILE_VERSION,
    savedAt: new Date().toISOString(),
    layout: cloneProject(state.project),
    history: {
      past: structuredClone(state.historyPast),
      future: structuredClone(state.historyFuture)
    },
    memories: structuredClone(state.noticeHistory)
  };
}

function createPersistedProjectLayoutDocument(document: PersistedProjectDocumentV2): PersistedProjectLayoutDocument {
  return {
    format: document.format,
    version: document.version,
    savedAt: document.savedAt,
    layout: document.layout
  };
}

function createPersistedHistoryLogDocument(document: PersistedProjectDocumentV2): PersistedHistoryLogDocument {
  return {
    format: HISTORY_LOG_FORMAT,
    version: HISTORY_LOG_VERSION,
    savedAt: document.savedAt,
    history: document.history,
    memories: document.memories
  };
}

type MaterializedSaveResult = {
  document: PersistedProjectDocumentV2;
  runtimeAssetRefMap: Record<string, string>;
  unresolvedRefs: string[];
};

type MaterializedFileExportResult = {
  document: PersistedProjectDocumentV2;
  unresolvedRefs: string[];
};

async function materializeProjectAssetsForSave(
  baseDocument: PersistedProjectDocumentV2,
  destinationDirectory: FileSystemDirectoryHandle,
  sourceDirectory: FileSystemDirectoryHandle | undefined,
  existingMap: Record<string, string>
): Promise<MaterializedSaveResult> {
  const refs = new Set<string>();
  collectImageOriginalRefs(baseDocument.layout, refs);
  collectImageOriginalRefs(baseDocument.history, refs);

  const usedAssetRefs = new Set<string>();
  const replacement = new Map<string, string>();
  const runtimeAssetRefMap: Record<string, string> = {};
  const unresolvedRefs: string[] = [];

  for (const ref of refs) {
    const blob = await resolveImageBlobForSave(ref, sourceDirectory);
    if (!blob) {
      unresolvedRefs.push(ref);
      continue;
    }

    const preferred = existingMap[ref] ?? normalizeProjectAssetRef(ref) ?? undefined;
    const assetRef = ensureUniqueAssetRef(preferred, ref, blob.type, usedAssetRefs);
    await writeBlobToDirectoryByPath(destinationDirectory, assetRef, blob);
    replacement.set(ref, assetRef);
    runtimeAssetRefMap[ref] = assetRef;
  }

  return {
    document: {
      ...baseDocument,
      layout: mapImageOriginalRefs(baseDocument.layout, replacement),
      history: mapImageOriginalRefs(baseDocument.history, replacement)
    },
    runtimeAssetRefMap,
    unresolvedRefs
  };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string" && reader.result) {
        resolve(reader.result);
        return;
      }
      reject(new Error("Unable to export image data"));
    };
    reader.onerror = () => reject(new Error("Failed to read image data"));
    reader.readAsDataURL(blob);
  });
}

async function materializeProjectAssetsForFileExport(
  baseDocument: PersistedProjectDocumentV2,
  sourceDirectory: FileSystemDirectoryHandle | undefined
): Promise<MaterializedFileExportResult> {
  const refs = new Set<string>();
  collectImageOriginalRefs(baseDocument.layout, refs);
  collectImageOriginalRefs(baseDocument.history, refs);

  const replacement = new Map<string, string>();
  const unresolvedRefs: string[] = [];

  for (const ref of refs) {
    const blob = await resolveImageBlobForSave(ref, sourceDirectory);
    if (!blob) {
      unresolvedRefs.push(ref);
      continue;
    }

    replacement.set(ref, await blobToDataUrl(blob));
  }

  // An unreadable image that is only in the undo steps must not stop the project from being saved: the file then has no undo steps.
  const layoutRefs = new Set<string>();
  collectImageOriginalRefs(baseDocument.layout, layoutRefs);
  const historyRefs = new Set<string>();
  collectImageOriginalRefs(baseDocument.history, historyRefs);
  const historyIsReadable = !unresolvedRefs.some((ref) => historyRefs.has(ref));

  return {
    document: {
      ...baseDocument,
      layout: mapImageOriginalRefs(baseDocument.layout, replacement),
      history: historyIsReadable ? mapImageOriginalRefs(baseDocument.history, replacement) : { past: [], future: [] }
    },
    unresolvedRefs: unresolvedRefs.filter((ref) => layoutRefs.has(ref))
  };
}

/** Says which images on the pages could not be read, so the user can replace them. */
function describeUnreadableImages(project: Project, refs: string[]): string {
  const unreadable = new Set(refs);
  const names = new Set<string>();
  for (const page of project.pages) {
    for (const item of [...page.images, ...page.panels.flatMap((panel) => panel.images)]) {
      if (unreadable.has(item.image.original.trim())) {
        names.add(`${item.name} (${page.name})`);
      }
    }
  }
  const shown = [...names].slice(0, 5).join(", ");
  const more = names.size > 5 ? `, and ${names.size - 5} more` : "";
  return `Not saved: these images can no longer be read: ${shown}${more}. Replace them with their files, then save again`;
}

function appendTransientObjectUrl(urls: string[], url: string): string[] {
  if (!url.startsWith("blob:") || urls.includes(url)) {
    return urls;
  }
  return [...urls, url];
}


type MaterializedLoadResult = {
  project: Project;
  historyPast: HistoryEntry[];
  historyFuture: HistoryEntry[];
  runtimeAssetRefMap: Record<string, string>;
  objectUrls: string[];
  missingAssetRefs: string[];
};

async function materializeProjectAssetsForLoad(
  loaded: Pick<NormalizedLoadedState, "project" | "historyPast" | "historyFuture">,
  directory: FileSystemDirectoryHandle
): Promise<MaterializedLoadResult> {
  const refs = new Set<string>();
  collectImageOriginalRefs(loaded.project, refs);
  collectImageOriginalRefs(loaded.historyPast, refs);
  collectImageOriginalRefs(loaded.historyFuture, refs);

  const replacement = new Map<string, string>();
  const runtimeAssetRefMap: Record<string, string> = {};
  const objectUrls: string[] = [];
  const missingAssetRefs: string[] = [];

  for (const ref of refs) {
    const normalizedRef = normalizeProjectAssetRef(ref);
    if (!normalizedRef) {
      continue;
    }

    const blob = await readBlobFromDirectoryByPath(directory, normalizedRef);
    if (!blob) {
      missingAssetRefs.push(normalizedRef);
      continue;
    }

    const objectUrl = URL.createObjectURL(blob);
    replacement.set(ref, objectUrl);
    runtimeAssetRefMap[objectUrl] = normalizedRef;
    objectUrls.push(objectUrl);
  }

  return {
    project: mapImageOriginalRefs(loaded.project, replacement),
    historyPast: mapImageOriginalRefs(loaded.historyPast, replacement),
    historyFuture: mapImageOriginalRefs(loaded.historyFuture, replacement),
    runtimeAssetRefMap,
    objectUrls,
    missingAssetRefs
  };
}

type ReboundRuntimeAssetResult = {
  project: Project;
  historyPast: HistoryEntry[];
  historyFuture: HistoryEntry[];
  runtimeAssetRefMap: Record<string, string>;
  objectUrls: string[];
  missingAssetRefs: string[];
};

async function rebindRuntimeAssetRefsFromDirectory(
  runtime: Pick<EditorStore, "project" | "historyPast" | "historyFuture">,
  directory: FileSystemDirectoryHandle,
  runtimeToAssetRefMap: Record<string, string>
): Promise<ReboundRuntimeAssetResult> {
  const replacement = new Map<string, string>();
  const runtimeAssetRefMap: Record<string, string> = {};
  const objectUrls: string[] = [];
  const missingAssetRefs: string[] = [];

  for (const [runtimeRef, rawAssetRef] of Object.entries(runtimeToAssetRefMap)) {
    const normalizedAssetRef = normalizeProjectAssetRef(rawAssetRef) ?? sanitizePathSegments(rawAssetRef)?.join("/");
    if (!normalizedAssetRef) {
      missingAssetRefs.push(rawAssetRef);
      continue;
    }

    const blob = await readBlobFromDirectoryByPath(directory, normalizedAssetRef);
    if (!blob) {
      missingAssetRefs.push(normalizedAssetRef);
      continue;
    }

    const objectUrl = URL.createObjectURL(blob);
    replacement.set(runtimeRef, objectUrl);
    runtimeAssetRefMap[objectUrl] = normalizedAssetRef;
    objectUrls.push(objectUrl);
  }

  return {
    project: mapImageOriginalRefs(runtime.project, replacement),
    historyPast: mapImageOriginalRefs(runtime.historyPast, replacement),
    historyFuture: mapImageOriginalRefs(runtime.historyFuture, replacement),
    runtimeAssetRefMap,
    objectUrls,
    missingAssetRefs
  };
}

const HISTORY_MERGE_WINDOW_MS = 1000;
let lastMergeableHistory: { entry: HistoryEntry; key: string; time: number } | null = null;

/**
 * Adds an undo step. When `mergeKey` matches the previous step and it happened less than a second ago,
 * the two steps are combined, so typing a label or tapping arrow keys becomes one undo step instead of many.
 */
function withHistory(
  state: Pick<EditorStore, "project" | "historyPast" | "noticeHistory">,
  requestedProject: Project,
  message?: string,
  mergeKey?: string
) {
  // Webtoon chapters grow and shrink with their content, as part of the same undo step.
  const { project: nextProject, overLimit } = fitChapterHeights(requestedProject);
  const now = Date.now();
  const previousEntry = state.historyPast[state.historyPast.length - 1];
  const canMerge =
    mergeKey !== undefined &&
    previousEntry !== undefined &&
    lastMergeableHistory !== null &&
    lastMergeableHistory.entry === previousEntry &&
    lastMergeableHistory.key === mergeKey &&
    now - lastMergeableHistory.time < HISTORY_MERGE_WINDOW_MS;

  const baseProject = canMerge ? applyHistory(state.project, previousEntry.backward) : state.project;
  const basePast = canMerge ? state.historyPast.slice(0, -1) : state.historyPast;
  const entry = createHistoryEntry(baseProject, nextProject, message);
  if (!entry) {
    if (canMerge) {
      // The merged edits cancel out (e.g. nudged left then right): drop the step entirely.
      lastMergeableHistory = null;
      return {
        project: nextProject,
        historyPast: basePast,
        historyFuture: [] as HistoryEntry[]
      };
    }
    return null;
  }

  lastMergeableHistory = mergeKey !== undefined ? { entry, key: mergeKey, time: now } : null;

  const nextPast = [...basePast, entry];
  if (nextPast.length > HISTORY_LIMIT) {
    nextPast.shift();
  }

  // A merged step already logged its message, so only log the first one.
  const noticeState: Partial<ReturnType<typeof withNotice>> = canMerge ? {} : withNotice(state, entry.message);
  return {
    project: nextProject,
    historyPast: nextPast,
    historyFuture: [] as HistoryEntry[],
    ...noticeState,
    ...(overLimit
      ? withNotice(
          { noticeHistory: noticeState.noticeHistory ?? state.noticeHistory },
          `A chapter can be at most ${CHAPTER_MAX_HEIGHT.toLocaleString("en-US")} px tall; anything lower is cut off. Start a new chapter for the rest`
        )
      : {})
  };
}

function describePanelPatch(patch: Partial<Panel>): string {
  if ("images" in patch) {
    return "Updated panel images";
  }

  if ("shape" in patch && !("x" in patch || "y" in patch || "width" in patch || "height" in patch || "rotation" in patch)) {
    return "Adjusted panel skew";
  }

  if ("rotation" in patch && !("x" in patch || "y" in patch || "width" in patch || "height" in patch)) {
    return "Adjusted panel tilt";
  }

  if ("x" in patch || "y" in patch || "width" in patch || "height" in patch || "rotation" in patch || "shape" in patch) {
    return "Adjusted panel position, size, or tilt";
  }

  if ("borderWidth" in patch || "borderRadius" in patch || "borderColor" in patch || "gap" in patch) {
    return "Modified panel style";
  }

  return "Updated panel";
}

function describeBubblePatch(patch: Partial<Bubble>): string {
  if ("tail" in patch) {
    return patch.tail ? "Adjusted speech bubble tail" : "Removed speech bubble tail";
  }

  if ("text" in patch) {
    return "Edited text content";
  }

  if ("x" in patch || "y" in patch || "width" in patch || "height" in patch) {
    return "Adjusted text box position or size";
  }

  if (
    "type" in patch ||
    "direction" in patch ||
    "fontSize" in patch ||
    "fontFamily" in patch ||
    "textColor" in patch ||
    "background" in patch ||
    "borderColor" in patch ||
    "borderWidth" in patch
  ) {
    return "Modified text style";
  }

  return "Updated text";
}

function bubbleTypeLabel(type: BubbleType): string {
  if (type === "rect") {
    return "rectangular text box";
  }
  if (type === "rounded") {
    return "rounded text box";
  }
  return "circular text box";
}

function isLocalImageRef(ref: string | undefined): ref is string {
  const normalized = ref?.trim();
  if (!normalized) {
    return false;
  }

  return normalized.startsWith("blob:") || normalized.startsWith("data:") || normalizeProjectAssetRef(normalized) !== null;
}

function sanitizePanelImage(image: Panel["image"]): Panel["image"] {
  if (!image || !isLocalImageRef(image.original)) {
    return undefined;
  }

  const naturalWidth = Number(image.naturalWidth);
  const naturalHeight = Number(image.naturalHeight);
  const crop = image.crop;

  return {
    original: image.original.trim(),
    naturalWidth: Number.isFinite(naturalWidth) && naturalWidth > 0 ? Math.round(naturalWidth) : undefined,
    naturalHeight: Number.isFinite(naturalHeight) && naturalHeight > 0 ? Math.round(naturalHeight) : undefined,
    mimeType: typeof image.mimeType === "string" && image.mimeType.trim() ? image.mimeType.trim() : undefined,
    preserveTransparency: shouldPreserveImageTransparency(image),
    placeholder: typeof image.placeholder === "string" ? normalizePlaceholderName(image.placeholder) : undefined,
    crop:
      crop &&
      Number.isFinite(crop.x) &&
      Number.isFinite(crop.y) &&
      Number.isFinite(crop.width) &&
      Number.isFinite(crop.height) &&
      Number.isFinite(crop.scale)
        ? {
            x: crop.x,
            y: crop.y,
            width: crop.width,
            height: crop.height,
            scale: clamp(crop.scale, 0.1, 4)
          }
        : undefined
  };
}

function sanitizePanelImageLayer(layer: Partial<PanelImageLayer> | undefined): PanelImageLayer | undefined {
  const image = sanitizePanelImage(layer?.image);
  if (!image) {
    return undefined;
  }

  const finite = (value: number | undefined, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) ? value : fallback;

  return {
    id: typeof layer?.id === "string" && layer.id ? layer.id : uuidv4(),
    name: typeof layer?.name === "string" && layer.name.trim() ? layer.name.trim() : "Image Layer",
    image,
    x: finite(layer?.x, 0),
    y: finite(layer?.y, 0),
    scale: clamp(finite(layer?.scale, 1), 0.1, 4),
    opacity: clamp(finite(layer?.opacity, 1), 0, 1)
  };
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function sanitizeImageItem(item: Partial<ImageItem> | undefined): ImageItem | undefined {
  const image = sanitizePanelImage(item?.image);
  if (!image) {
    return undefined;
  }
  return {
    id: typeof item?.id === "string" && item.id ? item.id : uuidv4(),
    name: typeof item?.name === "string" && item.name.trim() ? item.name.slice(0, 200) : image.placeholder?.trim() || "Image",
    image,
    x: finiteNumber(item?.x, 0),
    y: finiteNumber(item?.y, 0),
    width: Math.max(1, finiteNumber(item?.width, image.naturalWidth ?? 200)),
    height: Math.max(1, finiteNumber(item?.height, image.naturalHeight ?? 200)),
    rotation: normalizePanelRotation(finiteNumber(item?.rotation, 0)),
    flipX: item?.flipX === true,
    flipY: item?.flipY === true,
    opacity: clamp(finiteNumber(item?.opacity, 1), 0, 1),
    fill: item?.fill === true ? true : undefined,
    temporary: item?.temporary === true ? true : undefined
  };
}

/** Adds a copy of a page-space image on top of the active page's images, moved by `offset`, and selects it. */
function insertImageCopy(state: EditorStore, item: ImageItem, offset: number, message: string): Partial<EditorStore> | null {
  const copy: ImageItem = { ...structuredClone(item), id: uuidv4(), x: item.x + offset, y: item.y + offset };
  const nextProject = updateActivePage(state.project, (page) => ({ ...page, images: [...page.images, copy] }));
  const historyState = withHistory(state, nextProject, message);
  return historyState ? { ...historyState, selection: imageSelection({ imageId: copy.id }) } : null;
}

function createImageItem(image: NonNullable<Panel["image"]>, name: string, box: { x: number; y: number; width: number; height: number }, fill = false): ImageItem {
  return {
    id: uuidv4(),
    name: name.trim() || "Image",
    image,
    x: box.x,
    y: box.y,
    width: Math.max(1, box.width),
    height: Math.max(1, box.height),
    rotation: 0,
    flipX: false,
    flipY: false,
    opacity: 1,
    fill: fill || undefined
  };
}

/**
 * Older projects had a base image (always covering the panel) plus layers on top.
 * The base image becomes a "fill" image and each layer becomes a normal image with the same position and size.
 */
function convertLegacyPanelImages(panel: Panel): ImageItem[] {
  const items: ImageItem[] = [];
  const base = sanitizePanelImage(panel.image);
  const legacyLabel = typeof panel.placeholder === "string" ? panel.placeholder.trim() : "";
  const baseImage = base ?? (legacyLabel ? createPlaceholderImage(legacyLabel, getPanelFrameRatio(panel)) : undefined);
  if (baseImage) {
    const box = getFillLayout({ ...panel, images: [] }, baseImage) ?? { x: 0, y: 0, width: panel.width, height: panel.height };
    items.push(createImageItem(baseImage, baseImage.placeholder ?? "Background", box, true));
  }

  for (const rawLayer of Array.isArray(panel.imageLayers) ? panel.imageLayers : []) {
    const layer = sanitizePanelImageLayer(rawLayer);
    if (!layer) {
      continue;
    }
    const layout = getPanelImageLayerLayout({ ...panel, images: [] }, layer, {
      width: layer.image.naturalWidth ?? panel.width,
      height: layer.image.naturalHeight ?? panel.height
    });
    const item = createImageItem(layer.image, layer.name, layout ?? { x: 0, y: 0, width: panel.width, height: panel.height });
    items.push({ ...item, id: layer.id, opacity: layer.opacity });
  }
  return items;
}

function sanitizePanel(panel: Panel): Panel {
  const images = Array.isArray(panel.images)
    ? panel.images.map((item) => sanitizeImageItem(item)).filter((item): item is ImageItem => Boolean(item))
    : convertLegacyPanelImages(panel);

  return createPanel({
    id: panel.id,
    x: panel.x,
    y: panel.y,
    width: panel.width,
    height: panel.height,
    rotation: panel.rotation,
    shape: panel.shape,
    borderColor: panel.borderColor,
    borderRadius: Math.max(0, panel.borderRadius),
    borderWidth: Math.max(0, panel.borderWidth),
    gap: Math.max(0, panel.gap),
    images,
    parentId: panel.parentId
  });
}

function sanitizeBubble(bubble: Partial<Bubble> | undefined): Bubble {
  const safeType = bubble?.type === "rounded" || bubble?.type === "circle" || bubble?.type === "rect" ? bubble.type : "rect";

  return createBubbleFactory(safeType, {
    id: bubble?.id,
    x: Number.isFinite(bubble?.x) ? bubble?.x : 120,
    y: Number.isFinite(bubble?.y) ? bubble?.y : 120,
    width: Number.isFinite(bubble?.width) ? bubble?.width : undefined,
    height: Number.isFinite(bubble?.height) ? bubble?.height : undefined,
    text: typeof bubble?.text === "string" ? bubble.text : undefined,
    direction: bubble?.direction === "vertical" ? "vertical" : "horizontal",
    fontSize: Number.isFinite(bubble?.fontSize) ? bubble?.fontSize : undefined,
    fontFamily: typeof bubble?.fontFamily === "string" && bubble.fontFamily.trim() ? bubble.fontFamily : undefined,
    textColor: normalizeHexColor(bubble?.textColor, DEFAULT_BUBBLE_TEXT_COLOR),
    background: typeof bubble?.background === "string" && bubble.background.trim() ? bubble.background : undefined,
    borderColor: typeof bubble?.borderColor === "string" && bubble.borderColor.trim() ? bubble.borderColor : undefined,
    borderWidth: Number.isFinite(bubble?.borderWidth) ? bubble?.borderWidth : undefined,
    tail: bubble?.tail
  });
}

function sanitizeCanvas(canvas: Partial<ProjectPage["canvas"]> | undefined): ProjectPage["canvas"] {
  const fallback = createCanvasFromPreset("A4");
  const width = Number(canvas?.width ?? fallback.width);
  const height = Number(canvas?.height ?? fallback.height);
  const dpi = Number(canvas?.dpi ?? fallback.dpi);
  const preset = canvas?.preset;

  return {
    width: Math.max(240, Math.round(Number.isFinite(width) ? width : fallback.width)),
    height: Math.max(240, Math.round(Number.isFinite(height) ? height : fallback.height)),
    dpi: Math.max(72, Math.round(Number.isFinite(dpi) ? dpi : fallback.dpi ?? 300)),
    preset: preset === "A3" || preset === "A4" || preset === "custom" ? preset : "custom"
  };
}

/** The chapter column of the selected panel, image or text box (column 0 when nothing is selected). */
function getSelectionLane(state: Pick<EditorStore, "selection">, page: ProjectPage): number {
  const selection = state.selection;
  if (!selection) {
    return 0;
  }
  if (selection.kind === "panel") {
    const panel = page.panels.find((entry) => entry.id === selection.id);
    return panel ? getPanelLane(page, panel) : 0;
  }
  if (selection.kind === "bubble") {
    const bubble = page.bubbles.find((entry) => entry.id === selection.id);
    return bubble ? getLaneAt(page, bubble.x + bubble.width / 2) : 0;
  }
  const panel = selection.panelId ? page.panels.find((entry) => entry.id === selection.panelId) : undefined;
  if (panel) {
    return getPanelLane(page, panel);
  }
  const item = page.images.find((entry) => entry.id === selection.id);
  return item ? getLaneAt(page, item.x + item.width / 2) : 0;
}

function sanitizePage(page: Partial<ProjectPage> | undefined, index: number): ProjectPage {
  const fallbackName = `Page ${index + 1}`;
  const safePanels = Array.isArray(page?.panels) ? page.panels.map((entry) => sanitizePanel(entry)) : [];
  const safeBubbles = Array.isArray(page?.bubbles) ? page.bubbles.map((entry) => sanitizeBubble(entry)) : [];
  const safeImages = Array.isArray(page?.images)
    ? page.images.map((item) => sanitizeImageItem(item)).filter((item): item is ImageItem => Boolean(item))
    : [];

  return {
    id: page?.id || uuidv4(),
    name: (typeof page?.name === "string" && page.name.trim()) || fallbackName,
    ...(page?.kind === "chapter" ? { kind: "chapter" as const } : {}),
    ...(page?.kind === "chapter" && typeof page.laneWidth === "number" && page.laneWidth >= 24 ? { laneWidth: page.laneWidth } : {}),
    ...(page?.kind === "chapter" && sanitizeFlow(page.flow) ? { flow: sanitizeFlow(page.flow) } : {}),
    canvas: sanitizeCanvas(page?.canvas),
    panels: safePanels,
    images: safeImages,
    bubbles: safeBubbles
  };
}

function normalizeLoadedProject(loaded: LegacyProject): Project {
  if (Array.isArray(loaded.pages) && loaded.pages.length > 0) {
    const pages = loaded.pages.map((page, index) => sanitizePage(page, index));
    const activePageId =
      loaded.activePageId && pages.some((page) => page.id === loaded.activePageId) ? loaded.activePageId : pages[0].id;
    return {
      id: loaded.id || uuidv4(),
      name: (typeof loaded.name === "string" && loaded.name.trim()) || "Untitled Project",
      pages,
      activePageId,
      suggestions: sanitizeSuggestions(loaded.suggestions, sanitizePanelImage)
    };
  }

  const fallbackPage = sanitizePage(
    {
      id: uuidv4(),
      name: "Page 1",
      canvas: loaded.canvas,
      panels: loaded.panels,
      bubbles: loaded.bubbles
    },
    0
  );

  if (fallbackPage.panels.length === 0) {
    fallbackPage.panels = [
      createPanel({
        x: 40,
        y: 40,
        width: fallbackPage.canvas.width - 80,
        height: fallbackPage.canvas.height - 80
      })
    ];
  }

  return {
    id: loaded.id || uuidv4(),
    name: (typeof loaded.name === "string" && loaded.name.trim()) || "Untitled Project",
    pages: [fallbackPage],
    activePageId: fallbackPage.id
  };
}

function collectProjectTextColors(project: Project): string[] {
  const bubbleColors = project.pages
    .flatMap((page) => page.bubbles)
    .map((bubble) => bubble.textColor);

  return mergeRecentHexColors(bubbleColors, [DEFAULT_BUBBLE_TEXT_COLOR]);
}

function getActivePageIndex(project: Project): number {
  if (project.pages.length === 0) {
    return -1;
  }
  const found = project.pages.findIndex((page) => page.id === project.activePageId);
  return found >= 0 ? found : 0;
}

export function getActivePage(project: Project): ProjectPage {
  const index = getActivePageIndex(project);
  if (index >= 0) {
    return project.pages[index];
  }
  return createProjectPage({ name: "Page 1" });
}

function updatePageAt(project: Project, index: number, updater: (page: ProjectPage) => ProjectPage): Project {
  if (index < 0 || index >= project.pages.length) {
    return project;
  }

  const nextPages = project.pages.map((page, pageIndex) => {
    if (pageIndex !== index) {
      return page;
    }
    return updater(page);
  });

  return {
    ...project,
    pages: nextPages,
    activePageId: nextPages[index].id
  };
}

function updateActivePage(project: Project, updater: (page: ProjectPage) => ProjectPage): Project {
  return updatePageAt(project, getActivePageIndex(project), updater);
}

function updateProjectPanelById(project: Project, id: string, updater: (panel: Panel) => Panel): Project | null {
  let touched = false;

  const nextPages = project.pages.map((page) => {
    let pageTouched = false;
    const nextPanels = page.panels.map((panel) => {
      if (panel.id !== id) {
        return panel;
      }
      touched = true;
      pageTouched = true;
      return updater(panel);
    });

    if (!pageTouched) {
      return page;
    }

    return {
      ...page,
      panels: nextPanels
    };
  });

  if (!touched) {
    return null;
  }

  return {
    ...project,
    pages: nextPages
  };
}

function findPanel(project: Project, id: string): Panel | undefined {
  for (const page of project.pages) {
    const panel = page.panels.find((entry) => entry.id === id);
    if (panel) {
      return panel;
    }
  }
  return undefined;
}

function getPanelFrameRatio(panel: Pick<Panel, "width" | "height" | "gap" | "shape">): number {
  const clipBounds = getPanelImageClipBounds(panel);
  return clipBounds.width / clipBounds.height;
}

function normalizeCropToRatio(
  crop: CropConfig,
  naturalWidth: number,
  naturalHeight: number,
  ratio: number
): CropConfig {
  const safeRatio = Math.max(0.001, ratio);
  let width = clamp(crop.width, 1, naturalWidth);
  let height = clamp(crop.height, 1, naturalHeight);
  const centerX = crop.x + width / 2;
  const centerY = crop.y + height / 2;

  if (width / Math.max(height, 0.001) >= safeRatio) {
    height = width / safeRatio;
  } else {
    width = height * safeRatio;
  }

  const fitScale = Math.min(1, naturalWidth / Math.max(width, 1), naturalHeight / Math.max(height, 1));
  width = Math.max(1, width * fitScale);
  height = Math.max(1, height * fitScale);

  return {
    x: clamp(centerX - width / 2, 0, Math.max(0, naturalWidth - width)),
    y: clamp(centerY - height / 2, 0, Math.max(0, naturalHeight - height)),
    width,
    height,
    scale: clamp(crop.scale, 0.1, 4)
  };
}

/** The name of an undo step that Claude made in Auto mode. */
function describeClaudeStep(text: string): string {
  const short = text.trim().replace(/\s+/g, " ");
  return `Claude: ${short.length > 80 ? `${short.slice(0, 80)}…` : short || "changed the page"}`;
}

/** Pictures that Claude takes from the folder are object URLs; remember them, so they are freed when another project opens. */
function keepSuggestedPictures(state: Pick<EditorStore, "transientObjectUrls">, input: LayoutSuggestionInput): string[] {
  return input.changes
    .flatMap((change) => ((change.op === "add_image" || change.op === "replace_image") && change.image ? [change.image.original] : []))
    .reduce(appendTransientObjectUrl, state.transientObjectUrls);
}

/**
 * Saves a copy of the open project into the folder's Backup subfolder. Returns its path, or null when no folder is open
 * that the browser can write to. Needs a click from the user when the browser has to ask for permission.
 */
async function backupProject(): Promise<string | null> {
  const state = useEditorStore.getState();
  const folder = state.workspaceFolder;
  if (!folder?.handle) {
    return null;
  }
  if (!(await ensureFolderPermission(folder.handle, true))) {
    throw new Error(`OpenKoma may not write to ${folder.name}`);
  }
  const { document, unresolvedRefs } = await materializeProjectAssetsForFileExport(
    createPersistedProjectDocument(state),
    state.projectDirectoryHandle
  );
  if (unresolvedRefs.length > 0) {
    throw new Error(`${unresolvedRefs.length} images could not be read`);
  }
  return writeBackupFile(folder.handle, sanitizeDownloadFilename(state.project.name), PROJECT_JSON_EXPORT_SUFFIX, JSON.stringify(document));
}

/** How a layout suggestion would change its page (for the canvas preview). */
export function getLayoutPreview(project: Project, suggestion: LayoutSuggestion) {
  return getLayoutPreviewWith(project, suggestion, replacePanel);
}

function replacePanel(panels: Panel[], id: string, patch: Partial<Panel>): Panel[] {
  return panels.map((panel) => {
    if (panel.id !== id) {
      return panel;
    }

    const nextPanel = sanitizePanel({ ...panel, ...patch });
    const previousRatio = getPanelFrameRatio(panel);
    const nextRatio = getPanelFrameRatio(nextPanel);
    if (Math.abs(previousRatio - nextRatio) < 0.000001) {
      return nextPanel;
    }

    // Fill images keep covering the panel: adjust their crop to the panel's new proportions.
    return {
      ...nextPanel,
      images: nextPanel.images.map((item) => {
        if (!item.fill || !item.image.crop) {
          return item;
        }
        const naturalWidth = Math.max(1, item.image.naturalWidth ?? nextPanel.width);
        const naturalHeight = Math.max(1, item.image.naturalHeight ?? nextPanel.height);
        return {
          ...item,
          image: { ...item.image, crop: normalizeCropToRatio(item.image.crop, naturalWidth, naturalHeight, nextRatio) }
        };
      })
    };
  });
}

const PASTE_OFFSET = 40;

function clonePanelWithNewIds(panel: Panel, offset: number): Panel {
  const copy = structuredClone(panel);
  return {
    ...copy,
    id: uuidv4(),
    x: panel.x + offset,
    y: panel.y + offset,
    parentId: undefined,
    images: copy.images.map((item) => ({ ...item, id: uuidv4() }))
  };
}

function cloneBubbleWithNewId(bubble: Bubble, offset: number): Bubble {
  return {
    ...structuredClone(bubble),
    id: uuidv4(),
    x: bubble.x + offset,
    y: bubble.y + offset
  };
}

/** Adds a copied panel or text box to the active page and selects it. */
function insertClonedItem(
  state: EditorStore,
  item: { kind: "panel"; panel: Panel } | { kind: "bubble"; bubble: Bubble },
  message: string
): Partial<EditorStore> | null {
  const nextProject = updateActivePage(state.project, (page) =>
    item.kind === "panel"
      ? { ...page, panels: [...page.panels, item.panel] }
      : { ...page, bubbles: [...page.bubbles, item.bubble] }
  );
  const historyState = withHistory(state, nextProject, message);
  if (!historyState) {
    return null;
  }
  return {
    ...historyState,
    selection: item.kind === "panel" ? { kind: "panel", id: item.panel.id } : { kind: "bubble", id: item.bubble.id }
  };
}

/** Finds the list an image lives in and the image itself. */
function findImage(project: Project, ref: ImageRef): { item: ImageItem; panel?: Panel } | undefined {
  const page = getActivePage(project);
  if (ref.panelId) {
    const panel = findPanel(project, ref.panelId);
    const item = panel?.images.find((entry) => entry.id === ref.imageId);
    return panel && item ? { item, panel } : undefined;
  }
  const item = page.images.find((entry) => entry.id === ref.imageId);
  return item ? { item } : undefined;
}

/** Applies a change to the image list that holds `ref` (a panel's images or the active page's images). */
function updateImageList(project: Project, ref: ImageRef, updater: (items: ImageItem[], panel?: Panel) => ImageItem[]): Project | null {
  if (ref.panelId) {
    return updateProjectPanelById(project, ref.panelId, (panel) => ({ ...panel, images: updater(panel.images, panel) }));
  }
  if (!getActivePage(project).images.some((entry) => entry.id === ref.imageId)) {
    return null;
  }
  return updateActivePage(project, (page) => ({ ...page, images: updater(page.images) }));
}

function updateImageItem(project: Project, ref: ImageRef, updater: (item: ImageItem, panel?: Panel) => ImageItem): Project | null {
  return updateImageList(project, ref, (items, panel) => items.map((item) => (item.id === ref.imageId ? updater(item, panel) : item)));
}

/** Width and height of a newly created missing asset, in pixels. */
const ASSET_DEFAULT_SIZE = 250;

/** The next free number for a default asset name ("Missing asset 1", "Missing asset 2", ...) in the whole project. */
function getNextAssetNumber(project: Project): number {
  let highest = 0;
  for (const page of project.pages) {
    const items = [...page.images, ...page.panels.flatMap((panel) => panel.images)];
    for (const item of items) {
      const match = /^Missing asset (\d+)$/.exec(item.image.placeholder ?? "");
      if (match) {
        highest = Math.max(highest, Number(match[1]));
      }
    }
  }
  return highest + 1;
}

/** The selected image (and the panel it is in, if any). */
export function getSelectedImage(state: Pick<EditorStore, "project" | "selection">) {
  const selection = state.selection;
  if (selection?.kind !== "image") {
    return undefined;
  }
  const ref: ImageRef = { panelId: selection.panelId, imageId: selection.id };
  const found = findImage(state.project, ref);
  return found ? { ref, ...found } : undefined;
}

function imageSelection(ref: ImageRef): Selection {
  return { kind: "image", id: ref.imageId, panelId: ref.panelId };
}

/** A base image that points at a project file that could not be loaded (it was not turned into a blob: or data: URL). */
export function isUnresolvedImageRef(ref: string | undefined): boolean {
  const normalized = ref?.trim() ?? "";
  return normalized !== "" && !normalized.startsWith("blob:") && !normalized.startsWith("data:");
}

function createNewPageName(project: Project): string {
  return `Page ${project.pages.length + 1}`;
}

async function runSaveProjectFlow(
  set: (partial: Partial<EditorStore> | ((state: EditorStore) => Partial<EditorStore>)) => void,
  get: () => EditorStore,
  options?: {
    forcePickDirectory?: boolean;
  }
): Promise<boolean> {
  const forcePickDirectory = options?.forcePickDirectory ?? false;
  set((state) => ({
    busy: {
      ...state.busy,
      savingProject: true
    },
    ...withNotice(state, forcePickDirectory ? "Saving project as..." : "Saving project...")
  }));

  try {
    if (!hasDirectoryPicker()) {
      const state = get();
      const materialized = await materializeProjectAssetsForFileExport(
        createPersistedProjectDocument(state),
        state.projectDirectoryHandle
      );
      const downloadFilename = createProjectDownloadFilename(state.project.name);
      triggerJsonDownload(downloadFilename, materialized.document);
      set({ savedHistoryMarker: getHistoryMarker(state.historyPast) });
      get().setNotice(
        materialized.unresolvedRefs.length > 0
          ? `Directory saving is unsupported in this environment. Downloaded ${downloadFilename}, but ${materialized.unresolvedRefs.length} images could not be embedded`
          : `Directory saving is unsupported in this environment. Downloaded ${downloadFilename} with images and history embedded`
      );
      return true;
    }

    const beforeSaveState = get();
    const sourceWasUnsaved = !beforeSaveState.projectDirectoryHandle;

    let targetDirectory = forcePickDirectory ? undefined : beforeSaveState.projectDirectoryHandle;
    if (!targetDirectory) {
      const pickedDirectory = await pickProjectDirectory();
      if (!pickedDirectory) {
        get().setNotice(forcePickDirectory ? "Save As canceled" : "Save canceled");
        return false;
      }
      targetDirectory = pickedDirectory;
    }

    const state = get();
    const baseDocument = createPersistedProjectDocument(state);
    const materialized = await materializeProjectAssetsForSave(
      baseDocument,
      targetDirectory,
      state.projectDirectoryHandle ?? targetDirectory,
      state.assetRefMap
    );

    const layoutDocument = createPersistedProjectLayoutDocument(materialized.document);
    const historyLogDocument = createPersistedHistoryLogDocument(materialized.document);
    await Promise.all([
      writeJsonToDirectory(targetDirectory, PROJECT_JSON_FILENAME, layoutDocument),
      writeJsonToDirectory(targetDirectory, HISTORY_LOG_FILENAME, historyLogDocument)
    ]);

    let nextProject = state.project;
    let nextHistoryPast = state.historyPast;
    let nextHistoryFuture = state.historyFuture;
    let nextAssetRefMap = materialized.runtimeAssetRefMap;
    let nextTransientObjectUrls = state.transientObjectUrls;
    let reboundToDirectoryAssets = false;

    if (sourceWasUnsaved && materialized.unresolvedRefs.length === 0) {
      const rebound = await rebindRuntimeAssetRefsFromDirectory(
        {
          project: state.project,
          historyPast: state.historyPast,
          historyFuture: state.historyFuture
        },
        targetDirectory,
        materialized.runtimeAssetRefMap
      );

      if (rebound.missingAssetRefs.length === 0) {
        revokeObjectUrls(state.transientObjectUrls);
        nextProject = rebound.project;
        nextHistoryPast = rebound.historyPast;
        nextHistoryFuture = rebound.historyFuture;
        nextAssetRefMap = rebound.runtimeAssetRefMap;
        nextTransientObjectUrls = rebound.objectUrls;
        reboundToDirectoryAssets = true;
      } else {
        revokeObjectUrls(rebound.objectUrls);
      }
    }

    set({
      project: nextProject,
      historyPast: nextHistoryPast,
      historyFuture: nextHistoryFuture,
      projectDirectoryHandle: targetDirectory,
      projectDirectoryName: targetDirectory.name,
      projectJsonFileHandle: undefined,
      projectFileName: PROJECT_JSON_FILENAME,
      savedHistoryMarker: getHistoryMarker(state.historyPast),
      assetRefMap: nextAssetRefMap,
      transientObjectUrls: nextTransientObjectUrls
    });

    if (materialized.unresolvedRefs.length > 0) {
      get().setNotice(
        `Project saved to ${targetDirectory.name}/${PROJECT_JSON_FILENAME} (history at ${HISTORY_LOG_FILENAME}), but ${materialized.unresolvedRefs.length} images could not be written`
      );
    } else {
      get().setNotice(
        forcePickDirectory
          ? `Project saved as ${targetDirectory.name}/${PROJECT_JSON_FILENAME} (history at ${HISTORY_LOG_FILENAME})`
          : reboundToDirectoryAssets
            ? `Project saved to ${targetDirectory.name}/${PROJECT_JSON_FILENAME} (history at ${HISTORY_LOG_FILENAME}); images were copied to directory assets`
            : `Project saved to ${targetDirectory.name}/${PROJECT_JSON_FILENAME} (history at ${HISTORY_LOG_FILENAME})`
      );
    }
    return materialized.unresolvedRefs.length === 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Save failed";
    get().setNotice(message);
    return false;
  } finally {
    set((state) => ({
      busy: {
        ...state.busy,
        savingProject: false
      }
    }));
  }
}

async function runSaveImportedJsonFlow(set: EditorStoreSetter, get: EditorStoreGetter, fileHandle: FileSystemFileHandle): Promise<boolean> {
  set((state) => ({
    busy: {
      ...state.busy,
      savingProject: true
    },
    ...withNotice(state, "Saving project...")
  }));

  try {
    const state = get();
    const materialized = await materializeProjectAssetsForFileExport(
      createPersistedProjectDocument(state),
      state.projectDirectoryHandle
    );
    if (materialized.unresolvedRefs.length > 0) {
      throw new Error(describeUnreadableImages(state.project, materialized.unresolvedRefs));
    }

    await writeJsonToFileHandle(fileHandle, materialized.document);
    set({ savedHistoryMarker: getHistoryMarker(state.historyPast) });
    get().setNotice(`Project saved to ${fileHandle.name}`);
    return true;
  } catch (error) {
    get().setNotice(error instanceof Error ? error.message : "Project save failed");
    return false;
  } finally {
    set((state) => ({
      busy: {
        ...state.busy,
        savingProject: false
      }
    }));
  }
}

/**
 * Imports image files into a panel (`panelId`) or onto the active page.
 * In an empty panel the first image fills the panel; other images are fitted inside, in the middle.
 */
async function importImageFiles(set: EditorStoreSetter, get: EditorStoreGetter, files: File[], panelId: string | undefined): Promise<void> {
  const imageFiles = files.filter((file) => file.type.startsWith("image/"));
  if (imageFiles.length === 0) {
    get().setNotice("Choose one or more image files");
    return;
  }
  if (get().busy.uploadingPanelId) {
    get().setNotice("Wait for the current image import to finish");
    return;
  }
  if (panelId && !findPanel(get().project, panelId)) {
    get().setNotice("Panel not found");
    return;
  }

  const busyKey = panelId ?? "page";
  set((state) => ({
    busy: { ...state.busy, uploadingPanelId: busyKey },
    ...withNotice(state, `Importing ${imageFiles.length} image${imageFiles.length === 1 ? "" : "s"}...`)
  }));

  const uploaded: Array<{ name: string; result: Awaited<ReturnType<typeof uploadLocalImage>> }> = [];
  try {
    for (const file of imageFiles) {
      uploaded.push({ name: file.name, result: await uploadLocalImage(file) });
    }

    set((state) => {
      const page = getActivePage(state.project);
      const panel = panelId ? findPanel(state.project, panelId) : undefined;
      const items = uploaded.map(({ name, result }, index) => {
        const image: ImageItem["image"] = {
          original: result.url,
          naturalWidth: result.naturalWidth,
          naturalHeight: result.naturalHeight,
          mimeType: result.mimeType,
          preserveTransparency: result.preserveTransparency
        };
        const cascade = index * 0.04;
        if (panel) {
          if (panel.images.length === 0 && index === 0) {
            return createImageItem(image, name, getFillLayout(panel, image) ?? { x: 0, y: 0, width: panel.width, height: panel.height }, true);
          }
          const box = { x: panel.width * (0.1 + cascade), y: panel.height * (0.1 + cascade), width: panel.width * 0.8, height: panel.height * 0.8 };
          return createImageItem(image, name, fitInside(box, result.naturalWidth, result.naturalHeight));
        }
        const box = {
          x: page.canvas.width * (0.3 + cascade),
          y: page.canvas.height * (0.3 + cascade),
          width: page.canvas.width * 0.4,
          height: page.canvas.height * 0.4
        };
        return createImageItem(image, name, fitInside(box, result.naturalWidth, result.naturalHeight));
      });

      const nextProject = panel
        ? updateProjectPanelById(state.project, panel.id, (entry) => ({ ...entry, images: [...entry.images, ...items] }))
        : updateActivePage(state.project, (entry) => ({ ...entry, images: [...entry.images, ...items] }));
      const where = panel ? "the panel" : "the page";
      const historyState = nextProject
        ? withHistory(state, nextProject, `Imported ${items.length} image${items.length === 1 ? "" : "s"} into ${where}`)
        : null;
      if (!historyState) {
        revokeObjectUrls(uploaded.map(({ result }) => result.url));
        return { ...withNotice(state, panel ? "Panel no longer exists" : "Image import failed") };
      }
      const last = items[items.length - 1];
      return {
        ...historyState,
        selection: last ? imageSelection({ panelId: panel?.id, imageId: last.id }) : state.selection,
        transientObjectUrls: uploaded.reduce((urls, { result }) => appendTransientObjectUrl(urls, result.url), state.transientObjectUrls)
      };
    });
  } catch (error) {
    revokeObjectUrls(uploaded.map(({ result }) => result.url));
    get().setNotice(`Image import failed: ${error instanceof Error ? error.message : "unknown error"}`);
  } finally {
    set((state) => ({ busy: { ...state.busy, uploadingPanelId: undefined } }));
  }
}

export const useEditorStore = create<EditorStore>((set, get) => ({
  project: createEmptyProject(),
  projectDirectoryHandle: undefined,
  projectDirectoryName: undefined,
  projectJsonFileHandle: undefined,
  workspaceFolder: undefined,
  folderRevision: 0,
  sidebarMode: getInitialSidebarMode(),
  assetRefMap: {},
  transientObjectUrls: [],
  claudeAuto: false,
  themeMode: getInitialThemeMode(),
  recentTextColors: getInitialRecentTextColors(),
  selection: undefined,
  manualPanelMode: false,
  snapSizeTo16: false,
  historyPast: [],
  historyFuture: [],
  savedHistoryMarker: null,
  clipboard: undefined,
  noticeHistory: [],
  busy: {
    uploadingPanelId: undefined,
    loadingProject: false,
    savingProject: false
  },
  notice: undefined,
  previewShowBefore: false,
  connectFromPanelId: undefined,

  setNotice: (notice) => {
    set((state) => ({
      ...withNotice(state, notice)
    }));
  },

  setSidebarMode: (mode) => {
    persistSidebarMode(mode);
    set({ sidebarMode: mode });
  },

  setPreviewSuggestion: (preview) => {
    set({ previewSuggestion: preview, previewShowBefore: false });
  },

  setPreviewShowBefore: (showBefore) => {
    set({ previewShowBefore: showBefore });
  },

  addLayoutSuggestion: (input) => {
    let added: LayoutSuggestion | undefined;
    set((state) => {
      const result = addLayoutSuggestionToProject(state.project, input);
      added = result.added;
      const historyState = withHistory(state, result.project, "Claude suggested a layout change");
      if (!historyState) {
        return state;
      }
      return { ...historyState, transientObjectUrls: keepSuggestedPictures(state, input) };
    });
    return added;
  },

  setClaudeAuto: async (on) => {
    if (!on) {
      set((state) => ({ claudeAuto: false, ...withNotice(state, "Auto is off: Claude's changes wait for Accept again") }));
      return;
    }
    const projectId = get().project.id;
    let backup: string | null = null;
    let problem = "no project folder is open that OpenKoma can write to";
    try {
      backup = await backupProject();
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
    if (get().project.id !== projectId) {
      return;
    }
    if (
      !backup &&
      !window.confirm(
        `OpenKoma could not save a backup copy: ${problem}.\n\nWith Auto on, Claude may change and delete everything in this project (Undo still works). Turn Auto on anyway?`
      )
    ) {
      get().setNotice("Auto stays off");
      return;
    }
    set((state) => ({
      claudeAuto: true,
      ...withNotice(state, `Auto is on: Claude changes the project right away${backup ? `. Backup copy: ${backup}` : " (no backup copy)"}`)
    }));
  },

  applyClaudeLayout: (input) => {
    let pageId: string | undefined;
    set((state) => {
      // The same way as a suggestion that gets accepted at once, without leaving it in the list.
      // Opening the page is not part of the undo step, so undo shows what it takes back.
      const start = input.pageId ? { ...state.project, activePageId: input.pageId } : state.project;
      const suggested = addLayoutSuggestionToProject(start, input);
      const result = acceptSuggestionsInProject(suggested.project, [{ id: suggested.added.id, option: 0 }], replacePanel);
      const activePageId = result.newPageId ?? start.activePageId;
      const project = { ...result.project, suggestions: state.project.suggestions, activePageId };
      const step = describeClaudeStep(input.label || input.reason);
      const historyState = result.count > 0 ? withHistory({ ...state, project: start }, project, step) : null;
      if (!historyState) {
        return state;
      }
      pageId = activePageId;
      return { ...historyState, transientObjectUrls: keepSuggestedPictures(state, input), previewSuggestion: undefined, selection: undefined };
    });
    return pageId;
  },

  applyClaudeTexts: (inputs) => {
    let count = 0;
    set((state) => {
      const suggested = addTextSuggestionsToProject(state.project, inputs);
      const choices = suggested.added.map(({ id }) => ({ id, option: 0 }));
      const result = acceptSuggestionsInProject(suggested.project, choices, replacePanel);
      const project = { ...result.project, suggestions: state.project.suggestions };
      const historyState = withHistory(state, project, describeClaudeStep(inputs[0]?.label || inputs[0]?.reason || "new text"));
      if (!historyState) {
        return state;
      }
      count = result.count;
      return { ...historyState, previewSuggestion: undefined };
    });
    return count;
  },

  applyClaudePages: (project, label) => {
    let changed = false;
    set((state) => {
      const isOpen = project.activePageId === state.project.activePageId;
      const step = withHistory(state, { ...project, activePageId: state.project.activePageId }, describeClaudeStep(label));
      if (!step && isOpen) {
        return state;
      }
      changed = true;
      // Only opening another page is not an undo step, like a click in the page list.
      const historyState = step ? withHistory(state, project, describeClaudeStep(label)) : { project: { ...state.project, activePageId: project.activePageId } };
      return { ...historyState, previewSuggestion: undefined, selection: undefined };
    });
    return changed;
  },

  addTextSuggestions: (inputs) => {
    let added: ClaudeSuggestion[] = [];
    set((state) => {
      const result = addTextSuggestionsToProject(state.project, inputs);
      added = result.added;
      if (added.length === 0) {
        return state;
      }
      const message = `Claude suggested ${added.length === 1 ? "a text change" : `${added.length} text changes`}`;
      return withHistory(state, result.project, message) ?? state;
    });
    return added;
  },

  acceptSuggestion: (id, option) => {
    set((state) => {
      const result = acceptSuggestionsInProject(state.project, [{ id, option }], replacePanel);
      if (result.count === 0) {
        return state;
      }
      const isLayout = getSuggestionsList(state.project).find((entry) => entry.id === id)?.kind === "layout";
      const project = result.newPageId ? { ...result.project, activePageId: result.newPageId } : result.project;
      const historyState = withHistory(state, project, isLayout ? "Accepted Claude's layout" : "Accepted Claude's text");
      return historyState ? { ...historyState, previewSuggestion: undefined, selection: undefined } : state;
    });
  },

  acceptAllSuggestions: () => {
    set((state) => {
      const choices = getPendingSuggestions(state.project).map((suggestion) => ({
        id: suggestion.id,
        option: state.previewSuggestion?.id === suggestion.id ? state.previewSuggestion.option : 0
      }));
      const result = acceptSuggestionsInProject(state.project, choices, replacePanel);
      if (result.count === 0) {
        return state;
      }
      const message = `Accepted ${result.count === 1 ? "Claude's suggestion" : `${result.count} of Claude's suggestions`}`;
      const historyState = withHistory(state, result.project, message);
      return historyState ? { ...historyState, previewSuggestion: undefined, selection: undefined } : state;
    });
  },

  rejectSuggestion: (id) => {
    set((state) => {
      const historyState = withHistory(state, rejectSuggestionsInProject(state.project, [id]), "Rejected Claude's suggestion");
      if (!historyState) {
        return state;
      }
      return state.previewSuggestion?.id === id ? { ...historyState, previewSuggestion: undefined } : historyState;
    });
  },

  clearDecidedSuggestions: () => {
    set((state) => withHistory(state, clearDecidedSuggestionsInProject(state.project), "Cleared Claude's done suggestions") ?? state);
  },

  setThemeMode: (mode) => {
    set((state) => {
      if (state.themeMode === mode) {
        return state;
      }

      persistThemeMode(mode);
      return {
        themeMode: mode,
        ...withNotice(state, mode === "dark" ? "Switched to dark mode" : "Switched to light mode")
      };
    });
  },

  undo: () => {
    set((state) => {
      if (state.historyPast.length === 0) {
        return {
          ...withNotice(state, "Nothing to undo")
        };
      }

      const entry = state.historyPast[state.historyPast.length - 1];
      const nextPast = state.historyPast.slice(0, -1);
      const nextFuture = [entry, ...state.historyFuture].slice(0, HISTORY_LIMIT);

      return {
        project: applyHistory(state.project, entry.backward),
        historyPast: nextPast,
        historyFuture: nextFuture,
        selection: undefined,
        ...withNotice(state, `Undid: ${entry.message}`)
      };
    });
  },

  redo: () => {
    set((state) => {
      if (state.historyFuture.length === 0) {
        return {
          ...withNotice(state, "Nothing to redo")
        };
      }

      const entry = state.historyFuture[0];
      const nextFuture = state.historyFuture.slice(1);
      const nextPast = [...state.historyPast, entry].slice(-HISTORY_LIMIT);

      return {
        project: applyHistory(state.project, entry.forward),
        historyPast: nextPast,
        historyFuture: nextFuture,
        selection: undefined,
        ...withNotice(state, `Redid: ${entry.message}`)
      };
    });
  },

  setProjectName: (name) => {
    set((state) => {
      if (state.project.name === name) {
        return state;
      }

      const nextProject: Project = {
        ...state.project,
        name
      };

      const safeName = name.trim() || "Untitled Project";
      const historyState = withHistory(state, nextProject, `Project name changed to ${safeName}`);
      if (!historyState) {
        return state;
      }

      return {
        ...historyState
      };
    });
  },

  setCanvasPreset: (preset) => {
    const picked = createCanvasFromPreset(preset);
    set((state) => {
      const nextProject = updateActivePage(state.project, (page) => ({
        ...page,
        canvas: {
          width: picked.width,
          height: picked.height,
          dpi: picked.dpi,
          preset
        }
      }));

      const historyState = withHistory(state, nextProject, `Canvas switched to ${preset}`);
      if (!historyState) {
        return state;
      }

      return {
        ...historyState
      };
    });
  },

  setPageIsChapter: (chapter) => {
    set((state) => {
      const page = getActivePage(state.project);
      if (isChapter(page) === chapter) {
        return state;
      }
      const nextProject = updateActivePage(state.project, (entry) => convertPage(entry, chapter));
      return withHistory(state, nextProject, chapter ? "Turned the page into a webtoon chapter" : "Turned the chapter back into a page") ?? state;
    });
  },

  splitPanelPath: (panelId) => {
    set((state) => {
      const page = getActivePage(state.project);
      if (!isChapter(page)) {
        return state;
      }
      const result = splitAfterPanel(page, panelId, (box) => createPanel(box));
      if (!result) {
        return state;
      }
      const nextProject = updateActivePage(state.project, () => result.page);
      const historyState = withHistory(state, nextProject, "Split the path into one more path");
      return historyState ? { ...historyState, selection: { kind: "panel", id: result.newPanelId }, connectFromPanelId: undefined } : state;
    });
  },

  setConnectFrom: (panelId) => {
    set({ connectFromPanelId: panelId });
  },

  connectPanels: (from, to) => {
    set((state) => {
      const page = getActivePage(state.project);
      if (!isChapter(page) || from === to) {
        return { connectFromPanelId: undefined };
      }
      const graph = getChapterGraph(page);
      const current = graph.next.get(from) ?? [];
      // A panel that ran on by itself now joins `to` instead; a split gets one more path.
      const targets = graph.manual.has(from) ? [...current.filter((id) => id !== to), to] : [to];
      const nextProject = updateActivePage(state.project, (entry) => setFlowNext(entry, from, targets));
      const historyState = withHistory(state, nextProject, "Connected two panels");
      return historyState ? { ...historyState, connectFromPanelId: undefined, selection: { kind: "panel", id: from } } : { connectFromPanelId: undefined };
    });
  },

  setPanelNext: (panelId, targets) => {
    set((state) => {
      const nextProject = updateActivePage(state.project, (entry) => setFlowNext(entry, panelId, targets));
      return withHistory(state, nextProject, targets.length === 0 ? "Ended the path here" : "Changed where a panel leads") ?? state;
    });
  },

  resetPanelNext: (panelId) => {
    set((state) => {
      const nextProject = updateActivePage(state.project, (entry) => resetFlowNext(entry, panelId));
      return withHistory(state, nextProject, "The panel leads to the panel below it again") ?? state;
    });
  },

  setPanelChoiceText: (panelId, text) => {
    set((state) => {
      const nextProject = updateActivePage(state.project, (entry) => setChoiceText(entry, panelId, text));
      return withHistory(state, nextProject, "Changed a choice text", `choice-${panelId}`) ?? state;
    });
  },

  setCanvasSize: (width, height) => {
    set((state) => {
      const nextWidth = Math.max(240, Math.round(width));
      const nextHeight = Math.max(240, Math.round(height));
      // A chapter's width is the width of one column; its height follows its content.
      if (isChapter(getActivePage(state.project))) {
        const chapterProject = updateActivePage(state.project, (page) => setLaneWidth(page, nextWidth));
        return withHistory(state, chapterProject, `Chapter column width set to ${nextWidth} px`) ?? state;
      }
      const nextProject = updateActivePage(state.project, (page) => ({
        ...page,
        canvas: {
          ...page.canvas,
          width: nextWidth,
          height: nextHeight,
          preset: "custom"
        }
      }));

      const historyState = withHistory(state, nextProject, `Canvas size adjusted to ${nextWidth} x ${nextHeight}`);
      if (!historyState) {
        return state;
      }

      return {
        ...historyState
      };
    });
  },

  setAllPanelsStyle: (style) => {
    set((state) => {
      const activePage = getActivePage(state.project);
      if (activePage.panels.length === 0) {
        return {
          ...withNotice(state, "There are no panels")
        };
      }

      const nextProject = updateActivePage(state.project, (page) => ({
        ...page,
        panels: page.panels.map((panel) =>
          sanitizePanel({
            ...panel,
            borderRadius: style.borderRadius === undefined ? panel.borderRadius : style.borderRadius,
            borderWidth: style.borderWidth === undefined ? panel.borderWidth : style.borderWidth
          })
        )
      }));

      const historyState = withHistory(state, nextProject, "Applied panel styles to the current page");
      if (!historyState) {
        return {
          ...withNotice(state, "No panel styles changed")
        };
      }

      return {
        ...historyState
      };
    });
  },

  setActivePage: (id) => {
    set((state) => {
      if (state.project.activePageId === id || !state.project.pages.some((page) => page.id === id)) {
        return state;
      }
      return {
        project: {
          ...state.project,
          activePageId: id
        },
        selection: undefined
      };
    });
  },

  addPage: () => {
    set((state) => {
      const activePage = getActivePage(state.project);
      const name = createNewPageName(state.project);
      // A new page is like the open one: a chapter with the same column width, or a page of the same size.
      const newPage = isChapter(activePage)
        ? createChapterPage({ name, width: getLaneWidth(activePage), withPanel: true })
        : createProjectPage({ name, canvas: { ...activePage.canvas } });

      const nextProject: Project = {
        ...state.project,
        pages: [...state.project.pages, newPage],
        activePageId: newPage.id
      };

      const historyState = withHistory(state, nextProject, `Added page: ${newPage.name}`);
      if (!historyState) {
        return state;
      }

      return {
        ...historyState,
        selection: undefined
      };
    });
  },

  deletePage: (id) => {
    set((state) => {
      if (state.project.pages.length <= 1) {
        return {
          ...withNotice(state, "Keep at least one page")
        };
      }

      const index = state.project.pages.findIndex((page) => page.id === id);
      if (index < 0) {
        return state;
      }

      const nextPages = state.project.pages.filter((page) => page.id !== id);
      const nextActive =
        state.project.activePageId === id
          ? nextPages[Math.min(index, nextPages.length - 1)].id
          : state.project.activePageId;

      const nextProject: Project = {
        ...state.project,
        pages: nextPages,
        activePageId: nextActive
      };

      const pageName = state.project.pages[index].name;
      const historyState = withHistory(state, nextProject, `Deleted page: ${pageName}`);
      if (!historyState) {
        return state;
      }

      return {
        ...historyState,
        selection: undefined
      };
    });
  },

  movePage: (id, direction) => {
    set((state) => {
      const index = state.project.pages.findIndex((page) => page.id === id);
      if (index < 0) {
        return state;
      }

      const targetIndex = direction === "up" ? index + 1 : index - 1;
      if (targetIndex < 0 || targetIndex >= state.project.pages.length) {
        return state;
      }

      const nextPages = [...state.project.pages];
      const temp = nextPages[index];
      nextPages[index] = nextPages[targetIndex];
      nextPages[targetIndex] = temp;

      const nextProject: Project = {
        ...state.project,
        pages: nextPages
      };

      const pageName = nextPages[targetIndex].name;
      const historyState = withHistory(state, nextProject, direction === "up" ? `Moved page up: ${pageName}` : `Moved page down: ${pageName}`);
      if (!historyState) {
        return state;
      }

      return {
        ...historyState
      };
    });
  },

  splitGrid: (rows, cols) => {
    const safeRows = Math.max(1, Math.floor(rows));
    const safeCols = Math.max(1, Math.floor(cols));

    set((state) => {
      const activePage = getActivePage(state.project);
      const nextProject = updateActivePage(state.project, (page) => ({
        ...page,
        panels: splitGridPanels(activePage.canvas.width, activePage.canvas.height, safeRows, safeCols)
      }));

      const historyState = withHistory(state, nextProject, `Split into a ${safeRows} x ${safeCols} grid`);
      if (!historyState) {
        return state;
      }

      return {
        ...historyState,
        selection: undefined
      };
    });
  },

  splitSelectedPanel: (rows, cols) => {
    const selected = get().selection;
    if (!selected || selected.kind !== "panel") {
      get().setNotice("Select a panel first");
      return;
    }

    const safeRows = Math.max(1, Math.floor(rows));
    const safeCols = Math.max(1, Math.floor(cols));

    set((state) => {
      const activePage = getActivePage(state.project);
      const target = activePage.panels.find((panel) => panel.id === selected.id);
      if (!target) {
        return state;
      }

      const children = splitPanel(target, safeRows, safeCols);
      const nextProject = updateActivePage(state.project, (page) => ({
        ...page,
        panels: [...page.panels.filter((panel) => panel.id !== target.id), ...children]
      }));

      const historyState = withHistory(state, nextProject, `Split panel into ${safeRows} x ${safeCols}`);
      if (!historyState) {
        return state;
      }

      return {
        ...historyState,
        selection: {
          kind: "panel",
          id: children[0]?.id ?? target.id
        }
      };
    });
  },

  addDefaultPanel: () => {
    set((state) => {
      const activePage = getActivePage(state.project);
      // In a chapter, a new panel goes full width below the lowest panel of the selected item's column.
      const panel = isChapter(activePage)
        ? createPanel(getNextLanePanelBox(activePage, getSelectionLane(state, activePage)))
        : createDefaultPanelForCanvas(activePage.canvas);
      const nextProject = updateActivePage(state.project, (page) => ({
        ...page,
        panels: [...page.panels, panel]
      }));

      const historyState = withHistory(state, nextProject, "Added a default-size panel");
      if (!historyState) {
        return state;
      }

      return {
        ...historyState,
        selection: {
          kind: "panel",
          id: panel.id
        }
      };
    });
  },

  createPanelFromRect: (x, y, width, height) => {
    const normalizedX = width >= 0 ? x : x + width;
    const normalizedY = height >= 0 ? y : y + height;
    const absWidth = Math.abs(width);
    const absHeight = Math.abs(height);

    if (absWidth < 24 || absHeight < 24) {
      return;
    }

    const panel = createPanel({
      x: Math.max(0, normalizedX),
      y: Math.max(0, normalizedY),
      width: absWidth,
      height: absHeight
    });

    set((state) => {
      const nextProject = updateActivePage(state.project, (page) => ({
        ...page,
        panels: [...page.panels, panel]
      }));

      const historyState = withHistory(state, nextProject, "Created panel");
      if (!historyState) {
        return state;
      }

      return {
        ...historyState,
        selection: {
          kind: "panel",
          id: panel.id
        }
      };
    });
  },

  selectPanel: (id) => {
    set({
      selection: {
        kind: "panel",
        id
      }
    });
  },

  selectBubble: (id) => {
    set({
      selection: {
        kind: "bubble",
        id
      }
    });
  },

  clearSelection: () => {
    set({ selection: undefined });
  },

  selectImage: (ref) => {
    set((state) => (findImage(state.project, ref) ? { selection: imageSelection(ref) } : state));
  },

  deleteSelection: () => {
    const selectedImage = getSelectedImage(get());
    if (selectedImage) {
      get().removeImage(selectedImage.ref);
      return;
    }

    set((state) => {
      if (!state.selection) {
        return state;
      }

      const activePage = getActivePage(state.project);
      if (state.selection.kind === "panel") {
        if (!activePage.panels.some((panel) => panel.id === state.selection?.id)) {
          return {
            selection: undefined
          };
        }

        const nextProject = updateActivePage(state.project, (page) => ({
          ...page,
          panels: page.panels.filter((panel) => panel.id !== state.selection?.id)
        }));

        const historyState = withHistory(state, nextProject, "Deleted panel");
        if (!historyState) {
          return state;
        }

        return {
          ...historyState,
          selection: undefined
        };
      }

      if (!activePage.bubbles.some((bubble) => bubble.id === state.selection?.id)) {
        return {
          selection: undefined
        };
      }

      const nextProject = updateActivePage(state.project, (page) => ({
        ...page,
        bubbles: page.bubbles.filter((bubble) => bubble.id !== state.selection?.id)
      }));

      const historyState = withHistory(state, nextProject, "Deleted text");
      if (!historyState) {
        return state;
      }

      return {
        ...historyState,
        selection: undefined
      };
    });
  },

  copySelection: () => {
    set((state) => {
      const selection = state.selection;
      if (!selection) {
        return { ...withNotice(state, "Select a panel, image, or text box to copy") };
      }
      if (selection.kind === "image") {
        const found = findImage(state.project, { panelId: selection.panelId, imageId: selection.id });
        if (!found) {
          return state;
        }
        const isAsset = found.item.image.placeholder !== undefined;
        return {
          clipboard: { kind: "image", item: structuredClone(toPageImage(found.item, found.panel)), pasteCount: 0 },
          ...withNotice(state, isAsset ? "Copied missing asset" : "Copied image")
        };
      }
      const page = getActivePage(state.project);
      if (selection.kind === "panel") {
        const panel = page.panels.find((entry) => entry.id === selection.id);
        if (!panel) {
          return state;
        }
        return { clipboard: { kind: "panel", panel: structuredClone(panel), pasteCount: 0 }, ...withNotice(state, "Copied panel") };
      }
      const bubble = page.bubbles.find((entry) => entry.id === selection.id);
      if (!bubble) {
        return state;
      }
      return { clipboard: { kind: "bubble", bubble: structuredClone(bubble), pasteCount: 0 }, ...withNotice(state, "Copied text box") };
    });
  },

  pasteClipboard: () => {
    set((state) => {
      const clipboard = state.clipboard;
      if (!clipboard) {
        return { ...withNotice(state, "Nothing to paste. Copy a panel, image, or text box first") };
      }
      const pasteCount = clipboard.pasteCount + 1;
      const offset = PASTE_OFFSET * pasteCount;
      const result =
        clipboard.kind === "image"
          ? insertImageCopy(state, clipboard.item, offset, clipboard.item.image.placeholder !== undefined ? "Pasted missing asset" : "Pasted image")
          : clipboard.kind === "panel"
            ? insertClonedItem(state, { kind: "panel", panel: clonePanelWithNewIds(clipboard.panel, offset) }, "Pasted panel")
            : insertClonedItem(state, { kind: "bubble", bubble: cloneBubbleWithNewId(clipboard.bubble, offset) }, "Pasted text box");
      if (!result) {
        return state;
      }
      return { ...result, clipboard: { ...clipboard, pasteCount } };
    });
  },

  duplicateSelection: () => {
    set((state) => {
      const selection = state.selection;
      if (!selection) {
        return { ...withNotice(state, "Select a panel, image, or text box to duplicate") };
      }
      if (selection.kind === "image") {
        const found = findImage(state.project, { panelId: selection.panelId, imageId: selection.id });
        if (!found) {
          return state;
        }
        // Like a paste: the copy goes onto the page, next to the original.
        const message = found.item.image.placeholder !== undefined ? "Duplicated missing asset" : "Duplicated image";
        return insertImageCopy(state, toPageImage(found.item, found.panel), PASTE_OFFSET, message) ?? state;
      }
      const page = getActivePage(state.project);
      if (selection.kind === "panel") {
        const panel = page.panels.find((entry) => entry.id === selection.id);
        if (!panel) {
          return state;
        }
        return insertClonedItem(state, { kind: "panel", panel: clonePanelWithNewIds(panel, PASTE_OFFSET) }, "Duplicated panel") ?? state;
      }
      const bubble = page.bubbles.find((entry) => entry.id === selection.id);
      if (!bubble) {
        return state;
      }
      return insertClonedItem(state, { kind: "bubble", bubble: cloneBubbleWithNewId(bubble, PASTE_OFFSET) }, "Duplicated text box") ?? state;
    });
  },

  nudgeSelection: (dx, dy) => {
    set((state) => {
      const selection = state.selection;
      if (!selection) {
        return state;
      }
      if (selection.kind === "image") {
        const ref: ImageRef = { panelId: selection.panelId, imageId: selection.id };
        const nextProject = updateImageItem(state.project, ref, (item, panel) => {
          // Moving a fill image turns it into a normal image at its current spot.
          const box = item.fill ? getImageItemBox(item, panel) : item;
          return { ...item, x: box.x + dx, y: box.y + dy, width: box.width, height: box.height, fill: undefined };
        });
        if (!nextProject) {
          return state;
        }
        return withHistory(state, nextProject, "Moved image with arrow keys", `nudge-image-${selection.id}`) ?? state;
      }
      const page = getActivePage(state.project);
      if (selection.kind === "panel") {
        const panel = page.panels.find((entry) => entry.id === selection.id);
        if (!panel) {
          return state;
        }
        const nextProject = updateActivePage(state.project, (current) => ({
          ...current,
          panels: replacePanel(current.panels, panel.id, { x: panel.x + dx, y: panel.y + dy })
        }));
        return withHistory(state, nextProject, "Moved panel with arrow keys", `nudge-panel-${panel.id}`) ?? state;
      }
      const bubble = page.bubbles.find((entry) => entry.id === selection.id);
      if (!bubble) {
        return state;
      }
      const nextProject = updateActivePage(state.project, (current) => ({
        ...current,
        bubbles: current.bubbles.map((entry) => (entry.id === bubble.id ? { ...entry, x: entry.x + dx, y: entry.y + dy } : entry))
      }));
      return withHistory(state, nextProject, "Moved text box with arrow keys", `nudge-bubble-${bubble.id}`) ?? state;
    });
  },

  addPlaceholderImage: (panelId, name) => {
    set((state) => {
      const page = getActivePage(state.project);
      const panel = panelId ? findPanel(state.project, panelId) : undefined;
      if (panelId && !panel) {
        return state;
      }
      const label = name.trim() || `Missing asset ${getNextAssetNumber(state.project)}`;
      const image = createPlaceholderImage(label, 1);
      // New assets are 250 x 250, centered in the panel (or on the page when no panel is selected).
      const area = panel ? { width: panel.width, height: panel.height } : page.canvas;
      const item = createImageItem(image, label, {
        x: Math.round((area.width - ASSET_DEFAULT_SIZE) / 2),
        y: Math.round((area.height - ASSET_DEFAULT_SIZE) / 2),
        width: ASSET_DEFAULT_SIZE,
        height: ASSET_DEFAULT_SIZE
      });
      const ref: ImageRef = { panelId, imageId: item.id };
      const nextProject = panel
        ? updateProjectPanelById(state.project, panel.id, (entry) => ({ ...entry, images: [...entry.images, item] }))
        : updateActivePage(state.project, (entry) => ({ ...entry, images: [...entry.images, item] }));
      if (!nextProject) {
        return state;
      }
      const historyState = withHistory(state, nextProject, `Added "${label}"`);
      if (!historyState) {
        return state;
      }
      return { ...historyState, selection: imageSelection(ref) };
    });
  },

  renamePlaceholderImage: (ref, name) => {
    set((state) => {
      const nextProject = updateImageItem(state.project, ref, (item) =>
        item.image.placeholder === undefined
          ? item
          : { ...item, name: normalizePlaceholderName(name).trim() || "Missing asset", image: renamePlaceholderImage(item.image, name) }
      );
      if (!nextProject) {
        return state;
      }
      return withHistory(state, nextProject, "Renamed asset", `rename-asset-${ref.imageId}`) ?? state;
    });
  },

  updateImage: (ref, patch) => {
    set((state) => {
      const nextProject = updateImageItem(state.project, ref, (item, panel) => {
        // Changing position or size of a fill image turns it into a normal image, starting from where it is drawn.
        const movesBox = "x" in patch || "y" in patch || "width" in patch || "height" in patch || "rotation" in patch;
        const base = movesBox ? unfillImage(item, panel) : item;
        const next = sanitizeImageItem({ ...base, ...patch, id: item.id, image: item.image });
        return next ?? item;
      });
      if (!nextProject) {
        return state;
      }
      const key = Object.keys(patch).sort().join(",");
      if (key === "temporary") {
        // A switch, not a slider: each click is its own undo step.
        return withHistory(state, nextProject, patch.temporary ? "Marked image as temporary" : "Image is no longer temporary") ?? state;
      }
      return withHistory(state, nextProject, "Adjusted image", `image-${ref.imageId}-${key}`) ?? state;
    });
  },

  moveImageOrder: (ref, direction) => {
    set((state) => {
      const nextProject = updateImageList(state.project, ref, (items) => reorderImage(items, ref.imageId, direction === "up" ? "forward" : "backward"));
      if (!nextProject) {
        return state;
      }
      return withHistory(state, nextProject, direction === "up" ? "Brought image forward" : "Sent image back") ?? state;
    });
  },

  removeImage: (ref) => {
    set((state) => {
      const nextProject = updateImageList(state.project, ref, (items) => items.filter((item) => item.id !== ref.imageId));
      if (!nextProject) {
        return state;
      }
      const historyState = withHistory(state, nextProject, "Removed image");
      if (!historyState) {
        return state;
      }
      const wasSelected = state.selection?.kind === "image" && state.selection.id === ref.imageId;
      if (!wasSelected) {
        return historyState;
      }
      // After removing the selected image, the panel it was in (if any) is selected.
      return { ...historyState, selection: ref.panelId ? { kind: "panel", id: ref.panelId } : undefined };
    });
  },

  replaceImage: async (ref, file) => {
    if (!file.type.startsWith("image/")) {
      get().setNotice("Choose an image file");
      return;
    }
    let uploaded: Awaited<ReturnType<typeof uploadLocalImage>>;
    try {
      uploaded = await uploadLocalImage(file);
    } catch (error) {
      get().setNotice(`Image import failed: ${error instanceof Error ? error.message : "unknown error"}`);
      return;
    }

    set((state) => {
      const image: ImageItem["image"] = {
        original: uploaded.url,
        naturalWidth: uploaded.naturalWidth,
        naturalHeight: uploaded.naturalHeight,
        mimeType: uploaded.mimeType,
        preserveTransparency: uploaded.preserveTransparency
      };
      const nextProject = updateImageItem(state.project, ref, (item, panel) => ({
        ...fitReplacementIntoBox(item, panel, image),
        name: file.name || item.name,
        // The new picture is the real one, so the image is no longer a temporary stand-in.
        temporary: undefined
      }));
      const historyState = nextProject ? withHistory(state, nextProject, `Replaced image with ${file.name}`) : null;
      if (!historyState) {
        revokeObjectUrls([uploaded.url]);
        return state;
      }
      return { ...historyState, transientObjectUrls: appendTransientObjectUrl(state.transientObjectUrls, uploaded.url) };
    });
  },

  setImageFill: (ref) => {
    set((state) => {
      if (!ref.panelId) {
        return state;
      }
      const nextProject = updateImageItem(state.project, ref, fillPanelWithImage);
      if (!nextProject) {
        return state;
      }
      return withHistory(state, nextProject, "Image now fills the panel") ?? state;
    });
  },

  moveImageOutOfPanel: (ref) => {
    set((state) => {
      const found = ref.panelId ? findImage(state.project, ref) : undefined;
      if (!found?.panel) {
        return state;
      }
      const { item, panel } = found;
      const moved = toPageImage(item, panel);
      let nextProject = updateProjectPanelById(state.project, panel.id, (entry) => ({
        ...entry,
        images: entry.images.filter((image) => image.id !== item.id)
      }));
      if (!nextProject) {
        return state;
      }
      nextProject = updateActivePage(nextProject, (page) => ({ ...page, images: [...page.images, moved] }));
      const historyState = withHistory(state, nextProject, "Moved image out of the panel");
      if (!historyState) {
        return state;
      }
      return { ...historyState, selection: imageSelection({ imageId: item.id }) };
    });
  },

  moveImageIntoPanel: (ref) => {
    set((state) => {
      const page = getActivePage(state.project);
      const item = !ref.panelId ? page.images.find((entry) => entry.id === ref.imageId) : undefined;
      if (!item) {
        return state;
      }
      const centerOnPage = { x: item.x + item.width / 2, y: item.y + item.height / 2 };
      // The topmost panel under the image's center.
      const panel = [...page.panels].reverse().find((entry) => {
        const local = pagePointToPanel(entry, centerOnPage);
        return local.x >= 0 && local.y >= 0 && local.x <= entry.width && local.y <= entry.height;
      });
      if (!panel) {
        return { ...withNotice(state, "Move the image over a panel first, then press Move into panel") };
      }
      const moved = toPanelImage(item, panel);
      let nextProject = updateActivePage(state.project, (entry) => ({ ...entry, images: entry.images.filter((image) => image.id !== item.id) }));
      nextProject = updateProjectPanelById(nextProject, panel.id, (entry) => ({ ...entry, images: [...entry.images, moved] })) ?? nextProject;
      const historyState = withHistory(state, nextProject, "Moved image into the panel");
      return historyState ? { ...historyState, selection: imageSelection({ panelId: panel.id, imageId: item.id }) } : state;
    });
  },

  setImageCrop: (ref, crop) => {
    set((state) => {
      const nextProject = updateImageItem(state.project, ref, (item) => cropImage(item, crop));
      if (!nextProject) {
        return state;
      }
      return withHistory(state, nextProject, "Updated image crop") ?? state;
    });
  },

  resetImageCrop: (ref) => {
    set((state) => {
      const nextProject = updateImageItem(state.project, ref, (item) => ({ ...item, image: { ...item.image, crop: undefined } }));
      if (!nextProject) {
        return state;
      }
      return withHistory(state, nextProject, "Reset image crop") ?? state;
    });
  },

  updatePanel: (id, patch) => {
    set((state) => {
      const activePage = getActivePage(state.project);
      if (!activePage.panels.some((panel) => panel.id === id)) {
        return state;
      }

      const nextProject = updateActivePage(state.project, (page) => ({
        ...page,
        panels: replacePanel(page.panels, id, patch)
      }));

      const historyState = withHistory(state, nextProject, describePanelPatch(patch));
      if (!historyState) {
        return state;
      }

      return {
        ...historyState
      };
    });
  },

  updateBubble: (id, patch) => {
    set((state) => {
      const activePage = getActivePage(state.project);
      if (!activePage.bubbles.some((bubble) => bubble.id === id)) {
        return state;
      }

      let rememberedTextColor: string | undefined;
      const nextProject = updateActivePage(state.project, (page) => ({
        ...page,
        bubbles: page.bubbles.map((bubble) => {
          if (bubble.id !== id) {
            return bubble;
          }

          const nextTextColor =
            patch.textColor === undefined ? bubble.textColor : normalizeHexColor(patch.textColor, bubble.textColor);
          rememberedTextColor = nextTextColor;

          return {
            ...bubble,
            ...patch,
            x: patch.x === undefined ? bubble.x : patch.x,
            y: patch.y === undefined ? bubble.y : patch.y,
            width: patch.width === undefined ? bubble.width : Math.max(30, patch.width),
            height: patch.height === undefined ? bubble.height : Math.max(30, patch.height),
            fontSize: patch.fontSize === undefined ? bubble.fontSize : Math.max(8, patch.fontSize),
            textColor: nextTextColor,
            borderWidth: patch.borderWidth === undefined ? bubble.borderWidth : Math.max(0, patch.borderWidth)
          };
        })
      }));

      const nextRecentTextColors =
        rememberedTextColor === undefined
          ? state.recentTextColors
          : pushRecentHexColor(state.recentTextColors, rememberedTextColor);
      const recentTextColorsChanged = !areColorListsEqual(nextRecentTextColors, state.recentTextColors);
      const historyState = withHistory(state, nextProject, describeBubblePatch(patch));
      if (!historyState) {
        if (!recentTextColorsChanged) {
          return state;
        }

        persistRecentTextColors(nextRecentTextColors);
        return {
          recentTextColors: nextRecentTextColors
        };
      }

      if (recentTextColorsChanged) {
        persistRecentTextColors(nextRecentTextColors);
      }

      return {
        ...historyState,
        recentTextColors: nextRecentTextColors
      };
    });
  },

  addBubble: (type) => {
    const bubble = createBubbleFactory(type);
    set((state) => {
      const nextProject = updateActivePage(state.project, (page) => ({
        ...page,
        bubbles: [...page.bubbles, bubble]
      }));

      const historyState = withHistory(state, nextProject, `Created ${bubbleTypeLabel(type)}`);
      if (!historyState) {
        return state;
      }

      return {
        ...historyState,
        selection: {
          kind: "bubble",
          id: bubble.id
        }
      };
    });
  },

  toggleManualPanelMode: (enabled) => {
    set((state) => {
      const nextEnabled = enabled ?? !state.manualPanelMode;
      return {
        manualPanelMode: nextEnabled,
        ...withNotice(state, nextEnabled ? "Manual panel drawing enabled" : "Manual panel drawing disabled")
      };
    });
  },

  toggleSnapSizeTo16: (enabled) => {
    set((state) => {
      const nextEnabled = enabled ?? !state.snapSizeTo16;
      return {
        snapSizeTo16: nextEnabled,
        ...withNotice(state, nextEnabled ? "16-pixel size snapping enabled" : "16-pixel size snapping disabled")
      };
    });
  },

  importLocalImagesToPanel: async (id, files) => {
    await importImageFiles(set, get, files, id);
  },

  importImagesToPage: async (files) => {
    await importImageFiles(set, get, files, undefined);
  },

  newProject: () => {
    if (!confirmReplaceUnsaved(get, "Start a new project anyway?")) {
      get().setNotice("Your current project stays open");
      return false;
    }
    revokeObjectUrls(get().transientObjectUrls);
    const { page } = fitChapter(createChapterPage({ name: "Page 1", withPanel: true }));
    const folder = get().workspaceFolder;
    set((state) => ({
      project: { ...createEmptyProject(), pages: [page], activePageId: page.id },
      historyPast: [],
      historyFuture: [],
      savedHistoryMarker: getHistoryMarker([]),
      selection: undefined,
      previewSuggestion: undefined,
      connectFromPanelId: undefined,
      projectDirectoryHandle: undefined,
      projectDirectoryName: undefined,
      projectJsonFileHandle: undefined,
      projectFileName: undefined,
      assetRefMap: {},
      transientObjectUrls: [],
      claudeAuto: false,
      ...withNotice(state, `New project started. Give it a name; Save Project saves it ${folder?.handle ? `into ${folder.name}` : "as a new project"}`)
    }));
    return true;
  },

  saveProject: async () => {
    const state = get();
    let saved: boolean;
    if (state.projectJsonFileHandle) {
      // Overwrites the project file that is open.
      saved = await runSaveImportedJsonFlow(set, get, state.projectJsonFileHandle);
    } else if (!state.projectDirectoryHandle && state.workspaceFolder?.handle) {
      // A new project while a folder is open: save it into that folder as its own file.
      saved = await runSaveNewJsonIntoFolder(set, get, state.workspaceFolder.handle);
    } else {
      saved = await runSaveProjectFlow(set, get, {
        forcePickDirectory: false
      });
    }
    set((current) => ({ folderRevision: current.folderRevision + 1 }));
    return saved;
  },

  saveProjectAs: async () => {
    await runSaveProjectFlow(set, get, {
      forcePickDirectory: true
    });
    set((current) => ({ folderRevision: current.folderRevision + 1 }));
  },

  exportProjectJson: async () => {
    set((state) => ({
      busy: {
        ...state.busy,
        savingProject: true
      },
      ...withNotice(state, "Preparing project JSON...")
    }));

    try {
      const state = get();
      const materialized = await materializeProjectAssetsForFileExport(
        createPersistedProjectDocument(state),
        state.projectDirectoryHandle
      );
      if (materialized.unresolvedRefs.length > 0) {
        throw new Error(describeUnreadableImages(state.project, materialized.unresolvedRefs));
      }

      const filename = createProjectDownloadFilename(state.project.name);
      const saved = await saveExportFile(new Blob([JSON.stringify(materialized.document, null, 2)], { type: "application/json" }), filename);
      get().setNotice(
        saved.inFolder
          ? `Project JSON ${saved.replaced ? "updated in" : "saved to"} ${saved.where}/${filename}`
          : `Project JSON downloaded: ${filename}`
      );
      return saved;
    } catch (error) {
      get().setNotice(error instanceof Error ? error.message : "Project JSON export failed");
      return undefined;
    } finally {
      set((state) => ({
        busy: {
          ...state.busy,
          savingProject: false
        }
      }));
    }
  },

  importProjectJson: async () => {
    set((state) => ({
      busy: {
        ...state.busy,
        loadingProject: true
      },
      ...withNotice(state, "Loading project JSON...")
    }));

    try {
      await loadProjectJsonFromFile(set, get);
    } catch (error) {
      get().setNotice(error instanceof Error ? error.message : "Load failed");
    } finally {
      set((state) => ({
        busy: {
          ...state.busy,
          loadingProject: false
        }
      }));
    }
  },

  loadProject: async () => {
    set((state) => ({
      busy: {
        ...state.busy,
        loadingProject: true
      },
      ...withNotice(state, "Opening folder...")
    }));

    try {
      const folder = await pickWorkspaceFolder();
      if (!folder) {
        get().setNotice("Open folder canceled");
        return;
      }
      set((state) => ({ workspaceFolder: folder, sidebarMode: "folder", folderRevision: state.folderRevision + 1 }));
      persistSidebarMode("folder");
      if (folder.handle) {
        void rememberFolder({ handle: folder.handle });
      }
      await openBestProjectInFolder(set, get, folder);
    } catch (error) {
      get().setNotice(error instanceof Error ? error.message : "Opening the folder failed");
    } finally {
      set((state) => ({
        busy: {
          ...state.busy,
          loadingProject: false
        }
      }));
    }
  },

  openFolderProject: async (file) => {
    const folder = get().workspaceFolder;
    if (!folder) {
      return;
    }
    set((state) => ({ busy: { ...state.busy, loadingProject: true }, ...withNotice(state, `Opening ${file.name}...`) }));
    try {
      await openProjectFileFromFolder(set, get, folder, file);
    } catch (error) {
      get().setNotice(error instanceof Error ? error.message : "Load failed");
    } finally {
      set((state) => ({ busy: { ...state.busy, loadingProject: false } }));
    }
  },

  reopenFolder: async (remembered) => {
    set((state) => ({ busy: { ...state.busy, loadingProject: true } }));
    try {
      if (!(await ensureFolderPermission(remembered.handle, true))) {
        get().setNotice(`No permission for ${remembered.handle.name}. Use Open Folder to pick it again`);
        return;
      }
      const folder: WorkspaceFolder = { name: remembered.handle.name, handle: remembered.handle };
      set((state) => ({ workspaceFolder: folder, folderRevision: state.folderRevision + 1 }));
      await openBestProjectInFolder(set, get, folder, remembered.projectFileName);
    } catch (error) {
      get().setNotice(error instanceof Error ? error.message : `Could not open ${remembered.handle.name}`);
    } finally {
      set((state) => ({ busy: { ...state.busy, loadingProject: false } }));
    }
  },

  refreshFolder: () => {
    set((state) => ({ folderRevision: state.folderRevision + 1 }));
  }
}));
