/**
 * The project folder shown in the sidebar's Folder view: its project files, image assets, and the Export folder.
 *
 * Chrome, Edge, and Brave give a real folder handle, so OpenKoma can save projects and write exports into it.
 * Other browsers (Firefox) only let a page read a folder the user uploads, so there the folder is read-only.
 */

/** Name of the subfolder that exports are written to. */
export const EXPORT_FOLDER_NAME = "Export";
/** Name of the subfolder for project copies made before Claude's Auto mode starts. */
export const BACKUP_FOLDER_NAME = "Backup";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "avif"]);
/** How many levels of subfolders are read for assets, and how many images at most. */
const MAX_ASSET_DEPTH = 8;
const MAX_ASSETS = 3000;

/** A file in the project folder. `path` is relative to the folder, with "/" between parts. */
export type FolderFile = {
  path: string;
  name: string;
  getFile: () => Promise<File>;
  /** Set when the browser can write the file (Chrome); used to save a project back to the same file. */
  handle?: FileSystemFileHandle;
};

export type WorkspaceFolder = {
  name: string;
  /** Real folder handle (Chrome). Undefined when the folder was uploaded read-only (Firefox). */
  handle?: FileSystemDirectoryHandle;
  /** The uploaded files of a read-only folder, with paths relative to the folder. */
  uploadedFiles?: Array<{ path: string; file: File }>;
};

export type FolderListing = {
  /** `.json` files at the top of the folder (OpenKoma projects). */
  projects: FolderFile[];
  /** Image files in the folder and its subfolders, except the Export folder. */
  assets: FolderFile[];
  /** Files in the Export folder, newest first when the dates are known. */
  exports: Array<FolderFile & { lastModified?: number }>;
};

type DirectoryWithEntries = FileSystemDirectoryHandle & {
  values: () => AsyncIterableIterator<FileSystemDirectoryHandle | FileSystemFileHandle>;
};

type HandleWithPermission = FileSystemHandle & {
  queryPermission?: (options: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (options: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
};

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: { mode?: "read" | "readwrite"; id?: string }) => Promise<FileSystemDirectoryHandle>;
};

function getExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function isImageFileName(name: string): boolean {
  return IMAGE_EXTENSIONS.has(getExtension(name));
}

function isProjectFileName(name: string): boolean {
  return getExtension(name) === "json" && !name.startsWith(".");
}

function isHiddenName(name: string): boolean {
  return name.startsWith(".") || name === "node_modules";
}

function byName(left: FolderFile, right: FolderFile): number {
  return left.path.localeCompare(right.path, undefined, { numeric: true, sensitivity: "base" });
}

/** True when this browser can give pages a writable folder (Chrome, Edge, Brave). */
export function canWriteFolders(): boolean {
  return typeof window !== "undefined" && typeof (window as DirectoryPickerWindow).showDirectoryPicker === "function";
}

/**
 * Asks the user for a folder. Returns null when canceled.
 * Chrome: a writable folder handle. Firefox: the folder's files, read-only.
 */
export async function pickWorkspaceFolder(): Promise<WorkspaceFolder | null> {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (picker) {
    try {
      const handle = await picker.call(window, { mode: "readwrite", id: "openkoma-project" });
      return { name: handle.name, handle };
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return null;
      }
      throw error;
    }
  }
  return pickUploadedFolder();
}

/** Firefox fallback: the browser's "upload a folder" picker. */
function pickUploadedFolder(): Promise<WorkspaceFolder | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.setAttribute("webkitdirectory", "");
    input.style.display = "none";
    document.body.appendChild(input);

    let settled = false;
    const finish = (result: WorkspaceFolder | null) => {
      if (settled) {
        return;
      }
      settled = true;
      input.remove();
      resolve(result);
    };

    input.addEventListener("change", () => {
      const files = Array.from(input.files ?? []);
      if (files.length === 0) {
        finish(null);
        return;
      }
      // webkitRelativePath is "Folder/sub/file.png"; the first part is the folder's own name.
      const rootName = files[0].webkitRelativePath.split("/")[0] || "Folder";
      const uploadedFiles = files.map((file) => ({ path: file.webkitRelativePath.split("/").slice(1).join("/") || file.name, file }));
      finish({ name: rootName, uploadedFiles });
    });
    input.addEventListener("cancel", () => finish(null));
    input.click();
  });
}

async function walkDirectory(
  directory: FileSystemDirectoryHandle,
  prefix: string,
  depth: number,
  visit: (path: string, handle: FileSystemFileHandle) => void
): Promise<void> {
  for await (const entry of (directory as DirectoryWithEntries).values()) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.kind === "file") {
      visit(path, entry as FileSystemFileHandle);
    } else if (depth < MAX_ASSET_DEPTH && !isHiddenName(entry.name)) {
      await walkDirectory(entry as FileSystemDirectoryHandle, path, depth + 1, visit);
    }
  }
}

