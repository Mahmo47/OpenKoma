import { useCallback, useEffect, useRef, useState } from "react";
import CanvasEditor, { CanvasEditorHandle } from "./components/CanvasEditor";
import InspectorPanel from "./components/InspectorPanel";
import PageSidebar from "./components/PageSidebar";
import ResizableColumns from "./components/ResizableColumns";
import ShortcutsDialog from "./components/ShortcutsDialog";
import Toolbar from "./components/Toolbar";
import { setExportProvider, startClaudeLink } from "./lib/claudeLink";
import { isLocalSite } from "./lib/site";
import { canWriteFolders } from "./lib/workspaceFolder";
import { getActivePage, selectHasUnsavedChanges, useEditorStore } from "./lib/store";

const FOLDER_NOTICE_STORAGE_KEY = "openkoma-folder-notice-closed";

/** True when the website runs in a browser that cannot save into folders (Firefox, Safari) and the notice was not closed yet. */
function shouldShowFolderNotice(): boolean {
  if (isLocalSite() || canWriteFolders()) {
    return false;
  }
  try {
    return window.localStorage.getItem(FOLDER_NOTICE_STORAGE_KEY) !== "1";
  } catch {
    return true;
  }
}

export default function App() {
  const project = useEditorStore((state) => state.project);
  const activePage = useEditorStore((state) => getActivePage(state.project));
  const themeMode = useEditorStore((state) => state.themeMode);
  const notice = useEditorStore((state) => state.notice);
  const noticeHistory = useEditorStore((state) => state.noticeHistory);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const deleteSelection = useEditorStore((state) => state.deleteSelection);
  const copySelection = useEditorStore((state) => state.copySelection);
  const pasteClipboard = useEditorStore((state) => state.pasteClipboard);
  const duplicateSelection = useEditorStore((state) => state.duplicateSelection);
  const nudgeSelection = useEditorStore((state) => state.nudgeSelection);
  const saveProject = useEditorStore((state) => state.saveProject);

  const canvasEditorRef = useRef<CanvasEditorHandle | null>(null);
  const noticeBarRef = useRef<HTMLDivElement | null>(null);
  const activePageNumber = project.pages.findIndex((page) => page.id === project.activePageId) + 1;
  const [historyOpen, setHistoryOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [folderNoticeOpen, setFolderNoticeOpen] = useState(shouldShowFolderNotice);
  const closeFolderNotice = useCallback(() => {
    setFolderNoticeOpen(false);
    try {
      window.localStorage.setItem(FOLDER_NOTICE_STORAGE_KEY, "1");
    } catch {
      // Not important when storage is unavailable: the notice shows again next time.
    }
  }, []);
  const openShortcuts = useCallback(() => setShortcutsOpen(true), []);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);

  // Connect to the Claude MCP server when Claude Code runs it (retries quietly until then).
  useEffect(() => {
    startClaudeLink();
    setExportProvider(async (format, scope) => {
      const canvas = canvasEditorRef.current;
      if (!canvas) {
        throw new Error("The OpenKoma canvas is not ready yet");
      }
      return format === "png" ? canvas.exportPng(scope) : format === "html" ? canvas.exportHtml(scope) : canvas.exportPdf(scope);
    });
    return () => setExportProvider(null);
  }, []);

  // Ask before closing or reloading the tab when there are unsaved changes.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!selectHasUnsavedChanges(useEditorStore.getState())) {
        return;
      }
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  const exportPng = useCallback(async (scope: "current" | "all") => {
    if (!canvasEditorRef.current) {
      return;
    }
    await canvasEditorRef.current.exportPng(scope);
  }, []);

  const exportHtml = useCallback(async (scope: "current" | "all") => {
    if (!canvasEditorRef.current) {
      return;
    }
    await canvasEditorRef.current.exportHtml(scope);
  }, []);

  const exportPdf = useCallback(async (scope: "current" | "all") => {
    if (!canvasEditorRef.current) {
      return;
    }
    await canvasEditorRef.current.exportPdf(scope);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      const editing = tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable;
      const inDialog = Boolean(target?.closest?.('[role="dialog"]'));
      if (editing || inDialog || event.defaultPrevented) {
        return;
      }

      const commandPressed = event.metaKey || event.ctrlKey;
      if (commandPressed && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === "z") {
          event.preventDefault();
          if (event.shiftKey) {
            redo();
          } else {
            undo();
          }
          return;
        }

        if (key === "y") {
          event.preventDefault();
          redo();
          return;
        }

        if (key === "s") {
          event.preventDefault();
          if (!useEditorStore.getState().busy.savingProject) {
            void saveProject();
          }
          return;
        }

        if (key === "c") {
          // Leave normal text copying alone when the user has selected text on the page.
          if (window.getSelection()?.toString()) {
            return;
          }
          event.preventDefault();
          copySelection();
          return;
        }

        if (key === "v") {
          event.preventDefault();
          pasteClipboard();
          return;
        }

        if (key === "d") {
          event.preventDefault();
          duplicateSelection();
          return;
        }
      }

      if (commandPressed || event.altKey) {
        return;
      }

      if (event.key === "Delete" || event.key === "Backspace") {
        deleteSelection();
        return;
      }

      if (event.key === "Escape") {
        // Esc on an image goes back to its panel (or clears the selection for images on the page).
        const { selection, selectPanel, clearSelection } = useEditorStore.getState();
        if (selection?.kind === "image") {
          if (selection.panelId) {
            selectPanel(selection.panelId);
          } else {
            clearSelection();
          }
          return;
        }
      }

      if (event.key === "?") {
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }

      const step = event.shiftKey ? 10 : 1;
      const arrowMoves: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step]
      };
      const move = arrowMoves[event.key];
      if (move && useEditorStore.getState().selection) {
        event.preventDefault();
        nudgeSelection(move[0], move[1]);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [copySelection, deleteSelection, duplicateSelection, nudgeSelection, pasteClipboard, redo, saveProject, undo]);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    document.documentElement.dataset.theme = themeMode;
  }, [themeMode]);

  useEffect(() => {
    if (!historyOpen) {
      return;
    }

    const onPointerDown = (event: PointerEvent) => {
      if (!noticeBarRef.current?.contains(event.target as Node)) {
        setHistoryOpen(false);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setHistoryOpen(false);
      }
    };

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [historyOpen]);

  return (
    <div className="app-shell">
      <main className="mx-auto flex h-[calc(100vh-28px)] max-w-[1920px] min-w-0 flex-col gap-3 text-[var(--text-primary)]">
        <Toolbar onExportPng={exportPng} onExportHtml={exportHtml} onExportPdf={exportPdf} onShowShortcuts={openShortcuts} />

        <ResizableColumns
          left={<PageSidebar />}
          leftLabel="Pages"
          center={<CanvasEditor ref={canvasEditorRef} />}
          right={<InspectorPanel />}
          rightLabel="Inspector"
        />

        <footer className="studio-surface grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 py-2.5 text-xs text-[var(--text-secondary)]">
          <div className="flex min-w-0 flex-wrap items-center gap-2 justify-self-start">
            <span className="studio-chip whitespace-nowrap px-2.5 py-1">Page {activePageNumber} / {project.pages.length}</span>
            <span className="studio-chip hidden whitespace-nowrap px-2.5 py-1 lg:inline-flex">
              Canvas {activePage.canvas.width} x {activePage.canvas.height}
            </span>
          </div>

          <div className="justify-self-center" ref={noticeBarRef}>
            <div className="relative">
              {historyOpen ? (
                <div className="studio-surface absolute bottom-full left-0 right-0 z-30 mb-2 max-h-56 overflow-auto p-2">
                  <div className="mb-1 px-1 text-[11px] uppercase tracking-[0.14em] text-[var(--text-secondary)]">Message History</div>
                  {noticeHistory.length === 0 ? (
                    <p className="px-1 py-1 text-xs text-[var(--text-secondary)]">No messages</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {noticeHistory.map((entry) => (
                        <li key={entry.id} className="studio-subtle rounded-lg px-2 py-1.5 text-left">
                          <p className="text-xs text-[var(--text-primary)]">{entry.text}</p>
                          <p className="mt-0.5 text-[10px] text-[var(--text-secondary)]">{entry.time}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}

              <button
                type="button"
                className="studio-subtle flex h-[30px] w-[280px] items-center justify-between gap-2 rounded-lg px-3 text-left sm:w-[360px] lg:w-[440px]"
                onClick={() => setHistoryOpen((open) => !open)}
                title={notice ?? "No messages"}
              >
                <span className="truncate text-xs text-[var(--text-primary)]">{notice ?? "Ready"}</span>
                <span className="text-[10px] text-[var(--text-secondary)]">{historyOpen ? "Hide" : "History"}</span>
              </button>
            </div>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-2 justify-self-end">
            <span className="studio-chip whitespace-nowrap px-2.5 py-1">Panels {activePage.panels.length}</span>
            <span className="studio-chip whitespace-nowrap px-2.5 py-1">Text {activePage.bubbles.length}</span>
          </div>
        </footer>
      </main>
      <ShortcutsDialog open={shortcutsOpen} onClose={closeShortcuts} />
      {folderNoticeOpen ? (
        <div
          className="studio-surface fixed bottom-16 right-4 z-40 flex max-w-sm items-start gap-3 p-3 text-xs text-[var(--text-primary)]"
          role="status"
        >
          <p>
            Saving to a folder needs Chrome or Edge. Here, use <strong>Export &gt; Project file (JSON)</strong> to keep your work.
          </p>
          <button
            type="button"
            className="studio-subtle shrink-0 rounded-md px-2 py-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            onClick={closeFolderNotice}
            title="Close this notice (it stays closed)"
            aria-label="Close this notice"
          >
            ×
          </button>
        </div>
      ) : null}
    </div>
  );
}
