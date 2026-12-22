import { FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getLaneWidth, isChapter } from "../lib/chapter";
import { useClaudeLinkStore } from "../lib/claudeLink";
import { isLocalSite } from "../lib/site";
import { getActivePage, selectHasUnsavedChanges, useEditorStore } from "../lib/store";
import { focusProjectName, PROJECT_NAME_FIELD_ID } from "../lib/projectNameField";
import NumberInput from "./NumberInput";

const inputClass = "studio-input h-9 px-3 text-sm";
const selectClass = "studio-select h-9 px-3 text-sm";
const buttonClass = "studio-btn px-3 py-1.5 text-sm";
const compactInputClass = "studio-input h-8 min-w-[140px] flex-1 px-3 text-sm font-semibold";
const compactButtonClass = "studio-btn h-8 px-2.5 text-xs";
const primaryButtonClass = `${buttonClass} studio-btn-primary`;
const importMenuItemClass = "studio-btn block h-9 w-full px-3 text-left text-sm";
const dangerButtonClass = `${buttonClass} studio-btn-danger`;
const groupClass = "studio-subtle space-y-2 rounded-2xl p-3";
const groupTitleClass = "text-[11px] uppercase tracking-[0.16em] text-[var(--text-secondary)]";

type ToolCategory = "canvas" | "layout" | "style" | "text";

const categories: ToolCategory[] = ["canvas", "layout", "style", "text"];

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? "Cmd" : "Ctrl";

const categoryHintMap: Record<ToolCategory, string> = {
  canvas: "Page size and preset (A4, A3, custom)",
  layout: "Add, split, and draw panels",
  style: "Change corner radius and border width of all panels",
  text: "Add text boxes and speech bubbles"
};

const categoryTitleMap: Record<ToolCategory, string> = {
  canvas: "Canvas",
  layout: "Panel Layout",
  style: "Bulk Styles",
  text: "Text"
};

type ExportFormat = "png" | "pdf" | "html";
type ExportScope = "current" | "all";

const exportFormatLabels: Record<ExportFormat, string> = {
  png: "PNG",
  pdf: "PDF",
  html: "HTML"
};

type ToolbarProps = {
  onExportPng: (scope: "current" | "all") => Promise<void>;
  onExportHtml: (scope: "current" | "all") => Promise<void>;
  onExportPdf: (scope: ExportScope) => Promise<void>;
  onShowShortcuts: () => void;
};

