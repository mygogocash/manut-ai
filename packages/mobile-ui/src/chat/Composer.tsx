// The chat's composer (item 338): the shell's pill, 48 points tall, with its send button at 48 (item 335d found the Mac
// message form's held at 44 by an inline `OWNER_TAP` style; item 335e raised that form's own button to 48, and this one is
// the stylesheet's alone). It is drawn only where the
// person may send now, and it sends nothing itself: `send` hands the words to the page, which sends them through the chat's
// `MacRemote` and keeps their receipt (ChatPage.tsx, chat/model.ts).
//
// On a phone Return is a new line, as in any messages app; Send is the button. With a hardware keyboard, Command or Control
// and Return sends too.
//
// With `mic` given and a voice engine in the host (item 346b), a microphone sits before Send: the words heard appear in the
// box after what was typed, and nothing is sent by itself. Typing, Send or Escape ends the listening (Escape and the
// button keep the words), and while an ask waits in the chat (`mic.asking`) the microphone is not shown.
//
// Long pasted text/code collapses into numbered chips (`pasted text`, `pasted text (2)`) instead of being silently truncated
// by native `maxLength`, and async clipboard string conversion queues any immediate Enter until conversion settles so a fast
// paste-then-Enter never sends an empty message.
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { isBinaryText } from "./attachRules";
import { CloseIcon, SendIcon, StopIcon } from "../frame/icons";
import { fill } from "../strings/frame";
import { composerSafetyWordsFor, type ComposerSafetyWords } from "../strings/composerSafety";
import { useEscape } from "../useEscape";
import { useMic, useVoiceHost } from "../voiceui/useVoice";
import { MicButton } from "../voiceui/VoiceUi";
import "./chat.css";

/** The most a message to a coding chat may hold, as the Mac's message form allows (mac/MachineWork.tsx `SendMessage`). */
export const MESSAGE_MAX = 32000;
/** Pasted text at or above this many code points collapses cleanly into a numbered attachment chip. */
export const LONG_PASTE_CHARS = 1500;
/** Pasted text at or above this many lines collapses cleanly into a numbered attachment chip. */
export const LONG_PASTE_LINES = 25;
/** Upper bound on how long an async clipboard item conversion may hold queued Enter before releasing cleanly. */
export const PASTE_ASYNC_TIMEOUT_MS = 1500;

/** One collapsed block of pasted text held in memory until the person removes it or sends the message. */
export interface PastedText {
  readonly id: number;
  readonly label: string;
  readonly text: string;
}

const charsOf = (text: string): number => [...text].length;

/** Formats the 1-based chip label (`pasted text`, `pasted text (2)`, ...). */
export function nextPastedLabel(
  index: number,
  words: Pick<ComposerSafetyWords, "pastedText" | "pastedTextNumbered">,
): string {
  return index <= 1 ? words.pastedText : fill(words.pastedTextNumbered, { n: index });
}

/** Strips HTML markup (including script/style blocks) into clean plain text when a clipboard lacks `text/plain`. */
export function stripHtmlToPlainText(html: string): string {
  if (!html) return "";
  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(html, "text/html");
      for (const el of doc.querySelectorAll("script, style, noscript, template")) el.remove();
      return (doc.body?.textContent ?? "").replace(/\r\n?/g, "\n");
    } catch {
      // Fall through to plain regex stripping.
    }
  }
  return html
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\r\n?/g, "\n");
}

/** Wire character length of collapsed pasted chips once joined into one text attachment. */
function pastedWireChars(chips: readonly PastedText[]): number {
  if (chips.length === 0) return 0;
  if (chips.length === 1) return charsOf(chips[0]!.text);
  const combined = chips.map((c) => `--- ${c.label} ---\n${c.text}`).join("\n\n");
  return charsOf(combined);
}

/** Combines typed words with collapsed pasted chips for callers that send one text body without a separate file field. */
function combineTextAndPasted(typed: string, chips: readonly PastedText[]): string {
  if (chips.length === 0) return typed;
  const parts = typed.trim() !== "" ? [typed, ...chips.map((c) => c.text)] : chips.map((c) => c.text);
  return parts.join("\n\n");
}

