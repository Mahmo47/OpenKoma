import { InputHTMLAttributes, useState } from "react";

type NumberInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange" | "min" | "max"> & {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
};

function formatNumber(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 100) / 100) : "0";
}

/**
 * A number field that lets you type freely.
 * Values inside min/max are applied while typing; anything else waits until Enter or leaving the field,
 * and is then clamped. So deleting a digit (220 -> 20 on the way to 320) no longer snaps the value or moves the cursor.
 */
export default function NumberInput({ value, onChange, min, max, onBlur, onKeyDown, ...rest }: NumberInputProps) {
  // null means "not being edited": show the real value.
  const [draft, setDraft] = useState<string | null>(null);

  const parse = (text: string): number | null => {
    if (text.trim() === "") {
      return null;
    }
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : null;
  };

  const inRange = (number: number) => (min === undefined || number >= min) && (max === undefined || number <= max);

  const clampToRange = (number: number) => {
    let result = number;
    if (min !== undefined) {
      result = Math.max(min, result);
    }
    if (max !== undefined) {
      result = Math.min(max, result);
    }
    return result;
  };

  const commit = () => {
    if (draft === null) {
      return;
    }
    const parsed = parse(draft);
    if (parsed !== null) {
      const next = clampToRange(parsed);
      if (next !== value) {
        onChange(next);
      }
    }
    setDraft(null);
  };

  return (
    <input
      {...rest}
      type="number"
      min={min}
      max={max}
      value={draft ?? formatNumber(value)}
      onChange={(event) => {
        const text = event.target.value;
        setDraft(text);
        const parsed = parse(text);
        if (parsed !== null && inRange(parsed) && parsed !== value) {
          onChange(parsed);
        }
      }}
      onBlur={(event) => {
        commit();
        onBlur?.(event);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          commit();
        } else if (event.key === "Escape") {
          setDraft(null);
        }
        onKeyDown?.(event);
      }}
    />
  );
}
