// A password typed for a saved sign-in (item 344b). It is the browser's own field and nothing else holds what is in it: no React
// state, no prop, no copy. The form reads it once with `takePassword` at the press that sends it, which empties the field in the
// same step, so the value is gone from the page whatever the answer is, and a test can look for it in the DOM afterwards and find
// nothing. `autocomplete="new-password"` tells a password manager this is a new one to offer, never one to fill from this site.
import { useId, type RefObject } from "react";

export interface PasswordFieldProps {
  label: string;
  help?: string | undefined;
  inputRef: RefObject<HTMLInputElement | null>;
  testId?: string | undefined;
}

export function PasswordField({ label, help, inputRef, testId }: PasswordFieldProps) {
  const id = useId();
  return (
    <div className="k-field">
      <label className="k-field-label" htmlFor={id}>
        {label}
      </label>
      <div className="k-field-box">
        <input
          id={id}
          ref={inputRef}
          className="k-in"
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          autoCapitalize="off"
          aria-describedby={help ? `${id}-help` : undefined}
          data-testid={testId}
        />
      </div>
      {help && (
        <div className="k-field-foot">
          <p id={`${id}-help`} className="k-help">
            {help}
          </p>
        </div>
      )}
    </div>
  );
}

/** Reads what was typed and empties the field in the same step, so the value lives only in the call that sends it. */
export function takePassword(ref: RefObject<HTMLInputElement | null>): string {
  const field = ref.current;
  if (!field) return "";
  const value = field.value;
  field.value = "";
  return value;
}