/** A folder in the Assets tree: its subfolders and images (both A-Z), and how many images it holds in all. */
export type AssetFolder = {
  name: string;
  /** Path from the project folder, with "/" between parts ("" for the project folder itself). */
  path: string;
  folders: AssetFolder[];
  images: FolderFile[];
  /** Images in this folder and all its subfolders. */
  count: number;
};

/**
 * Groups the asset images by their folders. Only folders that hold images (directly or deeper) show up,
 * so empty folders are left out. Folders and images are sorted A-Z, numbers counting as numbers.
 */
export function buildAssetTree(assets: FolderFile[]): AssetFolder {
  const root: AssetFolder = { name: "", path: "", folders: [], images: [], count: 0 };
  for (const asset of assets) {
    const parts = asset.path.split("/");
    let folder = root;
    folder.count += 1;
    for (const part of parts.slice(0, -1)) {
      const path = folder.path ? `${folder.path}/${part}` : part;
      let child = folder.folders.find((entry) => entry.name === part);
      if (!child) {
        child = { name: part, path, folders: [], images: [], count: 0 };
        folder.folders.push(child);
      }
      child.count += 1;
      folder = child;
    }
    folder.images.push(asset);
  }
  const sortFolder = (folder: AssetFolder) => {
    folder.folders.sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" }));
    folder.images.sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" }));
    folder.folders.forEach(sortFolder);
  };
  sortFolder(root);
  return root;
}

/** Reads what is in the folder: projects, image assets, and exports. */
export async function listWorkspaceFolder(folder: WorkspaceFolder): Promise<FolderListing> {
  const listing: FolderListing = { projects: [], assets: [], exports: [] };
  const add = (path: string, file: FolderFile) => {
    const parts = path.split("/");
    if (parts.length === 1 && isProjectFileName(file.name)) {
      listing.projects.push(file);
    } else if (parts.length === 2 && parts[0] === EXPORT_FOLDER_NAME) {
      listing.exports.push(file);
    } else if (parts[0] !== EXPORT_FOLDER_NAME && isImageFileName(file.name) && listing.assets.length < MAX_ASSETS) {
      listing.assets.push(file);
    }
  };

  if (folder.handle) {
    await walkDirectory(folder.handle, "", 0, (path, handle) => {
      add(path, { path, name: handle.name, handle, getFile: () => handle.getFile() });
    });
  } else {
    for (const { path, file } of folder.uploadedFiles ?? []) {
      if (path.split("/").some(isHiddenName)) {
        continue;
      }
      add(path, { path, name: file.name, getFile: async () => file });
    }
  }

  listing.projects.sort(byName);
  listing.assets.sort(byName);

  // Newest export first (needs the file dates).
  const dated = await Promise.all(
    listing.exports.map(async (entry) => {
      try {
        return { ...entry, lastModified: (await entry.getFile()).lastModified };
      } catch {
        return entry;
      }
    })
  );
  listing.exports = dated.sort((left, right) => (right.lastModified ?? 0) - (left.lastModified ?? 0) || byName(left, right));
  return listing;
}

/** Makes sure the page may write to the folder. Asking needs a click from the user (the browser shows a prompt). */
export async function ensureFolderPermission(handle: FileSystemHandle, ask: boolean): Promise<boolean> {
  const withPermission = handle as HandleWithPermission;
  if (!withPermission.queryPermission) {
    return true;
  }
  if ((await withPermission.queryPermission({ mode: "readwrite" })) === "granted") {
    return true;
  }
  if (!ask || !withPermission.requestPermission) {
    return false;
  }
  return (await withPermission.requestPermission({ mode: "readwrite" })) === "granted";
}

/**
 * Writes a file into the folder's Export subfolder (created if needed), replacing a file with the same name.
 * Returns "updated" when it replaced one, "added" for a new file, and false when the folder is read-only.
 */
export async function writeExportFile(folder: WorkspaceFolder | undefined, filename: string, blob: Blob): Promise<"added" | "updated" | false> {
  if (!folder?.handle || !(await ensureFolderPermission(folder.handle, false))) {
    return false;
  }
  const exportFolder = await folder.handle.getDirectoryHandle(EXPORT_FOLDER_NAME, { create: true });
  let existed = true;
  try {
    await exportFolder.getFileHandle(filename, { create: false });
  } catch {
    existed = false;
  }
  const fileHandle = await exportFolder.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();
  return existed ? "updated" : "added";
}

