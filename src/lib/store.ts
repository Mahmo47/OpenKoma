import { create } from "zustand";
import { v4 as uuidv4 } from "uuid";
import { applyPatch, compare, type Operation } from "fast-json-patch";
import { uploadLocalImage } from "./imageImport";
import {
  DEFAULT_BUBBLE_TEXT_COLOR,
  mergeRecentHexColors,
  normalizeHexColor,
  pushRecentHexColor,
  sanitizeRecentHexColors
} from "./colors";
import { shouldPreserveImageTransparency } from "./imageFormat";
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
  CropConfig,
  Panel,
  PanelImageLayer,
  PanelShape,
  Project,
  ProjectPage,
  Selection
} from "../types";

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

type EditorStore = {
  project: Project;
  projectDirectoryHandle?: FileSystemDirectoryHandle;
  projectDirectoryName?: string;
  projectJsonFileHandle?: FileSystemFileHandle;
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
  activeLayerId?: string;
  noticeHistory: NoticeEntry[];
  busy: {
    uploadingPanelId?: string;
    loadingProject: boolean;
    savingProject: boolean;
  };
  notice?: string;

  setNotice: (notice?: string) => void;
  setThemeMode: (mode: ThemeMode) => void;

  undo: () => void;
  redo: () => void;

  setProjectName: (name: string) => void;
  setCanvasPreset: (preset: CanvasPreset) => void;
  setCanvasSize: (width: number, height: number) => void;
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
  setActiveLayer: (layerId?: string) => void;

  updatePanel: (id: string, patch: Partial<Panel>) => void;
  updateBubble: (id: string, patch: Partial<Bubble>) => void;

  addBubble: (type: BubbleType) => void;

  toggleManualPanelMode: (enabled?: boolean) => void;
  toggleSnapSizeTo16: (enabled?: boolean) => void;

  setPanelPlaceholder: (id: string, placeholder: string) => void;
  removePanelBaseImage: (id: string) => void;

  setPanelCrop: (id: string, crop: CropConfig) => void;
  resetPanelCrop: (id: string) => void;
  importLocalImagesToPanel: (id: string, files: File[], options?: { replaceBase?: boolean }) => Promise<void>;
  updatePanelImageLayer: (id: string, layerId: string, patch: Partial<Pick<PanelImageLayer, "x" | "y" | "scale" | "opacity">>) => void;
  movePanelImageLayer: (id: string, layerId: string, direction: "up" | "down") => void;
  removePanelImageLayer: (id: string, layerId: string) => void;

  saveProject: () => Promise<void>;
  saveProjectAs: () => Promise<void>;
  exportProjectJson: () => Promise<void>;
  importProjectJson: () => Promise<void>;
  loadProject: () => Promise<void>;
};

type ClipboardItem = { kind: "panel"; panel: Panel; pasteCount: number } | { kind: "bubble"; bubble: Bubble; pasteCount: number };

type EditorStoreSetter = (partial: Partial<EditorStore> | ((state: EditorStore) => Partial<EditorStore>)) => void;
type EditorStoreGetter = () => EditorStore;

type LegacyProject = {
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
  format: "panelcraft-project";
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
  format: "panelcraft-project";
  version: number;
  savedAt: string;
  layout: Project;
};