export default function Toolbar({ onExportPng, onExportHtml, onExportPdf, onShowShortcuts }: ToolbarProps) {
  const project = useEditorStore((state) => state.project);
  const claudeLinkStatus = useClaudeLinkStore((state) => state.status);
  const localSite = isLocalSite();
  const activePage = useEditorStore((state) => getActivePage(state.project));
  const pageIsChapter = isChapter(activePage);
  const selection = useEditorStore((state) => state.selection);
  const manualPanelMode = useEditorStore((state) => state.manualPanelMode);
  const snapSizeTo16 = useEditorStore((state) => state.snapSizeTo16);
  const themeMode = useEditorStore((state) => state.themeMode);
  const busy = useEditorStore((state) => state.busy);
  const historyPastCount = useEditorStore((state) => state.historyPast.length);
  const historyFutureCount = useEditorStore((state) => state.historyFuture.length);
  const hasUnsavedChanges = useEditorStore(selectHasUnsavedChanges);

  const claudeAuto = useEditorStore((state) => state.claudeAuto);
  const setClaudeAuto = useEditorStore((state) => state.setClaudeAuto);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const setProjectName = useEditorStore((state) => state.setProjectName);
  const setCanvasPreset = useEditorStore((state) => state.setCanvasPreset);
  const setPageIsChapter = useEditorStore((state) => state.setPageIsChapter);
  const setCanvasSize = useEditorStore((state) => state.setCanvasSize);
  const setAllPanelsStyle = useEditorStore((state) => state.setAllPanelsStyle);
  const splitGrid = useEditorStore((state) => state.splitGrid);
  const splitSelectedPanel = useEditorStore((state) => state.splitSelectedPanel);
  const addDefaultPanel = useEditorStore((state) => state.addDefaultPanel);
  const toggleManualPanelMode = useEditorStore((state) => state.toggleManualPanelMode);
  const toggleSnapSizeTo16 = useEditorStore((state) => state.toggleSnapSizeTo16);
  const setThemeMode = useEditorStore((state) => state.setThemeMode);
  const addBubble = useEditorStore((state) => state.addBubble);
  const saveProject = useEditorStore((state) => state.saveProject);
  const exportProjectJson = useEditorStore((state) => state.exportProjectJson);
  const importProjectJson = useEditorStore((state) => state.importProjectJson);
  const loadProject = useEditorStore((state) => state.loadProject);
  const newProject = useEditorStore((state) => state.newProject);
  const importLocalImagesToPanel = useEditorStore((state) => state.importLocalImagesToPanel);
  const importImagesToPage = useEditorStore((state) => state.importImagesToPage);
  const addPlaceholderImage = useEditorStore((state) => state.addPlaceholderImage);
  const deleteSelection = useEditorStore((state) => state.deleteSelection);

  const [canvasWidth, setCanvasWidth] = useState(activePage.canvas.width);
  const [canvasHeight, setCanvasHeight] = useState(activePage.canvas.height);
  const [gridRows, setGridRows] = useState(2);
  const [gridCols, setGridCols] = useState(2);
  const [splitRows, setSplitRows] = useState(2);
  const [splitCols, setSplitCols] = useState(1);
  const [allRounded, setAllRounded] = useState(false);
  const [allRadius, setAllRadius] = useState(0);
  const [allBorderWidth, setAllBorderWidth] = useState(4);
  const [activeCategory, setActiveCategory] = useState<ToolCategory | null>(null);
  const [exportStep, setExportStep] = useState<"format" | "scope" | null>(null);
  const [exportFormat, setExportFormat] = useState<ExportFormat | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportMenuPosition, setExportMenuPosition] = useState({ left: 0, top: 0 });
  const exportButtonRef = useRef<HTMLDivElement | null>(null);
  const exportMenuRef = useRef<HTMLElement | null>(null);
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [importMenuPosition, setImportMenuPosition] = useState({ left: 0, top: 0 });
  const importMenuRef = useRef<HTMLDivElement | null>(null);
  const importMenuListRef = useRef<HTMLDivElement | null>(null);
  const imageFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    // A chapter's width field is the width of one column (paths add columns beside it).
    setCanvasWidth(isChapter(activePage) ? getLaneWidth(activePage) : activePage.canvas.width);
    setCanvasHeight(activePage.canvas.height);
  }, [activePage.canvas.height, activePage.canvas.width, activePage.id, activePage.laneWidth, activePage.kind]);

  useEffect(() => {
    const sample = activePage.panels[0];
    if (!sample) {
      return;
    }
    setAllRounded(sample.borderRadius > 0);
    setAllRadius(sample.borderRadius);
    setAllBorderWidth(sample.borderWidth);
  }, [activePage.panels]);

  useEffect(() => {
    if (!activeCategory) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActiveCategory(null);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeCategory]);

  useEffect(() => {
    if (!exportStep) {
      return;
    }

    // Close the Export menu when clicking elsewhere or pressing Esc (not while an export is running).
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!exportBusy && !exportButtonRef.current?.contains(target) && !exportMenuRef.current?.contains(target)) {
        setExportStep(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !exportBusy) {
        setExportStep(null);
      }
    };

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [exportBusy, exportStep]);

  // Close the Import menu when clicking elsewhere or pressing Esc.
  useEffect(() => {
    if (!importMenuOpen) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!importMenuRef.current?.contains(target) && !importMenuListRef.current?.contains(target)) {
        setImportMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setImportMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [importMenuOpen]);

  const selectedPanelId = selection?.kind === "panel" ? selection.id : undefined;

  const runImport = (action: () => void) => {
    setImportMenuOpen(false);
    action();
  };

  const runExport = (format: ExportFormat, scope: ExportScope) => {
    setExportBusy(true);
    const task = format === "png" ? onExportPng(scope) : format === "pdf" ? onExportPdf(scope) : onExportHtml(scope);
    void task.finally(() => {
      setExportBusy(false);
      setExportStep(null);
    });
  };

  const applyCanvasSize = (event: FormEvent) => {
    event.preventDefault();
    setCanvasSize(canvasWidth, canvasHeight);
  };

  const toggleCategory = (category: ToolCategory) => {
    setActiveCategory((current) => (current === category ? null : category));
  };

  return (
    <header className="studio-surface relative z-20 p-2.5">
      {/* On small screens the less important labels hide, and the buttons wrap onto a second row instead of scrolling. */}
      <div className="flex flex-wrap items-center gap-2 whitespace-nowrap">
        <span className="studio-chip hidden px-3 py-1 text-[11px] uppercase tracking-[0.14em] 2xl:inline-flex">OpenKoma Studio</span>
        {/* The Claude link only works when OpenKoma runs on this computer, so the website does not show it. */}
        {localSite ? (
          <span
            className="studio-chip inline-flex items-center gap-1.5 px-2 py-1 text-[11px]"
            title={
              claudeLinkStatus === "connected"
                ? "Claude is connected: Claude Code can read your pages"
                : claudeLinkStatus === "elsewhere"
                  ? "Claude is linked to another OpenKoma tab. Click into this tab to link it here"
                  : "Claude is not connected. Start Claude Code in the OpenKoma folder and allow the \"openkoma\" MCP server"
            }
          >
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                claudeLinkStatus === "connected" ? "bg-emerald-400" : claudeLinkStatus === "elsewhere" ? "bg-amber-400" : "bg-slate-400"
              }`}
              aria-hidden="true"
            />
            Claude
          </span>
        ) : null}
        {claudeAuto ? (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-violet-700"
            onClick={() => void setClaudeAuto(false)}
            title="Auto is on: Claude changes the project right away, without waiting for Accept. Click to turn it off"
          >
            Auto on ×
          </button>
        ) : null}
        <input
          id={PROJECT_NAME_FIELD_ID}
          className={compactInputClass}
          value={project.name}
          onChange={(event) => setProjectName(event.target.value)}
          placeholder="Project Name"
          title="Project name (used for saved and exported file names)"
        />
        <button className={compactButtonClass} disabled={historyPastCount === 0} onClick={() => undo()} title={`Undo (${mod}+Z)`}>
          Undo
        </button>
        <button className={compactButtonClass} disabled={historyFutureCount === 0} onClick={() => redo()} title={`Redo (${mod}+Shift+Z)`}>
          Redo
        </button>
        <button
          className={compactButtonClass}
          disabled={busy.savingProject}
          onClick={() => {
            void saveProject();
          }}
          title={`Save project to a folder or the imported JSON file (${mod}+S)${hasUnsavedChanges ? " - you have unsaved changes" : ""}`}
        >
          {busy.savingProject ? "Saving..." : "Save Project"}
          {hasUnsavedChanges && !busy.savingProject ? (
            <span className="ml-1.5 inline-block h-2 w-2 rounded-full bg-amber-400 align-middle" aria-label="Unsaved changes" />
          ) : null}
        </button>
        <div className="relative" ref={importMenuRef}>
          <button
            className={`${compactButtonClass} ${importMenuOpen ? "studio-btn-primary" : ""}`}
            disabled={busy.loadingProject}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setImportMenuPosition({ left: rect.left, top: rect.bottom + 6 });
              setImportMenuOpen((open) => !open);
            }}
            aria-haspopup="menu"
            aria-expanded={importMenuOpen}
            title="Open a project, add an image, or create a missing asset"
          >
            {busy.loadingProject ? "Loading..." : "Import ▾"}
          </button>
          <input
            ref={imageFileInputRef}
            className="hidden"
            type="file"
            accept="image/*"
            multiple
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              if (files.length === 0) {
                return;
              }
              // Into the selected panel, or onto the page when no panel is selected.
              if (selectedPanelId) {
                void importLocalImagesToPanel(selectedPanelId, files);
              } else {
                void importImagesToPage(files);
              }
            }}
          />
          {importMenuOpen
            ? createPortal(
            <div
              ref={importMenuListRef}
              role="menu"
              className="studio-surface fixed z-50 flex w-64 flex-col gap-1 p-1.5 shadow-2xl"
              style={{ left: importMenuPosition.left, top: importMenuPosition.top }}
            >
              <button
                role="menuitem"
                className={importMenuItemClass}
                onClick={() =>
                  runImport(() => {
                    if (newProject()) {
                      focusProjectName();
                    }
                  })
                }
                title="Start an empty project with one webtoon chapter"
              >
                New project
              </button>
              <button role="menuitem" className={importMenuItemClass} onClick={() => runImport(() => void importProjectJson())}>
                Import project (JSON)...
              </button>
              <button role="menuitem" className={importMenuItemClass} onClick={() => runImport(() => void loadProject())}>
                Open folder...
              </button>
              <button
                role="menuitem"
                className={importMenuItemClass}
                onClick={() => runImport(() => imageFileInputRef.current?.click())}
                title={selectedPanelId ? "Add images to the selected panel" : "Add images to the page (select a panel first to put them inside it)"}
              >
                Import image...
              </button>
              <button
                role="menuitem"
                className={importMenuItemClass}
                onClick={() =>
                  runImport(() => addPlaceholderImage(selectedPanelId, ""))
                }
                title="Add a missing asset that you replace with the real image later"
              >
                Create asset
              </button>
            </div>,
                document.body
              )
            : null}
        </div>
        <div ref={exportButtonRef}>
          <button
            className={`${compactButtonClass} ${exportStep ? "studio-btn-primary" : ""}`}
            disabled={busy.savingProject || exportBusy}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setExportMenuPosition({ left: rect.left, top: rect.bottom + 6 });
              setExportFormat(null);
              setExportStep((step) => (step ? null : "format"));
            }}
            aria-haspopup="menu"
            aria-expanded={Boolean(exportStep)}
            title="Export pages as PNG, PDF, or HTML, or download the project as a JSON file"
          >
            {exportBusy ? "Exporting..." : "Export ▾"}
          </button>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          {categories.map((category) => (
            <button
              key={category}
              className={`${compactButtonClass} ${activeCategory === category ? "studio-btn-primary" : ""}`}
              onClick={() => toggleCategory(category)}
              title={categoryHintMap[category]}
            >
              {categoryTitleMap[category]}
            </button>
          ))}
          <button className={compactButtonClass} onClick={onShowShortcuts} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">
            ?
          </button>
          <div className="studio-subtle flex h-8 items-center gap-2 rounded-full px-2">
            <span className={`hidden text-[11px] xl:inline ${themeMode === "light" ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]"}`}>
              Light
            </span>
            <button
              type="button"
              className={`studio-switch ${themeMode === "dark" ? "is-dark" : ""}`}
              role="switch"
              aria-label="Toggle dark mode"
              aria-checked={themeMode === "dark"}
              onClick={() => setThemeMode(themeMode === "dark" ? "light" : "dark")}
              title={themeMode === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            >
              <span className="studio-switch-thumb" />
            </button>
            <span className={`hidden text-[11px] xl:inline ${themeMode === "dark" ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]"}`}>
              Dark
            </span>
          </div>
        </div>
      </div>

      {exportStep
        ? createPortal(
          <section
            ref={exportMenuRef}
            className="studio-surface fixed z-50 w-72 space-y-3 p-3 shadow-2xl"
            style={{ left: exportMenuPosition.left, top: exportMenuPosition.top }}
            role="dialog"
            aria-labelledby="export-title"
          >
            <div className="flex items-center justify-between">
              <h2 id="export-title" className="text-sm font-semibold text-[var(--text-primary)]">
                {exportStep === "format" || !exportFormat ? "Export" : `Export ${exportFormatLabels[exportFormat]}`}
              </h2>
              <button className={compactButtonClass} type="button" disabled={exportBusy} onClick={() => setExportStep(null)}>
                Close
              </button>
            </div>
            {exportStep === "format" ? (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  {(Object.keys(exportFormatLabels) as ExportFormat[]).map((format) => (
                    <button
                      key={format}
                      className={primaryButtonClass}
                      type="button"
                      disabled={exportBusy}
                      onClick={() => {
                        setExportFormat(format);
                        setExportStep("scope");
                      }}
                    >
                      {exportFormatLabels[format]}
                    </button>
                  ))}
                </div>
                <button
                  className={`${buttonClass} w-full`}
                  type="button"
                  disabled={exportBusy || busy.savingProject}
                  onClick={() => {
                    setExportBusy(true);
                    void exportProjectJson().finally(() => {
                      setExportBusy(false);
                      setExportStep(null);
                    });
                  }}
                  title="Save a copy of the whole project (with images and undo history) as one .openkoma.json file. With a folder open it goes into Export/, otherwise it downloads"
                >
                  Project file (JSON)
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-[var(--text-secondary)]">
                  {exportFormat === "png"
                    ? "Choose which pages to include. All Pages saves one PNG file per page."
                    : "Choose which pages to include."}
                </p>
                <button
                  className={`${primaryButtonClass} w-full`}
                  type="button"
                  disabled={exportBusy}
                  onClick={() => exportFormat && runExport(exportFormat, "current")}
                >
                  Current Page
                </button>
                <button
                  className={`${buttonClass} w-full`}
                  type="button"
                  disabled={exportBusy}
                  onClick={() => exportFormat && runExport(exportFormat, "all")}
                >
                  All Pages
                </button>
                <button className="text-xs text-[var(--text-secondary)] underline" type="button" onClick={() => setExportStep("format")}>
                  Back to formats
                </button>
              </div>
            )}
          </section>,
            document.body
          )
        : null}

      {activeCategory ? (
        <>
          <button
            className="fixed inset-0 z-40 bg-[rgba(2,8,14,0.36)] backdrop-blur-[1px]"
            type="button"
            aria-label="Close tool drawer"
            onClick={() => setActiveCategory(null)}
          />

          <aside className="studio-surface fixed right-3 top-[84px] z-50 w-[340px] max-w-[92vw] max-h-[calc(100vh-96px)] overflow-auto p-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] uppercase tracking-[0.16em] text-[var(--text-secondary)]">
                {categoryTitleMap[activeCategory]} Tools
              </span>
              <button className={compactButtonClass} onClick={() => setActiveCategory(null)}>
                Close
              </button>
            </div>

            {activeCategory === "canvas" ? (
              <section className={groupClass}>
                <p className={groupTitleClass}>Canvas Settings</p>
                <label
                  className="flex items-center gap-2 text-sm text-[var(--text-primary)]"
                  title="A webtoon chapter is one long strip: panels stack downward and the height follows the content. Switching scales the page's content to the new width"
                >
                  <button
                    type="button"
                    className={`studio-switch ${pageIsChapter ? "is-dark" : ""}`}
                    role="switch"
                    aria-checked={pageIsChapter}
                    onClick={() => setPageIsChapter(!pageIsChapter)}
                  >
                    <span className="studio-switch-thumb" />
                  </button>
                  Webtoon chapter
                  <span className="text-xs text-[var(--text-secondary)]">
                    {pageIsChapter ? "height follows the content (up to 30,000 px)" : "one long strip of stacked panels"}
                  </span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {pageIsChapter ? null : (
                  <select
                    className={`${selectClass} min-w-[96px]`}
                    value={activePage.canvas.preset ?? "custom"}
                    onChange={(event) => setCanvasPreset(event.target.value as "A4" | "A3" | "custom")}
                  >
                    <option value="A4">A4</option>
                    <option value="A3">A3</option>
                    <option value="custom">Custom</option>
                  </select>
                  )}
                  <form className="flex items-center gap-2" onSubmit={applyCanvasSize}>
                    <NumberInput
                      className={`${inputClass} w-24 px-2`}
                      value={canvasWidth}
                      onChange={setCanvasWidth}
                    />
                    <span className="text-[var(--text-secondary)]">x</span>
                    <NumberInput
                      className={`${inputClass} w-24 px-2 disabled:opacity-50`}
                      value={canvasHeight}
                      onChange={setCanvasHeight}
                      disabled={pageIsChapter}
                      title={pageIsChapter ? "A chapter's height follows its content" : undefined}
                    />
                    <button type="submit" className={primaryButtonClass}>
                      Apply Canvas
                    </button>
                  </form>
                </div>
              </section>
            ) : null}

            {activeCategory === "layout" ? (
              <section className={groupClass}>
                <p className={groupTitleClass}>Panel Layout</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button className={primaryButtonClass} onClick={() => addDefaultPanel()}>
                    Add Panel
                  </button>
                  <span className="text-xs text-[var(--text-secondary)]">
                    {pageIsChapter ? "Add a full-width panel below the lowest one" : "Create a panel with the same size as the initial default panel"}
                  </span>
                </div>
                {pageIsChapter ? null : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-[var(--text-secondary)]">Grid Split</span>
                  <NumberInput
                    className={`${inputClass} w-16 px-2`}
                    min={1}
                    value={gridRows}
                    onChange={setGridRows}
                  />
                  <span className="text-[var(--text-secondary)]">x</span>
                  <NumberInput
                    className={`${inputClass} w-16 px-2`}
                    min={1}
                    value={gridCols}
                    onChange={setGridCols}
                  />
                  <button
                    className={buttonClass}
                    onClick={() => splitGrid(gridRows, gridCols)}
                    title="Replace all panels on this page with a rows x columns grid"
                  >
                    Split Canvas
                  </button>
                </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    className={`${buttonClass} ${manualPanelMode ? "border-cyan-300/70 bg-cyan-500/25" : ""}`}
                    onClick={() => toggleManualPanelMode()}
                    title="When on, drag on an empty part of the page to draw a new panel"
                  >
                    Draw Panel
                  </button>
                  <button
                    className={`${buttonClass} ${snapSizeTo16 ? "border-emerald-300/70 bg-emerald-500/25" : ""}`}
                    onClick={() => toggleSnapSizeTo16()}
                    title="Round panel and text sizes to multiples of 16 px (useful for AI image tools)"
                  >
                    16px Snap
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-[var(--text-secondary)]">Split Selected Panel</span>
                  <NumberInput
                    className={`${inputClass} w-16 px-2`}
                    min={1}
                    value={splitRows}
                    onChange={setSplitRows}
                  />
                  <span className="text-[var(--text-secondary)]">x</span>
                  <NumberInput
                    className={`${inputClass} w-16 px-2`}
                    min={1}
                    value={splitCols}
                    onChange={setSplitCols}
                  />
                  <button
                    className={buttonClass}
                    onClick={() => splitSelectedPanel(splitRows, splitCols)}
                    title="Split the selected panel into rows x columns"
                  >
                    Apply
                  </button>
                </div>
              </section>
            ) : null}

            {activeCategory === "style" ? (
              <section className={groupClass}>
                <p className={groupTitleClass}>Bulk Styles</p>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
                    <input type="checkbox" checked={allRounded} onChange={(event) => setAllRounded(event.target.checked)} />
                    Rounded
                  </label>
                  <NumberInput
                    className={`${inputClass} w-20 px-2`}
                    min={0}
                    disabled={!allRounded}
                    value={allRadius}
                    onChange={setAllRadius}
                  />
                  <span className="text-xs text-[var(--text-secondary)]">Border</span>
                  <NumberInput
                    className={`${inputClass} w-20 px-2`}
                    min={0}
                    value={allBorderWidth}
                    onChange={setAllBorderWidth}
                  />
                  <button
                    className={primaryButtonClass}
                    onClick={() =>
                      setAllPanelsStyle({
                        borderRadius: allRounded ? allRadius : 0,
                        borderWidth: allBorderWidth
                      })
                    }
                  >
                    Apply to All Panels
                  </button>
                </div>
              </section>
            ) : null}

            {activeCategory === "text" ? (
              <section className={groupClass}>
                <p className={groupTitleClass}>Text</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button className={buttonClass} onClick={() => addBubble("rect")}>
                    Add Text
                  </button>
                </div>
                <p className="text-xs leading-5 text-[var(--text-secondary)]">
                  A rectangular text box is created by default. Adjust rounded or circular shapes, backgrounds, and text direction in the Properties Inspector.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button className={dangerButtonClass} disabled={!selection} onClick={() => deleteSelection()} title="Delete (Delete key)">
                    Delete Selection
                  </button>
                </div>
              </section>
            ) : null}

          </aside>
        </>
      ) : null}

    </header>
  );
}
