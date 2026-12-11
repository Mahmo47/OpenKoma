import { v4 as uuidv4 } from "uuid";
import type { Bubble, ClaudeSuggestion, Project, ProjectPage } from "../types";

/** Claude's text suggestions: pure helpers used by the store and the Claude link. */

export const MAX_SUGGESTION_OPTIONS = 3;

/** A text suggestion as Claude sends it: which text box, and the new text(s). */
export type TextSuggestionInput = {
  pageId: string;
  bubbleId: string;
  options: string[];
  reason: string;
  label?: string;
};

export function getSuggestions(project: Project): ClaudeSuggestion[] {
  return project.suggestions ?? [];
}

export function getPendingSuggestions(project: Project): ClaudeSuggestion[] {
  return getSuggestions(project).filter((suggestion) => suggestion.status === "pending");
}

export function findSuggestionTarget(
  project: Project,
  suggestion: Pick<ClaudeSuggestion, "pageId" | "bubbleId">
): { page: ProjectPage; pageIndex: number; bubble: Bubble; bubbleIndex: number } | null {
  const pageIndex = project.pages.findIndex((page) => page.id === suggestion.pageId);
  if (pageIndex < 0) {
    return null;
  }
  const page = project.pages[pageIndex];
  const bubbleIndex = page.bubbles.findIndex((bubble) => bubble.id === suggestion.bubbleId);
  if (bubbleIndex < 0) {
    return null;
  }
  return { page, pageIndex, bubble: page.bubbles[bubbleIndex], bubbleIndex };
}

/** "ok", "outdated" (the text was changed after Claude suggested), or "gone" (the text box or page was deleted). */
export function getSuggestionState(project: Project, suggestion: ClaudeSuggestion): "ok" | "outdated" | "gone" {
  const target = findSuggestionTarget(project, suggestion);
  if (!target) {
    return "gone";
  }
  return target.bubble.text === suggestion.oldText ? "ok" : "outdated";
}

/** Adds suggestions. A new pending suggestion for a text box replaces the older pending one for it. */
export function addTextSuggestions(project: Project, inputs: TextSuggestionInput[]): { project: Project; added: ClaudeSuggestion[] } {
  const createdAt = new Date().toISOString();
  const added: ClaudeSuggestion[] = [];
  for (const input of inputs) {
    const target = findSuggestionTarget(project, input);
    if (!target) {
      continue;
    }
    const options = input.options
      .map((option) => option.trim())
      .filter((option, index, all) => option.length > 0 && all.indexOf(option) === index)
      .slice(0, MAX_SUGGESTION_OPTIONS);
    if (options.length === 0) {
      continue;
    }
    added.push({
      id: uuidv4(),
      kind: "text",
      pageId: input.pageId,
      bubbleId: input.bubbleId,
      oldText: target.bubble.text,
      options,
      reason: input.reason.trim(),
      ...(input.label?.trim() ? { label: input.label.trim() } : {}),
      status: "pending",
      createdAt
    });
  }
  const replaced = new Set(added.map((suggestion) => suggestion.bubbleId));
  const kept = getSuggestions(project).filter(
    (suggestion) => !(suggestion.status === "pending" && replaced.has(suggestion.bubbleId))
  );
  return { project: { ...project, suggestions: [...kept, ...added] }, added };
}

/** Accepts suggestions: puts the chosen text into each text box and marks them accepted. Gone ones are skipped. */
export function acceptSuggestions(project: Project, choices: { id: string; option: number }[]): { project: Project; count: number } {
  const byId = new Map(choices.map((choice) => [choice.id, choice.option]));
  let pages = project.pages;
  let count = 0;
  const suggestions = getSuggestions(project).map((suggestion) => {
    const option = byId.get(suggestion.id);
    if (option === undefined || suggestion.status !== "pending") {
      return suggestion;
    }
    const target = findSuggestionTarget({ ...project, pages }, suggestion);
    if (!target) {
      return suggestion;
    }
    const chosen = Math.max(0, Math.min(option, suggestion.options.length - 1));
    const text = suggestion.options[chosen];
    pages = pages.map((page, pageIndex) =>
      pageIndex !== target.pageIndex
        ? page
        : { ...page, bubbles: page.bubbles.map((bubble) => (bubble.id === suggestion.bubbleId ? { ...bubble, text } : bubble)) }
    );
    count += 1;
    return { ...suggestion, status: "accepted" as const, chosen };
  });
  return { project: { ...project, pages, suggestions }, count };
}

export function rejectSuggestions(project: Project, ids: string[]): Project {
  const rejected = new Set(ids);
  return {
    ...project,
    suggestions: getSuggestions(project).map((suggestion) =>
      rejected.has(suggestion.id) && suggestion.status === "pending" ? { ...suggestion, status: "rejected" as const } : suggestion
    )
  };
}

/** Removes accepted and rejected suggestions from the list. */
export function clearDecidedSuggestions(project: Project): Project {
  return { ...project, suggestions: getPendingSuggestions(project) };
}

/** Keeps only well-formed suggestions from a loaded project file. */
export function sanitizeSuggestions(raw: unknown): ClaudeSuggestion[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: ClaudeSuggestion[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const item = entry as Partial<ClaudeSuggestion>;
    const options = Array.isArray(item.options) ? item.options.filter((option): option is string => typeof option === "string") : [];
    if (
      item.kind !== "text" ||
      typeof item.id !== "string" ||
      typeof item.pageId !== "string" ||
      typeof item.bubbleId !== "string" ||
      options.length === 0
    ) {
      continue;
    }
    const status = item.status === "accepted" || item.status === "rejected" ? item.status : "pending";
    result.push({
      id: item.id,
      kind: "text",
      pageId: item.pageId,
      bubbleId: item.bubbleId,
      oldText: typeof item.oldText === "string" ? item.oldText : "",
      options: options.slice(0, MAX_SUGGESTION_OPTIONS),
      reason: typeof item.reason === "string" ? item.reason : "",
      ...(typeof item.label === "string" && item.label ? { label: item.label } : {}),
      status,
      ...(status === "accepted" && typeof item.chosen === "number" ? { chosen: item.chosen } : {}),
      createdAt: typeof item.createdAt === "string" ? item.createdAt : new Date(0).toISOString()
    });
  }
  return result;
}
