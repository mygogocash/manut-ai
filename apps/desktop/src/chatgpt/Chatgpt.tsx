// Bringing over from ChatGPT (item 311): three dialogs over the app, drawn by `Chatgpt` in App.tsx while one is open (open.ts).
//
// - The import: the one-line how (ChatGPT's Settings › Data controls › Export data), the one sentence that nothing is uploaded,
//   and a file picker. The chosen .zip is read here, in the webview, on this Mac (read.ts); the dialog shows how many chats it
//   holds and their dates, with a progress bar while it reads, and keeps nothing until Import. The chats then join History,
//   marked "From ChatGPT".
// - What ChatGPT remembers: a box to paste ChatGPT's memory list into (the export does not hold it), split into one fact per line
//   for the person to change or drop, then told to Manut as Customize's Remember box tells it (facts.ts).
// - One imported chat, read-only, with Continue with Manut, which puts the chat in Manut's box for the person to send (carry.ts).
//   Reading a chat sends nothing: only that press, and then the person's own Send, ever takes it to a model.
//
// Keyboard: as Bring over's dialog (importPast/ImportPast.tsx), the focus starts in the dialog and stays inside it, and Esc closes
// it. The dialogs use Bring over's look (importPast.css) and the design tokens, in both themes; the progress bar's width is set,
// never moved by a transition, so Reduce Motion has nothing to stop.
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "@manut/ui-kit";
import "../importPast/importPast.css";
import "./chatgpt.css";
import { MAX_TEXT } from "@manut/shop-memory";
import { dayText } from "../app/time";
import { t, type Key } from "../i18n";
import { errText } from "../lib/errText";
import { helpedShop } from "../lib/shops";
import { isFirstRunOpen } from "../onboarding/flow";
import { getStore, selectSidebarBots, useStore } from "../state/store";
import type { ChatItem } from "../state/types";
import { homeBot } from "../sidebar/menu";
import { Spinner } from "../ui";
import { Row } from "../settings/DevRow";
import { continueWith } from "./carry";
import type { ImportedChat } from "./conversation";
import { factProblem, saveFacts, splitFacts, type FactProblem, type SaveResult } from "./facts";
import { importReduce, percent, START, type ImportEvent, type ImportStep } from "./flow";
import { CHATGPT } from "./history";
import { findHitMessage } from "./findAt";
import { closeChatgpt, openChatgpt, useChatgptOpen, type ChatFoundAt } from "./open";
import {
  claimChatgptAutoOffer,
  clearChatgptAutoOfferOnScopeChange,
  computePendingAnchor,
  dismissChatgptAutoOffer,
  dismissExplicitChatgptOffer,
  explicitOfferScope,
  hasCompletedChatResult,
  isEphemeralMessageId,
  latestChatUserMessage,
  markChatgptOffered,
  matchChatgptImportRequest,
  shouldShowInlineChatgptOffer,
  useActiveChatgptAutoOffer,
  useChatgptOfferMade,
  useChatgptOfferPending,
  useExplicitChatgptOfferDismissed,
  useHasLiveChatResult,
} from "./offer";
import { canImport } from "../importPast/ImportPast";
import { storedOldProfile, storedWritesCode, useImportRecord } from "../importPast/offer";
import { ExportError, importExport, scanExport } from "./read";
import { chatgptHeadsNow, chatStore, reloadHeads, removeChats } from "./store";

const FOCUSABLE = "button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

const one = (n: number, k1: Key, kn: Key) => (n === 1 ? t(k1) : t(kn, { n }));

/** What a pasted fact's problem says: its own words for a blank or a long one, and the memory page's for words memory never
 *  keeps (item 364), which name only the kind of thing they looked like. */
function problemWords(problem: FactProblem): string {
  if (problem === "long") return t("gpt.memLong", { max: MAX_TEXT });
  if (problem === "blank") return t("gpt.memBlank");
  return t(`memory.refuse.${problem}`);
}

