// A quiet copy control: an icon that shows on hover of its row (CSS), copies its text, and says "Copied" for a
// moment. Used on an answer, on a message the person sent, and on each code block, in the bot chat and SESSIONS
// chats alike. Under an answer (item 324) it is a word button in the answer's row.
import { useEffect, useRef, useState } from "react";
import { t } from "../../i18n";
import "./copy.css";
import { Icon } from "../../ui/icons";

const CopyIcon = () => (
  <Icon name="copy" />
);
const CheckIcon = () => (
  <Icon name="check" />
);

/** How long the control says what happened (the flow's "Copied" for 2s), then reads Copy again. */
export const COPIED_MS = 2_000;

/** Copies `text` (a function: read when clicked, so a code block's text is never held twice). `words` draws the label
 *  beside the icon. When the system refuses the clipboard, the control says to select the text instead (the flow's "Copy
 *  blocked by the system"), so a copy never fails without a word. */
export function CopyButton({
  text,
  className,
  testId,
  words,
  onDone,
}: {
  text: () => string;
  className?: string;
  testId?: string;
  words?: boolean;
  /** Called when the words were copied, for a caller that says so elsewhere too (the answer's row, in the box's toast). */
  onDone?: () => void;
}) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const show = (next: "done" | "failed") => {
    setState(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), COPIED_MS);
  };
  const label = state === "done" ? t("copy.done") : state === "failed" ? t("copy.failed") : t("copy.copy");
  return (
    <button
      type="button"
      className={`copy-btn${state === "done" ? " done" : ""}${state === "failed" ? " failed" : ""}${className ? ` ${className}` : ""}`}
      aria-label={label}
      title={label}
      data-testid={testId}
      onClick={(e) => {
        e.stopPropagation();
        const wrote = navigator.clipboard?.writeText(text());
        if (wrote === undefined) return show("failed");
        void wrote.then(
          () => {
            show("done");
            onDone?.();
          },
          () => show("failed"),
        );
      }}
    >
      {state === "done" ? <CheckIcon /> : <CopyIcon />}
      {words && <span className="copy-w">{label}</span>}
    </button>
  );
}
