// The pane beside a lane (the design canvas's Code board, "What to look at"): four chips, Diff, Preview, Tests and Files, and what the one
// picked shows for the coding session whose chat is beside it. Diff lists each file the session changed, the total of what it did to
// each (item 249; until then the newest change alone), drawn as the timeline draws a file edit's change (chat/activity/Work.tsx) with the
// same masker; it is also a review (item 146, PaneDiff.tsx): unified or side by side, the list or one file at a time, and the lane's
// commits and uncommitted work as sections. A session in the developer's own folder has the Diff too (item 249), read with git as a
// lane's is; it has no lane, so no preview is started and no file is listed there.
// Preview is the lane's project run
// with its own dev server in the lane's own folder (LanePreview.tsx, previewStore.ts): the command first, then Start, its address
// with Open in browser and Stop, its page in a frame that fills the view while it runs, and how it ended; under it the Sample
// rows of the secrets Kit's changed code reads (PreviewSample.tsx).
// Tests shows what the lane keeps of its tests (lane.ts): the last run that finished, as testRun.ts read it, with when it finished
// and the command that ran it, whether a file changed since, and any run still in progress. Under each failing test's name are the
// lines in which the runner said what was wrong (its values as it printed them), and under a fold the end of what the run printed, as
// the board's sample output draws it (item 250). A test can print anything, so both are what the lane kept after the app's one
// masker hid any key in them and each line was cut (`keptOutput`), never the raw output. Whether the fold is open is the person's choice
// and is kept by `LanePane`, as the Diff's folds are: a run that printed nothing has no fold to keep it, and the Tests view itself is not
// drawn while Diff or Preview is up, so the next run that printed something draws the fold as it was left.
// Put up for review and Merge are not here since item 167e: the lane's top bar holds its one button (LaneStep.tsx), as the canvas's Code
// board draws it, and the pane starts with its chips, as the board's does.
// `LanePaneView` takes everything it shows as props and uses no hooks, so a test can draw it; `LanePane` reads the stores.
import { Button, Chip } from "@manut/ui-kit";
import { getDraft, putWordsBack, setDraft } from "../app/drafts";
import { draftGen } from "../app/draftScope";
import { maskSecrets, revealHidden } from "../lib/secrets";
import { useLanePorts } from "../running/ports";
import { SessionRunning } from "../running/SessionRunning";
import { handWords } from "../chat/parts/boxWords";
import { CostLine } from "../chat/parts/Header";
import "./lanepane.css";
import "./codeU8.css";
import { LaneFiles } from "./LaneFiles";
import { runSamples } from "./runSamples";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { keyedProps, keyShown, useKeys } from "../app/keyHints";
import { currentKeys, isMacHere, type Keys } from "../app/keys";
import { getLanePaneMemory, paneView, patchLanePaneMemory, setPaneView, usePane, type PaneView } from "./paneState";
import { usePaneHint } from "./paneHint";
import { hhmm } from "../app/time";
import { t, type Key } from "../i18n";
import type { DiffFile } from "../lib/protocol";
import { getStore, type Chat } from "../state/store";
import { diffsOf, newestFirst, sameDiffs } from "./changes";
import { DIFF_DEFAULTS, setDiffPrefs, setDiffViewed, useDiffPrefs, useViewedDiffs, type DiffPrefs } from "./diffPrefs";
import { changeMark, filesShown } from "./laneFolder";
import { PaneDiffView, useOpenLine, type PaneDiffProps, type PaneScopes } from "./PaneDiff";
import { openFileInEditor, useEditorChoice } from "./editor";
import { getHost } from "../sessions/host";
import type { SessionRec } from "../sessions/agents";
import type { DiffFolds } from "./viewedDiff";
import type { Current, Scope } from "./paneReview";
import { CommitWords, type CommitHost } from "./CommitWords";
import { titlesFor, useTitleModel } from "../lib/titleModel";
import { useLaneFolderRead, useLaneReview } from "./useLaneFolder";
import { laneTests, type LaneTests } from "./lane";
import { laneOf, useLanesVersion } from "./laneStore";
import { LanePreviewView, type LanePreviewProps } from "./LanePreview";
import {
  captureAccessibleFormDrafts,
  restoreAccessibleFormDrafts,
  type PreviewCrashReason,
} from "./previewCrash";
import { PreviewSampleFor, PreviewSampleView } from "./PreviewSample";
import { usePreviewVault, vaultCheck } from "./previewVault";
import { useMovedVersion, withMoved } from "./secretMove";
import { needsOfChat, onSample, usePreviewVersion, type Need } from "./preview";
import { frameHere, framePlan } from "./previewFrame";
import { useDesignPreview } from "./useDesignPreview";
import { isLive, previewSecrets, SHOWN, whyWords } from "./previewRun";
import { openPreview, previewDisplayRun, readPreview, startPreview, stopPreview, usePreviewRecord, type PreviewRecord } from "./previewStore";
import { chatScope } from "../chat/box/scope";
import { withThrough } from "../chat/box/carry";
import { getSessions } from "../sessions/sessions";
import { applyRevision, revisionSnapshotFromDiffFiles } from "./reviewNotes";
import { ReviewNotesBatch } from "./ReviewNotesBatch";
import { syncLanePaneEvidence } from "./draftReviewGate";
import { useSelectedReplyAttribution } from "./replyAttribution";
import { runTrustedLaneScript, scriptsForLane, useScripts, type TerminalScript } from "../terminal/scripts";
import {
  buildRepairPrompt,
  buildRepairRevision,
  extractTestFailures,
  MAX_REPAIR_PROMPT,
  reconcileTestRun,
  recordPendingRerun,
  selectLaneScript,
  setRepairDraft,
  useTestRepairLedger,
  type ResolvedTestFailure,
  type TestRepairLedger,
} from "./testRepair";


const VIEWS: readonly PaneView[] = ["diff", "preview", "tests", "files"];
const MAX_FIX_LINE_CHARS = 240;

const stripFixControls = (text: string): string => text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, "");

/** Mask the full raw multi-line buffer BEFORE slicing (preserving multi-line PEM blocks and .netrc pairs),
 *  strip C0/C1 control chars, reveal hidden/bidi characters, and bound per-line length. */
function sanitizeMaskedLines(raw: string, maxLines: number, fromEnd: boolean): string[] {
  const masked = revealHidden(maskSecrets(stripFixControls(raw)));
  const nonEmpty = masked
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
  const picked = fromEnd ? nonEmpty.slice(-maxLines) : nonEmpty.slice(0, maxLines);
  return picked.map((line) => (line.length > MAX_FIX_LINE_CHARS ? `${line.slice(0, MAX_FIX_LINE_CHARS - 1)}…` : line));
}