/** The dialog every step is drawn in: a title, a body and a row of buttons, the focus kept inside and Esc closing it. */
function GptDialog({ title, testId, step, wide, onClose, children, foot }: { title: string; testId: string; step: string; wide?: boolean; onClose: () => void; children: ReactNode; foot: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // This effect comes before the one that moves focus into the dialog, because React runs effects in the order they are written
  // and the opener has to be noted while focus is still on it.
  useEffect(() => {
    const active = document.activeElement;
    // Ignore document.body/html (for example when an inline opener unmounted in the same commit) so close uses the fallback.
    const before = active instanceof HTMLElement && active !== document.body && active !== document.documentElement ? active : null;
    const onFocus = (e: FocusEvent) => {
      // with every control disabled (saving) the dialog itself takes the focus, so it never goes to the page behind
      if (box.current && !box.current.contains(e.target as Node)) (box.current.querySelector<HTMLElement>(FOCUSABLE) ?? box.current).focus();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close.current();
        return;
      }
      if (e.key !== "Tab" || !box.current) return;
      const els = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!els.length) {
        e.preventDefault();
        box.current.focus();
        return;
      }
      const [first, last] = [els[0], els[els.length - 1]];
      const at = document.activeElement;
      const inside = !!at && box.current.contains(at);
      if (e.shiftKey && (at === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    // What is behind the veil is inert while the dialog is open, as it is under Settings; only what was not inert already is restored.
    const veil = box.current?.parentElement;
    const behind = [...document.body.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el !== veil && !el.inert && el.tagName !== "SCRIPT");
    // Focus moves into the dialog first: making the focused opener inert while it still holds focus would drop focus to the body.
    box.current?.focus();
    for (const el of behind) el.inert = true;
    document.addEventListener("focusin", onFocus);
    // capture: ahead of the app's own Esc and any popover under the veil
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("keydown", onKey, true);
      for (const el of behind) el.inert = false;
      // The opener can be gone (a removed chat's row, or an inline offer card that closed when opening the import dialog):
      // return focus to an enabled composer, History's search box, or the first enabled control in main.
      if (before?.isConnected && !before.hasAttribute("disabled")) before.focus();
      else {
        const fallback =
          document.querySelector<HTMLElement>('[data-testid="composer"]:not(:disabled)') ??
          document.querySelector<HTMLElement>('[data-testid="history-find"]:not(:disabled)') ??
          document.querySelector<HTMLElement>('main button:not(:disabled), [role="main"] button:not(:disabled)');
        fallback?.focus();
      }
    };
  }, []);
  // a new step takes the focus to its first control, so a screen reader reads where the person is
  useEffect(() => {
    ((box.current?.querySelector<HTMLElement>("[data-autofocus]") ?? box.current?.querySelector<HTMLElement>(FOCUSABLE)) ?? box.current)?.focus();
  }, [step]);
  return (
    <div className="imp-veil" data-testid={`${testId}-veil`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} tabIndex={-1} className={wide ? "imp-dlg gpt-wide" : "imp-dlg"} role="dialog" aria-modal="true" aria-labelledby={`${testId}-t`} data-testid={testId} data-step={step}>
        <h2 id={`${testId}-t`} className="imp-t">
          {title}
        </h2>
        <div className="imp-b">{children}</div>
        <div className="imp-f">{foot}</div>
      </div>
    </div>
  );
}

/** A bar of how far a read is: its width is set, never moved, and a screen reader hears the number. */
function Progress({ done, total, label }: { done: number; total: number; label: string }) {
  const pct = percent(done, total);
  return (
    <div className="gpt-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} data-testid="gpt-progress">
      <span className="gpt-bar-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

// ---- the import ------------------------------------------------------------------------------------------------------------

function failText(fail: NonNullable<Extract<ImportStep, { at: "start" }>["fail"]>): string {
  return typeof fail === "string" ? t(`gpt.fail.${fail}` as Key) : t("gpt.fail.other", { error: fail.other });
}

export interface ImportViewProps {
  step: ImportStep;
  nowMs?: number;
  onPick: () => void;
  onCancel: () => void;
  onImport: () => void;
  onAgain: () => void;
  onHistory: () => void;
  onClose: () => void;
  /** the hidden file input, drawn inside the dialog so its picker belongs to it */
  input?: ReactNode;
}

export function ImportView({ step, nowMs = Date.now(), onPick, onCancel, onImport, onAgain, onHistory, onClose, input }: ImportViewProps) {
  const privacy = (
    <p className="imp-promise" data-testid="gpt-privacy">
      {t("gpt.privacy")}
    </p>
  );
  let title = t("gpt.title");
  let body: ReactNode;
  let foot: ReactNode;
  if (step.at === "start") {
    body = (
      <>
        <p className="imp-lead">{t("gpt.how")}</p>
        {privacy}
        {step.fail && (
          <p className="gpt-err" role="alert" data-testid="gpt-fail">
            {failText(step.fail)}
          </p>
        )}
        {input}
      </>
    );
    foot = (
      <>
        <button type="button" className="imp-btn" onClick={onClose} data-testid="gpt-close">
          {t("gpt.close")}
        </button>
        <button type="button" className="imp-btn primary" onClick={onPick} data-autofocus data-testid="gpt-pick">
          {t("gpt.pick")}
        </button>
      </>
    );
  } else if (step.at === "reading" || step.at === "importing") {
    const label = step.at === "reading" ? t("gpt.reading", { name: step.name }) : t("gpt.importing", { n: step.scan.chats });
    body = (
      <>
        <p className="imp-looking" role="status">
          <Spinner />
          <span>{label}</span>
        </p>
        <Progress done={step.done} total={step.total} label={label} />
        {privacy}
      </>
    );
    foot = (
      <button type="button" className="imp-btn" onClick={onCancel} data-autofocus data-testid="gpt-cancel">
        {t("gpt.cancel")}
      </button>
    );
  } else if (step.at === "found") {
    const { scan } = step;
    body = (
      <>
        <p className="gpt-count" data-testid="gpt-found">
          <b>{one(scan.chats, "gpt.found1", "gpt.foundN")}</b>
          {scan.first !== null && scan.last !== null && (
            <span className="imp-note" data-testid="gpt-range">
              {t("gpt.range", rangeWords(scan.first, scan.last, nowMs))}
            </span>
          )}
        </p>
        {scan.chats === 0 && <p className="imp-note">{t("gpt.none")}</p>}
        {scan.already > 0 && (
          <p className="imp-note" data-testid="gpt-already">
            {one(scan.already, "gpt.already1", "gpt.alreadyN")}
          </p>
        )}
        {scan.skipped > 0 && (
          <p className="imp-note" data-testid="gpt-skipped">
            {one(scan.skipped, "gpt.skipped1", "gpt.skippedN")}
          </p>
        )}
        {privacy}
      </>
    );
    foot = (
      <>
        <button type="button" className="imp-btn" onClick={onAgain} data-testid="gpt-again">
          {t("gpt.again")}
        </button>
        <button type="button" className="imp-btn primary" disabled={scan.chats === 0} onClick={onImport} data-autofocus data-testid="gpt-go">
          {one(scan.chats, "gpt.import1", "gpt.importN")}
        </button>
      </>
    );
  } else {
    const { result } = step;
    title = t("gpt.done");
    body = (
      <>
        {result.added > 0 && <p data-testid="gpt-added">{one(result.added, "gpt.added1", "gpt.addedN")}</p>}
        {result.replaced > 0 && (
          <p className="imp-note" data-testid="gpt-replaced">
            {one(result.replaced, "gpt.replaced1", "gpt.replacedN")}
          </p>
        )}
      </>
    );
    foot = (
      <>
        <button type="button" className="imp-btn" onClick={onClose} data-testid="gpt-close">
          {t("gpt.close")}
        </button>
        <button type="button" className="imp-btn primary" onClick={onHistory} data-autofocus data-testid="gpt-history">
          {t("gpt.openHistory")}
        </button>
      </>
    );
  }
  return (
    <GptDialog title={title} testId="gpt-import" step={step.at} onClose={step.at === "reading" || step.at === "importing" ? onCancel : onClose} foot={foot}>
      {body}
    </GptDialog>
  );
}

/** The two ends of the export's dates. Both carry their year unless both are in this one: "1 March 2024 to 30 November 2026"
 *  must not read "to 30 November" (`dayText` leaves out this year's, and a time of 0 is never this year). */
function rangeWords(first: number, last: number, nowMs: number): { first: string; last: string } {
  const year = (s: number) => new Date(s * 1000).getFullYear();
  const now = new Date(nowMs).getFullYear();
  const at = year(first) === now && year(last) === now ? nowMs : 0;
  return { first: dayText(first, at), last: dayText(last, at) };
}

const failOf = (e: unknown): ExportError["why"] | { other: string } => (e instanceof ExportError ? e.why : { other: errText(e) });
const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

function ImportDialog() {
  const [step, setStep] = useState<ImportStep>(START);
  const send = (e: ImportEvent) => setStep((s) => importReduce(s, e));
  const input = useRef<HTMLInputElement>(null);
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => work.current?.abort(), []);
  // Progress is heard for every piece read; the bar is drawn again only when its whole percentage changes.
  const lastPct = useRef(-1);
  const progress = (done: number, total: number) => {
    const p = percent(done, total);
    if (p === lastPct.current) return;
    lastPct.current = p;
    send({ type: "progress", done, total });
  };
  const have = () => new Set(chatgptHeadsNow().map((h) => h.id));
  const read = async (file: File) => {
    const ctl = new AbortController();
    work.current = ctl;
    lastPct.current = -1;
    send({ type: "picked", name: file.name });
    try {
      await reloadHeads();
      const scan = await scanExport(file, have(), { onProgress: progress, signal: ctl.signal });
      if (!ctl.signal.aborted) send({ type: "scanned", file, name: file.name, scan });
    } catch (e) {
      if (isAbort(e)) send({ type: "again" });
      else send({ type: "failed", fail: failOf(e) });
    }
  };
  const doImport = async () => {
    if (step.at !== "found") return;
    const ctl = new AbortController();
    work.current = ctl;
    lastPct.current = -1;
    const { file } = step;
    send({ type: "import" });
    try {
      const result = await importExport(file, chatStore(), have(), { onProgress: progress, signal: ctl.signal });
      await reloadHeads();
      send({ type: "imported", result });
    } catch (e) {
      // the chats written before Cancel stay: they are whole chats, and importing the file again finishes the rest without twins
      await reloadHeads();
      if (isAbort(e)) send({ type: "again" });
      else send({ type: "failed", fail: failOf(e) });
    }
  };
  const fileInput = (
    <input
      ref={input}
      type="file"
      accept=".zip,application/zip"
      className="vh"
      tabIndex={-1}
      aria-label={t("gpt.fileLabel")}
      data-testid="gpt-file"
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) void read(f);
      }}
    />
  );
  return createPortal(
    <ImportView
      step={step}
      input={fileInput}
      onPick={() => input.current?.click()}
      onCancel={() => work.current?.abort()}
      onImport={() => void doImport()}
      onAgain={() => send({ type: "again" })}
      onHistory={() => {
        closeChatgpt();
        getStore().actions.openPage("history");
      }}
      onClose={closeChatgpt}
    />,
    document.body,
  );
}

