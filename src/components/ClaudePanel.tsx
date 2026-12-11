import { useState } from "react";
import type { ClaudeSuggestion } from "../types";
import { useClaudeLinkStore } from "../lib/claudeLink";
import { useEditorStore } from "../lib/store";
import { findSuggestionTarget, getSuggestions, getSuggestionState } from "../lib/suggestions";

const buttonClass = "studio-btn h-8 px-2.5 text-xs tracking-[0.01em] disabled:cursor-not-allowed disabled:opacity-40";
const sectionTitleClass = "px-1 text-[11px] uppercase tracking-[0.14em] text-[var(--text-secondary)]";

/** Groups suggestions by what the user asked for, keeping their order. */
function groupByLabel(suggestions: ClaudeSuggestion[]) {
  const groups: { label: string; items: ClaudeSuggestion[] }[] = [];
  for (const suggestion of suggestions) {
    const label = suggestion.label ?? "Suggestions";
    const group = groups.find((entry) => entry.label === label);
    if (group) {
      group.items.push(suggestion);
    } else {
      groups.push({ label, items: [suggestion] });
    }
  }
  return groups;
}

function SuggestionCard({ suggestion }: { suggestion: ClaudeSuggestion }) {
  const project = useEditorStore((state) => state.project);
  const preview = useEditorStore((state) => state.previewSuggestion);
  const setPreviewSuggestion = useEditorStore((state) => state.setPreviewSuggestion);
  const setActivePage = useEditorStore((state) => state.setActivePage);
  const selectBubble = useEditorStore((state) => state.selectBubble);
  const acceptSuggestion = useEditorStore((state) => state.acceptSuggestion);
  const rejectSuggestion = useEditorStore((state) => state.rejectSuggestion);

  const target = findSuggestionTarget(project, suggestion);
  const state = getSuggestionState(project, suggestion);
  const isSelected = preview?.id === suggestion.id;
  const option = isSelected ? preview.option : 0;

  /** Shows the text box on the canvas with this option as a preview. */
  const show = (nextOption: number) => {
    setPreviewSuggestion({ id: suggestion.id, option: nextOption });
    if (!target) {
      return;
    }
    if (project.activePageId !== target.page.id) {
      setActivePage(target.page.id);
    }
    selectBubble(target.bubble.id);
  };

  return (
    <div
      className={`rounded-xl border p-2 text-xs transition ${
        isSelected ? "border-violet-500 bg-[var(--panel-0)]" : "border-[var(--line-soft)] bg-[var(--panel-1)] hover:border-[var(--line-strong)]"
      }`}
      onClick={() => show(option)}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          show(option);
        }
      }}
      title="Show this text box on the page with the new text as a preview"
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="studio-chip px-2 py-0.5 text-[10px] font-semibold text-[var(--text-primary)]">
          {target ? `P${target.pageIndex + 1} · Text ${target.bubbleIndex + 1}` : "Text box deleted"}
        </span>
        {state === "outdated" ? (
          <span className="text-[10px] font-semibold text-amber-500" title="You changed this text after Claude suggested something. Accepting replaces your newer text">
            Outdated
          </span>
        ) : null}
        {state === "gone" ? <span className="text-[10px] font-semibold text-red-500">Gone</span> : null}
      </div>

      <div className="mb-1 whitespace-pre-wrap text-[var(--text-secondary)] line-through" title="The text when Claude made the suggestion">
        {suggestion.oldText || "(empty)"}
      </div>

      <div className="space-y-1">
        {suggestion.options.map((text, index) => {
          const chosen = index === option;
          return (
            <button
              key={index}
              type="button"
              className={`block w-full whitespace-pre-wrap rounded-lg border px-2 py-1 text-left text-[var(--text-primary)] ${
                chosen ? "border-violet-500 bg-violet-500/10" : "border-[var(--line-soft)]"
              } ${suggestion.options.length > 1 ? "" : "pointer-events-none"}`}
              onClick={(event) => {
                event.stopPropagation();
                show(index);
              }}
              title={suggestion.options.length > 1 ? `Option ${index + 1}: click to preview it` : undefined}
            >
              {suggestion.options.length > 1 ? <span className="mr-1 font-semibold text-violet-500">{index + 1}.</span> : null}
              {text}
            </button>
          );
        })}
      </div>

      {suggestion.reason ? <div className="mt-1 italic text-[var(--text-secondary)]">{suggestion.reason}</div> : null}

      <div className="mt-2 flex gap-1 [&>button]:flex-1">
        <button
          type="button"
          className={`${buttonClass} studio-btn-primary`}
          disabled={state === "gone"}
          onClick={(event) => {
            event.stopPropagation();
            acceptSuggestion(suggestion.id, option);
          }}
          title={suggestion.options.length > 1 ? `Use option ${option + 1}` : "Use this text"}
        >
          Accept
        </button>
        <button
          type="button"
          className={buttonClass}
          onClick={(event) => {
            event.stopPropagation();
            rejectSuggestion(suggestion.id);
          }}
        >
          Reject
        </button>
      </div>
    </div>
  );
}

