// What a SESSIONS agent showed of its work inside one turn's activity line: a file edit's change (DiffView), its
// todo list (PlanList) and its thinking (ThinkingText). The adapters send all three in one agent-neutral shape
// (`tool.diff`, `plan`, `thinking.text`); an agent that sends none of them shows none of these.
import { Button } from "@manut/ui-kit";
import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent, type ReactNode } from "react";
import { useClock } from "../../app/clock";
import { elapsed } from "../../app/time";
import type { DiffFile, PlanItem } from "../../lib/protocol";
import { maskSecrets } from "../../lib/secrets";
import { t, type Key } from "../../i18n";
import { ChevronRight } from "../../ui";
import { openLines, pairRows, rowsOf, type DiffLayout, type DiffRow } from "./diffLayout";
import "./work.css";

const NOTE: Record<NonNullable<DiffFile["note"]>, Key> = { binary: "diff.binary", too_large: "diff.tooLarge", left_out: "diff.leftOut" };

export type { DiffLayout };

// a key typed into the code is never shown, here or anywhere: the app's one masker hides it
const lineText = (text: string): string => maskSecrets(text) || " ";
const markOf = (kind: DiffRow["kind"]): string => (kind === "add" ? "+" : kind === "del" ? "−" : "");

/** The word a screen reader says of a line a change touched (item 367). A line's colour and the + or − beside it are for the eye, so
 *  without a word a person who hears the diff hears an added line, a removed one and one of context alike. A line of context says
 *  nothing: only what changed is named, as the spec has it ("added" or "removed" spoken). */
const SAID: Partial<Record<DiffRow["kind"], Key>> = { add: "diff.lineAdded", del: "diff.lineRemoved" };

/** The spoken word of one line, out of sight (work.css `.dv-say`). `data-find-skip` keeps it out of what Find in a chat reads
 *  (chat/find/read.ts), so a search for "added" never lands on a line that only says it, and the style keeps it out of what a drag
 *  selects, so a copied selection and a note on the lines (diffNote.ts reads `.dv-t` alone) hold the code and nothing else. The
 *  space after the word keeps it from running into the code where something reads a row's text as one string. */
function Said({ kind }: { kind: DiffRow["kind"] }) {
  const key = SAID[kind];
  return key ? (
    <span className="dv-say" data-find-skip>
      {t(key)}{" "}
    </span>
  ) : null;
}

/** What opens a numbered line in the person's editor (item 249): the editor's name for the button's words, and what pressing it does for
 *  one file at one line. The pane supplies it only while an editor is installed here. */
export interface DiffOpen {
  name: string;
  go: (file: DiffFile, line: number) => void;
}

/** The press on one line's number: its words and what it does. */
interface Press {
  label: string;
  go: () => void;
}

/** A line number in a gutter, left out of what is selected and read out, since the line's own words are the content. Where the pane can
 *  open the file (`press`), the number is the button that does it, named for the file and the line, and a gutter with no number has none. */
const Num = ({ n, press }: { n: number | undefined; press?: Press | null }) =>
  press && n !== undefined ? (
    <button type="button" className="dv-n dv-open" title={press.label} aria-label={press.label} onClick={press.go} data-testid="lane-diff-open-line">
      {n}
    </button>
  ) : (
    <span className="dv-n" aria-hidden="true">
      {n ?? ""}
    </span>
  );

/** One numbered line of the unified layout. The data attributes name the line for a note on selected lines (diffNote.ts reads
 *  them back); a number is left out where no hunk header placed the line. A removed line has no number in the file as it is now, so
 *  its old number is what opens the file (at the line its text stood at); every other line opens from its new number. */
function NumberedLine({ r, press }: { r: DiffRow; press?: Press | null }) {
  const removed = r.kind === "del";
  return (
    <div className={`dv-l ${r.kind} n`} data-kind={r.kind} data-row={r.index} data-old={r.old} data-new={r.new}>
      <Num n={r.old} press={removed ? press : null} />
      <Num n={r.new} press={removed ? null : press} />
      <span className="dv-m">
        <span aria-hidden="true">{markOf(r.kind)}</span>
        <Said kind={r.kind} />
      </span>
      <span className="dv-t">{lineText(r.text)}</span>
    </div>
  );
}

