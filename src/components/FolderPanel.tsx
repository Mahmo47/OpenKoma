import { ReactNode, useEffect, useMemo, useState } from "react";
import { useEditorStore } from "../lib/store";
import { focusProjectName } from "../lib/projectNameField";
import {
  AssetFolder,
  buildAssetTree,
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

type SectionKey = "projects" | "assets" | "exports";

function formatDate(time?: number) {
  return time ? new Date(time).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }) : "";
}

/** Opens an exported file (PDF, HTML, PNG) in a new browser tab. */
async function openInNewTab(file: FolderFile) {
  const url = URL.createObjectURL(await file.getFile());
  window.open(url, "_blank", "noopener");
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** One image in the Assets grid. Its preview is made only while it is shown (inside an open folder), so big folders stay fast. */
function AssetPreviewButton({ asset, disabled, onAdd }: { asset: FolderFile; disabled: boolean; onAdd: (asset: FolderFile) => void }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let canceled = false;
    let made: string | null = null;
    void asset
      .getFile()
      .then((file) => {
        if (!canceled) {
          made = URL.createObjectURL(file);
          setUrl(made);
        }
      })
      .catch(() => {
        // A file that vanished since the listing: the button stays without a preview.
      });
    return () => {
      canceled = true;
      if (made) {
        URL.revokeObjectURL(made);
      }
    };
  }, [asset]);

  return (
    <button
      type="button"
      disabled={disabled}
      className="group flex flex-col gap-1 rounded-lg border border-[var(--line-soft)] bg-[var(--panel-1)] p-1 text-left hover:border-[var(--accent)] disabled:opacity-50"
      onClick={() => onAdd(asset)}
      title={asset.path}
    >
      <span className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-md bg-[repeating-conic-gradient(#d6dbe3_0_25%,#f4f6f9_0_50%)] bg-[length:12px_12px]">
        {url ? <img src={url} alt={asset.name} decoding="async" className="max-h-full max-w-full object-contain" /> : null}
      </span>
      <span className="truncate text-[10px] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]">{asset.name}</span>
    </button>
  );
}

/** A small ▸ / ▾ arrow for things that fold open and shut. */
function FoldArrow({ open }: { open: boolean }) {
  return (
    <span className="inline-block w-3 shrink-0 text-center text-[10px] text-[var(--text-secondary)]" aria-hidden="true">
      {open ? "▾" : "▸"}
    </span>
  );
}

/** A section title (Projects, Assets, Export/) that folds its section open and shut. */
function SectionTitle({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <h4>
      <button type="button" className={`${sectionTitleClass} flex w-full items-center gap-1 text-left hover:text-[var(--text-primary)]`} onClick={onToggle} aria-expanded={open}>
        <FoldArrow open={open} />
        {children}
      </button>
    </h4>
  );
}

/** The contents of an asset folder: its subfolders as rows that fold open, then its images as a grid. */
function AssetFolderContents({
  folder,
  openFolders,
  onToggleFolder,
  disabled,
  onAdd
}: {
  folder: AssetFolder;
  openFolders: Set<string>;
  onToggleFolder: (path: string) => void;
  disabled: boolean;
  onAdd: (asset: FolderFile) => void;
}) {
  return (
    <div className="space-y-1.5">
      {folder.folders.map((child) => {
        const open = openFolders.has(child.path);
        return (
          <div key={child.path} className="space-y-1.5">
            <button
              type="button"
              className={`${rowClass} border-[var(--line-soft)] bg-[var(--panel-1)] text-[var(--text-primary)] hover:border-[var(--line-strong)]`}
              onClick={() => onToggleFolder(child.path)}
              aria-expanded={open}
              title={open ? `Shut ${child.path}` : `Open ${child.path}`}
            >
              <FoldArrow open={open} />
              <span className="min-w-0 flex-1 truncate">📁 {child.name}</span>
              <span className="text-[10px] text-[var(--text-secondary)]">{child.count}</span>
            </button>
            {open ? (
              <div className="ml-2 border-l border-[var(--line-soft)] pl-2">
                <AssetFolderContents folder={child} openFolders={openFolders} onToggleFolder={onToggleFolder} disabled={disabled} onAdd={onAdd} />
              </div>
            ) : null}
          </div>
        );
      })}
      {folder.images.length > 0 ? (
        <div className="grid grid-cols-3 gap-1.5">
          {folder.images.map((asset) => (
            <AssetPreviewButton key={asset.path} asset={asset} disabled={disabled} onAdd={onAdd} />
          ))}
        </div>
      ) : null}
    </div>
  );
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
  const newProject = useEditorStore((state) => state.newProject);
  const reopenFolder = useEditorStore((state) => state.reopenFolder);
  const refreshFolder = useEditorStore((state) => state.refreshFolder);
  const importLocalImagesToPanel = useEditorStore((state) => state.importLocalImagesToPanel);
  const importImagesToPage = useEditorStore((state) => state.importImagesToPage);
  const setNotice = useEditorStore((state) => state.setNotice);

  const [listing, setListing] = useState<FolderListing | null>(null);
  const [reading, setReading] = useState(false);
  const [remembered, setRemembered] = useState<RememberedFolder | undefined>();
  // Asset subfolders that are open (by path). All start shut; reading the folder again keeps them.
  const [openFolders, setOpenFolders] = useState<Set<string>>(() => new Set());
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({ projects: true, assets: true, exports: true });
  const assetTree = useMemo(() => buildAssetTree(listing?.assets ?? []), [listing]);
  const assetCount = assetTree.count;

  const toggleFolder = (path: string) => {
    setOpenFolders((current) => {
      const next = new Set(current);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };
  const toggleSection = (key: SectionKey) => setOpenSections((current) => ({ ...current, [key]: !current[key] }));

  // Another folder opened: every subfolder starts shut.
  useEffect(() => {
    setOpenFolders(new Set());
  }, [folder]);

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
      return;
    }
    let canceled = false;
    setReading(true);
    void (async () => {
      try {
        const next = await listWorkspaceFolder(folder);
        if (!canceled) {
          setListing(next);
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
    };
  }, [folder, folderRevision, setNotice]);

  const addAsset = async (asset: FolderFile) => {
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
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <SectionTitle open={openSections.projects} onToggle={() => toggleSection("projects")}>
                Projects ({listing?.projects.length ?? 0})
              </SectionTitle>
            </div>
            <button
              className={buttonClass}
              type="button"
              disabled={loading}
              onClick={() => {
                if (newProject()) {
                  focusProjectName();
                }
              }}
              title="Start an empty project. The first Save Project adds it to this folder as a new file"
            >
              + New
            </button>
          </div>
          {openSections.projects && listing && listing.projects.length === 0 ? (
            <p className="px-1 text-[11px] text-[var(--text-secondary)]">
              No project files yet.{readOnly ? "" : " Save Project saves the current project here."}
            </p>
          ) : null}
          {(openSections.projects ? listing?.projects ?? [] : []).map((file) => {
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
          <SectionTitle open={openSections.assets} onToggle={() => toggleSection("assets")}>
            Assets ({assetCount})
          </SectionTitle>
          {openSections.assets ? (
            <>
              {listing && assetCount === 0 ? (
                <p className="px-1 text-[11px] text-[var(--text-secondary)]">No image files in this folder.</p>
              ) : null}
              {assetCount > 0 ? (
                <p className="px-1 text-[11px] text-[var(--text-secondary)]">
                  Click an image to add it to {targetPanelId ? "the selected panel" : "the page"}.
                </p>
              ) : null}
              <AssetFolderContents
                folder={assetTree}
                openFolders={openFolders}
                onToggleFolder={toggleFolder}
                disabled={uploading}
                onAdd={(asset) => void addAsset(asset)}
              />
            </>
          ) : null}
        </section>

        <section className="space-y-1.5">
          <SectionTitle open={openSections.exports} onToggle={() => toggleSection("exports")}>
            {EXPORT_FOLDER_NAME}/ ({listing?.exports.length ?? 0})
          </SectionTitle>
          {openSections.exports && listing && listing.exports.length === 0 ? (
            <p className="px-1 text-[11px] text-[var(--text-secondary)]">
              {readOnly ? "No exports yet." : "No exports yet. PNG, PDF, HTML, and JSON exports are saved here."}
            </p>
          ) : null}
          {(openSections.exports ? listing?.exports ?? [] : []).map((file) => (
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