type PersistedHistoryLogDocument = {
  format: "panelcraft-history-log";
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
const PROJECT_FILE_FORMAT = "panelcraft-project";
/** Format name used before the app was renamed from OpenKoma; still accepted when loading. */
const LEGACY_PROJECT_FILE_FORMAT = "openkoma-project";
const PROJECT_FILE_VERSION = 6;
const HISTORY_LOG_FORMAT = "panelcraft-history-log";
const HISTORY_LOG_VERSION = 1;
const PROJECT_JSON_FILENAME = "project.json";
const HISTORY_LOG_FILENAME = "history.log";
const PROJECT_JSON_EXPORT_SUFFIX = ".panelcraft.json";
const THEME_STORAGE_KEY = "panelcraft-theme-mode";
const RECENT_TEXT_COLORS_STORAGE_KEY = "panelcraft-recent-text-colors";
// Keys from before the rename, read once so settings carry over.
const LEGACY_THEME_STORAGE_KEY = "openkoma-theme-mode";
const LEGACY_RECENT_TEXT_COLORS_STORAGE_KEY = "openkoma-recent-text-colors";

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
    const stored = normalizeThemeMode(
      window.localStorage.getItem(THEME_STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_THEME_STORAGE_KEY)
    );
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
    const stored =
      window.localStorage.getItem(RECENT_TEXT_COLORS_STORAGE_KEY) ??
      window.localStorage.getItem(LEGACY_RECENT_TEXT_COLORS_STORAGE_KEY);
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
  return sanitized || "panelcraft-project";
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
        types: [{ description: "PanelCraft project", accept: { "application/json": [".json"] } }]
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

async function loadProjectJsonFromFile(set: EditorStoreSetter, get: EditorStoreGetter): Promise<void> {
  const selectedFile = await pickProjectJsonFile();
  if (!selectedFile) {
    get().setNotice("Load canceled");
    return;
  }

  const loaded = JSON.parse(await selectedFile.file.text()) as unknown;
  const normalized = normalizeLoadedState(loaded);
  if (!normalized) {
    get().setNotice("Invalid project data format");
    return;
  }

  revokeObjectUrls(get().transientObjectUrls);

  const baseLoadNotice =
    normalized.source === "v2"
      ? `Project loaded: restored ${normalized.historyPast.length} undo records, ${normalized.historyFuture.length} redo records, and ${normalized.noticeHistory.length} messages`
      : "Project loaded: legacy project contains no restorable editing history";
  const loadNotice = selectedFile.handle
    ? baseLoadNotice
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
    projectJsonFileHandle: selectedFile.handle,
    assetRefMap: {},
    transientObjectUrls: []
  });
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
    return file;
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

