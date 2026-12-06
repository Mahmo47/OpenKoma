import { useEffect, useState } from "react";
import { useEditorStore } from "../lib/store";
import {
  canWriteFolders,
  EXPORT_FOLDER_NAME,
  FolderFile,
  FolderListing,
  getRememberedFolder,
  listWorkspaceFolder,
  RememberedFolder
} from "../lib/workspaceFolder";

const buttonClass = "studio-btn h-8 px-2.5 text-xs tracking-[0.01em] disabled:cursor-not-allowed disabled:opacity-40";
const rowClass =
  "flex w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-xs transition disabled:cursor-not-allowed disabled:opacity-50";
const sectionTitleClass = "px-1 text-[11px] uppercase tracking-[0.14em] text-[var(--text-secondary)]";

type AssetPreview = FolderFile & { url: string };

function formatDate(time?: number) {
  return time ? new Date(time).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }) : "";
}

/** Opens an exported file (PDF, HTML, PNG) in a new browser tab. */
async function openInNewTab(file: FolderFile) {
  const url = URL.createObjectURL(await file.getFile());
  window.open(url, "_blank", "noopener");
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The sidebar's Folder view: the open project folder with its projects, image assets, and exports. */
export default function FolderPanel() {
  const folder = useEditorStore((state) => state.workspaceFolder);
  const folderRevision = useEditorStore((state) => state.folderRevision);
  const currentFileName = useEditorStore((state) => state.projectFileName);
  const loading = useEditorStore((state) => state.busy.loadingProject);
  const uploading = useEditorStore((state) => Boolean(state.busy.uploadingPanelId));
  const selection = useEditorStore((state) => state.selection);
  const loadProject = useEditorStore((state) => state.loadProject);
  const openFolderProject = useEditorStore((state) => state.openFolderProject);
  const reopenFolder = useEditorStore((state) => state.reopenFolder);
  const refreshFolder = useEditorStore((state) => state.refreshFolder);
  const importLocalImagesToPanel = useEditorStore((state) => state.importLocalImagesToPanel);
  const importImagesToPage = useEditorStore((state) => state.importImagesToPage);
  const setNotice = useEditorStore((state) => state.setNotice);

  const [listing, setListing] = useState<FolderListing | null>(null);
  const [assets, setAssets] = useState<AssetPreview[]>([]);
  const [reading, setReading] = useState(false);
  const [remembered, setRemembered] = useState<RememberedFolder | undefined>();

  // Images go into the selected panel (or the panel of the selected image), otherwise onto the page.
  const targetPanelId = selection?.kind === "panel" ? selection.id : selection?.kind === "image" ? selection.panelId : undefined;

  useEffect(() => {
    if (!folder) {
      void getRememberedFolder().then(setRemembered);
    }
  }, [folder]);

  // Read the folder when it opens and whenever it may have changed (save, export, refresh).
  useEffect(() => {
    if (!folder) {
      setListing(null);
      setAssets([]);
      return;
    }
    let canceled = false;
    const urls: string[] = [];
    setReading(true);
    void (async () => {
      try {
        const next = await listWorkspaceFolder(folder);
        const previews: AssetPreview[] = [];
        for (const asset of next.assets) {
          try {
            const url = URL.createObjectURL(await asset.getFile());
            urls.push(url);
            previews.push({ ...asset, url });
          } catch {
            // A file that vanished since the listing; skip it.
          }
        }
        if (!canceled) {
          setListing(next);
          setAssets(previews);
        }
      } catch (error) {
        if (!canceled) {
          setNotice(error instanceof Error ? `Could not read the folder: ${error.message}` : "Could not read the folder");
        }
      } finally {
        if (!canceled) {
          setReading(false);
        }
      }
    })();
    return () => {
      canceled = true;
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [folder, folderRevision, setNotice]);

  const addAsset = async (asset: AssetPreview) => {
    const file = await asset.getFile();
    if (targetPanelId) {
      await importLocalImagesToPanel(targetPanelId, [file]);
    } else {
      await importImagesToPage([file]);
    }
  };

  if (!folder) {
    return (
      <div className="space-y-3 p-3.5 text-xs text-[var(--text-secondary)]">
        <p>No folder is open. Open your project folder to see its projects, images, and exports here.</p>
        <button className={`${buttonClass} studio-btn-primary w-full`} type="button" disabled={loading} onClick={() => void loadProject()}>
          Open Folder...
        </button>
        {remembered ? (
          <button
            className={`${buttonClass} w-full`}
            type="button"
            disabled={loading}
            onClick={() => void reopenFolder(remembered)}
            title={remembered.projectFileName ? `Opens the folder and ${remembered.projectFileName}` : "Opens the folder from last time"}
          >
            Reopen {remembered.handle.name}
          </button>
        ) : null}
        {!canWriteFolders() ? (
          <p>This browser can only read folders: exports are downloaded and Save Project downloads a copy. Use Chrome or Edge to save into the folder.</p>
        ) : null}
      </div>
    );
  }

  const readOnly = !folder.handle;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-[var(--line-soft)] px-3.5 py-2">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--text-primary)]" title={folder.name}>
          📁 {folder.name}
        </span>
        {!readOnly ? (
          <button className={buttonClass} type="button" onClick={refreshFolder} disabled={reading} title="Read the folder again" aria-label="Refresh folder">
            ↻
          </button>
        ) : null}
        <button className={buttonClass} type="button" disabled={loading} onClick={() => void loadProject()} title="Open another folder">
          Open...
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-auto p-2.5">
        {readOnly ? (
          <p className="px-1 text-[11px] text-[var(--text-secondary)]">
            Read-only in this browser: exports are downloaded and Save Project downloads a copy.
          </p>
        ) : null}

        <section className="space-y-1.5">
          <h4 className={sectionTitleClass}>Projects ({listing?.projects.length ?? 0})</h4>
          {listing && listing.projects.length === 0 ? (
            <p className="px-1 text-[11px] text-[var(--text-secondary)]">
              No project files yet.{readOnly ? "" : " Save Project saves the current project here."}
            </p>
          ) : null}
          {listing?.projects.map((file) => {
            const isOpen = file.name === currentFileName;
            return (
              <button
                key={file.path}
                type="button"
                disabled={loading}
                className={`${rowClass} ${
                  isOpen
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]"
                    : "border-[var(--line-soft)] bg-[var(--panel-1)] text-[var(--text-primary)] hover:border-[var(--line-strong)]"
                }`}
                onClick={() => {
                  if (!isOpen) {
                    void openFolderProject(file);
                  }
                }}
                title={isOpen ? `${file.name} is open. Save Project writes to it` : `Open ${file.name}`}
              >
                <span className="min-w-0 flex-1 truncate">{file.name}</span>
                {isOpen ? <span className="studio-chip px-2 py-0.5 text-[10px]">open</span> : null}
              </button>
            );
          })}
        </section>

        <section className="space-y-1.5">
          <h4 className={sectionTitleClass}>Assets ({assets.length})</h4>
          {listing && assets.length === 0 ? (
            <p className="px-1 text-[11px] text-[var(--text-secondary)]">No image files in this folder.</p>
          ) : null}
          {assets.length > 0 ? (
            <p className="px-1 text-[11px] text-[var(--text-secondary)]">
              Click an image to add it to {targetPanelId ? "the selected panel" : "the page"}.
            </p>
          ) : null}
          <div className="grid grid-cols-3 gap-1.5">
            {assets.map((asset) => (
              <button
                key={asset.path}
                type="button"
                disabled={uploading}
                className="group flex flex-col gap-1 rounded-lg border border-[var(--line-soft)] bg-[var(--panel-1)] p-1 text-left hover:border-[var(--accent)] disabled:opacity-50"
                onClick={() => void addAsset(asset)}
                title={asset.path}
              >
                <span className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-md bg-[repeating-conic-gradient(#d6dbe3_0_25%,#f4f6f9_0_50%)] bg-[length:12px_12px]">
                  <img src={asset.url} alt={asset.name} loading="lazy" decoding="async" className="max-h-full max-w-full object-contain" />
                </span>
                <span className="truncate text-[10px] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]">{asset.name}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-1.5">
          <h4 className={sectionTitleClass}>
            {EXPORT_FOLDER_NAME}/ ({listing?.exports.length ?? 0})
          </h4>
          {listing && listing.exports.length === 0 ? (
            <p className="px-1 text-[11px] text-[var(--text-secondary)]">
              {readOnly ? "No exports yet." : "No exports yet. PNG, PDF, HTML, and JSON exports are saved here."}
            </p>
          ) : null}
          {listing?.exports.map((file) => (
            <button
              key={file.path}
              type="button"
              className={`${rowClass} flex-col !items-start !gap-0.5 border-[var(--line-soft)] bg-[var(--panel-1)] text-[var(--text-primary)] hover:border-[var(--line-strong)]`}
              onClick={() => void openInNewTab(file)}
              title={`Open ${file.name} in a new tab`}
            >
              <span className="w-full truncate">{file.name}</span>
              <span className="text-[10px] text-[var(--text-secondary)]">{formatDate(file.lastModified)}</span>
            </button>
          ))}
        </section>
      </div>
    </div>
  );
}
