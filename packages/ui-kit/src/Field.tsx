// A labelled text field with one line of help or error under it (the design system's Field; the board's "Text field"
// and "Field with an error" rows). The label is always visible above; a placeholder is an example, never the label.
//
// The error waits until the person leaves the field (or the form asks for it with `showError`), so nobody is told off
// while still typing; it keeps what was typed, turns the edge and the line red, and says how to fix it in one sentence.
// The line is a polite live region, so the sentence that replaces the help is read once. A limit is counted near its
// end ("12 left") and past it refused in words ("Up to 80 characters.") at once, never by cutting what was typed. The
// count is not live: it is read with the field, not at every key.
import { useId, useState, type HTMLAttributes, type KeyboardEvent } from "react";
import { Spinner } from "./Spinner";
import { useKitWords } from "./words";

export interface FieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** One line under the box: what goes in it. */
  help?: string | undefined;
  /** What is wrong and how to fix it, in one sentence. Shown once the person has left the field. */
  error?: string | undefined;
  /** Show the error now: the form's button was pressed. */
  showError?: boolean | undefined;
  placeholder?: string | undefined;
  /** A text area in the same box. */
  multiline?: boolean | undefined;
  rows?: number | undefined;
  disabled?: boolean | undefined;
  /** Checking what was typed: a ring at the end of the box. */
  busy?: boolean | undefined;
  /** What it is checking, read out ("Checking the name"). */
  busyLabel?: string | undefined;
  /** The most characters it takes: counted near the end, refused in words past it. */
  limit?: number | undefined;
  type?: "text" | "email" | "url" | "tel" | "search" | "password" | undefined;
  name?: string | undefined;
  autoComplete?: string | undefined;
  inputMode?: HTMLAttributes<HTMLInputElement>["inputMode"];
  onBlur?: (() => void) | undefined;
  onKeyDown?: ((e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void) | undefined;
  testId?: string | undefined;
}

/** Characters as a person counts them in a limit: code points, so an emoji is one and not two. */
export const charCount = (value: string): number => Array.from(value).length;

/** The share of a limit after which the field shows what is left. */
const NEAR = 0.8;

export function Field(p: FieldProps) {
  const words = useKitWords();
  const id = useId();
  const [left, setLeft] = useState(false);
  const count = charCount(p.value);
  const over = p.limit !== undefined && count > p.limit;
  const near = p.limit !== undefined && !over && count >= p.limit * NEAR;
  const error = over && p.limit !== undefined ? words.limit(p.limit) : p.error && (left || p.showError) ? p.error : undefined;
  const line = error ?? p.help;
  const lineId = `${id}-line`;
  const countId = `${id}-count`;
  const described = [line ? lineId : null, near ? countId : null].filter(Boolean).join(" ") || undefined;

  const box = {
    id,
    className: "k-in",
    value: p.value,
    placeholder: p.placeholder,
    disabled: p.disabled,
    name: p.name,
    autoComplete: p.autoComplete,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": described,
    "aria-busy": p.busy || undefined,
    "data-testid": p.testId,
    onBlur: () => {
      setLeft(true);
      p.onBlur?.();
    },
    onKeyDown: p.onKeyDown,
  };

  return (
    <div className="k-field" data-error={error ? "" : undefined} data-busy={p.busy ? "" : undefined} data-disabled={p.disabled ? "" : undefined}>
      <label className="k-field-label" htmlFor={id}>
        {p.label}
      </label>
      <div className="k-field-box">
        {p.multiline ? (
          <textarea {...box} rows={p.rows ?? 3} onChange={(e) => p.onChange(e.target.value)} />
        ) : (
          <input {...box} type={p.type ?? "text"} inputMode={p.inputMode} onChange={(e) => p.onChange(e.target.value)} />
        )}
        {p.busy ? (
          <span className="k-field-busy">
            <Spinner size={12} tone="current" {...(p.busyLabel ? { label: p.busyLabel } : {})} />
          </span>
        ) : null}
      </div>
      <div className="k-field-foot">
        <p id={lineId} className="k-help" aria-live="polite">
          {line}
        </p>
        {near && p.limit !== undefined ? (
          <span id={countId} className="k-count">
            {words.left(p.limit - count)}
          </span>
        ) : null}
      </div>
    </div>
  );
}