/** One cell of the split layout: `side` is the file the cell is of, and only that file's number is drawn. A line of context is
 *  a cell on both sides, with both numbers in its attributes. An empty cell is the other side of a line only one file has. */
function SplitCell({ r, side, press }: { r: DiffRow | undefined; side: "old" | "new"; press?: Press | null }) {
  if (!r) return <div className="dv-l n s empty" aria-hidden="true" />;
  // the one cell of a row that opens the file: a removed line's own (the left), else the right, where the file as it is now is
  const opens = (r.kind === "del") === (side === "old");
  return (
    <div className={`dv-l ${r.kind} n s`} data-kind={r.kind} data-row={r.index} data-side={side} data-old={r.old} data-new={r.new}>
      <Num n={side === "old" ? r.old : r.new} press={opens ? press : null} />
      <span className="dv-m">
        <span aria-hidden="true">{markOf(r.kind)}</span>
        <Said kind={r.kind} />
      </span>
      <span className="dv-t">{lineText(r.text)}</span>
    </div>
  );
}

/** The lines of the numbered layouts. In the split layout a press on one side marks the body, so the other side is left out of
 *  what the drag selects (work.css): a selection of lines is of one file, never the two sides' words mixed. Memoising keeps the lines
 *  from being rebuilt when only a pane header's Viewed mark changes. */
const NumberedBody = memo(function NumberedBody({ f, layout, open }: { f: DiffFile; layout: DiffLayout; open?: DiffOpen }) {
  const rows = rowsOf(f.lines);
  // a deleted file is no longer there to open, and a line no hunk header placed has no number to open at
  const at = open && f.kind !== "delete" ? openLines(rows) : null;
  const pressOf = (r: DiffRow): Press | null => {
    const line = at?.[r.index];
    if (!open || line === undefined) return null;
    const label = t("lane.pane.diff.openLine", { path: f.path, line, editor: open.name });
    return { label, go: () => open.go(f, line) };
  };
  if (layout === "unified") {
    return (
      <>
        {rows.map((r) =>
          r.kind === "hunk" ? (
            <div key={r.index} className="dv-l hunk" data-kind="hunk">
              ⋯
            </div>
          ) : (
            <NumberedLine key={r.index} r={r} press={pressOf(r)} />
          ),
        )}
      </>
    );
  }
  return (
    <>
      {pairRows(rows).map((p, i) =>
        "hunk" in p ? (
          <div key={i} className="dv-l hunk" data-kind="hunk">
            ⋯
          </div>
        ) : (
          <div key={i} className="dv-sr">
            <SplitCell r={p.left} side="old" press={p.left ? pressOf(p.left) : null} />
            <SplitCell r={p.right} side="new" press={p.right ? pressOf(p.right) : null} />
          </div>
        ),
      )}
    </>
  );
});

/** Optional controls supplied by the lane pane, so the timeline keeps its existing header and bodies. */
export interface DiffFileControls {
  header: (file: DiffFile) => ReactNode;
  collapsed: (file: DiffFile) => boolean;
  /** Where the pane can open a file in the person's editor, each numbered line's number is the button that does it (item 249). Keep it
   *  the same object between renders: the lines are memoised on it. */
  open?: DiffOpen;
}

/** One file's change: path and counts, then its lines in mono, capped in height with their own scroll. `numbered` draws the line
 *  numbers git's hunk headers give (the pane beside a lane does; the timeline's own diff has none, and draws as it always did). */