function DoneRow({ suggestion }: { suggestion: ClaudeSuggestion }) {
  const project = useEditorStore((state) => state.project);
  const target = findSuggestionTarget(project, suggestion);
  const accepted = suggestion.status === "accepted";
  const text = accepted ? suggestion.options[suggestion.chosen ?? 0] : suggestion.options[0];
  return (
    <div className="flex items-start gap-2 rounded-lg border border-[var(--line-soft)] px-2 py-1 text-xs">
      <span className={accepted ? "text-emerald-500" : "text-red-500"} title={accepted ? "Accepted" : "Rejected"}>
        {accepted ? "✓" : "✗"}
      </span>
      <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]" title={text}>
        {target ? `P${target.pageIndex + 1}: ` : ""}
        {text}
      </span>
    </div>
  );
}

/** The sidebar's Claude view: Claude's suggestions to accept or reject. */
export default function ClaudePanel() {
  const project = useEditorStore((state) => state.project);
  const acceptAllSuggestions = useEditorStore((state) => state.acceptAllSuggestions);
  const clearDecidedSuggestions = useEditorStore((state) => state.clearDecidedSuggestions);
  const linkStatus = useClaudeLinkStore((state) => state.status);
  const [showDone, setShowDone] = useState(false);

  const all = getSuggestions(project);
  const pending = all.filter((suggestion) => suggestion.status === "pending");
  const done = all.filter((suggestion) => suggestion.status !== "pending");
  const acceptable = pending.filter((suggestion) => getSuggestionState(project, suggestion) !== "gone");

  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-auto p-2.5">
      {pending.length === 0 ? (
        <div className="rounded-xl border border-[var(--line-soft)] bg-[var(--panel-1)] p-3 text-xs text-[var(--text-secondary)]">
          <p className="mb-1 font-semibold text-[var(--text-primary)]">No suggestions to review</p>
          <p>
            Ask Claude in the terminal, for example: "make the dialogue on page 1 funnier". Its suggestions show up here, and nothing changes until you accept
            one.
          </p>
          {linkStatus !== "connected" ? <p className="mt-2 text-amber-500">Claude is not connected right now (see the dot in the toolbar).</p> : null}
        </div>
      ) : (
        <>
          <button
            type="button"
            className={`${buttonClass} studio-btn-primary w-full`}
            disabled={acceptable.length === 0}
            onClick={() => acceptAllSuggestions()}
            title="Accept every suggestion with its first option (or the option you are previewing). One undo step"
          >
            Accept all ({acceptable.length})
          </button>
          {groupByLabel(pending).map((group) => (
            <div key={group.label} className="space-y-1.5">
              <div className={sectionTitleClass}>{group.label}</div>
              {group.items.map((suggestion) => (
                <SuggestionCard key={suggestion.id} suggestion={suggestion} />
              ))}
            </div>
          ))}
        </>
      )}

      {done.length > 0 ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <button type="button" className={sectionTitleClass} onClick={() => setShowDone((open) => !open)}>
              {showDone ? "▾" : "▸"} Done ({done.length})
            </button>
            <button
              type="button"
              className={buttonClass}
              onClick={() => clearDecidedSuggestions()}
              title="Remove accepted and rejected suggestions from the list. Claude then no longer sees what you decided"
            >
              Clear
            </button>
          </div>
          {showDone ? done.map((suggestion) => <DoneRow key={suggestion.id} suggestion={suggestion} />) : null}
        </div>
      ) : null}
    </div>
  );
}
