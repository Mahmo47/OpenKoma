import { useEffect } from "react";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? "Cmd" : "Ctrl";

export const SHORTCUTS: Array<{ keys: string; action: string }> = [
  { keys: `${mod} + Z`, action: "Undo" },
  { keys: `${mod} + Shift + Z  /  Ctrl + Y`, action: "Redo" },
  { keys: `${mod} + S`, action: "Save project" },
  { keys: `${mod} + C`, action: "Copy selected panel, image, or text" },
  { keys: `${mod} + V`, action: "Paste (images go onto the page)" },
  { keys: `${mod} + D`, action: "Duplicate selection" },
  { keys: "Delete / Backspace", action: "Delete selection" },
  { keys: "Arrow keys", action: "Move selection 1 px" },
  { keys: "Shift + Arrow keys", action: "Move selection 10 px" },
  { keys: "Click an image", action: "Select it: drag to move, handles to resize and rotate" },
  { keys: "Esc", action: "From an image, go back to its panel" },
  { keys: `${mod} + Mouse wheel`, action: "Zoom the canvas" },
  { keys: "?", action: "Show this list" }
];

export default function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  if (!open) {
    return null;
  }

  return (
    <>
      <button
        className="fixed inset-0 z-40 bg-[rgba(2,8,14,0.48)] backdrop-blur-[1px]"
        type="button"
        aria-label="Close keyboard shortcuts"
        onClick={onClose}
      />
      <section
        className="studio-surface fixed left-1/2 top-1/2 z-50 w-[min(420px,92vw)] -translate-x-1/2 -translate-y-1/2 space-y-3 rounded-2xl p-4 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
      >
        <div className="flex items-center justify-between">
          <h2 id="shortcuts-title" className="text-sm font-semibold text-[var(--text-primary)]">
            Keyboard Shortcuts
          </h2>
          <button className="studio-btn h-8 px-2.5 text-xs" type="button" onClick={onClose}>
            Close
          </button>
        </div>
        <ul className="space-y-1.5">
          {SHORTCUTS.map((shortcut) => (
            <li key={shortcut.keys} className="flex items-center justify-between gap-3 text-xs">
              <span className="text-[var(--text-secondary)]">{shortcut.action}</span>
              <kbd className="studio-subtle rounded-md px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)]">{shortcut.keys}</kbd>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
