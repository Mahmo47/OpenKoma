/** The id of the project name field in the toolbar. */
export const PROJECT_NAME_FIELD_ID = "openkoma-project-name";

/** Puts the cursor into the project name field with the name selected, so typing replaces it (after New project). */
export function focusProjectName(): void {
  requestAnimationFrame(() => {
    const field = document.getElementById(PROJECT_NAME_FIELD_ID);
    if (field instanceof HTMLInputElement) {
      field.focus();
      field.select();
    }
  });
}