export function Composer({
  label,
  sendLabel,
  locked,
  send,
  mic,
  max = MESSAGE_MAX,
  attach = null,
  hasFile = false,
  inputRef,
  enterToSend = false,
  working = false,
  onStop,
  stopLabel,
  stopBusy = false,
  canQueue = false,
  queueLabel,
  topChrome = null,
  initialText = "",
  restoreDraft = null,
  onDraftChange,
  locale,
  pasteLimit,
  pasteBlockedByFile = false,
  onPastedChange,
  sendWithPasted,
}: {
  /** The box's name for a screen reader, and its placeholder. */
  label: string;
  sendLabel: string;
  /** Something else is on its way to the Mac (a send, a passkey): the box keeps its words and waits. */
  locked: boolean;
  /** A page whose send can fail answers false, or a promise of false, and the box keeps the words so nothing the person
   *  wrote is lost; anything else clears it, as it always has. A send that is uncertain is never sent again by itself. */
  send: (text: string) => void | boolean | Promise<boolean>;
  /** Dictation (item 346b): given where the person may send; `asking` is true while a request waits in this chat. */
  mic?: {
    asking: boolean;
    /** Voice mode runs on this chat: it holds the one microphone, so this one is not shown. */
    off?: boolean;
    /** The chat cannot yet say whether an ask waits (its approvals are not read in full): the microphone is withheld, and a
     *  listening already going is dropped, instead of dictating over an ask that may be there. The box itself stays as it is. */
    unsure?: boolean;
    /** Optional workspace/chat scope key so switching chats or workspaces immediately cancels dictation and drops late callbacks. */
    scopeKey?: string;
  };
  /** The most the box takes, where the one it sends to takes fewer than a coding chat does. */
  max?: number;
  /** What goes before the box: the + of a chat that takes a file (item 343, Attach.tsx), or nothing. */
  attach?: ReactNode;
  /** A file is attached and the page sends it with this message (item 343c): Send is ready with no words, since the file
   *  says something. A page whose wire does not take a file with no words never sets it. */
  hasFile?: boolean;
  /** Optional ref to the composer textarea so nearby controls (such as attaching a file) can return keyboard focus to an
   *  enabled input when `+` becomes disabled. */
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Desktop fine-pointer web mode: Enter sends, Shift+Enter inserts a newline. Always IME-safe. */
  enterToSend?: boolean;
  /** Optional inline Stop button rendered in the right action slot when a turn is running and `onStop` is provided. */
  working?: boolean;
  onStop?: (() => void) | undefined;
  stopLabel?: string | undefined;
  stopBusy?: boolean;
  /** True when the host supports queueing a typed follow-up while a turn is running (renders inline Stop beside Queue/Send). */
  canQueue?: boolean;
  queueLabel?: string | undefined;
  /** Optional chrome rendered above the composer pill (such as a removable Quote chip or queued follow-up chip) without unmounting the textarea. */
  topChrome?: ReactNode;
  /** Optional initial draft restored when the composer mounts (e.g., from tab-scoped sessionStorage). */
  initialText?: string;
  /** Optional draft restore signal from the host (for example after a definite send refusal or sign-out clear). */
  restoreDraft?: { readonly seq: number; readonly text: string; readonly force?: boolean; readonly clearPasted?: boolean } | null;
  /** Called whenever the box's draft text changes. */
  onDraftChange?: (text: string) => void;
  /** Optional BCP 47 locale tag for five-language paste chip labels and notices. */
  locale?: string;
  /** Maximum characters allowed across collapsed pasted chips (defaults to `max`). */
  pasteLimit?: number;
  /** True when the host already has a separate file attached and cannot also carry collapsed paste chips. */
  pasteBlockedByFile?: boolean;
  /** Called whenever collapsed pasted chips change. */
  onPastedChange?: (chips: readonly PastedText[]) => void;
  /** Optional send handler receiving typed text and collapsed pasted chips separately. */
  sendWithPasted?: (text: string, pasted: readonly PastedText[]) => void | boolean | Promise<boolean>;
}) {
  const [text, setText] = useState(initialText);
  const [pastedChips, setPastedChips] = useState<readonly PastedText[]>([]);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const textRef = useRef(text);
  textRef.current = text;
  const pastedChipsRef = useRef<readonly PastedText[]>(pastedChips);
  pastedChipsRef.current = pastedChips;
  const pasteSeqRef = useRef(0);
  const pasteIdRef = useRef(0);
  const pasteInFlightRef = useRef(0);
  const pasteEpochRef = useRef(0);
  const pasteTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const queuedSubmitRef = useRef(false);
  const mountedRef = useRef(true);
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const hasFileRef = useRef(hasFile);
  hasFileRef.current = hasFile;
  const pasteBlockedRef = useRef(pasteBlockedByFile);
  pasteBlockedRef.current = pasteBlockedByFile;
  const onDraftChangeRef = useRef(onDraftChange);
  onDraftChangeRef.current = onDraftChange;
  const onPastedChangeRef = useRef(onPastedChange);
  onPastedChangeRef.current = onPastedChange;
  const sendRef = useRef(send);
  sendRef.current = send;
  const sendWithPastedRef = useRef(sendWithPasted);
  sendWithPastedRef.current = sendWithPasted;
  const safetyWords = composerSafetyWordsFor(locale);
  const safetyWordsRef = useRef(safetyWords);
  safetyWordsRef.current = safetyWords;
  const effectivePasteLimit = pasteLimit ?? max;
  const effectivePasteLimitRef = useRef(effectivePasteLimit);
  effectivePasteLimitRef.current = effectivePasteLimit;
  const maxRef = useRef(max);
  maxRef.current = max;
  const localeRef = useRef(locale);
  localeRef.current = locale;

  // Counts edits, so a send that went clears the box only when nothing was typed since it began, even when the person
  // typed and then restored the very words that were sent (CodeRabbit on #571).
  const edits = useRef(0);
  const lastRestoreSeq = useRef(0);
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const primaryBtnRef = useRef<HTMLButtonElement>(null);
  const primaryFocusedRef = useRef(false);
  const inlineStopBtnRef = useRef<HTMLButtonElement>(null);
  const inlineStopFocusedRef = useRef(false);
  const placeCaret = useRef<number | null>(null);
  const hasDraft = text.trim() !== "" || pastedChips.length > 0 || hasFile;
  const ready = hasDraft && !locked;
  const morphToStop = working && Boolean(onStop) && !hasDraft;
  const showInlineStop = working && Boolean(onStop) && hasDraft;
  const primaryDisabled = !morphToStop && !ready;
  const prevPrimaryDisabledRef = useRef(primaryDisabled);
  const prevShowInlineStopRef = useRef(showInlineStop);
  const hosted = useVoiceHost() !== null;
  const voice = useMic({
    enabled: mic !== undefined && !mic.unsure,
    text,
    selection: () =>
      box.current
        ? {
            start: box.current.selectionStart ?? text.length,
            end: box.current.selectionEnd ?? text.length,
          }
        : null,
    // Words heard are edits too: a send that went must not clear them.
    setText: (heard, caret) => {
      edits.current += 1;
      textRef.current = heard;
      if (caret !== undefined) placeCaret.current = caret;
      setText(heard);
      onDraftChangeRef.current?.(heard);
    },
    asking: mic?.asking ?? false,
    max,
    scopeKey: mic?.scopeKey,
  });
  const dictation = useRef(voice);
  dictation.current = voice;

  useEffect(() => {
    mountedRef.current = true;
    const timers = pasteTimersRef.current;
    return () => {
      mountedRef.current = false;
      queuedSubmitRef.current = false;
      pasteInFlightRef.current = 0;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (!restoreDraft || restoreDraft.seq === lastRestoreSeq.current) return;
    lastRestoreSeq.current = restoreDraft.seq;
    const clearingPasted = restoreDraft.clearPasted === true;
    if (!restoreDraft.force && !clearingPasted && textRef.current !== "") return;
    edits.current += 1;
    if (restoreDraft.force || textRef.current === "") {
      textRef.current = restoreDraft.text;
      setText(restoreDraft.text);
      onDraftChangeRef.current?.(restoreDraft.text);
    }
    if (clearingPasted) {
      pasteEpochRef.current += 1;
      pasteInFlightRef.current = 0;
      queuedSubmitRef.current = false;
      for (const timer of pasteTimersRef.current) clearTimeout(timer);
      pasteTimersRef.current.clear();
      pastedChipsRef.current = [];
      pasteSeqRef.current = 0;
      setPastedChips([]);
      setPasteNotice(null);
      onPastedChangeRef.current?.([]);
    }
  }, [restoreDraft]);

  const resizeBox = useCallback(() => {
    const el = box.current;
    if (!el) return;
    // JS auto-resize fallback for browsers without CSS `field-sizing: content` (older Safari/Firefox).
    const supportsFieldSizing =
      typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("field-sizing", "content");
    if (!supportsFieldSizing) {
      const vvHeight = typeof window !== "undefined" ? window.visualViewport?.height : undefined;
      const vh =
        typeof window !== "undefined"
          ? (typeof vvHeight === "number" && vvHeight > 0 ? vvHeight : window.innerHeight) || 600
          : 600;
      const cap = Math.min(320, Math.max(144, Math.floor(vh * 0.4)));
      el.style.height = "auto";
      if (el.scrollHeight > 0) {
        el.style.height = `${Math.min(cap, Math.max(48, el.scrollHeight))}px`;
        el.style.overflowY = el.scrollHeight > cap ? "auto" : "hidden";
      }
    }
  }, []);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    resizeBox();
    if (placeCaret.current === null) return;
    const pos = Math.max(0, Math.min(text.length, placeCaret.current));
    placeCaret.current = null;
    try {
      el.setSelectionRange(pos, pos);
    } catch {
      // ignore if textarea cannot set selection in headless environments
    }
  }, [text, resizeBox]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const vv = window.visualViewport;
    vv?.addEventListener("resize", resizeBox);
    window.addEventListener("resize", resizeBox);
    return () => {
      vv?.removeEventListener("resize", resizeBox);
      window.removeEventListener("resize", resizeBox);
    };
  }, [resizeBox]);

  // Keep keyboard focus off a disabled button when Stop finishes with an empty draft or a lock engages.
  useLayoutEffect(() => {
    const wasDisabled = prevPrimaryDisabledRef.current;
    prevPrimaryDisabledRef.current = primaryDisabled;
    if (wasDisabled || !primaryDisabled) return;
    const active = document.activeElement;
    if (active === primaryBtnRef.current || (primaryFocusedRef.current && (active === null || active === document.body))) {
      primaryFocusedRef.current = false;
      box.current?.focus();
    }
  }, [primaryDisabled]);

  // Restore keyboard focus to the textarea if the secondary inline Stop button unmounts while holding focus.
  useLayoutEffect(() => {
    const wasShown = prevShowInlineStopRef.current;
    prevShowInlineStopRef.current = showInlineStop;
    if (!wasShown || showInlineStop) return;
    const active = document.activeElement;
    if (inlineStopFocusedRef.current && (active === null || active === document.body || active === inlineStopBtnRef.current)) {
      inlineStopFocusedRef.current = false;
      box.current?.focus();
    }
  }, [showInlineStop]);

  // Call is asked for on this chat: dictation lets go of the one microphone first, keeping the words already in the box, so Call is not
  // refused as busy by the engine the box still held.
  const callOn = mic?.off ?? false;
  useEffect(() => {
    if (callOn) dictation.current.cancel();
  }, [callOn]);

  const clearComposer = useCallback(() => {
    edits.current += 1;
    textRef.current = "";
    pastedChipsRef.current = [];
    pasteSeqRef.current = 0;
    setText("");
    setPastedChips([]);
    setPasteNotice(null);
    // Report cleared text before cleared chips so hosts syncing drafts never observe stale text without its file flag.
    onDraftChangeRef.current?.("");
    onPastedChangeRef.current?.([]);
  }, []);

  const onStopRef = useRef(onStop);
  onStopRef.current = onStop;

  const submitNow = useCallback(() => {
    const curText = textRef.current;
    const curChips = pastedChipsRef.current;
    const canGo = (curText.trim() !== "" || curChips.length > 0 || hasFileRef.current) && !lockedRef.current;
    if (!canGo) return;
    // Sending ends the listening at once; what was heard is already in the box and goes with the message.
    // A send whose page locks the box (without morphing Send into an enabled Stop) disables Send, so focus leaves it
    // first and does not fall to the page (CodeRabbit rule: focus moves before the state change).
    if (!onStopRef.current && document.activeElement instanceof HTMLButtonElement && document.activeElement.form === box.current?.form) {
      box.current?.focus();
    }
    dictation.current.cancel();
    const revision = edits.current;
    const result = sendWithPastedRef.current
      ? sendWithPastedRef.current(curText, curChips)
      : sendRef.current(combineTextAndPasted(curText, curChips));
    if (result instanceof Promise) {
      // Cleared only if it went, and only if the person has not already changed the words meanwhile.
      void result.then((went) => {
        if (went !== false && edits.current === revision && mountedRef.current) clearComposer();
      }, () => undefined);
      return;
    }
    if (result !== false) clearComposer();
  }, [clearComposer]);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (pasteInFlightRef.current > 0) {
      queuedSubmitRef.current = true;
      return;
    }
    submitNow();
  };

  const applyPastedPlainText = useCallback(
    (
      plain: string,
      selection: { start: number; end: number },
      allowNativeInsert: boolean,
      preventDefault?: () => void,
    ): boolean => {
      if (plain === "") return false;
      const cur = textRef.current;
      const start = Math.max(0, Math.min(cur.length, selection.start));
      const end = Math.max(start, Math.min(cur.length, selection.end));
      const pastedChars = charsOf(plain);
      const pastedLines = plain.split(/\r?\n/).length;
      const resultingChars = charsOf(cur.slice(0, start)) + pastedChars + charsOf(cur.slice(end));
      // HTML textarea maxLength counts UTF-16 code units, so astral-plane emoji/symbols can overflow it even when
      // code-point count fits; collapse those cleanly instead of letting native maxLength truncate them.
      const resultingUtf16 = start + plain.length + (cur.length - end);
      const shouldCollapse =
        pastedChars >= LONG_PASTE_CHARS ||
        pastedLines >= LONG_PASTE_LINES ||
        resultingChars > maxRef.current ||
        resultingUtf16 > maxRef.current;

      if (!shouldCollapse) {
        setPasteNotice(null);
        if (allowNativeInsert) return true;
        preventDefault?.();
        dictation.current.cancel();
        const next = `${cur.slice(0, start)}${plain}${cur.slice(end)}`;
        edits.current += 1;
        textRef.current = next;
        placeCaret.current = start + plain.length;
        setText(next);
        onDraftChangeRef.current?.(next);
        return true;
      }

      preventDefault?.();
      if (plain.trim() === "") return false;
      const sw = safetyWordsRef.current;
      if (isBinaryText(plain)) {
        setPasteNotice(sw.pasteBinary);
        return false;
      }
      if (pasteBlockedRef.current) {
        setPasteNotice(sw.pasteWithFile);
        return false;
      }
      const nextIndex = pasteSeqRef.current + 1;
      const chip: PastedText = {
        id: ++pasteIdRef.current,
        label: nextPastedLabel(nextIndex, sw),
        text: plain,
      };
      const candidateList = [...pastedChipsRef.current, chip];
      const limit = effectivePasteLimitRef.current;
      const totalChars = sendWithPastedRef.current
        ? pastedWireChars(candidateList)
        : charsOf(combineTextAndPasted(cur, candidateList));
      if (totalChars > limit) {
        setPasteNotice(fill(sw.pasteTooLong, { max: limit.toLocaleString(localeRef.current ?? "en-GB") }));
        return false;
      }
      pasteSeqRef.current = nextIndex;
      edits.current += 1;
      dictation.current.cancel();
      pastedChipsRef.current = candidateList;
      setPastedChips(candidateList);
      setPasteNotice(null);
      onPastedChangeRef.current?.(candidateList);
      return true;
    },
    [],
  );

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const dt = e.clipboardData;
    if (!dt) return;
    const selection = {
      start: box.current?.selectionStart ?? textRef.current.length,
      end: box.current?.selectionEnd ?? textRef.current.length,
    };
    const plain = dt.getData("text/plain");
    if (plain !== "") {
      applyPastedPlainText(plain, selection, true, () => e.preventDefault());
      return;
    }
    // Rich HTML-only paste: always prevent raw HTML insertion, even when stripping tags leaves only whitespace.
    const html = dt.getData("text/html");
    if (html !== "") {
      e.preventDefault();
      const stripped = stripHtmlToPlainText(html);
      if (stripped.trim() !== "") {
        applyPastedPlainText(stripped, selection, false);
      }
      return;
    }
    // Async clipboard string item race guard: queue Enter while getAsString is in flight so fast paste+Enter never sends empty.
    const items = dt.items ? Array.from(dt.items) : [];
    const asyncItem =
      items.find((item) => item.kind === "string" && item.type === "text/plain") ??
      items.find((item) => item.kind === "string" && item.type === "text/html");
    if (!asyncItem || typeof asyncItem.getAsString !== "function") return;
    e.preventDefault();
    const isHtml = asyncItem.type === "text/html";
    const epoch = pasteEpochRef.current;
    pasteInFlightRef.current += 1;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (raw: string | null) => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        pasteTimersRef.current.delete(timer);
        timer = null;
      }
      pasteInFlightRef.current = Math.max(0, pasteInFlightRef.current - 1);
      if (!mountedRef.current || epoch !== pasteEpochRef.current) {
        queuedSubmitRef.current = false;
        return;
      }
      if (raw === null) {
        // Timed out or threw: cancel any queued Enter so existing text is not submitted unexpectedly.
        queuedSubmitRef.current = false;
        return;
      }
      const extracted = isHtml ? stripHtmlToPlainText(raw) : raw;
      const accepted = extracted.trim() !== "" && applyPastedPlainText(extracted, selection, false);
      if (!accepted) {
        // Empty or refused async paste: cancel any queued Enter so existing text is not sent and any refusal alert stays visible.
        queuedSubmitRef.current = false;
        return;
      }
      if (pasteInFlightRef.current === 0 && queuedSubmitRef.current) {
        queuedSubmitRef.current = false;
        if (textRef.current.trim() !== "" || pastedChipsRef.current.length > 0 || hasFileRef.current) {
          submitNow();
        }
      }
    };
    timer = setTimeout(() => finish(null), PASTE_ASYNC_TIMEOUT_MS);
    pasteTimersRef.current.add(timer);
    try {
      asyncItem.getAsString((raw) => finish(raw));
    } catch {
      finish(null);
    }
  };

  const removePastedChip = (chipId: number) => {
    // Return keyboard focus to the composer before removing the chip button.
    box.current?.focus();
    const next = pastedChipsRef.current.filter((c) => c.id !== chipId);
    pastedChipsRef.current = next;
    if (next.length === 0) pasteSeqRef.current = 0;
    edits.current += 1;
    setPastedChips(next);
    setPasteNotice(null);
    onPastedChangeRef.current?.(next);
  };

  const isImeComposing = (e: KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229;
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isImeComposing(e)) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey || (enterToSend && !e.shiftKey))) {
      e.preventDefault();
      if (pasteInFlightRef.current > 0) {
        queuedSubmitRef.current = true;
        return;
      }
      submitNow();
    }
  };
  // Register voice dictation in the shared layered Escape stack ("composer" tier: below overlays, above streaming Stop).
  useEscape(voice.on, () => voice.stop(), "composer");
  const primaryLabel = morphToStop
    ? (stopLabel ?? sendLabel)
    : working && canQueue && hasDraft
      ? (queueLabel ?? sendLabel)
      : sendLabel;
  const pasteChrome =
    pastedChips.length > 0 || pasteNotice !== null ? (
      <div className="pc-paste-stack">
        {pasteNotice && (
          <p className="pc-paste-note" role="alert" data-testid="composer-paste-notice">
            {pasteNotice}
          </p>
        )}
        {pastedChips.map((chip) => (
          <div key={chip.id} className="pc-chip" data-testid="composer-paste-chip">
            <span className="pc-chip-name">{chip.label}</span>
            <span className="pc-chip-size">
              {fill(safetyWords.chars, { count: charsOf(chip.text).toLocaleString(locale ?? "en-GB") })}
            </span>
            <button
              type="button"
              className="pc-chip-x"
              aria-label={fill(safetyWords.removePasted, { name: chip.label })}
              onClick={() => removePastedChip(chip.id)}
              data-testid="composer-paste-remove"
            >
              <CloseIcon />
            </button>
          </div>
        ))}
      </div>
    ) : null;
  const form = (
    <form className="pc-composer" onSubmit={submit} data-testid="chat-composer">
      {attach}
      <label htmlFor={id} className="k-vh">
        {label}
      </label>
      <textarea
        id={id}
        ref={(node) => {
          // The box is read here for focus, and the page that asked for inputRef reads it too.
          box.current = node;
          if (inputRef) inputRef.current = node;
        }}
        className="pc-input"
        rows={1}
        value={text}
        placeholder={label}
        maxLength={max}
        onPaste={onPaste}
        onChange={(e) => {
          edits.current += 1;
          // A key typed ends the listening; the words heard so far stay.
          voice.cancel();
          textRef.current = e.target.value;
          setText(e.target.value);
          setPasteNotice(null);
          onDraftChangeRef.current?.(e.target.value);
        }}
        onKeyDown={onKey}
      />
      {voice.available && !mic?.off && <MicButton on={voice.on} onPress={voice.press} testId="chat-mic" />}
      {showInlineStop ? (
        <button
          ref={inlineStopBtnRef}
          type="button"
          className="pc-stop-inline"
          aria-label={stopLabel ?? sendLabel}
          aria-busy={stopBusy || undefined}
          onClick={onStop}
          onFocus={() => {
            inlineStopFocusedRef.current = true;
          }}
          onBlur={(e) => {
            if (e.relatedTarget instanceof Node) inlineStopFocusedRef.current = false;
          }}
          data-testid="phone-stop"
        >
          <StopIcon />
        </button>
      ) : null}
      <button
        ref={primaryBtnRef}
        type={morphToStop ? "button" : "submit"}
        className="pc-send"
        aria-label={primaryLabel}
        aria-busy={morphToStop && stopBusy ? true : undefined}
        disabled={primaryDisabled}
        onClick={morphToStop ? onStop : undefined}
        onFocus={() => {
          primaryFocusedRef.current = true;
        }}
        onBlur={() => {
          primaryFocusedRef.current = false;
        }}
        data-testid={morphToStop ? "phone-stop" : "chat-send"}
      >
        {morphToStop ? <StopIcon /> : <SendIcon />}
      </button>
    </form>
  );
  // Keep a stable wrapper so adding or removing collapsed paste chips or quote chips never unmounts the textarea or drops focus.
  if (mic === undefined || !hosted) {
    return (
      <div className="pc-stack">
        {topChrome}
        {pasteChrome}
        {form}
      </div>
    );
  }
  return (
    <div className="vu-box">
      {voice.card}
      {voice.line}
      {topChrome}
      {pasteChrome}
      {form}
    </div>
  );
}