function sanitizeFixLine(raw: string): string {
  const clean = revealHidden(maskSecrets(stripFixControls(raw))).replace(/\r?\n+/g, " ").trim();
  return clean.length > MAX_FIX_LINE_CHARS ? `${clean.slice(0, MAX_FIX_LINE_CHARS - 1)}…` : clean;
}

function focusChatComposer(chatKey: string): void {
  if (typeof document === "undefined") return;
  const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(chatKey) : chatKey.replace(/["\\]/g, "\\$&");
  document.querySelector<HTMLElement>(`[data-pane="${escaped}"] [data-testid="composer"]`)?.focus();
}

/** Mask, sanitize, and cap a repair prompt, then place it into `chatKey`'s composer for user review.
 *  Preserves existing unmounted drafts via `putWordsBack` and focuses only this chat's composer when handed off.
 *  Never sends automatically. */
export function applyLaneTryFix(chatKey: string, prompt: string): boolean {
  const cleaned = revealHidden(maskSecrets(stripFixControls(prompt))).trim();
  if (!cleaned) return false;
  const safe = cleaned.length > MAX_REPAIR_PROMPT ? `${cleaned.slice(0, MAX_REPAIR_PROMPT - 1)}…` : cleaned;
  const handed = handWords(chatKey, [safe]);
  if (!handed) {
    putWordsBack(chatKey, [safe], getDraft(chatKey));
  } else {
    focusChatComposer(chatKey);
  }
  return true;
}

/** Build a bounded, secret-masked repair prompt for a preview that failed to start, exited unexpectedly,
 *  or crashed/went blank in its frame. Returns null when healthy or stopped on purpose. Never sends automatically. */
export function buildPreviewFixPrompt(
  record: PreviewRecord,
  frameCrash?: PreviewCrashReason | null,
): string | null {
  const run = previewDisplayRun(record);
  const readFailed = !record.plan && Boolean(record.readWhy) && run.phase === "idle";
  const openFailed = run.phase === "running" && Boolean(run.url) && record.openFailed;
  const frameFailed = run.phase === "running" && Boolean(run.url) && Boolean(frameCrash);
  const failed = run.phase === "ended" || run.phase === "failed" || readFailed || openFailed || frameFailed;
  if (!failed) return null;
  const cmd = sanitizeFixLine(run.label || (record.plan && !("none" in record.plan) ? record.plan.label : ""));
  const lines: string[] = ["Please help fix this preview failure:"];
  if (cmd) lines.push(`- Command: ${cmd}`);
  if (run.phase === "ended") {
    lines.push(run.code === null ? "- Status: Preview stopped unexpectedly." : `- Status: Preview exited with code ${run.code}.`);
  } else if (run.phase === "failed" && run.why) {
    const why = whyWords(run.why);
    lines.push(`- Error: ${sanitizeFixLine(t(why.key, why.vars))}`);
  } else if (readFailed && record.readWhy) {
    const why = whyWords(record.readWhy);
    lines.push(`- Error: ${sanitizeFixLine(t(why.key, why.vars))}`);
  } else if (openFailed) {
    lines.push("- Error: The browser could not open the preview address.");
  } else if (frameFailed) {
    lines.push(
      frameCrash === "blank"
        ? "- Error: The preview page went blank after loading."
        : "- Error: The preview page crashed or failed to load in the frame.",
    );
  }
  const tail = run.lines.length > 0 ? sanitizeMaskedLines(run.lines.join("\n"), SHOWN, true) : [];
  if (tail.length > 0) {
    lines.push("- Last output:");
    for (const line of tail) lines.push(`  ${line}`);
  }
  const masked = revealHidden(maskSecrets(stripFixControls(lines.join("\n"))));
  return masked.length > MAX_REPAIR_PROMPT ? `${masked.slice(0, MAX_REPAIR_PROMPT - 1)}…` : masked;
}

/** Build a bounded, secret-masked repair prompt for a failing test run. Returns null unless the last run failed.
 *  Never sends automatically. */
export function buildTestFixPrompt(tests: LaneTests, laneLabel?: string): string | null {
  const last = tests.last;
  if (!last || last.tone !== "err") return null;
  const cleanLabel = laneLabel ? sanitizeFixLine(laneLabel) : "";
  const heading = cleanLabel
    ? `Please help fix the failing tests in "${cleanLabel}":`
    : "Please help fix the failing tests:";
  const lines: string[] = [heading];
  if (last.command) lines.push(`- Command: ${sanitizeFixLine(last.command)}`);
  lines.push(`- Result: ${sanitizeFixLine(t(last.say.key, last.say.vars))}`);
  if (last.names.length > 0) {
    const safeNames = sanitizeMaskedLines(last.names.join("\n"), 6, false);
    if (safeNames.length > 0) {
      lines.push("- Failing tests:");
      for (const name of safeNames) lines.push(`  - ${name}`);
    }
  }
  const wrongRaw = (last.wrong ?? []).flatMap((w) => w.lines).join("\n");
  const wrongLines = wrongRaw ? sanitizeMaskedLines(wrongRaw, 6, false) : [];
  if (wrongLines.length > 0) {
    lines.push("- Error details:");
    for (const line of wrongLines) lines.push(`  ${line}`);
  } else if (last.output) {
    const tail = sanitizeMaskedLines(last.output, 6, true);
    if (tail.length > 0) {
      lines.push("- Output:");
      for (const line of tail) lines.push(`  ${line}`);
    }
  }
  const masked = revealHidden(maskSecrets(stripFixControls(lines.join("\n"))));
  return masked.length > MAX_REPAIR_PROMPT ? `${masked.slice(0, MAX_REPAIR_PROMPT - 1)}…` : masked;
}

export interface LanePaneProps {
  width?: number | null;
  filePane?: ReactNode;
  keys?: Keys;
  /** The chip that is pressed: Diff until the person picks another. */
  view: PaneView;
  onView: (view: PaneView) => void;
  /** The files the session changed, the total of its changes to each, the file that changed last first (changes.ts). */
  files: DiffFile[];
  /** How many more files the lane's folder changed than are listed (laneFolder.ts); 0 when the files come from the chat's events. */
  moreFiles?: number;
  /** The secrets Kit's changed code reads that a preview would run on a sample (preview.ts). */
  needs: Need[];
  /** The secret whose Add was pressed: the vault's note shows under it. */
  asked: string | null;
  onAdd: (name: string) => void;
  /** The Sample rows with the keychain wired in (item 293, `PreviewSampleFor`), drawn in place of the plain rows from `needs`. */
  samples?: ReactNode;
  /** The lane's preview (LanePreview.tsx): its folder, its run and what Start, Stop and Open do. */
  preview: LanePreviewProps;
  /** What the lane keeps of its tests (lane.ts). */
  tests: LaneTests;
  /** Whether the fold that holds the end of the last run's output is open, and what a press on it did. The choice is the person's and
   *  outlives the fold, which a run that printed nothing does not draw (item 250), so it is not the fold's to keep; shut until chosen. */
  outputOpen?: boolean;
  onOutputOpen?: (open: boolean) => void;
  /** How a time (ms) is written; the time of day by default. */
  time?: (ms: number) => string;
  /** The Diff's scopes (All changes, Not committed, Commits) and the review that fills the last two (item 146): none where only the
   *  chat's events say what changed, which is the whole list alone. */
  scopes?: PaneScopes | null;
  /** The Diff's layout and whether it shows one file at a time, kept on this computer (diffPrefs.ts), and which file that is. */
  prefs?: DiffPrefs;
  onPrefs?: (patch: Partial<DiffPrefs>) => void;
  current?: Current;
  onCurrent?: (current: Current) => void;
  viewed?: PaneDiffProps["viewed"];
  onViewed?: PaneDiffProps["onViewed"];
  folds?: DiffFolds;
  onFolds?: (folds: DiffFolds) => void;
  read?: PaneDiffProps["read"];
  /** What a press on a line of the Diff does (item 249, `useOpenLine`): none while no editor is installed, or where the Diff is the chat's
   *  events, whose paths name no folder. */
  open?: PaneDiffProps["open"];
  openFailed?: PaneDiffProps["openFailed"];
  commitWords?: PaneDiffProps["commitWords"];
  /** What this session started that still runs (running/SessionRunning.tsx, item 270), above whichever view is open: it draws
   *  nothing while the session has no command. */
  running?: ReactNode;
  /** The lane's cost line (item 247b): what its agent reported its turns used since the lane was opened, at the end of the chips' row.
   *  It draws nothing while the agent reported nothing. */
  cost?: ReactNode;
  /** What the link in the line under the chips does: opens Settings › Code, where "Show the code" is (item 251b). Without it the line is
   *  drawn with no link. */
  onSettings?: () => void;
  /** Whether the line under the chips is drawn: until the person closes it (item 358, `code/paneHint.ts`), which is for good on this Mac. */
  hintShown?: boolean;
  /** What the line's close does, given the button that was pressed so focus can leave it first. Without it the line is drawn with no close,
   *  as it has no link without `onSettings`. */
  onHintClose?: (opener: HTMLElement) => void;
  /** Current diff/preview revision identifier used to anchor new notes (UX E04, #1118). */
  revision?: string;
  /** Unsent review batch and stale-anchor resolution tray rendered above the active view when notes exist. */
  reviewBatch?: ReactNode;
  /** Optional saved-command binding, failure source navigation, bounded repair prompt, and rerun verification (UX E03, #1117). */
  testRepair?: TestRepairViewProps;
  /** Populate the chat box with a secret-masked repair prompt for user review. Never sends automatically. */
  onTryFix?: (prompt: string) => void;
  /** Which pane just added a Try fixing prompt to the message box. */
  tryFixReady?: "preview" | "tests" | null;
  /** Monotonic click counter so repeated Try fixing clicks re-announce in the live status region. */
  tryFixSeq?: number;
}

export interface TestRepairViewProps {
  laneLabel: string;
  scripts: readonly TerminalScript[];
  ledger: TestRepairLedger;
  failures: readonly ResolvedTestFailure[];
  rerunBusy: boolean;
  rerunError: string;
  openSourceError: string;
  draftApplied: boolean;
  onSelectScript: (scriptId: string | null) => void;
  onRerun: () => void;
  onOpenSource: (path: string, line: number | null) => void;
  onDraftRepair: (failure: ResolvedTestFailure) => void;
  onEditDraft: (text: string) => void;
  onApplyDraft: () => void;
  onResetDraft: () => void;
}

function PreviewPane({ needs, asked, onAdd, preview, samples, onTryFix, tryFixReady, tryFixSeq }: Pick<LanePaneProps, "needs" | "asked" | "onAdd" | "preview" | "samples" | "onTryFix" | "tryFixReady" | "tryFixSeq">) {
  const fixPrompt = preview.dir && onTryFix ? buildPreviewFixPrompt(preview.record, preview.frameCrash) : null;
  return (
    <>
      <LanePreviewView {...preview} />
      {fixPrompt && onTryFix && (
        <div className="box lp-box" data-testid="lane-preview-fix-bar">
          <div className="lp-acts">
            <Button
              kind="secondary"
              title={t("lane.tryFixTip")}
              onClick={() => onTryFix(fixPrompt)}
              testId="lane-preview-try-fix"
            >
              {t("lane.tryFix")}
            </Button>
          </div>
          <p
            className={tryFixReady === "preview" ? "mut lp-repair-note" : "k-vh"}
            role="status"
            aria-live="polite"
            data-testid={tryFixReady === "preview" ? "lane-preview-try-fix-ready" : undefined}
          >
            {tryFixReady === "preview" ? <span key={tryFixSeq ?? 0}>{t("lane.tryFixReady")}</span> : null}
          </p>
        </div>
      )}
      {/* which secrets Kit's code reads, each on its sample unless the project keeps a real one in this Mac's keychain */}
      {samples ?? <PreviewSampleView needs={needs} asked={asked} onAdd={onAdd} bare />}
    </>
  );
}

function TestRepairControls({ repair, time }: { repair: TestRepairViewProps; time: (ms: number) => string }) {
  const { ledger, scripts, laneLabel, rerunBusy, rerunError, openSourceError, draftApplied } = repair;
  const selectedScript = scripts.find((s) => s.id === ledger.selectedScriptId) ?? null;
  const supersededCount = ledger.records.filter((r) => r.superseded).length;
  const rerunWhy = !selectedScript ? t("lane.rerunWhy.none") : rerunBusy ? t("lane.rerunWhy.busy") : undefined;
  return (
    <div className="box lp-box lp-repair" data-testid="test-repair-bar">
      <div className="lp-repair-head">
        <span className="lp-repair-title">{t("testRepair.section")}</span>
        <span className="mut mono lp-repair-lane" data-testid="test-repair-lane">
          {t("testRepair.lane", { lane: laneLabel })}
        </span>
      </div>
      {scripts.length > 0 ? (
        <>
          <div className="lp-repair-row">
            <select
              className="lp-repair-select"
              aria-label={t("testRepair.select")}
              value={selectedScript?.id ?? ""}
              onChange={(e) => repair.onSelectScript(e.target.value || null)}
              data-testid="test-repair-select"
            >
              <option value="">{t("testRepair.none")}</option>
              {scripts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <Button
              kind="secondary"
              why={rerunWhy}
              onClick={repair.onRerun}
              testId="test-repair-rerun"
            >
              {rerunBusy ? t("testRepair.rerunning") : t("testRepair.rerun")}
            </Button>
          </div>
          {rerunWhy && (
            <p className="mut lp-repair-note" data-testid="test-repair-rerun-why">
              {rerunWhy}
            </p>
          )}
        </>
      ) : (
        <p className="mut lp-repair-note" data-testid="test-repair-no-saved">
          {t("testRepair.noSaved")}
        </p>
      )}
      {selectedScript && (
        <div className="mut mono lp-cmd" data-testid="test-repair-selected-cmd">
          $ {selectedScript.commands.join(" && ")}
        </div>
      )}
      {rerunError && (
        <p className="lp-repair-err" role="alert" data-testid="test-repair-error">
          {t("testRepair.blocked", { why: rerunError })}
        </p>
      )}
      {openSourceError && (
        <p className="lp-repair-err" role="alert" data-testid="test-repair-open-error">
          {t("testRepair.openSourceFailed", { why: openSourceError })}
        </p>
      )}
      {ledger.pendingRerun && (
        <p className="lp-repair-wait" role="status" data-testid="test-repair-waiting">
          {t("testRepair.waiting", { command: ledger.pendingRerun.command })}
        </p>
      )}
      {(ledger.initialFailure || ledger.verdict === "stale" || ledger.verdict === "unconfirmed") && (
        <div className="lp-repair-status" data-testid="test-repair-status">
          <span className="lp-repair-badge" data-verdict={ledger.verdict} data-testid="test-repair-verdict">
            {ledger.verdict === "retry_passed"
              ? t("testRepair.status.retryPassed")
              : ledger.verdict === "stale"
                ? t("testRepair.status.stale")
                : ledger.verdict === "unconfirmed"
                  ? t("testRepair.status.unconfirmed")
                  : t("testRepair.status.initialFailure")}
          </span>
          {ledger.initialFailure && (
            <p className="mut lp-repair-note" data-testid="test-repair-initial">
              {t("testRepair.initialNote", { at: time(ledger.initialFailure.at), summary: ledger.initialFailure.summary })}
            </p>
          )}
          {ledger.verdict === "retry_passed" && ledger.records.length > 0 && (
            <p className="lp-repair-ok" data-testid="test-repair-retry-pass">
              {t("testRepair.retryPassNote", { at: time(ledger.records[ledger.records.length - 1].at) })}
            </p>
          )}
          {supersededCount > 0 && (
            <p className="mut lp-repair-note" data-testid="test-repair-superseded">
              {t("testRepair.supersededCount", { n: supersededCount })}
            </p>
          )}
        </div>
      )}
      {ledger.draftText && (
        <div className="lp-draft-box" data-testid="test-repair-draft-box">
          <div className="lp-repair-title">{t("testRepair.draftTitle")}</div>
          <textarea
            className="lp-draft-input"
            aria-label={t("testRepair.draftLabel")}
            value={ledger.draftText}
            maxLength={MAX_REPAIR_PROMPT}
            rows={5}
            onChange={(e) => repair.onEditDraft(e.target.value)}
            data-testid="test-repair-draft-input"
          />
          <div className="lp-draft-acts">
            <Button kind="secondary" onClick={repair.onApplyDraft} testId="test-repair-draft-apply">
              {t("testRepair.draftApply")}
            </Button>
            <Button kind="quiet" onClick={repair.onResetDraft} testId="test-repair-draft-reset">
              {t("testRepair.draftReset")}
            </Button>
          </div>
          {draftApplied && (
            <p className="mut lp-repair-note" role="status" data-testid="test-repair-draft-applied">
              {t("testRepair.draftApplied")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function TestsPane({ tests, time, outputOpen, onOutputOpen, testRepair, onTryFix, tryFixReady, tryFixSeq }: { tests: LaneTests; time: (ms: number) => string; outputOpen: boolean; onOutputOpen: (open: boolean) => void; testRepair?: TestRepairViewProps; onTryFix?: (prompt: string) => void; tryFixReady?: "preview" | "tests" | null; tryFixSeq?: number }) {
  const { running, last, stale } = tests;
  const fixPrompt = onTryFix ? buildTestFixPrompt(tests, testRepair?.laneLabel) : null;
  if (!last && running.length === 0) {
    return (
      <>
        {testRepair && <TestRepairControls repair={testRepair} time={time} />}
        <p className="mut lp-none" data-testid="lane-tests-none">
          {t("lane.pane.tests.none")}
        </p>
      </>
    );
  }
  return (
    <>
      {testRepair && <TestRepairControls repair={testRepair} time={time} />}
      {running.length > 0 && (
        <div className="box mono lp-box" data-testid="lane-tests-running">
          <div className="lp-state">{t("lane.pane.tests.running")}</div>
          {running.map((command, i) => (
            <div key={i} className="mut lp-cmd">
              $ {command}
            </div>
          ))}
        </div>
      )}
      {last && (
        <div className="box mono lp-box" data-testid="lane-tests-last">
          <div className="mut lp-cmd" data-testid="lane-tests-command">
            $ {last.command}
          </div>
          <div className={`lp-result ${last.tone}`.trim()} data-testid="lane-tests-result" data-tone={last.tone}>
            {t(last.say.key, last.say.vars)}
          </div>
          {last.why && (
            <div className="mut lp-why" data-testid="lane-tests-why">
              {t(last.why)}
            </div>
          )}
          {last.names.length > 0 && (
            <ul className="lnames" data-testid="lane-tests-names">
              {last.names.map((name, i) => {
                // what the runner said was wrong under this test, as it printed it: nothing is worked out from the lines
                const said = last.wrong?.find((w) => w.name === name);
                const resolved = testRepair?.failures[i];
                return (
                  <li key={`${i}:${name}`}>
                    {name}
                    {testRepair && resolved && (
                      <div className="lp-fail-acts" data-testid="test-repair-failure-actions">
                        {resolved.location.status === "ok" ? (
                          <button
                            type="button"
                            className="lk lp-src-link"
                            onClick={() => testRepair.onOpenSource(resolved.location.status === "ok" ? resolved.location.path : "", resolved.location.status === "ok" ? resolved.location.line : null)}
                            data-testid="test-repair-open-source"
                          >
                            {resolved.location.line !== null
                              ? t("testRepair.openSourceLine", { path: resolved.location.path, line: resolved.location.line })
                              : t("testRepair.openSource", { where: resolved.location.path })}
                          </button>
                        ) : (
                          <span className="mut lp-path-fallback" data-fallback={resolved.location.status} data-testid="test-repair-path-fallback">
                            {resolved.location.status === "missing"
                              ? t("testRepair.pathMissing", { path: resolved.location.displayPath })
                              : resolved.location.status === "unsafe"
                                ? t("testRepair.pathUnsafe", { path: resolved.location.displayPath })
                                : t("testRepair.pathUnknown")}
                          </span>
                        )}
                        <button
                          type="button"
                          className="lk lp-draft-act"
                          onClick={() => testRepair.onDraftRepair(resolved)}
                          data-testid="test-repair-draft-trigger"
                        >
                          {t("testRepair.draftFor")}
                        </button>
                      </div>
                    )}
                    {said && (
                      <pre className="mono lp-lines lp-wrong" tabIndex={0} data-testid="lane-tests-wrong">
                        {said.lines.join("\n")}
                      </pre>
                    )}
                  </li>
                );
              })}
              {last.more > 0 && <li className="mut">{t("lane.moreNames", { n: last.more })}</li>}
            </ul>
          )}
          {last.output && (
            <details className="lp-output" data-testid="lane-tests-output" open={outputOpen} onToggle={(e) => onOutputOpen(e.currentTarget.open)}>
              <summary>{t("lane.pane.tests.output")}</summary>
              <pre className="mono lp-lines lp-out" tabIndex={0} data-testid="lane-tests-output-text">
                {last.output}
              </pre>
            </details>
          )}
          <div className="mut" data-testid="lane-tests-at">
            {last.replayed ? t("lane.pane.tests.atReplayed") : t("lane.pane.tests.at", { time: time(last.at) })}
          </div>
          {fixPrompt && onTryFix && (
            <>
              <div className="lp-acts">
                <Button
                  kind="secondary"
                  title={t("lane.tryFixTip")}
                  onClick={() => onTryFix(fixPrompt)}
                  testId="lane-tests-try-fix"
                >
                  {t("lane.tryFix")}
                </Button>
              </div>
              <p
                className={tryFixReady === "tests" ? "mut lp-repair-note" : "k-vh"}
                role="status"
                aria-live="polite"
                data-testid={tryFixReady === "tests" ? "lane-tests-try-fix-ready" : undefined}
              >
                {tryFixReady === "tests" ? <span key={tryFixSeq ?? 0}>{t("lane.tryFixReady")}</span> : null}
              </p>
            </>
          )}
        </div>
      )}
      {last && stale && (
        <p className="mut lp-stale" data-testid="lane-tests-stale">
          {t("lane.pane.tests.stale")}
        </p>
      )}
    </>
  );
}

const NONE: Current = { key: null, was: 0 };
const nothing = () => undefined;

/** The commit-message proposal the Diff draws under "Not committed": none when titles are off or the session has no folder to read. */
export function commitWordsFor(folder: string | null, host: CommitHost, on: boolean): PaneDiffProps["commitWords"] {
  return folder && on ? (files) => <CommitWords key={folder} host={host} worktree={folder} files={files} /> : undefined;
}

export function LanePaneView({ view, onView, width = null, keys = currentKeys(), files, moreFiles, needs, asked, onAdd, samples, preview, tests, outputOpen = false, onOutputOpen = nothing, time = (ms) => hhmm(new Date(ms)), scopes = null, prefs = DIFF_DEFAULTS, onPrefs = nothing, current = NONE, onCurrent = nothing, viewed, onViewed, folds, onFolds, read, filePane, open, openFailed, commitWords, running, cost, onSettings, hintShown = true, onHintClose, revision, reviewBatch, testRepair, onTryFix, tryFixReady = null, tryFixSeq = 0 }: LanePaneProps) {
  return (
    // the diff, the tests and a preview's text can be selected and noted for the chat beside it (item 97, chat/box/SelectionNote.tsx);
    // ⌘F here is not the chat's find (item 150): this pane keeps the key for a find of its own (src/chat/find/host.ts)
    <aside className="lpane" data-testid="lane-pane" data-view={view} data-note-source data-revision={revision} data-own-find data-sized={width !== null ? "" : undefined} style={width === null ? undefined : { "--lane-pane-w": `${width}px` } as CSSProperties} {...((view === "diff" && prefs.layout === "split") || view === "files" ? { "data-wide": "" } : {})}>
      <div className="fgroup" role="group" aria-label={t("lane.pane.title")}>
        {VIEWS.map((v) => (
          // the kit's chip (item 328: the Developer view is drawn by the approved controls); each carries the key that does the same
          <Chip key={v} on={view === v} {...keyedProps(t(`lane.pane.${v}`), v === "files" ? null : keyShown(keys, `pane-${v}`, isMacHere()))} onClick={() => onView(v)} testId={`lane-chip-${v}`}>
            {t(`lane.pane.${v}` satisfies Key)}
          </Chip>
        ))}
        {cost}
      </div>
      {running}
      {/* The canvas's Code board ends on this line (docs/decisions/archive.md:541, left out until there was an owner's view). The pane is
          drawn only in the developer's view, so the line is the developer's, and its link is the way to the owner's. Since item 358 the
          person can close it, and a closed line stays closed on this Mac (`code/paneHint.ts`); the link stays for as long as it shows. */}
      {hintShown && (
        <p className="mut lp-hint" data-testid="lane-pane-hint" data-pane-hint="">
          <span className="lp-hint-t">
            {t("lane.pane.viewHint")}
            {onSettings && (
              <>
                {" "}
                <button type="button" className="lk" onClick={onSettings} data-testid="lane-pane-hint-link">
                  {t("lane.pane.viewLink")}
                </button>
              </>
            )}
          </span>
          {onHintClose && (
            <button type="button" className="lp-hint-x" onClick={(e) => onHintClose(e.currentTarget)} aria-label={t("lane.pane.viewClose")} title={t("lane.pane.viewClose")} data-testid="lane-pane-hint-close">
              ×
            </button>
          )}
        </p>
      )}
      <div className="lp-view" data-testid={`lane-view-${view}`}>
        {view === "diff" && <PaneDiffView whole={{ files, moreFiles: moreFiles ?? 0 }} scopes={scopes} prefs={prefs} onPrefs={onPrefs} current={current} onCurrent={onCurrent} viewed={viewed} onViewed={onViewed} folds={folds} onFolds={onFolds} read={read} open={open} openFailed={openFailed} commitWords={commitWords} />}
        {view === "preview" && <PreviewPane needs={needs} asked={asked} onAdd={onAdd} preview={preview} samples={samples} onTryFix={onTryFix} tryFixReady={tryFixReady} tryFixSeq={tryFixSeq} />}
        {view === "files" && filePane}
        {view === "tests" && <TestsPane tests={tests} time={time} outputOpen={outputOpen} onOutputOpen={onOutputOpen} testRepair={testRepair} onTryFix={onTryFix} tryFixReady={tryFixReady} tryFixSeq={tryFixSeq} />}
      </div>
      {reviewBatch}
    </aside>
  );
}

/** The files the chat's steps changed, the same array while no step's change moved. */
function useChangedFiles(chat: Chat | undefined): DiffFile[] {
  const steps = diffsOf(chat);
  const [held, setHeld] = useState(() => ({ steps, files: newestFirst(steps) }));
  if (sameDiffs(held.steps, steps)) return held.files;
  const next = { steps, files: newestFirst(steps) };
  // kept for the next time, as React's own way to keep what a render worked out from what it was given before
  setHeld(next);
  return next.files;
}

/** The developer's own folder a session with no lane works in, and when the session began (seconds since 1970): the Diff reads it with
 *  git as a lane's folder is read (item 249). */
export interface OwnFolder {
  dir: string;
  since: number;
}

/** Untruncated signature of every file currently in the lane diff, including rename source, special diff note,
 *  line counts, diff hash, and any truncated file count beyond the folder read cap (`moreFiles`). */
export function diffSignatureOf(
  files: readonly Pick<DiffFile, "path" | "diffHash" | "kind" | "added" | "removed" | "from" | "note">[],
  moreFiles = 0,
): string {
  const filePart = files
    .map((f) => `${f.path}:${f.kind}:${f.from ?? ""}:${f.note ?? ""}:${f.added}:${f.removed}:${f.diffHash ?? ""}`)
    .join("|");
  return moreFiles > 0 ? `${filePart}#more:${moreFiles}` : filePart;
}

/** Derive the revision token and fail-closed staleness flag passed to `reconcileTestRun`.
 *  Marks `:pending` while an active folder read has not settled, and forces `stale: true` when an active
 *  folder read fails so disk state cannot be trusted unverified. */
export function repairSignalOf(opts: {
  diffDir: string | null;
  folderFailed: boolean;
  folderSettled: boolean;
  diffSig: string;
  reloads: number;
  testsStale: boolean;
}): { revision: string; stale: boolean } {
  const pending = Boolean(opts.diffDir && !opts.folderSettled);
  const stale = opts.testsStale || Boolean(opts.diffDir && opts.folderFailed);
  return {
    revision: buildRepairRevision({ diffSig: opts.diffSig, reloads: opts.reloads, pending }),
    stale,
  };
}

/** The own folder of the session `rec`: where it works when it has no folder of a lane's, and when it began in seconds (the session
 *  keeps milliseconds). None for a lane, which is read from its own folder, and for a session with no folder at all. */
export const ownFolderOf = (rec: Pick<SessionRec, "cwd" | "startedAt" | "lane">): OwnFolder | null =>
  rec.lane?.dir || !rec.cwd ? null : { dir: rec.cwd, since: Math.floor(rec.startedAt / 1000) };

/** The pane of the lane whose chat has key `chatKey`, which holds `chat`. `laneDir` is the lane's own folder, or null when the
 *  session works in the developer's own folder (`own`), where no preview is started and no file is listed: only the Diff reads that
 *  folder. `worktree` is the lane's worktree, the folder a lane's Diff paths are relative to (`laneDir` may be a folder inside it). */
export function LanePane({ chatKey, chat, laneDir = null, worktree = null, own = null, width = null }: { chatKey: string; chat: Chat | undefined; laneDir?: string | null; worktree?: string | null; own?: OwnFolder | null; width?: number | null }) {
  // the lane and what Kit's changes read move with the session's events
  useLanesVersion();
  usePreviewVersion();
  usePane();
  // the standing line under the chips: the same flag and the same close the lane's own window uses (item 358)
  const hint = usePaneHint();
  const view = paneView(chatKey);
  const keys = useKeys();
  const [asked, setAsked] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const [frameCrash, setFrameCrash] = useState<PreviewCrashReason | null>(null);
  const [draftsPreserved, setDraftsPreserved] = useState(false);
  const savedDraftsRef = useRef<Record<string, string> | null>(null);
  const frameElRef = useRef<HTMLIFrameElement | null>(null);
  // Where the page runs does not change while it is open.
  const here = useMemo(() => frameHere(), []);
  const fromEvents = useChangedFiles(chat);
  // The folder is the truth where the shell can read it; the chat's events are the hint to read again, and the files shown where it cannot.
  const mark = changeMark(chat);
  // A session with no lane works in the developer's folder: it is read by when the session began (item 249), where a lane is read from
  // its own folder and the commit its branch was made at.
  const diffDir = laneDir ?? own?.dir ?? null;
  const since = laneDir ? undefined : own?.since;
  const folderRead = useLaneFolderRead(diffDir, mark, undefined, since);
  const folder = folderRead.got;
  const files = filesShown(folder, fromEvents);
  // The review (item 146): the Diff's scopes exist where the shell can read the folder, and the review itself is read only while the
  // Diff shows a scope that needs it. Initialized from bounded in-memory per-lane pane memory so a Simple <-> Developer round trip
  // restores the selected Diff scope, file, fold state, and Tests output fold seamlessly.
  const [scope, setScopeState] = useState<Scope>(() => getLanePaneMemory(chatKey).scope);
  const [current, setCurrentState] = useState<Current>(() => getLanePaneMemory(chatKey).current);
  const prefs = useDiffPrefs();
  const viewed = useViewedDiffs(chatKey);
  const [folds, setFoldsState] = useState<DiffFolds>(() => getLanePaneMemory(chatKey).folds);
  // whether the Tests view's fold of the run's output is open: kept in pane memory too so it survives a view switch
  const [outputOpen, setOutputOpenState] = useState<boolean>(() => getLanePaneMemory(chatKey).outputOpen);
  const setScope = (next: Scope) => {
    setScopeState(next);
    patchLanePaneMemory(chatKey, { scope: next });
  };
  const setCurrent = (next: Current) => {
    setCurrentState(next);
    patchLanePaneMemory(chatKey, { current: next });
  };
  const setFolds = (next: DiffFolds) => {
    setFoldsState(next);
    patchLanePaneMemory(chatKey, { folds: next });
  };
  const setOutputOpen = (next: boolean) => {
    setOutputOpenState(next);
    patchLanePaneMemory(chatKey, { outputOpen: next });
  };
  const read = useLaneReview(diffDir, mark, view === "diff" && scope !== "all" && folder !== null, undefined, since);
  // A line of the Diff opens its file only where git read it, whose paths are relative to one folder: the repository's top for the
  // developer's own folder (the shell says which), the lane's worktree for a lane. The chat's events name no such folder.
  const editorHost = getHost();
  const editorFolder = folder ? (folder.root ?? (laneDir ? (worktree ?? laneDir) : null)) : null;
  const editorChoice = useEditorChoice(editorHost, editorFolder);
  const openLine = useOpenLine(editorChoice && editorFolder ? { host: editorHost, folder: editorFolder, name: editorChoice.label } : undefined);
  // A commit message is proposed while the person has titles on (item 262): for a lane by its worktree, and for a session in the
  // developer's own folder by that folder (item 262b), which is the key a run is cancelled by.
  const titleSettings = useTitleModel();
  const commitWords = commitWordsFor(laneDir ? worktree : (own?.dir ?? null), editorHost, titlesFor("claude", titleSettings));
  const scopes: PaneScopes | null = folder
    ? {
        scope,
        onScope: (to) => {
          setScope(to);
          setCurrent(NONE);
        },
        review: read.got,
        failed: read.failed,
        busy: read.busy,
        retry: read.retry,
      }
    : null;
  // An open lane is visible even with the side menu folded; it shares the same on-demand feed.
  useLanePorts(true);
  const record = usePreviewRecord(chatKey);
  const displayed = previewDisplayRun(record);
  const framed = laneDir && view === "preview" && displayed.phase === "running" && displayed.url ? framePlan(displayed.url, here) : null;
  const design = useDesignPreview(chatKey, framed && "src" in framed ? framed.src : null, here, `${reloads}:${record.run.since}`);
  const live = isLive(record.run);
  useEffect(() => {
    setFrameCrash(null);
    setDraftsPreserved(false);
    savedDraftsRef.current = null;
  }, [chatKey, record.run.since]);
  useEffect(() => {
    if (displayed.phase !== "running") {
      setFrameCrash(null);
      setDraftsPreserved(false);
      savedDraftsRef.current = null;
    }
  }, [displayed.phase]);
  // The folder is read each time its Preview is looked at, so the command named is chosen from what the folder holds now.
  useEffect(() => {
    if (view === "preview" && laneDir && !live) void readPreview(chatKey, laneDir);
  }, [view, laneDir, chatKey, live]);
  // the moved-out names are part of the needs: the moved code reads them by name
  useMovedVersion();
  const all = laneDir ? withMoved(laneDir, needsOfChat(chatKey)) : needsOfChat(chatKey);
  // the names a preview runs with, from Kit's changes and the folder's `.env.example`: which of them the project keeps in the keychain
  const vault = usePreviewVault(laneDir, previewSecrets(all, record.project?.envExample ?? null).map(([name]) => name));
  // The page starts the preview with every secret on its sample; the shell puts a value the project keeps in this Mac's keychain over
  // its sample as the process starts (item 293, preview_secrets.rs), so the page never holds a real one.
  const sampleNow = vault.ready && !vault.checked ? [] : previewSecrets(all, record.project?.envExample ?? null).map(([name]) => name).filter((name) => !vault.kept.includes(name));
  const preview: LanePreviewProps = {
    dir: laneDir,
    record,
    // a secret the project keeps in the keychain runs with its real value, so it is not named as a sample
    // while the folder's keychain read has not answered, nothing is known to be missing, so no sample is claimed
    samples: runSamples(record, sampleNow),
    onStart: () => {
      setFrameCrash(null);
      if (laneDir) void startPreview(chatKey, laneDir, all, vaultCheck(vault));
    },
    onStop: () => void stopPreview(chatKey),
    onOpen: () => void openPreview(chatKey),
    here,
    reloads,
    onReload: () => {
      const drafts = captureAccessibleFormDrafts(design?.frame.current ?? frameElRef.current);
      if (drafts) {
        savedDraftsRef.current = drafts;
        setDraftsPreserved(true);
      }
      setFrameCrash(null);
      setReloads((n) => n + 1);
    },
    design,
    frameCrash,
    onFrameCrash: setFrameCrash,
    frameRef: frameElRef,
    onFrameLoad: (iframe) => {
      if (savedDraftsRef.current) {
        restoreAccessibleFormDrafts(iframe, savedDraftsRef.current);
        savedDraftsRef.current = null;
        setDraftsPreserved(false);
      }
    },
    draftsPreserved,
  };
  const moreFiles = folder?.moreFiles ?? 0;
  const diffSig = useMemo(() => diffSignatureOf(files, moreFiles), [files, moreFiles]);
  const currentRev = useMemo(
    () => `rev:${mark || "0"}:${reloads}:${diffSig ? diffSig.slice(0, 24) : "clean"}`,
    [diffSig, mark, reloads],
  );
  useEffect(() => {
    if (!files.length) return;
    applyRevision(chatKey, revisionSnapshotFromDiffFiles(currentRev, files));
  }, [chatKey, currentRev, files]);
  const sessionRec = getSessions().byKey(chatKey);
  const targetScope = withThrough(chatKey, chatScope(chatKey, null, sessionRec, null));
  const targetLabel = sessionRec?.lane?.name ?? chatKey;
  const testsSnap = laneTests(laneOf(chatKey));
  const savedScripts = useScripts();
  const projectRoot = sessionRec?.cwd ?? null;
  const sourceRoot = laneDir ?? worktree ?? own?.dir ?? projectRoot;
  const eligibleScripts = useMemo(
    () => scriptsForLane(savedScripts, sourceRoot, projectRoot),
    [savedScripts, sourceRoot, projectRoot],
  );
  const repairLedger = useTestRepairLedger(chatKey);
  const selectedReply = useSelectedReplyAttribution(chatKey);
  useEffect(() => {
    syncLanePaneEvidence(chatKey, {
      files: files.map((f) => ({ path: f.path, kind: f.kind, added: f.added, removed: f.removed })),
      diffSig,
      revision: currentRev,
      attribution: selectedReply?.attribution ?? null,
      repairLedger,
    });
  }, [chatKey, files, diffSig, currentRev, selectedReply?.attribution, repairLedger]);
  const [rerunBusy, setRerunBusy] = useState(false);
  const [rerunError, setRerunError] = useState("");
  const [openSourceError, setOpenSourceError] = useState("");
  const [draftApplied, setDraftApplied] = useState(false);
  const [tryFixState, setTryFixState] = useState<{ pane: "preview" | "tests"; seq: number } | null>(null);
  const repairGenRef = useRef(0);
  useEffect(() => {
    repairGenRef.current += 1;
    setRerunBusy(false);
    setRerunError("");
    setOpenSourceError("");
    setDraftApplied(false);
    setTryFixState(null);
  }, [chatKey]);
  const lastTest = testsSnap.last;
  useEffect(() => {
    setTryFixState((cur) => (cur?.pane === "preview" ? null : cur));
  }, [record.run.since, record.run.phase, record.readWhy, record.openFailed, frameCrash]);
  useEffect(() => {
    setTryFixState((cur) => (cur?.pane === "tests" ? null : cur));
  }, [lastTest?.at, lastTest?.tone]);
  const lastSummary = lastTest ? t(lastTest.say.key, lastTest.say.vars) : "";
  const { failed: folderFailed, settled: folderSettled } = folderRead;
  const repairSignal = useMemo(
    () =>
      repairSignalOf({
        diffDir,
        folderFailed,
        folderSettled,
        diffSig,
        reloads,
        testsStale: testsSnap.stale,
      }),
    [diffDir, folderFailed, folderSettled, diffSig, reloads, testsSnap.stale],
  );
  const repairRevRef = useRef(repairSignal.revision);
  repairRevRef.current = repairSignal.revision;
  useEffect(() => {
    if (!lastTest) return;
    reconcileTestRun(chatKey, {
      last: lastTest,
      stale: repairSignal.stale,
      revision: repairSignal.revision,
      summaryText: lastSummary,
    });
  }, [chatKey, lastTest, repairSignal.stale, repairSignal.revision, lastSummary]);
  const failures = useMemo(
    () => extractTestFailures(lastTest, sourceRoot),
    [lastTest, sourceRoot],
  );
  const testRepairProps: TestRepairViewProps = {
    laneLabel: targetLabel,
    scripts: eligibleScripts,
    ledger: repairLedger,
    failures,
    rerunBusy,
    rerunError,
    openSourceError,
    draftApplied,
    onSelectScript: (id) => {
      setRerunError("");
      selectLaneScript(chatKey, id);
    },
    onRerun: () => {
      const id = repairLedger.selectedScriptId;
      if (!id || rerunBusy) return;
      const gen = ++repairGenRef.current;
      const dGen = draftGen();
      setRerunBusy(true);
      setRerunError("");
      void runTrustedLaneScript(id, sourceRoot, projectRoot).then(
        (res) => {
          if (repairGenRef.current !== gen || draftGen() !== dGen) return;
          setRerunBusy(false);
          if (!res.ok || !res.script || !res.folder) {
            setRerunError(res.message ?? t("scripts.failed"));
            return;
          }
          recordPendingRerun(chatKey, {
            scriptId: res.script.id,
            scriptName: res.script.name,
            command: res.script.commands.join(" && "),
            laneDir: res.folder,
            revision: repairRevRef.current,
            requestedAt: Date.now(),
            afterRunAt: testsSnap.last?.at ?? 0,
          });
        },
        (e: unknown) => {
          if (repairGenRef.current !== gen || draftGen() !== dGen) return;
          setRerunBusy(false);
          setRerunError(e instanceof Error ? e.message : t("scripts.failed"));
        },
      );
    },
    onOpenSource: (path, line) => {
      setOpenSourceError("");
      const folderForOpen = editorFolder ?? sourceRoot;
      if (!folderForOpen) {
        setOpenSourceError(t("testRepair.folderGone"));
        return;
      }
      const gen = repairGenRef.current;
      void openFileInEditor(editorHost, folderForOpen, { path, ...(line !== null ? { row: line } : {}) }).catch((e: unknown) => {
        if (repairGenRef.current !== gen) return;
        setOpenSourceError(e instanceof Error ? e.message : t("editor.fail.missing"));
      });
    },
    onDraftRepair: (failure) => {
      setDraftApplied(false);
      const prompt = buildRepairPrompt({
        laneLabel: targetLabel,
        failure,
        command: testsSnap.last?.command ?? "",
        revision: currentRev,
      });
      setRepairDraft(chatKey, prompt, failure.name);
    },
    onEditDraft: (text) => {
      setDraftApplied(false);
      setRepairDraft(chatKey, text, repairLedger.draftTestName);
    },
    onApplyDraft: () => {
      if (!repairLedger.draftText.trim()) return;
      if (!handWords(chatKey, [repairLedger.draftText])) setDraft(chatKey, repairLedger.draftText);
      setDraftApplied(true);
      if (typeof document !== "undefined") {
        document.querySelector<HTMLElement>('[data-testid="composer"]')?.focus();
      }
    },
    onResetDraft: () => {
      setDraftApplied(false);
      setRepairDraft(chatKey, "", null);
    },
  };
  return (
    <LanePaneView
      view={view}
      onView={(v) => setPaneView(chatKey, v)}
      filePane={view === "files" ? <LaneFiles key={laneDir} dir={laneDir} mark={mark} running={Boolean(chat?.turn)} /> : null}
      width={width}
      keys={keys}
      files={files}
      moreFiles={folder?.moreFiles ?? 0}
      needs={onSample(all)}
      asked={asked}
      onAdd={setAsked}
      samples={laneDir ? <PreviewSampleFor vault={vault} all={all} bare /> : undefined}
      preview={preview}
      tests={testsSnap}
      outputOpen={outputOpen}
      onOutputOpen={setOutputOpen}
      scopes={scopes}
      prefs={prefs}
      onPrefs={setDiffPrefs}
      current={current}
      onCurrent={setCurrent}
      viewed={viewed}
      onViewed={(file, value) => setDiffViewed(chatKey, file, value)}
      folds={folds}
      onFolds={setFolds}
      read={folderRead}
      open={openLine.open}
      openFailed={openLine.failed}
      commitWords={commitWords}
      running={<SessionRunning chatKey={chatKey} />}
      cost={<CostLine spent={chat?.spent} />}
      onSettings={openCodeSettings}
      hintShown={hint.shown}
      onHintClose={hint.close}
      revision={currentRev}
      reviewBatch={<ReviewNotesBatch chatKey={chatKey} targetLabel={targetLabel} targetScope={targetScope} currentRev={currentRev} />}
      testRepair={testRepairProps}
      tryFixReady={tryFixState?.pane ?? null}
      tryFixSeq={tryFixState?.seq ?? 0}
      onTryFix={(prompt) => {
        if (!applyLaneTryFix(chatKey, prompt)) return;
        const pane = view === "preview" ? "preview" : "tests";
        setTryFixState((cur) => ({ pane, seq: (cur?.seq ?? 0) + 1 }));
      }}
    />
  );
}

/** The link under the chips: Settings › Under the hood › Code, which holds "Show the code" (`settings/pages.ts`, id `code`). */
export const openCodeSettings = (): void => getStore().actions.openSettings("code");
