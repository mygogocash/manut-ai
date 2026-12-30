// Shared helpers for mobile and web chat timelines: day divider labels, clipboard copy button, jump-to-bottom button,
// and default Markdown chrome words (overridable by localized hosts).
import type { MarkdownWords } from "@manut/chat-markdown";
import { useEffect, useRef, useState } from "react";

export const DEFAULT_MD_WORDS: MarkdownWords = {
  code: "Code",
  copy: "Copy",
  copied: "Copied",
  copyFailed: "Failed",
  wrap: "Wrap",
  unwrap: "Unwrap",
};

/** Returns a local calendar day key (YYYY-M-D) so dividers break cleanly at midnight in the reader's time zone. */
export function dayKeyOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** Formats a timeline day divider label: Today, Yesterday, or a short localized date. */
export function formatDayDivider(ms: number, nowMs: number, words: { today: string; yesterday: string }): string {
  const key = dayKeyOf(ms);
  if (key === dayKeyOf(nowMs)) return words.today;
  if (key === dayKeyOf(nowMs - 86_400_000)) return words.yesterday;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const RICH_MD_RE = /(^|\n)(?:#{1,4}\s|```|>\s|[-*+]\s|\d+\.\s|\|[^\n]+\|)|`|\*\*|~~|(?:^|\s)\*[^*\s]/;

/** True when text contains formatting worth rendering through ChatMarkdown rather than a plain text paragraph. */
export function hasRichMarkdown(text: string): boolean {
  return RICH_MD_RE.test(text);
}

/** Quiet 44pt copy action shown beneath assistant replies without altering reply bubble textContent. */
export function CopyReplyButton({ text, label = "Copy", copiedLabel = "Copied" }: { text: string; label?: string; copiedLabel?: string }) {
  const [state, setState] = useState<"idle" | "done">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  const onCopy = async () => {
    if (timer.current) clearTimeout(timer.current);
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return;
      await navigator.clipboard.writeText(text);
      setState("done");
      timer.current = setTimeout(() => setState("idle"), 2000);
    } catch {
      setState("idle");
    }
  };
  const current = state === "done" ? copiedLabel : label;
  return (
    <button
      type="button"
      className={state === "done" ? "pc-copy-btn done" : "pc-copy-btn"}
      aria-label={current}
      title={current}
      onClick={() => void onCopy()}
      data-testid="reply-copy"
    >
      <svg className="pf-ic" width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
        {state === "done" ? (
          <path d="M3.5 8.5l3 3 6-7" />
        ) : (
          <>
            <rect x="5.5" y="5.5" width="7.5" height="8" rx="1.5" />
            <path d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" />
          </>
        )}
      </svg>
    </button>
  );
}

/** Floating circular jump-to-latest control displayed when scrolled away from the bottom of the thread. */
export function JumpToBottomButton({ onClick, label = "Jump to latest" }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="pc-jump" aria-label={label} title={label} onClick={onClick} data-testid="chat-jump-bottom">
      <svg className="pf-ic" width="18" height="18" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M4 6.5l4 4 4-4" />
      </svg>
    </button>
  );
}

/** Inline subtle thinking indicator shown while a send is in flight. Set `silent` when the host owns a dedicated 2-event ARIA live region. */
export function ThinkingDots({ label, silent = false }: { label: string; silent?: boolean }) {
  return (
    <div
      className="pc-thinking"
      role={silent ? undefined : "status"}
      aria-live={silent ? undefined : "polite"}
      aria-hidden={silent ? "true" : undefined}
      data-testid="companion-thinking"
    >
      <span className="pc-thinking-dot" aria-hidden="true" />
      <span className="pc-thinking-dot" aria-hidden="true" />
      <span className="pc-thinking-dot" aria-hidden="true" />
      {!silent && <span className="k-vh">{label}</span>}
    </div>
  );
}
