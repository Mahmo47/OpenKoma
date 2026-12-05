import { FormEvent, useEffect, useState } from "react";
import { getActivePage, selectHasUnsavedChanges, useEditorStore } from "../lib/store";
import NumberInput from "./NumberInput";

const inputClass = "studio-input h-9 px-3 text-sm";
const selectClass = "studio-select h-9 px-3 text-sm";
const buttonClass = "studio-btn px-3 py-1.5 text-sm";
const compactInputClass = "studio-input h-8 min-w-[180px] flex-1 px-3 text-sm font-semibold";
const compactButtonClass = "studio-btn h-8 px-2.5 text-xs";
const primaryButtonClass = `${buttonClass} studio-btn-primary`;
const dangerButtonClass = `${buttonClass} studio-btn-danger`;
const groupClass = "studio-subtle space-y-2 rounded-2xl p-3";
const groupTitleClass = "text-[11px] uppercase tracking-[0.16em] text-[var(--text-secondary)]";

type ToolCategory = "canvas" | "layout" | "style" | "text" | "export";

const categories: ToolCategory[] = ["canvas", "layout", "style", "text", "export"];

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? "Cmd" : "Ctrl";

const categoryHintMap: Record<ToolCategory, string> = {
  canvas: "Page size and preset (A4, A3, custom)",
  layout: "Add, split, and draw panels",
  style: "Change corner radius and border width of all panels",
  text: "Add text boxes and speech bubbles",
  export: "Quick PNG and PDF export"
};

const categoryTitleMap: Record<ToolCategory, string> = {
  canvas: "Canvas",
  layout: "Panel Layout",
  style: "Bulk Styles",
  text: "Text",
  export: "Export"
};

type ToolbarProps = {
  onExportPng: (scope: "current" | "all") => Promise<void>;
  onExportHtml: (scope: "current" | "all") => Promise<void>;
  onExportPdf: () => Promise<void>;
  onShowShortcuts: () => void;
};