function DiffFileView({ f, testId, layout, numbered, controls }: { f: DiffFile; testId: string; layout: DiffLayout; numbered: boolean; controls?: DiffFileControls }) {
  const split = numbered && layout === "split";
  const pick = (e: MouseEvent<HTMLDivElement>) => {
    const side = (e.target as HTMLElement).closest<HTMLElement>(".dv-l[data-side]")?.dataset.side ?? "";
    e.currentTarget.dataset.pick = side;
  };
  return (
    <div className="dv-file" data-testid={`${testId}-file`} {...(numbered ? { "data-path": f.path } : {})}>
      <div className="dv-head">
        <span className="dv-path" title={f.path}>
          {f.path}
        </span>
        {f.kind === "add" && <span className="dv-kind">{t("diff.new")}</span>}
        {f.kind === "delete" && <span className="dv-kind">{t("diff.deleted")}</span>}
        {f.from && (
          <span className="dv-kind" title={f.from}>
            {t("diff.renamed", { from: f.from })}
          </span>
        )}
        {f.added > 0 && <span className="dv-add">+{f.added}</span>}
        {f.removed > 0 && <span className="dv-del">−{f.removed}</span>}
        {controls?.header(f)}
      </div>
      {!controls?.collapsed(f) && (
        <div className="dv-body" data-testid={`${testId}-body`} {...(split ? { "data-split": "", onMouseDown: pick } : {})}>
          {numbered ? (
            <NumberedBody f={f} layout={layout} open={controls?.open} />
          ) : (
            f.lines.map((l, i) => {
              const k = l.startsWith("@@") ? "hunk" : l[0] === "+" ? "add" : l[0] === "-" ? "del" : "ctx";
              return (
                <div key={i} className={`dv-l ${k}`} data-kind={k}>
                  {k === "hunk" ? (
                    "⋯"
                  ) : (
                    <>
                      <Said kind={k} />
                      <span className="dv-t">{lineText(l.slice(1))}</span>
                    </>
                  )}
                </div>
              );
            })
          )}
          {f.note ? <div className="dv-l more">{t(NOTE[f.note])}</div> : null}
          {f.more ? <div className="dv-l more">{t("diff.more", { n: f.more })}</div> : null}
        </div>
      )}
    </div>
  );
}

/** Optional read-only reply attribution actions rendered beneath a timeline diff (UX E09, #1123). */
export interface DiffReplyAction {
  shortRevision?: string;
  partial?: boolean;
  onInspectReply: () => void;
  onOpenFullDiff?: () => void;
}

/** A file edit's change, per file. Opened by a click, it scrolls itself into view (only then: never while an
 *  answer streams). `testId` names its elements for a place that draws it beside the timeline's own (`diff-view`,
 *  `diff-file`, `diff-body` for the timeline), so a count of the timeline's diffs is not changed by it; `scroll` off
 *  for a place that shows it without being opened by a click (the pane beside a lane). `numbered` and `layout` are the pane's
 *  review (item 146): line numbers, and the split layout, which has them always. `tall` lets a file take the height its lines
 *  need, for the one file shown by itself. */
