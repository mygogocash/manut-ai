// 1-tap and 1-click Quote-to-Reply helpers shared across companion (`ManutThread`) and cloud task chats (`CloudChatPage`):
// - Excerpt quoting (up to 240 code points) for 1-tap phone reply Quote buttons.
// - Selection quoting (up to 1,000 code points) via floating 44px Quote button positioned inside the scroll viewport
//   (never bottom-pinned without `--pf-kb`, never allowing quotes from AskCard approvals or errors).
// - Markdown blockquote wire serialization (`> <quoted>\n\n<typed>`) with zero API schema changes.
import { useCallback, useEffect, useState, type RefObject } from "react";
import { CloseIcon } from "../frame/icons";
import type { LiveAnswersWords } from "../strings/liveAnswers";
import { useEscape } from "../useEscape";

/** Maximum code points for a 1-tap assistant reply excerpt quote. */
export const QUOTE_TAP_MAX_CHARS = 240;
/** Maximum code points for an exact text-selection quote. */
export const QUOTE_SELECTION_MAX_CHARS = 1000;

export interface QuotedReply {
  readonly messageKey: string;
  readonly text: string;
}

/** Cleans and bounds quoted text by Unicode code points; returns null when empty. */
export function normalizeQuotedText(raw: string, maxChars: number, ellipsis = false): string | null {
  const cleaned = raw.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!cleaned) return null;
  const chars = [...cleaned];
  if (chars.length <= maxChars) return cleaned;
  if (ellipsis && maxChars > 1) {
    return `${chars.slice(0, maxChars - 1).join("").trimEnd()}…`;
  }
  return chars.slice(0, maxChars).join("").trimEnd();
}

/** Extracts a concise 1-tap excerpt (up to 240 code points) from an assistant reply. */
export function quoteExcerptOf(replyText: string): string | null {
  return normalizeQuotedText(replyText, QUOTE_TAP_MAX_CHARS, true);
}

/** Serializes a quoted reply and optional typed message as a Markdown blockquote prefix. */
export function formatQuotedMessage(quote: string, typed: string): string {
  const quoted = quote
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return typed.trim() !== "" ? `${quoted}\n\n${typed}` : quoted;
}

const DISALLOWED_QUOTE_SELECTOR =
  '.pf-ask, .pc-ask-wrap, [data-testid="companion-ask"], [data-testid="cloud-ask"], [role="alert"], .pc-msg-acts, .pc-receipt, .pf-you, .pc-brief, .pf-given';

function elementOf(node: Node | null): Element | null {
  if (!node) return null;
  return node.nodeType === 1 ? (node as Element) : node.parentElement;
}

/** Reads the current browser text selection only when it sits strictly inside an assistant reply's text
 *  (never inside an AskCard approval, error banner, user bubble, daily summary, or action bar). */
export function selectedQuoteForReply(replyArticle: Element | null): string | null {
  if (!replyArticle || typeof window === "undefined" || typeof window.getSelection !== "function") return null;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const anchorEl = elementOf(sel.anchorNode);
  const focusEl = elementOf(sel.focusNode);
  if (!anchorEl || !focusEl) return null;
  if (!replyArticle.contains(anchorEl) || !replyArticle.contains(focusEl)) return null;
  if (anchorEl.closest(DISALLOWED_QUOTE_SELECTOR) || focusEl.closest(DISALLOWED_QUOTE_SELECTOR)) return null;
  const range = sel.getRangeAt(0);
  const commonEl = elementOf(range.commonAncestorContainer);
  if (!commonEl || !replyArticle.contains(commonEl) || commonEl.closest(DISALLOWED_QUOTE_SELECTOR)) return null;
  return normalizeQuotedText(sel.toString(), QUOTE_SELECTION_MAX_CHARS, false);
}

export interface FloatingQuote {
  readonly messageKey: string;
  readonly text: string;
  readonly top: number;
  readonly left: number;
}

/** Tracks text selections inside assistant replies within `scrollerRef` and surfaces a 1-click floating Quote action
 *  positioned by `top`/`left` inside the scroll viewport. Dismisses on Escape at the `"overlay"` tier. */