export default function Toolbar({ onExportPng, onExportHtml, onExportPdf, onShowShortcuts }: ToolbarProps) {
  const project = useEditorStore((state) => state.project);
  const activePage = useEditorStore((state) => getActivePage(state.project));
  const selection = useEditorStore((state) => state.selection);
  const manualPanelMode = useEditorStore((state) => state.manualPanelMode);
  const snapSizeTo16 = useEditorStore((state) => state.snapSizeTo16);
  const themeMode = useEditorStore((state) => state.themeMode);
  const busy = useEditorStore((state) => state.busy);
  const historyPastCount = useEditorStore((state) => state.historyPast.length);
  const historyFutureCount = useEditorStore((state) => state.historyFuture.length);
  const hasUnsavedChanges = useEditorStore(selectHasUnsavedChanges);

  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const setProjectName = useEditorStore((state) => state.setProjectName);
  const setCanvasPreset = useEditorStore((state) => state.setCanvasPreset);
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
  const [saveAsStep, setSaveAsStep] = useState<"format" | "scope" | null>(null);
  const [saveAsFormat, setSaveAsFormat] = useState<"png" | "html" | null>(null);
  const [saveAsBusy, setSaveAsBusy] = useState(false);

  useEffect(() => {
    setCanvasWidth(activePage.canvas.width);
    setCanvasHeight(activePage.canvas.height);
  }, [activePage.canvas.height, activePage.canvas.width, activePage.id]);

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
    if (!saveAsStep) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saveAsBusy) {
        setSaveAsStep(null);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saveAsBusy, saveAsStep]);

  const applyCanvasSize = (event: FormEvent) => {
    event.preventDefault();
    setCanvasSize(canvasWidth, canvasHeight);
  };

  const toggleCategory = (category: ToolCategory) => {
    setActiveCategory((current) => (current === category ? null : category));
  };

  return (
    <header className="studio-surface relative z-20 p-2.5">
      <div className="flex items-center gap-2 overflow-x-auto whitespace-nowrap pb-0.5">
        <span className="studio-chip px-3 py-1 text-[11px] uppercase tracking-[0.14em]">PanelCraft</span>
        <input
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
        <button
          className={compactButtonClass}
          disabled={busy.savingProject || saveAsBusy}
          onClick={() => {
            setSaveAsFormat(null);
            setSaveAsStep("format");
          }}
          title="Export as PNG or HTML, or download the project as a JSON file"
        >
          Save As
        </button>
        <button
          className={compactButtonClass}
          disabled={busy.loadingProject}
          onClick={() => {
            void loadProject();
          }}
          title="Open a project folder (project.json + images)"
        >
          {busy.loadingProject ? "Loading..." : "Load Project"}
        </button>
        <button
          className={compactButtonClass}
          disabled={busy.loadingProject}
          onClick={() => {
            void importProjectJson();
          }}
          title="Open a single project JSON file (.panelcraft.json, or .openkoma.json from older versions)"
        >
          Import JSON
        </button>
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
            <span className={`text-[11px] ${themeMode === "light" ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]"}`}>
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
            <span className={`text-[11px] ${themeMode === "dark" ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]"}`}>
              Dark
            </span>
          </div>
        </div>
      </div>

      {saveAsStep ? (
        <>
          <button
            className="fixed inset-0 z-40 bg-[rgba(2,8,14,0.48)] backdrop-blur-[1px]"
            type="button"
            aria-label="Close Save As options"
            onClick={() => setSaveAsStep(null)}
          />
          <section
            className="studio-surface fixed left-1/2 top-1/2 z-50 w-[min(360px,92vw)] -translate-x-1/2 -translate-y-1/2 space-y-4 rounded-2xl p-4 shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-as-title"
          >
            <div className="flex items-center justify-between">
              <h2 id="save-as-title" className="text-sm font-semibold text-[var(--text-primary)]">
                {saveAsStep === "format" ? "Save As" : `Export ${saveAsFormat?.toUpperCase()}`}
              </h2>
              <button className={compactButtonClass} type="button" onClick={() => setSaveAsStep(null)}>
                Close
              </button>
            </div>
            {saveAsStep === "format" ? (
              <div className="grid grid-cols-3 gap-2">
                <button
                  className={primaryButtonClass}
                  type="button"
                  disabled={saveAsBusy}
                  onClick={() => {
                    setSaveAsFormat("png");
                    setSaveAsStep("scope");
                  }}
                >
                  PNG
                </button>
                <button
                  className={primaryButtonClass}
                  type="button"
                  disabled={saveAsBusy}
                  onClick={() => {
                    setSaveAsFormat("html");
                    setSaveAsStep("scope");
                  }}
                >
                  HTML
                </button>
                <button
                  className={primaryButtonClass}
                  type="button"
                  disabled={saveAsBusy || busy.savingProject}
                  onClick={() => {
                    setSaveAsBusy(true);
                    void exportProjectJson().finally(() => {
                      setSaveAsBusy(false);
                      setSaveAsStep(null);
                    });
                  }}
                >
                  JSON
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-[var(--text-secondary)]">
                  Choose which pages to include. All Pages downloads one PNG file per page.
                </p>
                <button
                  className={`${primaryButtonClass} w-full`}
                  type="button"
                  disabled={saveAsBusy}
                  onClick={() => {
                    if (!saveAsFormat) return;
                    setSaveAsBusy(true);
                    const exportTask = saveAsFormat === "png" ? onExportPng("current") : onExportHtml("current");
                    void exportTask.finally(() => {
                      setSaveAsBusy(false);
                      setSaveAsStep(null);
                    });
                  }}
                >
                  Current Page
                </button>
                <button
                  className={`${buttonClass} w-full`}
                  type="button"
                  disabled={saveAsBusy}
                  onClick={() => {
                    if (!saveAsFormat) return;
                    setSaveAsBusy(true);
                    const exportTask = saveAsFormat === "png" ? onExportPng("all") : onExportHtml("all");
                    void exportTask.finally(() => {
                      setSaveAsBusy(false);
                      setSaveAsStep(null);
                    });
                  }}
                >
                  All Pages
                </button>
                <button className="text-xs text-[var(--text-secondary)] underline" type="button" onClick={() => setSaveAsStep("format")}>
                  Back to formats
                </button>
              </div>
            )}
          </section>
        </>
      ) : null}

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
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    className={`${selectClass} min-w-[96px]`}
                    value={activePage.canvas.preset ?? "custom"}
                    onChange={(event) => setCanvasPreset(event.target.value as "A4" | "A3" | "custom")}
                  >
                    <option value="A4">A4</option>
                    <option value="A3">A3</option>
                    <option value="custom">Custom</option>
                  </select>
                  <form className="flex items-center gap-2" onSubmit={applyCanvasSize}>
                    <NumberInput
                      className={`${inputClass} w-24 px-2`}
                      value={canvasWidth}
                      onChange={setCanvasWidth}
                    />
                    <span className="text-[var(--text-secondary)]">x</span>
                    <NumberInput
                      className={`${inputClass} w-24 px-2`}
                      value={canvasHeight}
                      onChange={setCanvasHeight}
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
                  <span className="text-xs text-[var(--text-secondary)]">Create a panel with the same size as the initial default panel</span>
                </div>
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

            {activeCategory === "export" ? (
              <section className={groupClass}>
                <p className={groupTitleClass}>Export</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button className={primaryButtonClass} onClick={() => void onExportPng("current")}>
                    Export PNG (Current Page)
                  </button>
                  <button className={primaryButtonClass} onClick={() => void onExportPdf()}>
                    Export PDF (All Pages)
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