// ---- what ChatGPT remembers ------------------------------------------------------------------------------------------------

export type MemoryStep = { at: "paste"; text: string; empty?: boolean } | { at: "review"; text: string; facts: string[] } | { at: "saving"; facts: string[] } | { at: "done"; result: SaveResult };

export interface MemoryViewProps {
  step: MemoryStep;
  onText: (text: string) => void;
  onNext: () => void;
  onFact: (i: number, text: string) => void;
  onRemove: (i: number) => void;
  onBack: () => void;
  onSave: () => void;
  onClose: () => void;
}

export function MemoryView({ step, onText, onNext, onFact, onRemove, onBack, onSave, onClose }: MemoryViewProps) {
  // What one polite line says when an edit changes what is wrong with that fact: its number and reason once per change, never at
  // every key, the number telling two facts with the same reason apart. A removal and a list made again clear it, since the
  // numbers move then. Each fact's own reason is tied to its box too, for when the box is reached again.
  const [said, setSaid] = useState("");
  let body: ReactNode;
  let foot: ReactNode;
  const title = step.at === "done" ? t("gpt.memDone") : t("gpt.memTitle");
  if (step.at === "paste") {
    body = (
      <>
        <p className="imp-lead">{t("gpt.memHow")}</p>
        <label className="vh" htmlFor="gpt-mem-paste">
          {t("gpt.memLabel")}
        </label>
        <textarea id="gpt-mem-paste" className="gpt-paste" rows={8} placeholder={t("gpt.memPh")} value={step.text} onChange={(e) => onText(e.target.value)} data-autofocus data-testid="gpt-mem-paste" />
        {step.empty && (
          <p className="gpt-err" role="alert" data-testid="gpt-mem-empty">
            {t("gpt.memEmpty")}
          </p>
        )}
      </>
    );
    foot = (
      <>
        <button type="button" className="imp-btn" onClick={onClose} data-testid="gpt-mem-close">
          {t("gpt.close")}
        </button>
        <button
          type="button"
          className="imp-btn primary"
          onClick={() => {
            setSaid("");
            onNext();
          }}
          data-testid="gpt-mem-next"
        >
          {t("gpt.memNext")}
        </button>
      </>
    );
  } else if (step.at === "review" || step.at === "saving") {
    const busy = step.at === "saving";
    const problems = step.facts.map(factProblem);
    body = (
      <>
        <p className="imp-lead">{t("gpt.memLead")}</p>
        <ol className="gpt-facts" data-testid="gpt-mem-facts">
          {step.facts.map((f, i) => (
            <li key={i} className="gpt-fact">
              <textarea
                className="gpt-fact-text"
                rows={2}
                value={f}
                disabled={busy}
                aria-label={t("gpt.memFact", { n: i + 1 })}
                aria-invalid={problems[i] ? true : undefined}
                aria-describedby={problems[i] ? `gpt-mem-problem-${i}` : undefined}
                onChange={(e) => {
                  const next = factProblem(e.target.value);
                  if (next !== problems[i]) setSaid(next ? t("gpt.memSaid", { n: i + 1, reason: problemWords(next) }) : "");
                  onFact(i, e.target.value);
                }}
                data-testid="gpt-mem-fact"
              />
              <button
                type="button"
                className="imp-lk"
                disabled={busy}
                onClick={() => {
                  setSaid("");
                  onRemove(i);
                }}
                aria-label={`${t("gpt.memRemove")}: ${f}`}
                data-testid="gpt-mem-remove"
              >
                {t("gpt.memRemove")}
              </button>
              {problems[i] && (
                <span id={`gpt-mem-problem-${i}`} className="gpt-err" data-testid="gpt-mem-problem">
                  {problemWords(problems[i])}
                </span>
              )}
            </li>
          ))}
        </ol>
        <p className="vh" role="status" aria-live="polite" data-testid="gpt-mem-said">
          {said}
        </p>
      </>
    );
    const ready = step.facts.length > 0 && problems.every((p) => p === null);
    foot = (
      <>
        <button type="button" className="imp-btn" disabled={busy} onClick={onBack} data-testid="gpt-mem-back">
          {t("gpt.back")}
        </button>
        <button type="button" className="imp-btn primary" disabled={busy || !ready} onClick={onSave} data-testid="gpt-mem-save">
          {busy ? t("gpt.memSaving") : one(step.facts.length, "gpt.memSave1", "gpt.memSaveN")}
        </button>
      </>
    );
  } else {
    const { result } = step;
    body = (
      <>
        {result.saved > 0 && <p data-testid="gpt-mem-saved">{one(result.saved, "gpt.memSaved1", "gpt.memSavedN")}</p>}
        {result.known > 0 && (
          <p className="imp-note" data-testid="gpt-mem-known">
            {one(result.known, "gpt.memKnown1", "gpt.memKnownN")}
          </p>
        )}
        {result.failed.length > 0 && (
          <div data-testid="gpt-mem-failed">
            <p className="imp-note">{t("gpt.memFailed")}</p>
            <ul className="gpt-failed">
              {result.failed.map((f, i) => (
                <li key={i}>
                  {f.text}
                  {f.message && <span className="imp-note"> {f.message}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </>
    );
    foot = (
      <button type="button" className="imp-btn primary" onClick={onClose} data-autofocus data-testid="gpt-mem-close">
        {t("gpt.close")}
      </button>
    );
  }
  return (
    <GptDialog title={title} testId="gpt-mem" step={step.at} onClose={step.at === "saving" ? () => undefined : onClose} foot={foot}>
      {body}
    </GptDialog>
  );
}

function MemoryDialog() {
  const [step, setStep] = useState<MemoryStep>({ at: "paste", text: "" });
  const save = async (facts: string[]) => {
    setStep({ at: "saving", facts });
    const result = await saveFacts(getStore().actions, facts);
    setStep({ at: "done", result });
  };
  return createPortal(
    <MemoryView
      step={step}
      onText={(text) => setStep({ at: "paste", text })}
      onNext={() => {
        if (step.at !== "paste") return;
        const facts = splitFacts(step.text);
        setStep(facts.length ? { at: "review", text: step.text, facts } : { at: "paste", text: step.text, empty: true });
      }}
      onFact={(i, text) => step.at === "review" && setStep({ ...step, facts: step.facts.map((f, j) => (j === i ? text : f)) })}
      onRemove={(i) => step.at === "review" && setStep({ ...step, facts: step.facts.filter((_, j) => j !== i) })}
      onBack={() => step.at === "review" && setStep({ at: "paste", text: step.text })}
      onSave={() => step.at === "review" && void save(step.facts.map((f) => f.trim()))}
      onClose={closeChatgpt}
    />,
    document.body,
  );
}

// ---- one imported chat, read -----------------------------------------------------------------------------------------------

export interface ReaderViewProps {
  /** the chat, null while it is read, "gone" when it could not be */
  chat: ImportedChat | null | "gone";
  nowMs?: number;
  /** Continue with Manut; not drawn while the team has no lead to continue with */
  onContinue?: () => void;
  onClose: () => void;
  /** the message a search found in this chat (311c); the reader opens there if that message still holds the words */
  found?: ChatFoundAt;
}

export function ReaderView({ chat, nowMs = Date.now(), onContinue, onClose, found }: ReaderViewProps) {
  const ready = chat !== null && chat !== "gone";
  // A message that is gone or changed since the search (a second import) gives null: the top, with no mark.
  const target = ready && found ? findHitMessage(chat, found.at, found.query) : null;
  // The ref callback runs once the message is drawn, so a long chat scrolls only when its message exists, never on a timer.
  const scrolled = useRef<string | null>(null);
  const markRef = (el: HTMLLIElement | null) => {
    const key = `${ready ? chat.id : ""}:${target}`;
    if (!el || scrolled.current === key) return;
    scrolled.current = key;
    el.scrollIntoView?.({ block: "center" });
  };
  const title = ready ? chat.title || t("thread.untitled") : t("gpt.from");
  const body =
    chat === null ? (
      <p className="imp-looking" role="status">
        <Spinner />
        <span>{t("gpt.loading")}</span>
      </p>
    ) : chat === "gone" ? (
      <p className="gpt-err" role="alert" data-testid="gpt-read-gone">
        {t("gpt.gone")}
      </p>
    ) : (
      <>
        <p className="gpt-meta">
          <span className="imp-tag" data-testid="gpt-read-from">
            {t("gpt.from")}
          </span>
          <span className="imp-note">{dayText(chat.created, nowMs)}</span>
        </p>
        <p className="imp-note" data-testid="gpt-read-only">
          {t("gpt.readOnly")}
        </p>
        <ol className="gpt-msgs" data-testid="gpt-read-msgs" tabIndex={0} aria-label={title}>
          {chat.messages.map((m, i) => (
            <li
              key={i}
              ref={i === target ? markRef : undefined}
              className={`gpt-msg ${m.role}${i === target ? " found" : ""}`}
              data-role={m.role}
              data-found={i === target ? "true" : undefined}
              aria-current={i === target ? "true" : undefined}
            >
              {i === target && (
                <span className="gpt-found" data-testid="gpt-read-found">
                  {t("gpt.foundHere")}
                </span>
              )}
              <span className="gpt-who">{m.role === "user" ? t("gpt.you") : CHATGPT}</span>
              {m.text && <span className="gpt-text">{m.text}</span>}
              {m.files?.length ? (
                <span className="gpt-files" data-testid="gpt-read-files">
                  {t("gpt.files", { list: m.files.join(", ") })}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      </>
    );
  const foot = (
    <>
      <button type="button" className="imp-btn" onClick={onClose} data-autofocus data-testid="gpt-read-close">
        {t("gpt.close")}
      </button>
      {ready && onContinue && (
        <button type="button" className="imp-btn primary" onClick={onContinue} title={t("gpt.continueTip")} data-testid="gpt-read-continue">
          {t("gpt.continue")}
        </button>
      )}
    </>
  );
  return (
    <GptDialog title={title} testId="gpt-read" step={chat === null ? "loading" : chat === "gone" ? "gone" : "ready"} wide onClose={onClose} foot={foot}>
      {body}
    </GptDialog>
  );
}

function ReaderDialog({ id, found }: { id: string; found?: ChatFoundAt }) {
  const [chat, setChat] = useState<ImportedChat | null | "gone">(null);
  useEffect(() => {
    let live = true;
    chatStore()
      .get(id)
      .then(
        (c) => live && setChat(c ?? "gone"),
        () => live && setChat("gone"),
      );
    return () => {
      live = false;
    };
  }, [id]);
  const store = getStore();
  const s = store.getState();
  const lead = homeBot(s.bots, selectSidebarBots(s).map((b) => b.name));
  const onContinue =
    lead && chat !== null && chat !== "gone"
      ? () => {
          closeChatgpt();
          continueWith(store, lead, chat);
        }
      : undefined;
  return createPortal(<ReaderView chat={chat} onContinue={onContinue} onClose={closeChatgpt} found={found} />, document.body);
}

/** The first launch's offer (item 311d): one question, and nothing is read until the person says yes. Any way out of it (Not now,
 *  Esc, a press on the veil) counts as the offer made, so it does not come back; Yes counts too and opens the import, which asks
 *  for the export file itself. */
export function OfferView({ onYes, onNo }: { onYes: () => void; onNo: () => void }) {
  return (
    <GptDialog
      title={t("gptoffer.title")}
      testId="gpt-offer"
      step="ask"
      onClose={onNo}
      foot={
        <>
          <button type="button" className="imp-btn" onClick={onNo} data-testid="gpt-offer-no">
            {t("gptoffer.no")}
          </button>
          <button type="button" className="imp-btn primary" onClick={onYes} data-autofocus data-testid="gpt-offer-yes">
            {t("gptoffer.yes")}
          </button>
        </>
      }
    >
      <p className="imp-lead">{t("gptoffer.lead")}</p>
      <p className="imp-promise" data-testid="gpt-offer-promise">
        {t("gptoffer.promise")}
      </p>
    </GptDialog>
  );
}

// ---- removing imported chats, after a question ------------------------------------------------------------------------------

export interface RemoveViewProps {
  /** the chat's title, or how many chats when there are several */
  name: string;
  busy: boolean;
  /** why the last press did not remove them */
  failed: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** The question: what is removed, that it is this Mac's copy only, and the two presses. Cancel holds the focus, so Enter is never a removal. */
export function RemoveView({ name, busy, failed, onCancel, onConfirm }: RemoveViewProps) {
  const foot = (
    <>
      <button type="button" className="imp-btn" aria-disabled={busy || undefined} onClick={onCancel} data-autofocus data-testid="gpt-remove-cancel">
        {t("gpt.cancel")}
      </button>
      <button type="button" className="imp-btn primary" aria-disabled={busy || undefined} aria-busy={busy || undefined} onClick={onConfirm} data-testid="gpt-remove-yes">
        {busy ? t("gpt.removing") : t("gpt.removeYes")}
      </button>
    </>
  );
  return (
    <GptDialog title={t("gpt.removeTitle")} testId="gpt-remove" step={failed ? "failed" : "ask"} onClose={onCancel} foot={foot}>
      <p className="imp-note" data-testid="gpt-remove-name">
        {name}
      </p>
      <p className="imp-note" data-testid="gpt-remove-body">
        {t("gpt.removeBody")}
      </p>
      {/* always mounted: an error that appears inside an existing polite region is announced once, without interrupting */}
      <div role="status" data-testid="gpt-remove-status">
        {failed && (
          <p className="gpt-err" data-testid="gpt-remove-error">
            {t("gpt.removeFailed")}
          </p>
        )}
      </div>
    </GptDialog>
  );
}

function OfferDialog() {
  // In a portal on the body like every other ChatGPT dialog: GptDialog makes the app's own root inert while it is open, so a
  // dialog drawn inside that root would be inert itself and take no key or press.
  return createPortal(
    <OfferView
      onNo={() => {
        markChatgptOffered();
        closeChatgpt();
      }}
      onYes={() => {
        markChatgptOffered();
        openChatgpt({ kind: "import" });
      }}
    />,
    document.body,
  );
}

/** Moves focus to an enabled composer (or another enabled control outside the inline offer) before dismissing it so keyboard
 *  focus never drops to document.body. */
function moveFocusOutOfInlineOffer(): void {
  if (typeof document === "undefined") return;
  const target =
    document.querySelector<HTMLElement>('[data-testid="composer"]:not(:disabled), .composer textarea:not(:disabled)') ??
    Array.from(document.querySelectorAll<HTMLElement>('main button:not(:disabled), [role="main"] button:not(:disabled), button:not(:disabled)')).find(
      (el) => !el.closest('[data-testid="gpt-inline-offer"]'),
    ) ??
    document.querySelector<HTMLElement>('main, [role="main"]');
  if (!target) return;
  if (target.tabIndex < 0 && !target.hasAttribute("tabindex") && !target.matches("button, input, textarea, select, a[href]")) {
    target.setAttribute("tabindex", "-1");
  }
  target.focus();
}

export interface InlineOfferViewProps {
  /** Why the inline offer is shown: once after the first completed chat result, or on an explicit chat request. */
  trigger: "first-result" | "explicit";
  onYes: () => void;
  onNo: () => void;
}

/** Non-blocking inline ChatGPT import offer (UX G01, #1110): shown once after the first completed chat result or on an
 *  explicit request in chat. Never blocks the composer and never reads or accesses files before selection and consent. */
export function InlineOfferView({ trigger, onYes, onNo }: InlineOfferViewProps) {
  const titleId = useId();
  return (
    <section className="gpt-inline" aria-labelledby={titleId} data-testid="gpt-inline-offer" data-trigger={trigger}>
      <div className="gpt-inline-copy">
        <h3 id={titleId} className="gpt-inline-title">
          {t("gptoffer.title")}
        </h3>
        <p className="gpt-inline-lead">{t("gptoffer.lead")}</p>
        <p className="gpt-inline-promise" data-testid="gpt-inline-promise">
          {t("gptoffer.promise")}
        </p>
      </div>
      <div className="gpt-inline-acts">
        <Button kind="quiet" onClick={onNo} testId="gpt-inline-no">
          {t("gptoffer.no")}
        </Button>
        <Button kind="primary" onClick={onYes} testId="gpt-inline-yes">
          {t("gptoffer.yes")}
        </Button>
      </div>
    </section>
  );
}

/** Matches Timeline's pinned-to-bottom threshold (40px) so revealing the inline offer scrolls a pinned timeline down
 *  without disturbing a user who scrolled up to read earlier messages. */
const TIMELINE_PINNED_SLOP_PX = 40;

/** Connected inline ChatGPT import offer rendered inside a chat timeline after the first completed live result (once) or
 *  whenever the person explicitly asks to import from ChatGPT. */
export function ChatgptInlineOffer({
  chatKey,
  items,
  running,
}: {
  chatKey: string;
  items: readonly ChatItem[] | undefined;
  running: boolean;
}) {
  const s = useStore();
  const shopKey = s.shops.current;
  const helped = helpedShop(s.shops) !== null;
  const firstRun = isFirstRunOpen(s.ui);
  const pending = useChatgptOfferPending();
  const made = useChatgptOfferMade();
  const activeAuto = useActiveChatgptAutoOffer(shopKey, chatKey);
  const liveResult = useHasLiveChatResult(shopKey, chatKey);
  const bring = useImportRecord();
  const rowRef = useRef<HTMLDivElement>(null);
  const hadFocusRef = useRef(false);
  const wasVisibleRef = useRef(false);
  const openingDialogRef = useRef(false);

  useEffect(() => {
    clearChatgptAutoOfferOnScopeChange(shopKey, chatKey);
  }, [shopKey, chatKey]);

  const hasResult = liveResult && hasCompletedChatResult(items, running);
  const bringComes = canImport() && (storedWritesCode() || storedOldProfile());
  const canClaimAuto = !helped && shouldShowInlineChatgptOffer({ firstRun, pending, made, bring, bringComes, hasResult });

  useEffect(() => {
    if (canClaimAuto) claimChatgptAutoOffer(shopKey, chatKey);
  }, [canClaimAuto, shopKey, chatKey]);

  const chatLoaded = Boolean(s.chats[chatKey]?.loaded);
  const latest = latestChatUserMessage(items, chatLoaded);
  const explicitScope = latest ? explicitOfferScope(shopKey, chatKey, latest.id) : null;
  const explicitDismissed = useExplicitChatgptOfferDismissed(explicitScope);
  const showExplicit = !firstRun && s.shops.loaded && latest !== null && explicitScope !== null && !explicitDismissed && matchChatgptImportRequest(latest.text);
  const showAuto = !helped && !firstRun && activeAuto && hasResult;
  const visible = showExplicit || showAuto;

  useLayoutEffect(() => {
    if (!wasVisibleRef.current && visible && rowRef.current) {
      // Keep a pinned timeline scrolled to the bottom when the inline offer mounts (including when chat.items did not change).
      const timeline = rowRef.current.closest<HTMLElement>('[data-testid="timeline"]');
      if (timeline) {
        const added = rowRef.current.offsetHeight;
        const gap = parseFloat(getComputedStyle(timeline).rowGap || "0") || 0;
        const distanceBefore = timeline.scrollHeight - added - gap - timeline.scrollTop - timeline.clientHeight;
        if (distanceBefore < TIMELINE_PINNED_SLOP_PX) timeline.scrollTop = timeline.scrollHeight;
      }
    }
    if (wasVisibleRef.current && !visible) {
      const lostToBody =
        !document.activeElement ||
        document.activeElement === document.body ||
        document.activeElement === document.documentElement ||
        !document.activeElement.isConnected;
      if (hadFocusRef.current && !openingDialogRef.current && lostToBody) {
        moveFocusOutOfInlineOffer();
      }
      hadFocusRef.current = false;
      openingDialogRef.current = false;
    }
    wasVisibleRef.current = visible;
  }, [visible]);

  // Move focus out if the entire ChatgptInlineOffer unmounts while holding focus (and not intentionally opening ImportDialog).
  useLayoutEffect(() => {
    return () => {
      if (!hadFocusRef.current || openingDialogRef.current) return;
      const active = document.activeElement;
      const insideOrLost =
        !active ||
        active === document.body ||
        active === document.documentElement ||
        !active.isConnected ||
        (active instanceof Element && active.closest('[data-testid="gpt-inline-offer"]') !== null);
      if (insideOrLost) moveFocusOutOfInlineOffer();
    };
  }, []);

  if (!visible) return null;
  const trigger: InlineOfferViewProps["trigger"] = showExplicit ? "explicit" : "first-result";

  const isMidSteer = latest !== null && s.chats[chatKey]?.steering === latest.id;
  const isHeldUnsent = latest !== null && (latest.held || latest.leaving) && !latest.steerUnknown && !isMidSteer;

  const dismissCurrentExplicit = () => {
    if (!showExplicit || !explicitScope || !latest) return;
    const dismissAt = isMidSteer ? Date.now() / 1000 : latest.ts;
    const steerAnchor = isMidSteer ? computePendingAnchor(items, latest.id, chatLoaded, { asAppended: true, at: dismissAt }) : null;
    dismissExplicitChatgptOffer(explicitScope, isEphemeralMessageId(latest.id), {
      shop: shopKey,
      chat: chatKey,
      text: latest.sent,
      at: dismissAt,
      held: isHeldUnsent,
      afterDurableId: steerAnchor ? steerAnchor.afterDurableId : latest.afterDurableId,
      occurrenceAfter: steerAnchor ? steerAnchor.occurrenceAfter : latest.occurrenceAfter,
      uncertainBefore: steerAnchor ? steerAnchor.uncertainBefore : latest.uncertainBefore,
    });
  };

  const onNo = () => {
    hadFocusRef.current = false;
    openingDialogRef.current = false;
    moveFocusOutOfInlineOffer();
    markChatgptOffered();
    dismissChatgptAutoOffer();
    dismissCurrentExplicit();
  };

  const onYes = () => {
    hadFocusRef.current = false;
    openingDialogRef.current = true;
    markChatgptOffered();
    dismissChatgptAutoOffer();
    dismissCurrentExplicit();
    openChatgpt({ kind: "import" });
  };

  return (
    <div
      ref={rowRef}
      className="row row-gpt-inline"
      onFocus={() => {
        hadFocusRef.current = true;
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hadFocusRef.current = false;
      }}
    >
      <InlineOfferView trigger={trigger} onYes={onYes} onNo={onNo} />
    </div>
  );
}

function RemoveDialog({ ids, title }: { ids: readonly string[]; title: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // one removal at a time, and a dialog closed or replaced while it ran does not act on its result
  const live = useRef(true);
  const working = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const confirm = async () => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const ok = await removeChats(ids);
      if (!live.current) return;
      if (ok) closeChatgpt();
      else setFailed(true);
    } finally {
      working.current = false;
      if (live.current) setBusy(false);
    }
  };
  const name = ids.length === 1 ? title : one(ids.length, "gpt.found1", "gpt.foundN");
  return createPortal(<RemoveView name={name} busy={busy} failed={failed} onCancel={() => !working.current && closeChatgpt()} onConfirm={() => void confirm()} />, document.body);
}

/** Whichever ChatGPT dialog is open, over whatever shows. */
export function Chatgpt() {
  const open = useChatgptOpen();
  if (!open) return null;
  if (open.kind === "offer") return <OfferDialog key={open.seq} />;
  if (open.kind === "import") return <ImportDialog key={open.seq} />;
  if (open.kind === "memory") return <MemoryDialog key={open.seq} />;
  if (open.kind === "remove") return <RemoveDialog key={open.seq} ids={open.ids} title={open.title} />;
  return <ReaderDialog key={open.seq} id={open.id} found={open.found} />;
}

/** Settings › General's rows: import an export, and paste what ChatGPT remembers. */
export function ChatgptRows() {
  return (
    <>
      <div className="st-gh">{t("gpt.group")}</div>
      <div className="st-grp" data-testid="set-chatgpt">
        <Row title={t("gpt.importRow")} hint={t("gpt.importHint")} testId="set-chatgpt-import">
          <button
            type="button"
            className="st-btn"
            onClick={() => {
              markChatgptOffered();
              dismissChatgptAutoOffer();
              openChatgpt({ kind: "import" });
            }}
            data-testid="set-chatgpt-import-open"
          >
            {t("gpt.choose")}
          </button>
        </Row>
        <Row title={t("gpt.memRow")} hint={t("gpt.memHint")} testId="set-chatgpt-memory">
          <button type="button" className="st-btn" onClick={() => openChatgpt({ kind: "memory" })} data-testid="set-chatgpt-memory-open">
            {t("gpt.paste")}
          </button>
        </Row>
      </div>
    </>
  );
}