function normalizeLoadedState(raw: unknown): NormalizedLoadedState | null {
  if (!isRecord(raw)) {
    return null;
  }

  const stored = raw as StoredProjectDocument;
  const hasV2Envelope =
    stored.format === PROJECT_FILE_FORMAT ||
    stored.format === LEGACY_PROJECT_FILE_FORMAT ||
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

  return {
    project: normalizeLoadedProject(layoutCandidate),
    historyPast,
    historyFuture,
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

  return {
    document: {
      ...baseDocument,
      layout: mapImageOriginalRefs(baseDocument.layout, replacement),
      history: mapImageOriginalRefs(baseDocument.history, replacement)
    },
    unresolvedRefs
  };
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
  nextProject: Project,
  message?: string,
  mergeKey?: string
) {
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

  return {
    project: nextProject,
    historyPast: nextPast,
    historyFuture: [] as HistoryEntry[],
    // A merged step already logged its message, so only log the first one.
    ...(canMerge ? {} : withNotice(state, entry.message))
  };
}

function describePanelPatch(patch: Partial<Panel>): string {
  if ("imageLayers" in patch) {
    return "Updated panel image layers";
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

  if ("image" in patch) {
    return "Updated panel image";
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

function sanitizePanel(panel: Panel): Panel {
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
    image: sanitizePanelImage(panel.image),
    imageLayers: Array.isArray(panel.imageLayers)
      ? panel.imageLayers.map((layer) => sanitizePanelImageLayer(layer)).filter((layer): layer is PanelImageLayer => Boolean(layer))
      : [],
    placeholder: typeof panel.placeholder === "string" ? panel.placeholder.slice(0, 200) : undefined,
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

function sanitizePage(page: Partial<ProjectPage> | undefined, index: number): ProjectPage {
  const fallbackName = `Page ${index + 1}`;
  const safePanels = Array.isArray(page?.panels) ? page.panels.map((entry) => sanitizePanel(entry)) : [];
  const safeBubbles = Array.isArray(page?.bubbles) ? page.bubbles.map((entry) => sanitizeBubble(entry)) : [];

  return {
    id: page?.id || uuidv4(),
    name: (typeof page?.name === "string" && page.name.trim()) || fallbackName,
    canvas: sanitizeCanvas(page?.canvas),
    panels: safePanels,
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
      activePageId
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

function replacePanel(panels: Panel[], id: string, patch: Partial<Panel>): Panel[] {
  return panels.map((panel) => {
    if (panel.id !== id) {
      return panel;
    }

    const nextPanel = sanitizePanel({
      ...panel,
      ...patch,
      image: patch.image === undefined ? panel.image : patch.image
    });

    if (!nextPanel.image?.crop) {
      return nextPanel;
    }

    const previousRatio = getPanelFrameRatio(panel);
    const nextRatio = getPanelFrameRatio(nextPanel);
    if (Math.abs(previousRatio - nextRatio) < 0.000001) {
      return nextPanel;
    }

    const naturalWidth = Math.max(1, nextPanel.image.naturalWidth ?? nextPanel.width);
    const naturalHeight = Math.max(1, nextPanel.image.naturalHeight ?? nextPanel.height);
    return {
      ...nextPanel,
      image: {
        ...nextPanel.image,
        crop: normalizeCropToRatio(nextPanel.image.crop, naturalWidth, naturalHeight, nextRatio)
      }
    };
  });
}

type SplitPanelGeometry = {
  x: number;
  y: number;
  width: number;
  height: number;
  shape: PanelShape;
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function splitPanelIntoGridGeometry(target: Panel, rows: number, cols: number, innerGap: number): SplitPanelGeometry[] {
  const safeRows = Math.max(1, Math.floor(rows));
  const safeCols = Math.max(1, Math.floor(cols));
  const safeGap = Math.max(0, innerGap);
  const availableHeight = target.height - safeGap * (safeRows - 1);
  const rowHeight = Math.max(24, Math.floor(availableHeight / safeRows));
  const shape = normalizePanelShape(target.shape, target.width);
  const topLeftX = shape.topLeft * target.width;
  const topRightX = shape.topRight * target.width;
  const bottomLeftX = shape.bottomLeft * target.width;
  const bottomRightX = shape.bottomRight * target.width;
  const referenceHeight = Math.max(1, target.height);
  const output: SplitPanelGeometry[] = [];

  for (let row = 0; row < safeRows; row += 1) {
    const rowY = row * (rowHeight + safeGap);
    const rowBottomY = rowY + rowHeight;
    const topRatio = clamp(rowY / referenceHeight, 0, 1);
    const bottomRatio = clamp(rowBottomY / referenceHeight, 0, 1);
    const rowLeftTop = lerp(topLeftX, bottomLeftX, topRatio);
    const rowRightTop = lerp(topRightX, bottomRightX, topRatio);
    const rowLeftBottom = lerp(topLeftX, bottomLeftX, bottomRatio);
    const rowRightBottom = lerp(topRightX, bottomRightX, bottomRatio);
    const availableTopWidth = rowRightTop - rowLeftTop - safeGap * (safeCols - 1);
    const availableBottomWidth = rowRightBottom - rowLeftBottom - safeGap * (safeCols - 1);
    const topCellWidth = Math.max(24, Math.floor(availableTopWidth / safeCols));
    const bottomCellWidth = Math.max(24, Math.floor(availableBottomWidth / safeCols));

    for (let col = 0; col < safeCols; col += 1) {
      const topStart = rowLeftTop + col * (topCellWidth + safeGap);
      const topEnd = topStart + topCellWidth;
      const bottomStart = rowLeftBottom + col * (bottomCellWidth + safeGap);
      const bottomEnd = bottomStart + bottomCellWidth;
      const minX = Math.min(topStart, bottomStart);
      const maxX = Math.max(topEnd, bottomEnd);
      const width = Math.max(24, maxX - minX);

      output.push({
        x: minX,
        y: rowY,
        width,
        height: rowHeight,
        shape: normalizePanelShape(
          {
            topLeft: (topStart - minX) / width,
            topRight: (topEnd - minX) / width,
            bottomRight: (bottomEnd - minX) / width,
            bottomLeft: (bottomStart - minX) / width
          },
          width
        )
      });
    }
  }

  return output;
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
    imageLayers: copy.imageLayers?.map((layer) => ({ ...layer, id: uuidv4() }))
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
    selection: item.kind === "panel" ? { kind: "panel", id: item.panel.id } : { kind: "bubble", id: item.bubble.id },
    activeLayerId: undefined
  };
}

/** The selected panel's active image layer, if there is one. */
export function getActiveLayer(state: Pick<EditorStore, "project" | "selection" | "activeLayerId">) {
  if (!state.activeLayerId || state.selection?.kind !== "panel") {
    return undefined;
  }
  const panel = findPanel(state.project, state.selection.id);
  const layer = panel?.imageLayers?.find((entry) => entry.id === state.activeLayerId);
  return panel && layer ? { panel, layer } : undefined;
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
): Promise<void> {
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
      return;
    }

    const beforeSaveState = get();
    const sourceWasUnsaved = !beforeSaveState.projectDirectoryHandle;

    let targetDirectory = forcePickDirectory ? undefined : beforeSaveState.projectDirectoryHandle;
    if (!targetDirectory) {
      const pickedDirectory = await pickProjectDirectory();
      if (!pickedDirectory) {
        get().setNotice(forcePickDirectory ? "Save As canceled" : "Save canceled");
        return;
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
  } catch (error) {
    const message = error instanceof Error ? error.message : "Save failed";
    get().setNotice(message);
  } finally {
    set((state) => ({
      busy: {
        ...state.busy,
        savingProject: false
      }
    }));
  }
}

async function runSaveImportedJsonFlow(set: EditorStoreSetter, get: EditorStoreGetter, fileHandle: FileSystemFileHandle): Promise<void> {
  set((state) => ({
    busy: {
      ...state.busy,
      savingProject: true
    },
    ...withNotice(state, "Updating imported project JSON...")
  }));

  try {
    const state = get();
    const materialized = await materializeProjectAssetsForFileExport(
      createPersistedProjectDocument(state),
      state.projectDirectoryHandle
    );
    if (materialized.unresolvedRefs.length > 0) {
      throw new Error(`${materialized.unresolvedRefs.length} image assets could not be embedded in the JSON file`);
    }

    await writeJsonToFileHandle(fileHandle, materialized.document);
    set({ savedHistoryMarker: getHistoryMarker(state.historyPast) });
    get().setNotice(`Project saved to imported JSON file: ${fileHandle.name}`);
  } catch (error) {
    get().setNotice(error instanceof Error ? error.message : "Project save failed");
  } finally {
    set((state) => ({
      busy: {
        ...state.busy,
        savingProject: false
      }
    }));
  }
}

export const useEditorStore = create<EditorStore>((set, get) => ({
  project: createEmptyProject(),
  projectDirectoryHandle: undefined,
  projectDirectoryName: undefined,
  projectJsonFileHandle: undefined,
  assetRefMap: {},
  transientObjectUrls: [],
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

  setNotice: (notice) => {
    set((state) => ({
      ...withNotice(state, notice)
    }));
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
        activeLayerId: undefined,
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
        activeLayerId: undefined,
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

  setCanvasSize: (width, height) => {
    set((state) => {
      const nextWidth = Math.max(240, Math.round(width));
      const nextHeight = Math.max(240, Math.round(height));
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
      const newPage = createProjectPage({
        name: createNewPageName(state.project),
        canvas: {
          ...activePage.canvas
        }
      });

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

      const innerGap = Math.max(4, target.gap);
      const targetCenter = getPanelCenter(target);
      const targetRotation = normalizePanelRotation(target.rotation);
      const childGeometry = splitPanelIntoGridGeometry(target, safeRows, safeCols, innerGap);

      const children: Panel[] = [];
      childGeometry.forEach((geometry) => {
        const localCenter = {
          x: target.x + geometry.x + geometry.width / 2,
          y: target.y + geometry.y + geometry.height / 2
        };
        const rotatedCenter = rotatePointAround(localCenter, targetCenter, targetRotation);

        children.push(
          createPanel({
            x: rotatedCenter.x - geometry.width / 2,
            y: rotatedCenter.y - geometry.height / 2,
            width: geometry.width,
            height: geometry.height,
            rotation: targetRotation,
            shape: geometry.shape,
            borderColor: target.borderColor,
            borderRadius: target.borderRadius,
            borderWidth: target.borderWidth,
            gap: target.gap,
            parentId: target.id
          })
        );
      });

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
      const panel = createDefaultPanelForCanvas(activePage.canvas);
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
    set((state) => ({
      selection: {
        kind: "panel",
        id
      },
      // Keep the active image layer only while the same panel stays selected.
      activeLayerId: state.selection?.kind === "panel" && state.selection.id === id ? state.activeLayerId : undefined
    }));
  },

  selectBubble: (id) => {
    set({
      selection: {
        kind: "bubble",
        id
      },
      activeLayerId: undefined
    });
  },

  clearSelection: () => {
    set({ selection: undefined, activeLayerId: undefined });
  },

  setActiveLayer: (layerId) => {
    set((state) => {
      if (layerId === undefined) {
        return state.activeLayerId === undefined ? state : { activeLayerId: undefined };
      }
      const panel = state.selection?.kind === "panel" ? findPanel(state.project, state.selection.id) : undefined;
      const layer = panel?.imageLayers?.find((entry) => entry.id === layerId);
      if (!layer) {
        return state;
      }
      return {
        activeLayerId: layerId,
        ...withNotice(state, `Moving layer "${layer.name}": drag it on the canvas or use the arrow keys. Press Esc when done`)
      };
    });
  },

  deleteSelection: () => {
    const activeLayer = getActiveLayer(get());
    if (activeLayer) {
      // With a layer active, Delete removes that layer, not the whole panel.
      get().removePanelImageLayer(activeLayer.panel.id, activeLayer.layer.id);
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
        return { ...withNotice(state, "Select a panel or text box to copy") };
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
        return { ...withNotice(state, "Nothing to paste. Copy a panel or text box first") };
      }
      const pasteCount = clipboard.pasteCount + 1;
      const offset = PASTE_OFFSET * pasteCount;
      const result =
        clipboard.kind === "panel"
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
        return { ...withNotice(state, "Select a panel or text box to duplicate") };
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
      const activeLayer = getActiveLayer(state);
      if (activeLayer) {
        const { panel, layer } = activeLayer;
        const nextProject = updateProjectPanelById(state.project, panel.id, (entry) => ({
          ...entry,
          imageLayers: (entry.imageLayers ?? []).map((item) => (item.id === layer.id ? { ...item, x: item.x + dx, y: item.y + dy } : item))
        }));
        if (!nextProject) {
          return state;
        }
        return withHistory(state, nextProject, "Moved image layer with arrow keys", `nudge-layer-${layer.id}`) ?? state;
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

  setPanelPlaceholder: (id, placeholder) => {
    set((state) => {
      const nextProject = updateProjectPanelById(state.project, id, (panel) => ({
        ...panel,
        placeholder: placeholder.slice(0, 200) || undefined
      }));
      if (!nextProject) {
        return state;
      }
      return withHistory(state, nextProject, "Renamed panel placeholder", `placeholder-${id}`) ?? state;
    });
  },

  removePanelBaseImage: (id) => {
    set((state) => {
      const nextProject = updateProjectPanelById(state.project, id, (panel) => ({
        ...panel,
        image: undefined
      }));
      if (!nextProject) {
        return state;
      }
      return withHistory(state, nextProject, "Removed base image") ?? state;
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

  setPanelCrop: (id, crop) => {
    set((state) => {
      const activePage = getActivePage(state.project);
      const panel = activePage.panels.find((entry) => entry.id === id);
      if (!panel?.image?.original) {
        return state;
      }

      const naturalWidth = Math.max(1, panel.image.naturalWidth ?? panel.width);
      const naturalHeight = Math.max(1, panel.image.naturalHeight ?? panel.height);
      const width = clamp(crop.width, 1, naturalWidth);
      const height = clamp(crop.height, 1, naturalHeight);

      const nextCrop: CropConfig = {
        x: clamp(crop.x, 0, Math.max(0, naturalWidth - width)),
        y: clamp(crop.y, 0, Math.max(0, naturalHeight - height)),
        width,
        height,
        scale: clamp(crop.scale, 0.1, 4)
      };

      const nextProject = updateActivePage(state.project, (page) => ({
        ...page,
        panels: page.panels.map((entry) => {
          if (entry.id !== id || !entry.image) {
            return entry;
          }
          return {
            ...entry,
            image: {
              ...entry.image,
              crop: nextCrop
            }
          };
        })
      }));

      const historyState = withHistory(state, nextProject, "Updated image crop");
      if (!historyState) {
        return state;
      }

      return {
        ...historyState
      };
    });
  },

  resetPanelCrop: (id) => {
    set((state) => {
      const activePage = getActivePage(state.project);
      const target = activePage.panels.find((panel) => panel.id === id);
      if (!target?.image?.crop) {
        return state;
      }

      const nextProject = updateActivePage(state.project, (page) => ({
        ...page,
        panels: page.panels.map((panel) => {
          if (panel.id !== id || !panel.image) {
            return panel;
          }
          return {
            ...panel,
            image: {
              ...panel.image,
              crop: undefined
            }
          };
        })
      }));

      const historyState = withHistory(state, nextProject, "Reset image crop");
      if (!historyState) {
        return state;
      }

      return {
        ...historyState
      };
    });
  },

  importLocalImagesToPanel: async (id, files, options) => {
    const imageFiles = files.filter((file) => file.type.startsWith("image/"));
    if (imageFiles.length === 0) {
      get().setNotice("Choose one or more image files");
      return;
    }

    if (get().busy.uploadingPanelId) {
      get().setNotice("Wait for the current image import to finish");
      return;
    }

    if (!findPanel(get().project, id)) {
      get().setNotice("Panel not found");
      return;
    }

    set((state) => ({
      busy: {
        ...state.busy,
        uploadingPanelId: id
      },
      ...withNotice(state, `Importing ${imageFiles.length} image${imageFiles.length === 1 ? "" : "s"}...`)
    }));

    const uploaded: Array<{ name: string; result: Awaited<ReturnType<typeof uploadLocalImage>> }> = [];
    try {
      for (const file of imageFiles) {
        uploaded.push({
          name: file.name,
          result: await uploadLocalImage(file)
        });
      }

      set((state) => {
        const nextProject = updateProjectPanelById(state.project, id, (entry) => {
          // A missing base image is replaced instead of keeping a broken image under the new layers.
          const replaceBase = options?.replaceBase || isUnresolvedImageRef(entry.image?.original);
          let nextBaseImage = replaceBase ? undefined : entry.image;
          const nextLayers = [...(entry.imageLayers ?? [])];

          uploaded.forEach(({ name, result }) => {
            const image = {
              original: result.url,
              naturalWidth: result.naturalWidth,
              naturalHeight: result.naturalHeight,
              mimeType: result.mimeType,
              preserveTransparency: result.preserveTransparency
            };

            if (!nextBaseImage) {
              nextBaseImage = image;
            } else {
              nextLayers.push({
                id: uuidv4(),
                name: name || `Image Layer ${nextLayers.length + 1}`,
                image,
                x: 0,
                y: 0,
                scale: 1,
                opacity: 1
              });
            }
          });

          return {
            ...entry,
            image: nextBaseImage,
            imageLayers: nextLayers
          };
        });

        if (!nextProject) {
          revokeObjectUrls(uploaded.map(({ result }) => result.url));
          return {
            ...withNotice(state, "Panel no longer exists")
          };
        }

        const historyState = withHistory(state, nextProject, `Imported ${uploaded.length} image${uploaded.length === 1 ? "" : "s"} as panel layers`);
        if (!historyState) {
          revokeObjectUrls(uploaded.map(({ result }) => result.url));
          return state;
        }

        return {
          ...historyState,
          transientObjectUrls: uploaded.reduce(
            (urls, { result }) => appendTransientObjectUrl(urls, result.url),
            state.transientObjectUrls
          )
        };
      });
    } catch (error) {
      revokeObjectUrls(uploaded.map(({ result }) => result.url));
      const message = error instanceof Error ? error.message : "Image import failed";
      get().setNotice(`Image import failed: ${message}`);
    } finally {
      set((state) => ({
        busy: {
          ...state.busy,
          uploadingPanelId: undefined
        }
      }));
    }
  },

  updatePanelImageLayer: (id, layerId, patch) => {
    set((state) => {
      const nextProject = updateProjectPanelById(state.project, id, (panel) => ({
        ...panel,
        imageLayers: (panel.imageLayers ?? []).map((layer) =>
          layer.id === layerId
            ? {
                ...layer,
                ...patch,
                x: patch.x === undefined ? layer.x : Number.isFinite(patch.x) ? patch.x : layer.x,
                y: patch.y === undefined ? layer.y : Number.isFinite(patch.y) ? patch.y : layer.y,
                scale: patch.scale === undefined ? layer.scale : clamp(patch.scale, 0.1, 4),
                opacity: patch.opacity === undefined ? layer.opacity : clamp(patch.opacity, 0, 1)
              }
            : layer
        )
      }));
      if (!nextProject) {
        return state;
      }

      const historyState = withHistory(state, nextProject, "Adjusted image layer");
      return historyState ?? state;
    });
  },

  movePanelImageLayer: (id, layerId, direction) => {
    set((state) => {
      const nextProject = updateProjectPanelById(state.project, id, (panel) => {
        const layers = [...(panel.imageLayers ?? [])];
        const index = layers.findIndex((layer) => layer.id === layerId);
        const targetIndex = direction === "up" ? index - 1 : index + 1;
        if (index < 0 || targetIndex < 0 || targetIndex >= layers.length) {
          return panel;
        }
        [layers[index], layers[targetIndex]] = [layers[targetIndex], layers[index]];
        return {
          ...panel,
          imageLayers: layers
        };
      });
      if (!nextProject) {
        return state;
      }

      const historyState = withHistory(state, nextProject, direction === "up" ? "Moved image layer up" : "Moved image layer down");
      return historyState ?? state;
    });
  },

  removePanelImageLayer: (id, layerId) => {
    set((state) => {
      const nextProject = updateProjectPanelById(state.project, id, (panel) => ({
        ...panel,
        imageLayers: (panel.imageLayers ?? []).filter((layer) => layer.id !== layerId)
      }));
      if (!nextProject) {
        return state;
      }

      const historyState = withHistory(state, nextProject, "Removed image layer");
      if (!historyState) {
        return state;
      }
      return {
        ...historyState,
        activeLayerId: state.activeLayerId === layerId ? undefined : state.activeLayerId
      };
    });
  },

  saveProject: async () => {
    const fileHandle = get().projectJsonFileHandle;
    if (fileHandle) {
      await runSaveImportedJsonFlow(set, get, fileHandle);
      return;
    }

    await runSaveProjectFlow(set, get, {
      forcePickDirectory: false
    });
  },

  saveProjectAs: async () => {
    await runSaveProjectFlow(set, get, {
      forcePickDirectory: true
    });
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
        throw new Error(`${materialized.unresolvedRefs.length} image assets could not be embedded in the JSON file`);
      }

      const filename = createProjectDownloadFilename(state.project.name);
      triggerJsonDownload(filename, materialized.document);
      set({ savedHistoryMarker: getHistoryMarker(state.historyPast) });
      get().setNotice(`Project JSON downloaded: ${filename}`);
    } catch (error) {
      get().setNotice(error instanceof Error ? error.message : "Project JSON export failed");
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
      ...withNotice(state, "Loading project...")
    }));

    try {
      if (!hasDirectoryPicker()) {
        await loadProjectJsonFromFile(set, get);
        return;
      }

      const selectedDirectory = await pickProjectDirectory();
      if (!selectedDirectory) {
        get().setNotice("Load canceled");
        return;
      }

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
        materialized.missingAssetRefs.length > 0
          ? `${baseNotice}; ${materialized.missingAssetRefs.length} images are missing`
          : baseNotice;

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
        assetRefMap: materialized.runtimeAssetRefMap,
        transientObjectUrls: materialized.objectUrls
      });
    } catch (error) {
      const message =
        error instanceof DOMException && error.name === "NotFoundError"
          ? `${PROJECT_JSON_FILENAME} was not found in the selected directory`
          : error instanceof Error
            ? error.message
            : "Load failed";
      get().setNotice(message);
    } finally {
      set((state) => ({
        busy: {
          ...state.busy,
          loadingProject: false
        }
      }));
    }
  }
}));