export function useSelectionQuote(
  scrollerRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  onQuote: (quote: QuotedReply) => void,
): { floating: FloatingQuote | null; applyFloating: () => void; clearFloating: () => void } {
  const [floating, setFloating] = useState<FloatingQuote | null>(null);

  const clearFloating = useCallback(() => setFloating(null), []);
  useEscape(floating !== null, clearFloating, "overlay");

  useEffect(() => {
    if (!enabled) {
      setFloating(null);
      return;
    }
    const update = () => {
      const scroller = scrollerRef.current;
      if (!scroller || typeof window === "undefined" || typeof window.getSelection !== "function") {
        setFloating(null);
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setFloating(null);
        return;
      }
      const anchorEl = elementOf(sel.anchorNode);
      const focusEl = elementOf(sel.focusNode);
      if (!anchorEl || !focusEl || !scroller.contains(anchorEl) || !scroller.contains(focusEl)) {
        setFloating(null);
        return;
      }
      if (anchorEl.closest(DISALLOWED_QUOTE_SELECTOR) || focusEl.closest(DISALLOWED_QUOTE_SELECTOR)) {
        setFloating(null);
        return;
      }
      const article = anchorEl.closest("article.pf-reply[data-message]");
      if (!article || article !== focusEl.closest("article.pf-reply[data-message]")) {
        setFloating(null);
        return;
      }
      if (article.classList.contains("pc-brief")) {
        setFloating(null);
        return;
      }
      const messageKey = article.getAttribute("data-message") ?? "";
      if (!messageKey) {
        setFloating(null);
        return;
      }
      const text = selectedQuoteForReply(article);
      if (!text) {
        setFloating(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const rect = typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect() : null;
      const box = typeof scroller.getBoundingClientRect === "function" ? scroller.getBoundingClientRect() : null;
      let top = 8;
      let left = 12;
      if (rect && box && (rect.width > 0 || rect.height > 0)) {
        const relTop = rect.top - box.top + scroller.scrollTop - 50;
        top = Math.max(8, relTop);
        const maxLeft = Math.max(12, scroller.clientWidth - 110);
        left = Math.min(maxLeft, Math.max(12, rect.left - box.left));
      }
      setFloating({ messageKey, text, top, left });
    };

    document.addEventListener("selectionchange", update);
    return () => {
      document.removeEventListener("selectionchange", update);
    };
  }, [scrollerRef, enabled]);

  const applyFloating = useCallback(() => {
    if (!floating) return;
    const chosen: QuotedReply = { messageKey: floating.messageKey, text: floating.text };
    setFloating(null);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // Ignore selection clear errors in headless environments.
    }
    onQuote(chosen);
  }, [floating, onQuote]);

  return { floating, applyFloating, clearFloating };
}

/** 1-tap 44×44px Quote icon button rendered beside CopyReplyButton on every assistant reply. */
export function QuoteReplyButton({
  messageKey,
  replyText,
  label,
  onQuote,
}: {
  messageKey: string;
  replyText: string;
  label: string;
  onQuote: (quote: QuotedReply) => void;
}) {
  return (
    <button
      type="button"
      className="pc-copy-btn"
      aria-label={label}
      title={label}
      onMouseDown={(e) => {
        // Keep any active text selection inside the reply intact until click reads it.
        e.preventDefault();
      }}
      onClick={(e) => {
        const article = e.currentTarget.closest("article.pf-reply");
        const selected = selectedQuoteForReply(article);
        const text = selected ?? quoteExcerptOf(replyText);
        if (!text) return;
        try {
          window.getSelection()?.removeAllRanges();
        } catch {
          // Ignore selection clear errors in headless environments.
        }
        onQuote({ messageKey, text });
      }}
      data-testid="reply-quote"
    >
      <svg className="pf-ic" width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3.5 6.5h3v3.5h-2v1.5M9.5 6.5h3v3.5h-2v1.5" />
      </svg>
    </button>
  );
}

/** Floating 44px 1-click Quote popover positioned by top/left inside the scroll viewport. */
export function FloatingQuoteButton({
  floating,
  label,
  onQuote,
}: {
  floating: FloatingQuote;
  label: string;
  onQuote: () => void;
}) {
  return (
    <button
      type="button"
      className="pc-quote-float"
      style={{ top: floating.top, left: floating.left }}
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      onClick={onQuote}
      data-testid="floating-quote-btn"
    >
      {label}
    </button>
  );
}

/** Removable quote chip shown above the composer (max 1 quote per message). */
export function QuoteChip({
  quote,
  words,
  onRemove,
  onEscapeRemove,
}: {
  quote: QuotedReply;
  words: Pick<LiveAnswersWords, "quotedPrefix" | "removeQuote">;
  onRemove: () => void;
  onEscapeRemove?: () => void;
}) {
  const [focused, setFocused] = useState(false);
  useEscape(focused, () => (onEscapeRemove ?? onRemove)(), "composer");
  const preview = normalizeQuotedText(quote.text, 120, true) ?? quote.text;
  return (
    <div
      className="pc-quote-chip"
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
      data-testid="composer-quote-chip"
    >
      <span className="pc-quote-label">{words.quotedPrefix}</span>
      <span className="pc-quote-text">{preview}</span>
      <button
        type="button"
        className="pc-quote-x"
        aria-label={words.removeQuote}
        onClick={onRemove}
        data-testid="composer-quote-remove"
      >
        <CloseIcon />
      </button>
    </div>
  );
}
