import type { Project, ProjectPage } from "../types";

/**
 * Fixed export file names, made from the project and page names (no timestamp), so exporting again replaces
 * the files in the Export folder instead of adding new ones.
 */

/** Keeps letters of any language, numbers, "-" and "_"; spaces and other signs become "_". */
export function toFileNamePart(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}_-]+/gu, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function getProjectPart(project: Project): string {
  return toFileNamePart(project.name) || "openkoma";
}

/** The name part of each page (by page id). Pages with the same name get "_2", "_3", ... in page order. */
export function getPageNameParts(project: Project): Map<string, string> {
  const parts = new Map<string, string>();
  const used = new Map<string, number>();
  project.pages.forEach((page, index) => {
    const base = toFileNamePart(page.name) || `Page_${index + 1}`;
    const key = base.toLowerCase();
    const count = (used.get(key) ?? 0) + 1;
    used.set(key, count);
    parts.set(page.id, count > 1 ? `${base}_${count}` : base);
  });
  return parts;
}

/**
 * The export file name: "Project.pdf" for all pages, "Project_Intro.pdf" for one page,
 * and "Project_Intro_part_01.png" for one slice of a long chapter.
 */
export function getExportFileName(
  project: Project,
  extension: "png" | "pdf" | "html",
  page?: ProjectPage,
  part?: number
): string {
  const pagePart = page ? `_${getPageNameParts(project).get(page.id) ?? "Page"}` : "";
  const partSuffix = part ? `_part_${String(part).padStart(2, "0")}` : "";
  return `${getProjectPart(project)}${pagePart}${partSuffix}.${extension}`;
}