/** Writes a dated copy of a project into the folder's Backup subfolder (created if needed). Returns its path. */
export async function writeBackupFile(folder: FileSystemDirectoryHandle, stem: string, extension: string, text: string): Promise<string> {
  const backupFolder = await folder.getDirectoryHandle(BACKUP_FOLDER_NAME, { create: true });
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, "0");
  const date = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}_${two(now.getHours())}-${two(now.getMinutes())}`;
  const name = await findFreeFileName(backupFolder, `${stem}_${date}`, extension);
  const writable = await (await backupFolder.getFileHandle(name, { create: true })).createWritable();
  await writable.write(text);
  await writable.close();
  return `${folder.name}/${BACKUP_FOLDER_NAME}/${name}`;
}

/**
 * Writes a new image into the folder's assets, in the subfolder `path` (created if needed). An existing file is never
 * replaced: the new one then gets a number. Returns its path in the folder.
 */
export async function writeNewAsset(folder: FileSystemDirectoryHandle, path: string, stem: string, extension: string, blob: Blob): Promise<string> {
  const parts = path.split("/").map((part) => part.trim()).filter(Boolean);
  if (parts.length >= MAX_ASSET_DEPTH || parts.some((part) => isHiddenName(part) || /[\\:*?"<>|]/.test(part))) {
    throw new Error(`"${path}" is not a folder that images can go into`);
  }
  if ([EXPORT_FOLDER_NAME, BACKUP_FOLDER_NAME].some((name) => name.toLowerCase() === parts[0]?.toLowerCase())) {
    throw new Error(`images cannot go into ${parts[0]}/`);
  }
  let directory = folder;
  for (const part of parts) {
    directory = await directory.getDirectoryHandle(part, { create: true });
  }
  const name = await findFreeFileName(directory, stem, extension);
  const writable = await (await directory.getFileHandle(name, { create: true })).createWritable();
  await writable.write(blob);
  await writable.close();
  return [...parts, name].join("/");
}

/** A file name in the folder that is not taken yet: "name.ext", "name (2).ext", ... */
export async function findFreeFileName(directory: FileSystemDirectoryHandle, stem: string, extension: string): Promise<string> {
  for (let index = 1; index < 1000; index += 1) {
    const name = index === 1 ? `${stem}${extension}` : `${stem} (${index})${extension}`;
    try {
      await directory.getFileHandle(name, { create: false });
    } catch {
      return name;
    }
  }
  return `${stem} ${Date.now()}${extension}`;
}

/**
 * A stand-in for a folder handle over uploaded files (Firefox), so the code that reads `project.json` and `images/`
 * from a folder also works for a read-only folder. It can only read.
 */
export function createReadOnlyDirectory(files: Array<{ path: string; file: File }>, prefix = ""): FileSystemDirectoryHandle {
  const directory = {
    kind: "directory",
    name: prefix.split("/").pop() ?? "",
    async getDirectoryHandle(name: string) {
      const nextPrefix = prefix ? `${prefix}/${name}` : name;
      if (!files.some((entry) => entry.path.startsWith(`${nextPrefix}/`))) {
        throw new DOMException(`${name} was not found`, "NotFoundError");
      }
      return createReadOnlyDirectory(files, nextPrefix);
    },
    async getFileHandle(name: string) {
      const path = prefix ? `${prefix}/${name}` : name;
      const match = files.find((entry) => entry.path === path);
      if (!match) {
        throw new DOMException(`${name} was not found`, "NotFoundError");
      }
      return { kind: "file", name, getFile: async () => match.file };
    }
  };
  return directory as unknown as FileSystemDirectoryHandle;
}

// Remembering the last folder between visits (Chrome keeps folder handles in IndexedDB; asking again needs a click).

const DB_NAME = "openkoma";
const STORE_NAME = "workspace";
const LAST_FOLDER_KEY = "last-folder";

export type RememberedFolder = { handle: FileSystemDirectoryHandle; projectFileName?: string };

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function runStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest): Promise<T | undefined> {
  const database = await openDatabase();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const request = action(database.transaction(STORE_NAME, mode).objectStore(STORE_NAME));
      request.onsuccess = () => resolve(request.result as T | undefined);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

export async function rememberFolder(value: RememberedFolder): Promise<void> {
  try {
    await runStore("readwrite", (store) => store.put(value, LAST_FOLDER_KEY));
  } catch {
    // Remembering is a convenience; ignore storage errors (for example in private windows).
  }
}

export async function getRememberedFolder(): Promise<RememberedFolder | undefined> {
  if (!canWriteFolders() || typeof indexedDB === "undefined") {
    return undefined;
  }
  try {
    const value = await runStore<RememberedFolder>("readonly", (store) => store.get(LAST_FOLDER_KEY));
    return value?.handle ? value : undefined;
  } catch {
    return undefined;
  }
}