export function DiffView({
  files,
  scroll = true,
  testId = "diff",
  layout = "unified",
  numbered = false,
  tall = false,
  controls,
  attribution,
}: {
  files: DiffFile[];
  scroll?: boolean;
  testId?: string;
  layout?: DiffLayout;
  numbered?: boolean;
  tall?: boolean;
  controls?: DiffFileControls;
  attribution?: DiffReplyAction;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // a block body: newer Chromium (WebView2) returns a Promise from scrollIntoView, which React would then call as
  // this effect's cleanup when the diff closes or its turn is taken back ("destroy is not a function", blank app)
  useLayoutEffect(() => {
    if (scroll) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [scroll]);
  return (
    <div className={tall ? "dv tall" : "dv"} data-testid={`${testId}-view`} ref={ref}>
      {files.map((f, i) => (
        <DiffFileView key={`${f.path}-${i}`} f={f} testId={testId} layout={layout} numbered={numbered || layout === "split"} controls={controls} />
      ))}
      {attribution && (
        <div className="rc-diff-bar" data-testid="diff-reply-bar">
          <Button onClick={attribution.onInspectReply} testId="diff-reply-inspect">
            {t("replyDiff.inspectReply")}
          </Button>
          {attribution.shortRevision && (
            <span className="rc-rev" data-testid="diff-reply-revision">
              {t("replyDiff.revision", { sha: attribution.shortRevision })}
            </span>
          )}
          {attribution.partial && (
            <span className="rc-rev" data-testid="diff-reply-partial">
              {t("replyDiff.coveragePartial")}
            </span>
          )}
          {attribution.onOpenFullDiff && (
            <Button onClick={attribution.onOpenFullDiff} testId="diff-reply-full">
              {t("replyDiff.fullDiff")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

const PLAN_STATE: Record<PlanItem["status"], Key> = { pending: "plan.pending", in_progress: "plan.doing", completed: "plan.done" };

/** The agent's todo list, one row per item; the list changes in place as the agent updates it. */
export function PlanList({ items }: { items: PlanItem[] }) {
  const done = items.filter((i) => i.status === "completed").length;
  return (
    <div className="pl" data-testid="plan">
      <div className="pl-head">{t("plan.count", { done, n: items.length })}</div>
      {items.map((i, k) => (
        <div key={k} className={`pl-row ${i.status}`} data-testid="plan-row" data-status={i.status}>
          <span className="pl-box" aria-label={t(PLAN_STATE[i.status])} role="img">
            {i.status === "completed" ? "✓" : i.status === "in_progress" ? "•" : ""}
          </span>
          <span className="pl-t">{i.text}</span>
        </div>
      ))}
    </div>
  );
}

/** `name` spans as inline code, the way the answer shows them; the rest of markdown stays plain text here. */
function inlineCode(text: string): ReactNode[] {
  return text.split(/`([^`\n]+)`/).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));
}

/** In-band marker emitted by `agent_chat/claude.rs` when the provider sends a `redacted_thinking` block. */
export const REDACTED_THINKING_MARKER = "\u001emanut:redacted_thinking\u001e";
const REDACTED_MARKER_HEAD = "\u001emanut:redacted_thinking";

export interface ParsedThinking {
  /** Visible reasoning prose with any redacted-thinking markers removed (trimmed). */
  visible: string;
  /** True when the provider kept part or all of its reasoning hidden. */
  redacted: boolean;
}

/** Splits raw turn thinking text into visible reasoning prose and whether any redacted-thinking block was reported.
 *  Also recognises and strips a truncated trailing marker (for example if `THINKING_MAX` cut mid-marker) so internal
 *  marker bytes never reach the screen. */
export function parseThinkingText(raw: string, explicitRedacted = false): ParsedThinking {
  let redacted = explicitRedacted;
  let cleaned = raw;
  if (cleaned.includes(REDACTED_THINKING_MARKER)) {
    redacted = true;
    cleaned = cleaned
      .split(REDACTED_THINKING_MARKER)
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .join("\n\n");
  }
  const rsAt = cleaned.lastIndexOf("\u001e");
  if (rsAt >= 0) {
    const tail = cleaned.slice(rsAt).trimEnd();
    if (tail.length >= 2 && REDACTED_MARKER_HEAD.startsWith(tail)) {
      redacted = true;
      cleaned = cleaned.slice(0, rsAt);
    }
    cleaned = cleaned.replaceAll("\u001e", "");
  }
  return { visible: cleaned.trim(), redacted };
}

/** Maximum per-turn thinking timer snapshots retained in RAM across chat switches (never written to storage). */
export const MAX_THINK_TIMERS = 200;

export interface ThinkTimer {
  wasLive: boolean;
  segmentStart: number | null;
  accumulatedMs: number;
  everLive: boolean;
  everPaused: boolean;
}

const thinkTimerMap = new Map<string, ThinkTimer>();

export const recallThinkTimer = (key: string): ThinkTimer | undefined => thinkTimerMap.get(key);

export function rememberThinkTimer(key: string, next: ThinkTimer): void {
  thinkTimerMap.delete(key);
  thinkTimerMap.set(key, next);
  while (thinkTimerMap.size > MAX_THINK_TIMERS) {
    const oldest = thinkTimerMap.keys().next().value;
    if (oldest === undefined) break;
    thinkTimerMap.delete(oldest);
  }
}

export const resetThinkTimers = (): void => thinkTimerMap.clear();
export const thinkTimerCount = (): number => thinkTimerMap.size;

/** Pure transition for a thinking row's elapsed timer so render never mutates refs or module caches. */
export function nextThinkTimer(
  prev: ThinkTimer | undefined,
  input: { live: boolean; effectiveNow: number; startedAt?: number },
): { timer: ThinkTimer; settledNow: boolean } {
  const { live, effectiveNow, startedAt } = input;
  if (!prev) {
    const initialStart = live ? (startedAt !== undefined && startedAt <= effectiveNow ? startedAt : effectiveNow) : null;
    return {
      timer: {
        wasLive: live,
        segmentStart: initialStart,
        accumulatedMs: 0,
        everLive: live,
        everPaused: false,
      },
      settledNow: false,
    };
  }
  if (live && !prev.wasLive) {
    const canUseStartedAt = !prev.everPaused && prev.accumulatedMs === 0 && startedAt !== undefined && startedAt <= effectiveNow;
    return {
      timer: {
        ...prev,
        wasLive: true,
        everLive: true,
        segmentStart: canUseStartedAt ? startedAt : effectiveNow,
      },
      settledNow: false,
    };
  }
  if (!live && prev.wasLive) {
    const added = prev.segmentStart !== null ? Math.max(0, effectiveNow - prev.segmentStart) : 0;
    return {
      timer: {
        ...prev,
        wasLive: false,
        segmentStart: null,
        accumulatedMs: prev.accumulatedMs + added,
        everPaused: true,
      },
      settledNow: true,
    };
  }
  return { timer: prev, settledNow: false };
}

export interface ThinkingTextProps {
  text: string;
  /** Optional stable chat+turn key (`${bot}\0${turn.id}`) so switching chats preserves accumulated thinking duration. */
  turnKey?: string;
  /** True while thinking is actively streaming; drives the live elapsed timer and auto-expand until answer or end. */
  live?: boolean;
  /** Shared live clock timestamp (ms) from Activity; when omitted while `live` is true, subscribes to `useClock(true)`. */
  now?: number;
  /** Timestamp (ms) when initial thinking began when mounted mid-stream; never used to fabricate durations from history. */
  startedAt?: number;
  /** Optional explicit completed duration (ms) when already measured by the caller. */
  durationMs?: number;
  /** Explicit redacted flag, combined with in-band marker detection in `text`. */
  redacted?: boolean;
}

/** What the agent thought: streams open with a live elapsed timer while thinking, auto-folds once the answer begins or
 *  the turn completes (unless the person explicitly opened it), and explains clearly when the provider kept part of the
 *  reasoning hidden. */
export function ThinkingText({
  text,
  turnKey,
  live = false,
  now: nowProp,
  startedAt,
  durationMs,
  redacted: redactedProp = false,
}: ThinkingTextProps) {
  const { visible, redacted } = parseThinkingText(text, redactedProp);
  const hasContent = !!visible || redacted;
  // `null` follows the automatic lifecycle (open while live, auto-fold once thinking pauses or ends);
  // `"open"` / `"closed"` preserves the person's explicit click so auto-fold never snaps shut after a manual open.
  const [manual, setManual] = useState<"open" | "closed" | null>(null);
  const bodyId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const bodyFocusedRef = useRef(false);
  // Subscribe to the shared clock ONLY when live, visible, and no parent clock was handed in; unsubscribes on end/unmount.
  const ownNow = useClock(live && hasContent && nowProp === undefined);
  const clockNow = nowProp ?? ownNow;
  // While the window is hidden (`clock.ts` pauses ticks), catch up symmetrically on start, resume, and settle so
  // hidden tool/wait intervals are never billed to thinking duration and hidden completions never settle at 0s.
  const effectiveNow =
    typeof document !== "undefined" && document.visibilityState === "hidden" ? Math.max(clockNow, Date.now()) : clockNow;
  // Standalone callers without `turnKey` keep timer state in a local ref; Activity passes `turnKey` so state survives
  // chat switches in the bounded RAM-only map without ever writing to disk/localStorage.
  const localTimerRef = useRef<ThinkTimer | undefined>(undefined);
  const latestTimerRef = useRef<ThinkTimer | undefined>(undefined);
  const latestNowRef = useRef<number>(effectiveNow);
  const announcedThisMountRef = useRef(false);

  const prevTimer = turnKey ? recallThinkTimer(turnKey) : localTimerRef.current;
  const activeLive = live && hasContent;
  const { timer, settledNow } = nextThinkTimer(prevTimer, { live: activeLive, effectiveNow, startedAt });
  const { wasLive, segmentStart, accumulatedMs, everLive, everPaused } = timer;
  const shouldPersistTimer = hasContent && (activeLive || prevTimer !== undefined);

  // Track the latest rendered clock instant so unmount banking matches the clock epoch without mutating refs in render.
  useEffect(() => {
    latestNowRef.current = effectiveNow;
  }, [effectiveNow]);

  // Commit timer transitions in an effect (never mutating shared caches during render, and never polluting the
  // bounded cache with cold historical turns that were never watched live).
  useEffect(() => {
    if (!shouldPersistTimer) return;
    const committed: ThinkTimer = { wasLive, segmentStart, accumulatedMs, everLive, everPaused };
    latestTimerRef.current = committed;
    if (settledNow) announcedThisMountRef.current = true;
    if (turnKey) rememberThinkTimer(turnKey, committed);
    else localTimerRef.current = committed;
  }, [shouldPersistTimer, turnKey, wasLive, segmentStart, accumulatedMs, everLive, everPaused, settledNow]);

  // If the row unmounts while still live (e.g. switching chats away mid-thought), bank elapsed time up to unmount so
  // an unseen card wait while away can never be billed to thinking duration on remount. StrictMode replay restores
  // `latestTimerRef.current` in setup so dev double-invocation stays transparent.
  useEffect(() => {
    if (!turnKey) return;
    if (latestTimerRef.current) rememberThinkTimer(turnKey, latestTimerRef.current);
    return () => {
      const cur = recallThinkTimer(turnKey);
      if (cur?.wasLive && cur.segmentStart !== null) {
        const endNow =
          typeof document !== "undefined" && document.visibilityState === "hidden"
            ? Math.max(latestNowRef.current, Date.now())
            : latestNowRef.current;
        rememberThinkTimer(turnKey, {
          ...cur,
          wasLive: false,
          segmentStart: null,
          accumulatedMs: cur.accumulatedMs + Math.max(0, endNow - cur.segmentStart),
          everPaused: true,
        });
      }
    };
  }, [turnKey]);

  const open = hasContent && (manual !== null ? manual === "open" : live);
  // Return keyboard focus to the toggle button if auto-fold closes while focus was inside the scrollable body.
  useEffect(() => {
    if (!open && bodyFocusedRef.current) {
      bodyFocusedRef.current = false;
      toggleRef.current?.focus();
    }
  }, [open]);

  if (!hasContent) return null;

  const activeMs =
    live && timer.segmentStart !== null ? timer.accumulatedMs + Math.max(0, effectiveNow - timer.segmentStart) : timer.accumulatedMs;
  const settledMs = durationMs !== undefined ? Math.max(0, durationMs) : timer.everLive ? timer.accumulatedMs : undefined;

  const headLabel = live
    ? t(redacted ? "think.redactedLabel" : "think.label")
    : settledMs !== undefined
      ? t(redacted ? "think.forRedacted" : "think.for", { t: elapsed(settledMs) })
      : t(redacted ? "think.redactedLabel" : "think.label");

  // Announce completion politely ONCE when a watched thinking phase finishes on this mount; stay silent on every live
  // tick, on cold renders from history, and when remounting after switching back to a chat.
  const politeStatus = !live && (settledNow || announcedThisMountRef.current) ? headLabel : "";

  const bodyFocusHandlers = {
    onFocusCapture: () => {
      bodyFocusedRef.current = true;
    },
    onBlurCapture: (e: FocusEvent<HTMLDivElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget)) bodyFocusedRef.current = false;
    },
  };

  return (
    <div
      className={`th${open ? " open" : ""}${live ? " live" : ""}`}
      data-testid="thinking"
      data-live={live ? "true" : undefined}
      data-redacted={redacted ? "true" : undefined}
    >
      <button
        ref={toggleRef}
        type="button"
        className="th-h"
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        onClick={() => setManual(open ? "closed" : "open")}
        data-testid="thinking-toggle"
      >
        <span>{headLabel}</span>
        {live && (
          <span className="th-el" data-testid="thinking-elapsed" aria-hidden="true">
            {elapsed(activeMs)}
          </span>
        )}
        <span className="th-chev" aria-hidden="true">
          <ChevronRight />
        </span>
      </button>
      <span className="dv-say" role="status" aria-live="polite" aria-atomic="true" data-find-skip data-testid="thinking-status">
        {politeStatus}
      </span>
      {open &&
        (redacted ? (
          <div id={bodyId} className="th-body" {...bodyFocusHandlers}>
            {visible && (
              <div className="th-prose" data-testid="thinking-text">
                {inlineCode(maskSecrets(visible))}
              </div>
            )}
            <div className={visible ? "th-redacted with-text" : "th-redacted"} data-testid="thinking-redacted">
              {t("think.redactedNotice")}
            </div>
          </div>
        ) : (
          <div id={bodyId} className="th-body" data-testid="thinking-text" {...bodyFocusHandlers}>
            {inlineCode(maskSecrets(visible))}
          </div>
        ))}
    </div>
  );
}
