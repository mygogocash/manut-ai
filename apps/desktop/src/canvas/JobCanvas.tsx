// A member's job, or the draft it wrote, in the canvas beside the chat (item 325; docs/design/redesign/flows/team.md "Watch a
// job" and "Stop, do it again, something was wrong, replay"; flows/chat.md "Read and use an answer"). It was the job's own
// page until the redesign, which has no page for a job: the job opens beside whatever the person was reading, and closes
// back to it.
//
// The header carries the job's title, a tag that says where it stands, and its controls: Stop while it works (item 238f), and
// once it has ended Do it again with a note (item 238g), Something was wrong and Replay as a test. Under it, the job's steps,
// as the runtime traces them (steps.ts), what happened, who it went to, what it cost, and the same box as every chat, whose
// words go to the member about this job. A draft canvas leads with the words the member wrote, at reading size.
//
// The canvas shows what the runtime says of the job and nothing else, and it never sends, posts, pays or deletes: a job that
// waits for the owner's yes offers the request that exists, in Needs you, where approval-core settles it once. The three ways
// to answer "not yet" (Something was wrong, Do this whenever, Replay as a test) are jobActions.ts's, each a short exchange
// here that ends in a step the owner takes on purpose. A job the runtime says can be done again offers Do it again with a
// note, sent once and read again when it ends.
import { Fragment, useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent } from "react";
import "../pages/mission.css";
import { Button, Tag } from "@manut/ui-kit";
import { t } from "../i18n";
import { composing, holdImeEnter } from "../lib/ime";
import type { Job, JobNextAct } from "../runtime/mission";
import { isBridgeError } from "../lib/protocol";
import { canStopJobs, helpedShop, isWorkspaceOwner } from "../lib/shops";
import { runtimeKind } from "../runtime";
import { chatTarget, getStore, useStore } from "../state/store";
import type { CanvasRef } from "../state/types";
import { Avatar, IconButton } from "../ui";
import { Composer } from "../chat/parts/Composer";
import type { Bot } from "../lib/protocol";
import { chatScope } from "../chat/box/scope";
import type { Scope } from "../chat/box/carry";
import { sendAsk } from "../pages/home";
import { RoutineDraftPanel } from "../pages/RoutineDraftPanel";
import { formKeys } from "../pages/formKeys";
import { answerGuard, canMakeRoutine, pickWords, rememberStep, replayStep, REPLAY_START, tellStep, WRONG_PICKS, WRONG_START, wrongReduce, type JobPanel, type ReplayUi, type WrongAction, type WrongUi } from "../pages/jobActions";
import { validZoneOrDefault } from "../pages/routines";
import { initialOf, recipientTag, resultWord, satangText, timeline, tokensText, tookText, traceRows, traceText, traceTotal, whenText } from "../pages/job";
import { LOADING, load, type Load } from "../pages/load";
import { Loading } from "../pages/Loading";
import { jobResult, markResultRead } from "../pages/unreadResults";
import { Icon } from "../ui/icons";
import { memberName } from "../lib/lead";
import { reaches, useConnection } from "../app/connection";
import { canvasSteps, canvasTag, dedupeTraceSteps, foldSteps, jobEnded, liveStep, replaySteps, stepSaid, type CanvasStep, type ReplayStep } from "./steps";
import { markDeskDismissed } from "./deskAutoOpen";
import { DeskPage, DeskWorkingNotice } from "./DeskPage";
import { MemberAskList } from "./MemberAskRow";
import { cleanDeskText, dedupeKnownSteps, deskHeadline, deskMemberAsks, deskPageInHand, deskTypedNotice, isDeskCompleted, isDeskWorking, type DeskTypedPhase } from "./deskState";
import { jobOffers, noOfferLine, OFFER_DONE, OFFER_WORD, pressId } from "./next";
import {
  claimStopFlight,
  clearStopStatus,
  currentStopEpoch,
  getStoppedFence,
  isStopEpoch,
  noteStopObserved,
  queueStop,
  recordStoppedFence,
  setStopSettled,
  setStopStatus,
  takeQueuedStopEntry,
  takeStopObserved,
  unqueueStop,
  useStopQueued,
  useStopStatus,
  type StoppedJobFence,
} from "./stopQueue";
import { STOP_MAX_RETRIES, STOP_RETRY_MS } from "./stopSender";
import {
  applyMonotonicJobUpdate,
  evaluateJobRecovery,
  getPlanStarter,
  savePlanDraft,
  startPlanIdempotent,
  useJobSourceTarget,
  usePlanDraft,
  type JobRecoveryView,
  type PlanStartAvailability,
  type RunPlanStart,
  type SourceReturnTarget,
} from "./planState";
import { findJobSourceInChats } from "../pages/tasksProjection";
import { PlanReview } from "./PlanReview";

/** A job still going is read again this often while its canvas is open, so its steps tick as they finish. */
export const REREAD_MS = 5_000;
/** Window for pressing Esc twice on a working job to stop it (item 325b). */
export const ESC_STOP_MS = 2_000;

/** Hooks CanvasPane's Escape listener into JobCanvas so Esc twice stops a working job even when focus is on the pane. */
export interface CanvasEscapeControl {
  onEscape: (e: KeyboardEvent<HTMLElement>) => boolean;
  onOtherKey: () => void;
}

export interface JobViewProps {
  load: Load<Job>;
  /** what the canvas leads with: the job's steps, or the draft it wrote */
  kind: CanvasRef["kind"];
  onKind: (kind: CanvasRef["kind"]) => void;
  /** the member who does the job, as the app names them */
  who: string;
  nowMs: number;
  /** closes the canvas (its ×, and Esc in CanvasPane) */
  onClose: () => void;
  /** the app cannot reach its runtime: the job goes on, and the canvas says it will catch up */
  offline?: boolean;
  /** opens Needs you, where a request the job waits on is answered (approval-core settles it there, once) */
  onNeeds: () => void;
  /** opens the Team page, where Pause everyone is, after a stop that did not go */
  onPauseAll: () => void;
  /** which step is open to show how long it took and what it cost; null: none */
  openStep: number | null;
  onStep: (i: number | null) => void;
  /** a long job's finished steps are shown, not folded into a count */
  allSteps: boolean;
  onAllSteps: () => void;
  /** Under the hood is open */
  hood: boolean;
  onHood: () => void;
  /** the panel open under the job's actions; pressing its button again closes it */
  panel: JobPanel | null;
  onPanel: (which: JobPanel | null) => void;
  /** Something was wrong: what is typed, and where telling the member and the offer to remember stand */
  wrong: WrongUi;
  onWrong: (a: WrongAction) => void;
  /** tells the member the correction, about this job */
  onTell: () => void;
  /** keeps the words the owner chose as something the team knows */
  onRemember: () => void;
  /** Whether the Turn into routine / Do this whenever entry is offered for this job and caller (#1126). Defaults to false (fail closed). */
  canMakeRoutine?: boolean;
  /** Safe draft routine preview & confirmation panel rendered when `panel === "again"` (#1126). */
  routineDraftPanel?: React.ReactNode;
  /** Replay as a test, and opening the test job it made */
  replay: ReplayUi;
  onReplay: () => void;
  onOpenReplay: (job: string) => void;
  /** Step-by-step Replay scrubber position (0-based into executed trace steps), or null when closed (item 325b). */
  scrubber?: number | null;
  onScrubber?: (step: number | null) => void;
  /** Finished trace step index open in the desk's Page-in-hand lookback view, or null when viewing live/now (item 384a). */
  lookbackStep?: number | null;
  onLookbackStep?: (step: number | null) => void;
  /** Truthful status note shown beside the desk's message box while the member works (item 384d). */
  typedNotice?: string | null;
  /** Optional display-name resolver for peer members asked in `ask_member` steps (item 385c). */
  memberNameOf?: (id: string) => string;
  /** Standalone keydown fallback when JobView is rendered outside CanvasHost/CanvasPane. */
  onFrameKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
  /** a question about the job, typed in the chat's box: true once it went (the box then clears), false when it did not (the
   *  box keeps its words), and why the last one did not go */
  onAsk: (text: string) => Promise<boolean>;
  askError?: string | null;
  /** The shop the job belongs to (chat/box/scope.ts): the box refuses context carried from another shop, as every chat's box does. */
  scope?: Scope;
  onCopy: () => void;
  /** how the last Copy trace went */
  copy: "idle" | "done" | "failed";
  /** Copy on a draft, and how it went */
  onCopyDraft: () => void;
  copyDraft: "idle" | "done" | "failed";
  /** Stop, while the job runs, for the owner of its shop: absent for a helper (the team is its owner's), so no Stop is drawn. */
  stop?: StopProps;
  /** Do it again with a note, for a job whose view says `redo`: the note box, and how the last ask went */
  redo?: RedoState;
  onRedo?: (change: "open" | "cancel" | "send") => void;
  onRedoNote?: (note: string) => void;
  /** What the job offers after it failed, stopped part-way or was cancelled (item 237o), and how the last press went. Absent where
   *  the canvas offers none (a helper's view, as for Stop). */
  next?: NextState;
  onNext?: (act: JobNextAct) => void;
  /** opens the new run a Start it again made */
  onOpenRun?: (job: string) => void;
  /** Interrupted-step recovery state, preserved prior evidence, reconciliation lock, and honest control availability (#1156). */
  recovery?: JobRecoveryView;
  /** Safe status re-check invoked from the reconciliation banner without resending any external action (#1156). */
  onCheckStatus?: () => void;
  checkingStatus?: boolean;
  /** Return-to-source conversation affordance retained from plan start (#1156). */
  sourceReturn?: {
    target: SourceReturnTarget;
    deleted: boolean;
    onReturn: (target: SourceReturnTarget) => void;
  };
}

/** How the last press of an offer went: the one on its way, the one the runtime took (and the job to show for it), or why it did
 *  not go. `unknown` is a press whose answer was lost: it may have started, so the canvas says so and does not say it failed. */
export interface NextState {
  busy: JobNextAct | null;
  done: { act: JobNextAct; job: string } | null;
  error: { kind: "refused"; reason: string } | { kind: "unknown" } | null;
}

const NEXT_IDLE: NextState = { busy: null, done: null, error: null };

/** The errors that mean the request may have reached the runtime and its answer was lost, as against a refusal in the runtime's
 *  own words. A lost answer is never said to have changed nothing. */
const LOST_ANSWER: ReadonlySet<string> = new Set(["disconnected", "unknown", "timeout"]);

/** What Stop shows. `note` is how the last stop went and stays after the read shows the job cancelled; `error` is the runtime's
 *  own words when the stop did not go (the job is then still shown as it was read); `queued` means Stop is held while offline
 *  to send on reconnect; `retrying` means a failed stop is trying once more automatically; `escArmed` means one Esc was pressed. */
export interface StopProps {
  onStop: () => void;
  stopping: boolean;
  note: "stopped" | "already" | null;
  error: string | null;
  queued?: boolean;
  onUnqueue?: () => void;
  retrying?: boolean;
  escArmed?: boolean;
}

/** Do it again with a note on the job view: whether the note box is open, its words, and how the last ask went (`going` while the
 *  member works, `done` once the new draft is in, `failed` with the words to say). */
export interface RedoState {
  open: boolean;
  note: string;
  state: "idle" | "going" | "done" | "failed";
  message?: string;
}

export const REDO_IDLE: RedoState = { open: false, note: "", state: "idle" };

/** What the redo state becomes when a request sent for job `sentFor` settles while the page shows `shown`. The state belongs to the job
 *  shown, so an outcome for another job is dropped: applied, it would open that job's form with this job's note and name. */
export function settledRedo(current: RedoState, sentFor: string, shown: string | null, next: RedoState): RedoState {
  return sentFor === shown ? next : current;
}

/** The question as the member reads it: the owner's words, with the job they are about. */
export const jobQuestion = (title: string, question: string): string => t("job.askAbout", { title, question: question.trim() });

function Chevron() {
  return <Icon name="chevron-right" />;
}

/** The mark in front of a step: a tick, the current dot, the wait, a cross, a struck line, a slashed box for a skipped step, or a
 *  hollow circle for a planned step. */
const STEP_ICON: Record<CanvasStep["state"], "check" | "circle-alert" | "circle-x" | "minus" | "square-slash" | null> = {
  done: "check",
  current: null,
  waiting: "circle-alert",
  failed: "circle-x",
  stopped: "minus",
  skipped: "square-slash",
  planned: null,
};

/** Gives the focus to the header's button that opened a form, once the form closes: its field goes with it, which would leave
 *  the focus on the page's body, where a second Esc reaches the app's own Esc (which stops a streaming answer) instead of the
 *  canvas. With the button gone, the canvas itself takes the focus. Called by the close and cancel actions themselves, never by
 *  an effect, which would also run on mount. */
function focusInCanvas(testId: string) {
  const canvas = document.querySelector<HTMLElement>('[data-testid="canvas"]');
  (canvas?.querySelector<HTMLElement>(`[data-testid="${testId}"]`) ?? canvas)?.focus();
}

/** Do it again with a note: the note box with Ask again and Cancel, and how the last ask went. The button that opens it is in
 *  the header. While the member works the box cannot be sent again, since a second ask would start a second run. */
function RedoBox(p: { redo: RedoState; who: string; onRedo?: JobViewProps["onRedo"]; onRedoNote?: JobViewProps["onRedoNote"] }) {
  const going = p.redo.state === "going";
  const cancel = () => {
    p.onRedo?.("cancel");
    focusInCanvas("job-redo");
  };
  return (
    <div className="redo" data-testid="job-redo-box">
      {p.redo.open && (
        <form
          className="ask follow"
          onKeyDown={formKeys(going ? undefined : cancel)}
          onSubmit={(e) => {
            e.preventDefault();
            if (!going) p.onRedo?.("send");
          }}
        >
          <label className="vh" htmlFor="job-redo-note">
            {t("job.redo.note")}
          </label>
          <input
            id="job-redo-note"
            className="askin"
            type="text"
            autoComplete="off"
            autoFocus
            value={p.redo.note}
            placeholder={t("job.redo.note")}
            disabled={going}
            onKeyDown={holdImeEnter}
            onChange={(e) => p.onRedoNote?.(e.target.value)}
            data-testid="job-redo-note"
          />
          <div className="askrow">
            <Button kind="quiet" disabled={going} onClick={cancel} testId="job-redo-cancel">
              {t("job.redo.cancel")}
            </Button>
            <Button kind="primary" type="submit" disabled={going || !p.redo.note.trim()} testId="job-redo-send">
              {t("job.redo.send")}
            </Button>
          </div>
        </form>
      )}
      {going && (
        <p className="hint" role="status" data-testid="job-redo-going">
          {t("job.redo.going", { who: p.who })}
        </p>
      )}
      {p.redo.state === "done" && (
        <p className="hint" role="status" data-testid="job-redo-done">
          {t("job.redo.done", { who: p.who })}
        </p>
      )}
      {p.redo.state === "failed" && p.redo.message && (
        <p className="err" role="alert" data-testid="job-redo-error">
          {p.redo.message}
        </p>
      )}
    </div>
  );
}

/** Something was wrong: first the owner's words for the member, then, once they went, the offer to keep them as something the
 *  team knows. The offer is the owner's to accept, in words they can change first; Not now keeps nothing. */
function WrongPanel({ p, who }: { p: JobViewProps; who: string }) {
  const w = p.wrong;
  const close = () => {
    p.onPanel(null);
    focusInCanvas("job-wrong");
  };
  // Not now and Esc in the offer both leave it: its focused control goes with it, so the focus returns to the canvas, where a next Esc
  // closes the canvas and does not reach the app's own Esc (which stops a streaming answer). Nothing leaves while a request is on
  // its way (CodeRabbit on #527).
  const decline = () => {
    if (w.busy) return;
    p.onWrong({ type: "declined" });
    focusInCanvas("job-wrong");
  };
  return (
    <div className="jobfix brain" data-testid="job-wrong-panel">
      {w.sent === null ? (
        <form
          className="box rform"
          aria-label={t("job.wrong")}
          onKeyDown={formKeys(close)}
          onSubmit={(e) => {
            e.preventDefault();
            if (!w.busy && w.text.trim()) p.onTell();
          }}
        >
          <div className="field">
            <label htmlFor="job-wrong-text">{t("job.wrongLabel")}</label>
            <textarea id="job-wrong-text" className="input" rows={3} value={w.text} autoFocus disabled={w.busy} onChange={(e) => p.onWrong({ type: "text", text: e.target.value })} data-testid="job-wrong-text" />
            <p className="help">{t("job.wrongHint", { who })}</p>
          </div>
          {/* The three quick picks fill the box's words, which stay the owner's to change; typing freely still works (item 237o). */}
          <div className="chips" role="group" aria-label={t("job.pick.label")} data-testid="job-wrong-picks">
            {WRONG_PICKS.map((pick) => (
              <button
                key={pick.id}
                type="button"
                className="chip"
                disabled={w.busy}
                onClick={() => {
                  p.onWrong({ type: "text", text: pickWords(w.text, pick.id) });
                  // The words are the owner's to finish: the box takes the focus, at their end.
                  const box = document.getElementById("job-wrong-text") as HTMLTextAreaElement | null;
                  box?.focus();
                }}
                data-testid={`job-wrong-pick-${pick.id}`}
              >
                {t(pick.label)}
              </button>
            ))}
          </div>
          <div className="chips">
            <Button kind="primary" type="submit" disabled={w.busy || !w.text.trim()} testId="job-wrong-send">
              {t("job.wrongSend", { who })}
            </Button>
            <Button kind="quiet" disabled={w.busy} onClick={close} testId="job-wrong-cancel">
              {t("job.cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <p className="hint" role="status" data-testid="job-wrong-sent">
            {t("job.wrongSent", { who })}
          </p>
          {w.kept === "open" && (
            <form
              className="box rform"
              aria-label={t("job.rememberAsk")}
              onKeyDown={formKeys(decline)}
              onSubmit={(e) => {
                e.preventDefault();
                if (!w.busy && w.keep.trim()) p.onRemember();
              }}
              data-testid="job-remember-offer"
            >
              <div className="field">
                <label htmlFor="job-remember-text">{t("job.rememberAsk")}</label>
                <input id="job-remember-text" className="input" type="text" value={w.keep} disabled={w.busy} onChange={(e) => p.onWrong({ type: "keep", text: e.target.value })} data-testid="job-remember-text" />
                <p className="help">{t("job.rememberHint")}</p>
              </div>
              <div className="chips">
                <Button kind="primary" type="submit" disabled={w.busy || !w.keep.trim()} testId="job-remember">
                  {t("job.remember")}
                </Button>
                <Button kind="quiet" disabled={w.busy} onClick={decline} testId="job-remember-no">
                  {t("job.notNow")}
                </Button>
              </div>
            </form>
          )}
          {w.kept === "remembered" && (
            <p className="hint" role="status" data-testid="job-remembered">
              {t("job.remembered")}
            </p>
          )}
        </>
      )}
      {w.error && (
        <p className="msg err" role="alert" data-testid="job-wrong-error">
          {w.error}
        </p>
      )}
    </div>
  );
}

/** What a job that ended badly offers next (item 237o; next.ts): Try this step again and Skip after a failure, Try this step
 *  again after a part-way stop, Start it again after a cancel, each only where the runtime has a road for it, and otherwise a
 *  line that says there is none yet. While one press is on its way every offer is disabled, so a second press sends nothing. */
function NextOffers({ p, j }: { p: JobViewProps; j: Job }) {
  const n = p.next;
  if (!n) return null;
  const offers = p.recovery?.reconcileRequired ? [] : jobOffers(j);
  const none = noOfferLine(j);
  const blocked = p.recovery?.mode === "member_unavailable";
  if (offers.length === 0 && !none && !n.done && !n.error) return null;
  return (
    <div className="cv-next" role="group" aria-label={t("job.next.label")} data-testid="job-next">
      {offers.map((act) => (
        <Button
          key={act}
          kind={act === "skip" ? "quiet" : "secondary"}
          busy={n.busy === act}
          busyLabel={t("job.next.starting")}
          disabled={blocked || (n.busy !== null && n.busy !== act)}
          onClick={() => {
            if (!blocked && n.busy === null) p.onNext?.(act);
          }}
          testId={`job-next-${act}`}
        >
          {t(OFFER_WORD[act])}
        </Button>
      ))}
      {none && offers.length === 0 && (
        <p className="hint" data-testid="job-next-none">
          {t(none)}
        </p>
      )}
      <p className="hint" role="status" tabIndex={-1} data-testid="job-next-status">
        {n.done && t(OFFER_DONE[n.done.act])}
        {n.done?.act === "restart" && n.done.job !== j.id && p.onOpenRun && (
          <>
            {" "}
            <button type="button" className="lk" onClick={() => p.onOpenRun?.(n.done!.job)} data-testid="job-next-open">
              {t("job.next.openRun")}
            </button>
          </>
        )}
      </p>
      {n.error && (
        <p className="err" role="alert" data-testid="job-next-error">
          {n.error.kind === "refused" ? t("job.next.refused", { reason: n.error.reason }) : t("job.next.unknown")}
        </p>
      )}
    </div>
  );
}

/** Preserved prior step evidence, uncertain external-effect reconciliation, and honest unavailable-control notices (#1156). */
function RecoveryPanel({ p, j }: { p: JobViewProps; j: Job }) {
  const r = p.recovery;
  if (!r || r.mode === "none") return null;
  const who = p.who || j.bot;
  const showEvidence =
    r.preservedSteps.length > 0 &&
    (j.stage === "failed" || j.stage === "partly" || j.stage === "unconfirmed" || j.stage === "cancelled");
  const showUnavailable = r.mode === "member_unavailable" && r.unavailableReasonKey !== null;
  const showPaused = r.mode === "paused";
  if (!r.reconcileRequired && !showEvidence && !showUnavailable && !showPaused) return null;

  return (
    <section className="cv-recovery" aria-label={t("job.next.label")} data-testid="job-recovery">
      {r.reconcileRequired && (
        <div className="cv-banner" role="status" data-testid="job-reconcile-banner">
          <span>
            <strong>{t("job.recovery.reconcileTitle")}:</strong> {t("job.recovery.reconcileBody")}
          </span>
          {p.onCheckStatus && (
            <Button
              kind="secondary"
              busy={Boolean(p.checkingStatus)}
              busyLabel={t("job.recovery.checking")}
              onClick={p.onCheckStatus}
              testId="job-reconcile-check"
            >
              {t("job.recovery.checkStatus")}
            </Button>
          )}
        </div>
      )}
      {showPaused && (
        <div className="cv-banner" role="status" data-testid="job-control-unavailable">
          <span>{t("job.recovery.pausedControl")}</span>
          <Button kind="secondary" onClick={p.onPauseAll} testId="job-open-team">
            {t("job.recovery.openTeam")}
          </Button>
        </div>
      )}
      {showUnavailable && r.unavailableReasonKey && (
        <p className="cv-banner" role="status" data-testid="job-control-unavailable">
          {t(r.unavailableReasonKey, { who })}
        </p>
      )}
      {showEvidence && (
        <div className="cv-evidence" data-testid="job-preserved-evidence">
          <span className="cv-evidence-title">{t("job.recovery.evidenceTitle")}</span>
          <p className="hint">
            {r.preservedSteps.length === 1
              ? t("job.recovery.evidenceOne")
              : t("job.recovery.evidenceMany", { n: r.preservedSteps.length })}
          </p>
          <ul className="cv-evidence-list">
            {r.preservedSteps.map((step) => (
              <li key={step.index} data-testid="job-preserved-step">
                {step.saw ? `${step.words} (${step.saw})` : step.words}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** The request a job waits on is answered where every request is, in Needs you: the canvas only points there. */
function NeedsLink({ onNeeds }: { onNeeds: () => void }) {
  return (
    <div className="cv-needs" data-testid="canvas-needs">
      <p className="hint">{t("canvas.needsHint")}</p>
      <Button kind="primary" onClick={onNeeds} testId="canvas-open-needs">
        {t("canvas.openNeeds")}
      </Button>
    </div>
  );
}

/** Step-by-step Replay scrubber for an ended job (item 325b): a native range slider with step names as its aria-valuetext,
 *  arrow-key and button stepping, and a read-only preview of what each step did or saw. Never changes the job. */
function ReplayScrubber({
  steps,
  index,
  onChange,
  onClose,
}: {
  steps: readonly ReplayStep[];
  index: number;
  onChange: (next: number) => void;
  onClose: () => void;
}) {
  const sliderRef = useRef<HTMLInputElement>(null);
  // Move focus to the slider when Replay opens so arrow keys scrub immediately and Esc closes Replay first.
  useEffect(() => {
    sliderRef.current?.focus({ preventScroll: true });
  }, []);
  const at = Math.min(Math.max(index, 0), steps.length - 1);
  const step = steps[at];
  const close = () => {
    onClose();
    focusInCanvas("canvas-replay");
  };
  const meta = [step.tool, step.time && t("canvas.stepTook", { time: step.time }), step.cost && t("canvas.stepCost", { cost: step.cost }), step.tokens]
    .filter(Boolean)
    .join(" · ");
  return (
    <section
      className="cv-scrub"
      aria-label={t("canvas.replay")}
      data-testid="canvas-scrubber"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || composing(e)) return;
        e.preventDefault();
        close();
      }}
    >
      <div className="cv-scrub-head">
        <span className="cv-scrub-title">{t("canvas.replay")}</span>
        <span className="mut" data-testid="canvas-scrubber-count">
          {t("canvas.replayStep", { n: at + 1, total: steps.length })}
        </span>
        <IconButton label={t("canvas.replayClose")} className="cv-scrub-close" onClick={close} data-testid="canvas-scrubber-close">
          <Icon name="x" size={14} />
        </IconButton>
      </div>
      <p className="hint" data-testid="canvas-scrubber-note">
        {t("canvas.replayNote")}
      </p>
      <div className="cv-scrub-bar">
        <Button
          kind="quiet"
          disabled={at <= 0}
          onClick={() => {
            const next = at - 1;
            // Move focus to the slider before disabling Previous on step 0 so focus never falls to document.body.
            if (next <= 0) sliderRef.current?.focus({ preventScroll: true });
            onChange(next);
          }}
          aria-label={t("canvas.replayPrev")}
          testId="canvas-scrubber-prev"
        >
          <Icon name="chevron-left" size={14} />
        </Button>
        <input
          ref={sliderRef}
          type="range"
          className="cv-scrub-range"
          min={0}
          max={steps.length - 1}
          step={1}
          value={at}
          aria-label={t("canvas.replayScrub")}
          aria-valuemin={1}
          aria-valuemax={steps.length}
          aria-valuenow={at + 1}
          aria-valuetext={t("canvas.replayAt", { n: at + 1, total: steps.length, words: step.words })}
          onChange={(e) => onChange(Number(e.target.value))}
          data-testid="canvas-scrubber-slider"
        />
        <Button
          kind="quiet"
          disabled={at >= steps.length - 1}
          onClick={() => {
            const next = at + 1;
            // Move focus to the slider before disabling Next on the final step so focus never falls to document.body.
            if (next >= steps.length - 1) sliderRef.current?.focus({ preventScroll: true });
            onChange(next);
          }}
          aria-label={t("canvas.replayNext")}
          testId="canvas-scrubber-next"
        >
          <Icon name="chevron-right" size={14} />
        </Button>
      </div>
      <div className="cv-scrub-detail" data-testid="canvas-scrubber-detail">
        <p className="cv-scrub-words" aria-live="polite" data-testid="canvas-scrubber-words">
          {stepSaid(step)}
        </p>
        {meta && (
          <p className="hint cv-scrub-meta" data-testid="canvas-scrubber-meta">
            {meta}
          </p>
        )}
        {step.saw && (
          <p className="cv-scrub-saw" data-testid="canvas-scrubber-saw">
            {step.saw}
          </p>
        )}
      </div>
    </section>
  );
}

/** The job's steps, an ordered list: each reads its state first, a finished long job's steps fold into a count, and a step opens
 *  in place to say how long it took and what it cost. Upcoming planned steps render hollow and are not expandable. */
function Steps({
  p,
  j,
  scrubIndex,
  onScrubStep,
}: {
  p: JobViewProps;
  j: Job;
  scrubIndex: number | null;
  onScrubStep?: (index: number) => void;
}) {
  const dedupedTraceLen = dedupeTraceSteps(j.trace).length;
  const deduped = dedupeKnownSteps(canvasSteps(j));
  const steps = deduped.map((entry) => entry.step);
  const live = liveStep(steps);
  const scrubbing = scrubIndex !== null;
  // Unfold every step while scrubbing so the person sees the full step sequence as they drag the slider.
  const { folded, rest } = foldSteps(steps, p.allSteps || scrubbing);
  const going = !jobEnded(j.stage);
  return (
    <section className="cv-stepsbox" aria-label={t("canvas.steps")}>
      {/* New steps are announced politely: the step under way, or the one that waits, failed or was cut short. */}
      <p className="vh" aria-live="polite" data-testid="canvas-live">
        {live ? stepSaid(live) : ""}
      </p>
      {steps.length === 0 && going ? (
        <p className="hint cv-starting" data-testid="canvas-starting">
          {t("canvas.starting")}
        </p>
      ) : (
        <ol className="cv-steps" data-testid="canvas-steps">
          {folded > 0 && (
            <li className="cv-fold">
              <span>{t("canvas.folded", { n: folded })}</span>{" "}
              <button type="button" className="lk" onClick={p.onAllSteps} data-testid="canvas-show-all">
                {t("canvas.showAll")}
              </button>
            </li>
          )}
          {rest.map((s, k) => {
            const entry = deduped[k + folded];
            const i = entry ? entry.rawIndex : k + folded;
            const open = p.openStep === i;
            const icon = STEP_ICON[s.state];
            const isTraceStep = i < dedupedTraceLen;
            const scrubMark = scrubbing && isTraceStep ? (i === scrubIndex ? "current" : i < scrubIndex ? "past" : "after") : undefined;
            const lookingBack = !scrubbing && isTraceStep && p.lookbackStep === i;
            return (
              <li
                key={i}
                className="cv-step"
                data-state={s.state}
                data-scrub={scrubMark}
                data-lookback={lookingBack ? "true" : undefined}
                aria-current={scrubMark === "current" || lookingBack ? "step" : undefined}
                data-testid="canvas-step"
              >
                {s.state === "planned" ? (
                  <div className="cv-steph cv-step-planned">
                    <span className="cv-mark" aria-hidden="true" />
                    <span className="vh">{stepSaid(s)}</span>
                    <span className="cv-words" aria-hidden="true">
                      {s.words}
                    </span>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="cv-steph"
                    aria-expanded={open}
                    onClick={() => {
                      if (scrubbing && isTraceStep && onScrubStep) onScrubStep(i);
                      else {
                        const nextOpen = open ? null : i;
                        p.onStep(nextOpen);
                        // Rule 5 (item 384a): clicking a finished step opens its page in hand; clicking a live/waiting step clears lookback.
                        const lookbackable = s.state === "done" || s.state === "failed" || s.state === "stopped" || s.state === "skipped";
                        if (isTraceStep && lookbackable) p.onLookbackStep?.(nextOpen);
                        else p.onLookbackStep?.(null);
                      }
                    }}
                  >
                    <span className={`cv-mark${s.state === "current" ? " mo-loading" : ""}`} aria-hidden="true">
                      {icon && <Icon name={icon} size={14} />}
                    </span>
                    <span className="vh">{stepSaid(s)}</span>
                    <span className="cv-words" aria-hidden="true">
                      {s.words}
                    </span>
                  </button>
                )}
                {s.slow && (
                  <p className="hint cv-slow" data-testid="canvas-slow">
                    {t("canvas.slow")}
                  </p>
                )}
                {open && (s.time || s.cost) && (
                  <p className="hint cv-more" data-testid="canvas-step-more">
                    {[s.time && t("canvas.stepTook", { time: s.time }), s.cost && t("canvas.stepCost", { cost: s.cost })].filter(Boolean).join(" · ")}
                  </p>
                )}
                {/* the way to the request sits once, on the explicit approval wait row at dedupedTraceLen even when plannedSteps follow it */}
                {s.state === "waiting" && i === dedupedTraceLen && <NeedsLink onNeeds={p.onNeeds} />}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** The draft a job wrote, at reading size, with Copy, and what the canvas will never do with it. */
function Draft({ p, j }: { p: JobViewProps; j: Job }) {
  const who = p.who || j.bot;
  const revLabel = p.recovery?.resultVersion.revLabel ?? (j.rev !== undefined ? String(j.rev) : null);
  return (
    <section className="cv-draftbox" aria-label={t("canvas.draftOf", { who })} data-testid="canvas-draftbox">
      <div className="cv-drafth">
        <span className="mut">{t("canvas.draftOf", { who })}</span>
        {revLabel && (
          <span className="cv-version" data-testid="canvas-draft-version" data-exact-version={p.recovery?.resultVersion.exactKey}>
            {t("job.recovery.versionPinned", { rev: revLabel })}
          </span>
        )}
        {j.draft && (
          <Button kind="quiet" onClick={p.onCopyDraft} testId="canvas-copy-draft">
            {p.copyDraft === "done" ? t("canvas.copied") : t("canvas.copyDraft")}
          </Button>
        )}
      </div>
      {j.draft ? (
        <div className="prose cv-draft" data-testid="canvas-draft">
          {j.draft.split(/\n{2,}/).map((para, i) => (
            <p key={i}>{para}</p>
          ))}
        </div>
      ) : (
        <p className="hint" data-testid="canvas-no-draft">
          {t("canvas.noDraft")}
        </p>
      )}
      {p.copyDraft === "done" && (
        <p className="vh" role="status">
          {t("canvas.copied")}
        </p>
      )}
      {p.copyDraft === "failed" && (
        <p className="err" role="alert" data-testid="canvas-copy-failed">
          {t("canvas.copyFailed")}
        </p>
      )}
      <p className="hint" data-testid="canvas-draft-note">
        {t("canvas.draftNote", { who })}
      </p>
      {j.stage === "proposed" && <NeedsLink onNeeds={p.onNeeds} />}
    </section>
  );
}

export function JobView(p: JobViewProps) {
  const job = p.load.kind === "ready" ? p.load.value : null;
  const tag = job ? canvasTag(job.stage) : null;
  const ended = job ? jobEnded(job.stage) : false;
  const working = job?.stage === "working";
  const replayRows = job ? replaySteps(job) : [];
  const canScrub = ended && Boolean(p.onScrubber) && replayRows.length > 0;
  // ReplayScrubber only renders on the steps view, so draft view treats scrubIndex as closed so aria-expanded and Replay clicks stay accurate.
  const scrubIndex = canScrub && p.kind === "job" && p.scrubber != null ? Math.min(Math.max(p.scrubber, 0), replayRows.length - 1) : null;
  const toggle = (which: JobPanel) => p.onPanel(p.panel === which ? null : which);

  const acts = job && (
    <>
      {p.stop && working && (
        <Button
          kind="secondary"
          onClick={p.stop.onStop}
          busy={p.stop.stopping}
          busyLabel={t("job.stopping")}
          disabled={p.stop.queued}
          testId="job-stop"
        >
          {p.stop.queued ? t("canvas.stopWaiting") : t("job.stop")}
        </Button>
      )}
      {ended && job.redo && p.redo && (
        <Button kind="secondary" aria-expanded={p.redo.open} onClick={() => p.onRedo?.(p.redo?.open ? "cancel" : "open")} disabled={p.redo.state === "going"} testId="job-redo">
          {t("job.redo")}
        </Button>
      )}
      <Button kind={ended ? "secondary" : "quiet"} aria-expanded={p.panel === "wrong"} onClick={() => toggle("wrong")} testId="job-wrong">
        {t("job.wrong")}
      </Button>
      {ended && (
        <Button
          kind="quiet"
          busy={!canScrub && p.replay.busy}
          aria-expanded={canScrub ? scrubIndex !== null : undefined}
          title={canScrub ? t("canvas.replayNote") : t("job.replayHint")}
          onClick={() => {
            if (canScrub) {
              if (scrubIndex !== null) {
                p.onScrubber?.(null);
                focusInCanvas("canvas-replay");
              } else {
                if (p.kind !== "job") p.onKind("job");
                p.onScrubber?.(0);
              }
            } else {
              p.onReplay();
            }
          }}
          testId="canvas-replay"
        >
          {canScrub ? t("canvas.replay") : t("job.replay")}
        </Button>
      )}
    </>
  );

  const head = (
    <header className="cv-head">
      {job && (
        <span className="cv-head-face" data-testid="canvas-face">
          <Avatar bot={job.bot} size={36} state={working ? "work" : job.stage === "proposed" ? "ask" : undefined} />
        </span>
      )}
      <div className="cv-titles">
        <h2 className="cv-title" data-testid="canvas-title">
          {job?.title ?? t("job.title")}
        </h2>
        <div className="cv-meta">
          {tag && (
            <Tag tone={tag.tone} testId="canvas-tag" extra={{ "data-stage": job?.stage }}>
              {t(tag.word)}
            </Tag>
          )}
          {job && p.who && <span className="mut">{p.who}</span>}
          {job && Number.isFinite(job.at) && job.at > 0 && (
            <span className="cv-updated" data-testid="canvas-last-update">
              {t("job.lastUpdate", { when: whenText(job.at, p.nowMs) })}
            </span>
          )}
          {job && job.rev !== undefined && (
            <span className="cv-version" data-testid="job-result-version" data-exact-version={p.recovery?.resultVersion.exactKey}>
              {t("job.version", { rev: String(job.rev) })}
            </span>
          )}
          {p.sourceReturn && !p.sourceReturn.deleted && (
            <button
              type="button"
              className="lk cv-source-back"
              onClick={() => p.sourceReturn?.onReturn(p.sourceReturn.target)}
              data-testid="canvas-source-return"
            >
              {t("job.backToChat")}
            </button>
          )}
        </div>
      </div>
      <div className="cv-acts">{acts}</div>
      <IconButton label={t("canvas.close")} className="cv-close" onClick={p.onClose} data-testid="canvas-close">
        <Icon name="x" />
      </IconButton>
    </header>
  );
  // The polite region stays mounted, empty, before any failure, and the error is put inside it when it comes: a live region that arrives already holding its text is not announced by some screen readers, and the person would not learn the job is still running.
  const stopErrorStatus = (
    <div role="status" data-testid="job-stop-status">
      {p.stop?.error && !p.stop?.retrying && (
        <div className="cv-banner err" data-testid="job-stop-error">
          <span>{t("canvas.stopFailed", { error: p.stop.error })}</span>
          <Button kind="secondary" onClick={p.onPauseAll} testId="canvas-pause-all">
            {t("canvas.pauseAll")}
          </Button>
        </div>
      )}
    </div>
  );
  const frame = (body: React.ReactNode) => (
    <div className="mpage jobv cv" data-kind={p.kind} data-scrubbing={scrubIndex !== null ? "true" : undefined} data-testid="page-job" onKeyDown={p.onFrameKeyDown}>
      {head}
      {body}
    </div>
  );

  if (p.load.kind === "loading")
    return frame(
      <div className="cv-body">
        <Loading label={t("job.loading")} testId="job-loading" strip={false} />
      </div>,
    );
  if (p.load.kind === "unavailable")
    return frame(
      <div className="cv-body">
        <div className="jobv-off" role="alert" data-testid="job-unavailable">
          <h2>{t("job.unavailable")}</h2>
          <p>{p.load.message}</p>
        </div>
        {/* A Stop sent with no job loaded can fail and the read after it fail too; the person still needs to see that Stop did not go through, and Pause everyone. It is a polite status, not a second alert beside the unavailable message, so the two are not announced over each other. */}
        {stopErrorStatus}
      </div>,
    );

  const j = p.load.value;
  // The key the box keeps its unsent words under (drafts.ts): this job's, so a half-typed question about one job is not offered on another.
  const askBot: Bot = { name: `job:${j.id}`, display_name: p.who, is_default: false, model: "", provider: "", description: "", status: "online", running: false };
  const { day, chips } = timeline(j.steps, p.nowMs);
  const rows = traceRows(j.trace);
  const total = traceTotal(j.trace);
  const going = j.recipients.some((r) => r.status === "waiting");
  const rawSteps = canvasSteps(j);
  const dedupedSteps = dedupeKnownSteps(rawSteps);
  const memberAsks = deskMemberAsks(j);
  const activeLookback = scrubIndex !== null ? scrubIndex : (p.lookbackStep ?? null);
  const resolveMemberName = p.memberNameOf ?? ((memberId: string) => (memberId === j.bot ? p.who || memberId : memberId));
  const lookbackPos = activeLookback !== null ? dedupedSteps.findIndex((entry) => entry.rawIndex === activeLookback) : -1;
  const pageView = deskPageInHand(j, p.who, activeLookback, lookbackPos >= 0 ? lookbackPos + 1 : undefined);
  const headlineView = deskHeadline(j, dedupedSteps, p.who, pageView);
  const selectStep = (stepIndex: number) => {
    const state = rawSteps[stepIndex]?.state;
    const lookbackable =
      state === "done" || state === "failed" || state === "stopped" || state === "skipped";
    if (scrubIndex !== null) p.onScrubber?.(null);
    if (!lookbackable || (pageView.liveStepIndex !== null && stepIndex === pageView.liveStepIndex)) {
      p.onLookbackStep?.(null);
      p.onStep(null);
      return;
    }
    p.onLookbackStep?.(stepIndex);
    p.onStep(stepIndex);
  };
  const backToNow = () => {
    if (scrubIndex !== null) p.onScrubber?.(null);
    p.onLookbackStep?.(null);
    p.onStep(null);
  };
  const goalText = cleanDeskText(j.goal);
  const summaryText = cleanDeskText(j.summary);
  const showGoalBubble = Boolean(goalText) && pageView.content !== goalText;
  const showSummaryProse = Boolean(summaryText) && !headlineView.usesSummary && pageView.content !== summaryText && headlineView.text !== summaryText;

  return frame(
    <>
      <div className="cv-body" data-arrive="job" data-arrive-rows=".to .rowl, .trace .tr:not(.total)" data-testid="job-body">
        {p.offline && (
          <p className="cv-banner" role="status" data-testid="canvas-offline">
            {t("canvas.offline", { who: p.who || j.bot })}
          </p>
        )}
        {working && p.stop?.escArmed && (
          <p className="cv-banner" role="status" data-testid="canvas-esc-stop">
            {t("canvas.escAgain")}
          </p>
        )}
        {working && p.stop?.queued && (
          <div className="cv-banner" role="status" data-testid="job-stop-queued">
            <span>{t("canvas.stopQueued")}</span>
            {p.stop.onUnqueue && (
              <button
                type="button"
                className="lk"
                onClick={() => p.stop?.onUnqueue?.()}
                data-testid="canvas-stop-unqueue"
              >
                {t("job.cancel")}
              </button>
            )}
          </div>
        )}
        {working && p.stop?.retrying && (
          <p className="cv-banner" role="status" data-testid="job-stop-retrying">
            {t("canvas.stopRetrying")}
          </p>
        )}
        {p.stop?.note && (
          <p className="hint" role="status" data-testid="job-stop-note">
            {t(p.stop.note === "stopped" ? "job.stopped" : "job.stopAlready")}
          </p>
        )}
        {stopErrorStatus}
        {j.redo && p.redo && <RedoBox redo={p.redo} who={p.who || j.bot} onRedo={p.onRedo} onRedoNote={p.onRedoNote} />}
        {p.panel === "wrong" && <WrongPanel p={p} who={p.who} />}
        {p.replay.made && (
          <p className="hint" role="status" data-testid="job-replay-done">
            {t("job.replayDone")}{" "}
            <button type="button" className="lk" onClick={() => p.onOpenReplay(p.replay.made!.id)} data-testid="job-replay-open">
              {t("job.replayOpen")}
            </button>
          </p>
        )}
        {p.replay.error && (
          <p className="err" role="alert" data-testid="job-replay-error">
            {p.replay.error}
          </p>
        )}

        {p.kind === "draft" ? (
          <>
            <Draft p={p} j={j} />
            <button type="button" className="lk cv-switch" onClick={() => p.onKind("job")} data-testid="canvas-see-steps">
              {t("canvas.seeSteps")}
            </button>
          </>
        ) : (
          <>
            <DeskPage
              job={j}
              page={pageView}
              headline={headlineView}
              onSelectStep={selectStep}
              onBackToNow={backToNow}
            />
            <MemberAskList
              key={j.id}
              asks={memberAsks}
              nameOf={resolveMemberName}
              onOpenStep={selectStep}
              onCloseStep={backToNow}
            />
            {showGoalBubble && (
              <div className="you" data-testid="job-goal">
                {goalText}
              </div>
            )}
            <div className="steps" data-testid="job-timeline">
              {day && <span className="mut">{day}</span>}
              {chips.map((c, i) => (
                <Fragment key={i}>
                  {i > 0 && <Chevron />}
                  <span className={c.cls}>{c.text}</span>
                </Fragment>
              ))}
            </div>
            {scrubIndex !== null && p.onScrubber && (
              <ReplayScrubber steps={replayRows} index={scrubIndex} onChange={p.onScrubber} onClose={() => p.onScrubber?.(null)} />
            )}
            <Steps p={p} j={j} scrubIndex={scrubIndex} onScrubStep={p.onScrubber} />
            <RecoveryPanel p={p} j={j} />
            <NextOffers p={p} j={j} />
            {showSummaryProse && (
              <div className="prose" data-testid="job-summary">
                <p>{summaryText}</p>
              </div>
            )}
            {j.draft && (
              <button type="button" className="lk cv-switch" onClick={() => p.onKind("draft")} data-testid="canvas-see-draft">
                {t("canvas.seeDraft")}
              </button>
            )}
            {j.recipients.length > 0 && (
              <div className="to" data-testid="job-recipients">
                <div className="band">
                  <span>{going ? t("job.goingTo") : t("job.sentTo")}</span>
                  <span>{j.recipients.length === 1 ? t("job.customer1") : t("job.customers", { n: j.recipients.length })}</span>
                </div>
                {j.recipients.map((r, i) => {
                  const tag = recipientTag(r.status);
                  return (
                    <div key={i} className="rowl">
                      <span className={`av c${i % 4}`} aria-hidden="true">
                        {initialOf(r.name)}
                      </span>
                      <span className="grow">{r.name}</span>
                      <span className={tag.cls}>{t(tag.word)}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        <div className="acrow">
          <span>
            <span className="mut">{t("job.cost")}</span> <span className="v" data-testid="job-cost">{satangText(j.costSatang)}</span>
          </span>
          {j.tookSeconds !== null && (
            <span>
              <span className="mut">{t("job.took")}</span> <span className="v" data-testid="job-took">{tookText(j.tookSeconds)}</span>
            </span>
          )}
          {/* a draft is read, not worked on: its view leaves out the routine to keep and the developers' depth, a press away under See the steps */}
          {p.kind === "job" && p.canMakeRoutine === true && (
            <button type="button" className="chip first" aria-expanded={p.panel === "again"} onClick={() => toggle("again")} data-testid="job-again">
              {j.again ? t("job.again", { when: j.again }) : t("job.againMake")}
            </button>
          )}
          {p.kind === "job" && (
            <button type="button" className="chip" aria-expanded={p.hood} onClick={p.onHood} data-testid="job-hood">
              {p.hood ? t("job.hoodClose") : t("job.hoodOpen")}
            </button>
          )}
        </div>
        {p.panel === "again" && p.routineDraftPanel}

        {p.hood && p.kind === "job" && (
          <section className="side2" aria-label={t("job.hood")} data-testid="job-hoodpanel">
            <div className="hoodh">
              <h3 className="h2">{t("job.hood")}</h3>
              <span className="tag">{t("job.forDevs")}</span>
            </div>
            <p className="hint">{t("job.hoodHint")}</p>
            <div className="box mono trace" data-testid="job-trace">
              {rows.map((r, i) => (
                <div key={i} className="tr" data-testid="job-trace-row">
                  <span className="tool">{r.tool}</span>
                  <span className="mut found">{r.found}</span>
                  <span className="mut">{r.time}</span>
                  {r.cost && <span className="mut">{r.cost}</span>}
                  {r.result && <span className={`res ${r.result}`}>{t(resultWord(r.result))}</span>}
                </div>
              ))}
              <div className="tr total" data-testid="job-total">
                <span className="found">{t("job.total")}</span>
                {total.tokens !== null && <span>{tokensText(total.tokens)}</span>}
                <span>{satangText(total.costSatang)}</span>
              </div>
            </div>
            <div className="chips">
              <Button kind="secondary" onClick={p.onCopy} testId="job-copy">
                {t("job.copy")}
              </Button>
              <Button kind="secondary" busy={p.replay.busy} title={t("job.replayHint")} onClick={p.onReplay} testId="job-replay">
                {t("job.replay")}
              </Button>
            </div>
            {p.copy === "done" && (
              <p className="hint" role="status">
                {t("copy.done")}
              </p>
            )}
            {p.copy === "failed" && (
              <p className="err" role="alert">
                {t("job.copyFailed")}
              </p>
            )}
          </section>
        )}
      </div>
      {/* The chat's own box (item 306), not a second one: the same surface, Send and keys as Home's and every member's. Its
          words go to the member who did the job, about this job, through the one send path (sendAsk). A send that could not go
          answers false, so the box keeps what was typed and the reason shows under it. */}
      <div className="ask follow cv-ask" data-testid="job-ask-box">
        <DeskWorkingNotice text={p.typedNotice ?? null} />
        <Composer
          key={j.id}
          bot={askBot}
          running={false}
          offline={false}
          steers={false}
          rows
          autoFocus={false}
          placeholder={t("job.ask")}
          label={t("job.ask")}
          onSend={(text) => p.onAsk(text)}
          scope={p.scope}
          onSendFiles={undefined}
          onStop={() => undefined}
        />
        {p.askError && (
          <p className="err" role="alert" data-testid="job-ask-error">
            {t("card.notSent", { error: p.askError })}
          </p>
        )}
      </div>
    </>,
  );
}

/** The refusals that mean this person may no longer read the job (it is gone, or the owner's access or the session ended), as
 *  against a failed request that may succeed on the next read. Only a transient failure keeps the job already on screen; a
 *  refusal drops it, so a private draft is never drawn after the account check says no (a 403 on an owner-only read is an
 *  account check, not an empty list). Anything not listed here is kept, because the app cannot tell it from a flaky read. */
const REFUSED_FOR_GOOD: ReadonlySet<string> = new Set(["not_found", "owner_only", "not_permitted", "not_a_helper", "no_shop", "signed_out", "forbidden", "unauthorized"]);
const refusedForGood = (code: string): boolean => REFUSED_FOR_GOOD.has(code);

export function JobCanvas({
  canvas,
  covers = false,
  registerEscape,
  onJobLoaded,
  onHandoffStopRetry,
  onStartPlan,
}: {
  canvas: CanvasRef;
  covers?: boolean;
  registerEscape?: (ctrl: CanvasEscapeControl | null) => void;
  onJobLoaded?: (job: Job, shop: string | null) => void;
  onHandoffStopRetry?: (shop: string | null, jobId: string, epoch: number) => void;
  onStartPlan?: RunPlanStart;
}) {
  const s = useStore();
  // A page opened from a canvas that covers the page would stay hidden under it, so the canvas closes; beside the page it stays
  // open (CodeRabbit on #527).
  const goTo = (page: "needs" | "team") => {
    s.openPage(page);
    if (covers) s.closeCanvas();
  };
  const id = canvas.job;
  const planId = id.startsWith("plan:") ? id.slice(5) : null;
  const shop = s.shops.current;
  const switchingShop = s.shops.switching !== null;
  const helped = helpedShop(s.shops) !== null;
  const activePlan = usePlanDraft(shop, planId);
  const planSourceRecord = useJobSourceTarget(shop, planId ? null : id);
  const sourceRecord = useMemo(() => {
    if (planSourceRecord || planId || helped || switchingShop) return planSourceRecord;
    const fromChat = findJobSourceInChats(s.chats, id);
    if (!fromChat) return null;
    const parsed = chatTarget(fromChat.chatKey);
    const threadId = fromChat.threadId ?? parsed.session;
    const exists = threadId
      ? s.bots.some((b) => b.name === parsed.bot) &&
        (s.threads[parsed.bot] ?? []).some((r) => r.thread === threadId) &&
        !s.hiddenThreads?.[fromChat.chatKey]
      : s.bots.some((b) => b.name === parsed.bot);
    return {
      source: { shopId: shop ?? "", chatKey: fromChat.chatKey, ...(threadId ? { threadId } : {}) },
      sourceDeleted: !exists,
    };
  }, [planSourceRecord, planId, helped, switchingShop, s.chats, s.threads, s.hiddenThreads, s.bots, id, shop]);
  const switchingRef = useRef(switchingShop);
  switchingRef.current = switchingShop;
  const conn = useConnection();
  const [state, setState] = useState<Load<Job>>(LOADING);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [hood, setHood] = useState(false);
  const [openStep, setOpenStep] = useState<number | null>(null);
  // Key lookback by stable stepId when present so live trace inserts/reorders/dedupes never jump to a different step.
  const [lookbackTarget, setLookbackTarget] = useState<{ stepId: string | null; index: number } | null>(null);
  const [allSteps, setAllSteps] = useState(false);
  const [scrubber, setScrubber] = useState<number | null>(null);
  const [typedPhase, setTypedPhase] = useState<DeskTypedPhase>("idle");
  const [panel, setPanel] = useState<JobPanel | null>(null);
  const [wrong, wrongDispatch] = useReducer(wrongReduce, WRONG_START);
  const [replay, setReplay] = useState<ReplayUi>(REPLAY_START);
  const asking = useRef(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [copy, setCopy] = useState<"idle" | "done" | "failed">("idle");
  const [copyDraft, setCopyDraft] = useState<"idle" | "done" | "failed">("idle");
  const [stopping, setStopping] = useState(false);
  const [stopRetrying, setStopRetrying] = useState(false);
  const [stopNote, setStopNote] = useState<"stopped" | "already" | null>(null);
  const [stopError, setStopError] = useState<string | null>(null);
  const [escArmed, setEscArmed] = useState(false);
  const stopQueued = useStopQueued(shop, id);
  const bgStop = useStopStatus(shop, id);
  // A stop has the job read again, whatever the runtime answered, so the canvas shows what it now holds.
  const [redo, setRedo] = useState<RedoState>(REDO_IDLE);
  // What a job offers after it ended badly (item 237o): how the last press went, the one in flight, and the press whose answer was
  // lost (kept with its id, so pressing it again is the same press).
  const [next, setNext] = useState<NextState>(NEXT_IDLE);
  const nextBusy = useRef(false);
  const nextPress = useRef<{ act: JobNextAct; job: string; id: string; at: number } | null>(null);
  // Latest workspace, job and stop flags in refs so async callbacks and timers never read stale closures.
  const shown = useRef<string | null>(id);
  shown.current = id;
  const shopRef = useRef<string | null>(shop);
  shopRef.current = shop;
  const connRef = useRef(conn);
  connRef.current = conn;
  const onHandoffStopRetryRef = useRef(onHandoffStopRetry);
  onHandoffStopRetryRef.current = onHandoffStopRetry;
  const stopRetryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const escTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const escArmedRef = useRef(false);
  escArmedRef.current = escArmed;
  const stoppingRef = useRef(false);
  stoppingRef.current = stopping;
  const stopQueuedRef = useRef(false);
  stopQueuedRef.current = stopQueued;
  // A retry the host holds for this job (handed off, or armed before the canvas reopened) already owns the sequence.
  const bgStopRetryingRef = useRef(false);
  bgStopRetryingRef.current = bgStop?.kind === "retrying";
  const scrubberOpenRef = useRef(false);
  scrubberOpenRef.current = scrubber !== null;
  // The session epoch the armed Stop retry began in, handed on with it so a sign-out between arming and unmount drops it.
  const stopRetryEpoch = useRef(currentStopEpoch());
  // Set when activating Stop while offline or Cancel on a queued Stop so focus moves cleanly after React commits the disabled/mounted button.
  const focusUnqueueAfterQueue = useRef(false);
  const focusStopAfterUnqueue = useRef(false);
  // Each ask to do it again reads the job once more when it ends, so the canvas shows the new draft, or what the read says now.
  const [reads, setReads] = useState(0);
  // Moves on when another job is shown or a new correction starts, so a request still on its way answers nobody (answerGuard).
  const guard = useRef(answerGuard()).current;
  // The layout as the latest render has it: an answer that lands after the layout moved reads this, not the render that sent it.
  const coversNow = useRef(covers);
  coversNow.current = covers;
  // A correction's own: reopening Something was wrong moves only this on, so a Stop or replay still on its way keeps its
  // ticket and settles (CodeRabbit on #527).
  const correction = useRef(answerGuard()).current;
  // A canvas that goes (its job closed, another job shown, the app left) answers nobody: its pending requests would otherwise
  // still pass their tickets and move focus in whatever the person is looking at by then (CodeRabbit on #615).
  useEffect(
    () => () => {
      guard.next();
      correction.next();
    },
    [guard, correction],
  );
  // Pausing or resuming the team moves a running job to paused and back, so the canvas reads the job again.
  const paused = s.bots.some((b) => b.paused);

  // Every read of the job moves this on, so a re-read still on its way when a newer read starts (the one Stop or a redo asks
  // for) is dropped when it lands: an old "working" never replaces the "stopped" that came after it (CodeRabbit on #527).
  const readGen = useRef(0);

  const clearStopRetry = useCallback(() => {
    if (stopRetryTimer.current !== null) {
      clearTimeout(stopRetryTimer.current);
      stopRetryTimer.current = null;
    }
    setStopRetrying(false);
  }, []);

  const disarmEsc = useCallback(() => {
    if (escTimer.current !== null) {
      clearTimeout(escTimer.current);
      escTimer.current = null;
    }
    if (escArmedRef.current) {
      escArmedRef.current = false;
      setEscArmed(false);
    }
  }, []);

  // Invalidate in-flight guards and clear timers on unmount so a late-settling request can never update state or schedule
  // a new retry timer after unmount or workspace switch; an already-armed Stop retry is handed on (stopSender.ts).
  useEffect(() => {
    return () => {
      guard.next();
      correction.next();
      if (stopRetryTimer.current !== null) {
        clearTimeout(stopRetryTimer.current);
        stopRetryTimer.current = null;
        if (shown.current && isStopEpoch(stopRetryEpoch.current)) onHandoffStopRetryRef.current?.(shopRef.current, shown.current, stopRetryEpoch.current);
      }
      if (escTimer.current !== null) clearTimeout(escTimer.current);
    };
  }, [guard, correction]);

  // CanvasHost draws one of these per workspace and job (its key), so another job starts afresh, from its loading state, with no panel open.
  const owner = isWorkspaceOwner(s.shops, runtimeKind() === "http");
  const ownerRef = useRef(owner);
  ownerRef.current = owner;

  // Monotonic JobTransitionGuard (#1156): rejects stale polls or out-of-order reads that would resurrect a stopped job
  // or regress a job's revision/timestamp, recording confirmed stops in the workspace-scoped stop fence.
  const applyGuardedJob = useCallback((prev: Load<Job>, incoming: Job, forShop: string | null): Load<Job> => {
    const role: "owner" | "helper" = ownerRef.current ? "owner" : "helper";
    const res = applyMonotonicJobUpdate(prev.kind === "ready" ? prev.value : null, incoming, {
      shopId: forShop,
      stoppedFence: getStoppedFence(forShop, incoming.id),
      expectedScope: { shopId: forShop ?? "", role },
      currentScope: { shopId: shopRef.current ?? "", role },
    });
    if (res.job.stage === "cancelled") {
      recordStoppedFence(forShop, res.job.id, res.job.at, res.job.rev ?? null);
    }
    if (!res.accepted && prev.kind === "ready" && res.job === prev.value) return prev;
    return { kind: "ready", value: res.job };
  }, []);

  useEffect(() => {
    if (planId !== null) return;
    const gen = ++readGen.current;
    const forShop = shop;
    let live = true;
    void load(() => getStore().actions.missionJob(id)).then((r) => {
      // A poll that started after this read is newer, or the workspace changed, so a slow answer here never replaces it.
      // Preserve an already-loaded ready job if a post-Stop or pause refresh fails, so retry/error banners stay visible.
      if (live && readGen.current === gen && shopRef.current === forShop) {
        // A failed refresh that keeps the shown job is remembered, so the connection coming back reads it again.
        staleRead.current = r.kind !== "ready";
        setCheckingStatus((was) => (was ? false : was));
        setState((prev) => {
          if (r.kind === "ready") return applyGuardedJob(prev, r.value, forShop);
          return prev.kind !== "ready" || (r.kind === "unavailable" && refusedForGood(r.code)) ? r : prev;
        });
      }
    });
    return () => {
      live = false;
    };
  }, [id, planId, shop, paused, reads, applyGuardedJob]);

  // A job that could not be read stays unavailable, with nothing left to read it again, so the connection coming back reads it once
  // more (CodeRabbit on #527). Only the read: a Stop that failed is not tried again here (failed Stop uses its own bounded retry).
  const wasOpen = useRef(conn.open);
  // A refresh that failed while the draft stayed on screen is a read that still owes an answer: tracked apart from what is shown.
  const staleRead = useRef(false);
  useEffect(() => {
    if (conn.open && !wasOpen.current && (state.kind === "unavailable" || staleRead.current)) setReads((n) => n + 1);
    wasOpen.current = conn.open;
  }, [conn.open, state.kind]);

  const job = state.kind === "ready" ? state.value : null;
  const who = job ? memberName(s.bots, job.bot) : "";
  const askWho = job ? memberName(s.bots, job.askTo ?? job.bot) : "";
  const going = job !== null && !jobEnded(job.stage);
  const working = job?.stage === "working";
  const deskWorking = job !== null && isDeskWorking(job.stage);
  const workingRef = useRef(false);
  workingRef.current = working;
  const deskWorkingRef = useRef(false);
  deskWorkingRef.current = deskWorking;
  const jobLoadedRef = useRef(false);
  jobLoadedRef.current = job !== null;
  const jobAtRef = useRef(0);
  jobAtRef.current = job?.at ?? 0;
  const jobRevRef = useRef<number | null>(null);
  jobRevRef.current = job?.rev ?? null;

  // A job looked at once its work is done counts as opened, wherever it was opened from, so Home's sentence and the Jobs page stop telling
  // of it (item 382a). While it goes on there is nothing finished to look at.
  const ended = job !== null && !going;
  useEffect(() => {
    if (ended) markResultRead(shop ?? "local", jobResult(id));
  }, [ended, shop, id]);

  // Report loaded job title and stage back to CanvasHost so multi-job chat tabs stay sorted and named accurately.
  useEffect(() => {
    if (job) onJobLoaded?.(job, shop);
  }, [job, shop, onJobLoaded]);

  // Once a loaded job confirms it is no longer working (including proposed, paused or ended), disarm any pending Esc-twice
  // window, retry timer or queued stop. A failed refresh (`job === null`) does not prove the job stopped and never cancels a retry.
  useEffect(() => {
    if (job && !working) {
      clearStopRetry();
      disarmEsc();
      if (stopQueued) unqueueStop(shop, id);
      if (bgStop?.kind === "retrying") clearStopStatus(shop, id);
    }
  }, [working, job, stopQueued, bgStop, shop, id, clearStopRetry, disarmEsc]);

  // If a background Stop for this job settled while the canvas is open, refresh the job read so its stage updates.
  const prevBgKind = useRef(bgStop?.kind ?? null);
  useEffect(() => {
    const nextKind = bgStop?.kind ?? null;
    if (nextKind === "note" && prevBgKind.current !== "note") setReads((n) => n + 1);
    prevBgKind.current = nextKind;
  }, [bgStop?.kind]);

  // Move focus cleanly to Cancel after queueing Stop offline, and back to Stop after unqueue re-enables it.
  useEffect(() => {
    if (stopQueued && focusUnqueueAfterQueue.current) {
      focusUnqueueAfterQueue.current = false;
      focusInCanvas("canvas-stop-unqueue");
    } else if (!stopQueued && focusStopAfterUnqueue.current) {
      focusStopAfterUnqueue.current = false;
      focusInCanvas("job-stop");
    }
  }, [stopQueued]);

  const dedupedTrace = job ? dedupeTraceSteps(job.trace) : [];
  const lookbackStep: number | null = (() => {
    if (canvas.kind !== "job" || !job || lookbackTarget === null) return null;
    if (lookbackTarget.stepId !== null) {
      const found = dedupedTrace.findIndex((s) => s.stepId === lookbackTarget.stepId);
      return found >= 0 ? found : null;
    }
    return lookbackTarget.index >= 0 && lookbackTarget.index < dedupedTrace.length ? lookbackTarget.index : null;
  })();

  const handleLookbackStep = useCallback(
    (stepIndex: number | null) => {
      if (stepIndex === null || stepIndex < 0) {
        setLookbackTarget(null);
        return;
      }
      const trace = job ? dedupeTraceSteps(job.trace) : [];
      if (stepIndex >= trace.length) {
        setLookbackTarget(null);
        return;
      }
      setLookbackTarget({ stepId: trace[stepIndex]?.stepId ?? null, index: stepIndex });
    },
    [job],
  );

  // Close the Replay scrubber and clear stale/out-of-range lookback targets when switching view or when the target disappears.
  useEffect(() => {
    const traceLen = job ? dedupeTraceSteps(job.trace).length : 0;
    if (canvas.kind !== "job" || !job || !jobEnded(job.stage) || traceLen === 0) setScrubber(null);
    if (canvas.kind !== "job" || !job || (lookbackTarget !== null && lookbackStep === null)) {
      setLookbackTarget(null);
    }
  }, [canvas.kind, job, lookbackTarget, lookbackStep]);

  // Truthful typed-during-work transition (item 384d): in Practice, advance queued -> read ONLY when the job genuinely
  // completes (`sent`, `checked`, `drafted`). On Stop (`cancelled`), failure, pause, proposed, or on the live service
  // (`http`, where no backend read receipt exists), clear the queued status rather than falsely claiming `{who} has read this`.
  const wasDeskWorkingRef = useRef(deskWorking);
  useEffect(() => {
    if (wasDeskWorkingRef.current && !deskWorking && typedPhase === "queued") {
      const liveService = runtimeKind() === "http";
      if (!liveService && job && isDeskCompleted(job.stage)) {
        setTypedPhase("read");
      } else {
        setTypedPhase("idle");
      }
    }
    wasDeskWorkingRef.current = deskWorking;
  }, [deskWorking, job, typedPhase]);

  // While the job goes on, the canvas reads it again now and then, so finished steps tick and a new one shows. A read that fails
  // keeps what was shown, as the offline state promises ("this view will catch up").
  useEffect(() => {
    if (!going) return;
    // One periodic read at a time: a tick that finds the last read still on its way waits for the next one, so a runtime that
    // answers in more than 5 seconds is not starved by every tick moving the generation on before its answer lands (CodeRabbit
    // on #527). A read ends this guard whether it worked or not.
    let busy = false;
    const h = setInterval(() => {
      if (busy) return;
      busy = true;
      const gen = ++readGen.current;
      const forShop = shopRef.current;
      void load(() => getStore().actions.missionJob(id))
        .then((r) => {
          if (r.kind === "ready" && shown.current === id && readGen.current === gen && shopRef.current === forShop) {
            setState((prev) => applyGuardedJob(prev, r.value, forShop));
          }
        })
        .finally(() => {
          busy = false;
        });
    }, REREAD_MS);
    return () => clearInterval(h);
  }, [going, id, applyGuardedJob]);

  /** Sends the note once. Whatever the answer, the job is read again; a redo with no answer is never sent again from here. */
  const sendRedo = async () => {
    if (!job || redo.state === "going") return;
    const note = redo.note;
    const sentFor = job.id;
    const settle = (next: RedoState) => setRedo((r) => settledRedo(r, sentFor, shown.current, next));
    setRedo((r) => ({ ...r, state: "going", message: undefined }));
    try {
      const ran = await getStore().actions.missionRedo(job.id, note);
      settle(ran.outcome === "drafted" ? { ...REDO_IDLE, state: "done" } : { open: true, note, state: "failed", message: t("job.redo.failed", { who, reason: ran.reason }) });
    } catch (e) {
      const message = e instanceof Error || (typeof e === "object" && e !== null && "message" in e) ? String((e).message) : "";
      settle({ open: true, note, state: "failed", message: message || t("rt.change.refused") });
    }
    setReads((n) => n + 1);
  };

  const submit = async (text: string): Promise<boolean> => {
    const words = text.trim();
    if (!job || !words || asking.current) return false;
    asking.current = true;
    setAskError(null);
    // The store reports a failed request only through lastError: clear it, then look after the call, as Home does.
    const store = getStore();
    store.dispatch({ type: "error", message: null });
    // A new conversation with whoever the runtime says takes questions about the job: the member, or Manut on Connected,
    // where a member has no conversations (item 238g's `askTo`).
    // The canvas that sent the question is the only one its answer may close: one that went (unmounted, or another job shown) must not
    // close the canvas that replaced it (CodeRabbit on #726).
    const current = guard.ticket();
    const jobAsked = job.id;
    const sent = await sendAsk(s, { to: "thread", bot: job.askTo ?? job.bot }, jobQuestion(job.title, words));
    asking.current = false;
    if (!sent) setAskError(store.getState().lastError || t("card.notTaken"));
    else {
      if (deskWorkingRef.current) setTypedPhase("queued");
      // The question's thread opens behind a canvas that covers the page, where its answer and its send error could not be seen, so the
      // canvas gives the page back, as a page opened from it does; beside the chat it stays, and a thread that was not made keeps it open
      // (CodeRabbit on #527).
      if (coversNow.current && sent.to === "thread" && current() && shown.current === jobAsked) {
        markDeskDismissed(shopRef.current, jobAsked);
        s.closeCanvas();
      }
    }
    return !!sent;
  };

  // A shop the person only helps at has its jobs' stops with its owner, and a connected person with no shop has no team to stop.
  const mayStop = canStopJobs(s.shops, runtimeKind() === "http");
  const mayStopRef = useRef(mayStop);
  mayStopRef.current = mayStop;
  const eligibleForRoutine = canMakeRoutine(job, owner);
  const draftPanelFocused = useRef(false);

  // Close the draft routine panel if the caller is no longer the workspace owner or the job is no longer eligible.
  // Restore focus to the stable canvas container when eligibility loss unmounts both the panel and its entry button
  // while focus was inside the panel.
  useLayoutEffect(() => {
    if (panel === "again" && !eligibleForRoutine) {
      if (draftPanelFocused.current) {
        draftPanelFocused.current = false;
        document.querySelector<HTMLElement>('[data-testid="canvas"]')?.focus({ preventScroll: true });
      }
      setPanel(null);
    }
  }, [panel, eligibleForRoutine]);

  // Sends Stop once, automatically retrying once after STOP_RETRY_MS ("Trying again…") before surfacing the error and
  // Pause everyone. If the connection drops offline or enters server trouble while waiting to retry, the stop moves into the queue.
  const sendStop = useCallback(
    async (jobId: string, sentShop: string | null, attempt: number, queuedObserved?: StoppedJobFence) => {
      if (stoppingRef.current) return;
      // One Stop request per job across the canvas and the host: a request the host still has out (this job was reopened while it
      // was) owns the sequence, so this one sends nothing and shows what the host's answer settles.
      const release = claimStopFlight(sentShop, jobId);
      if (!release) return;
      const observed: StoppedJobFence | undefined =
        jobLoadedRef.current ? { at: jobAtRef.current, rev: jobRevRef.current } : queuedObserved;
      if (observed) noteStopObserved(sentShop, jobId, observed);
      clearStopRetry();
      clearStopStatus(sentShop, jobId);
      disarmEsc();
      stoppingRef.current = true;
      setStopping(true);
      // The session this Stop began in: once sign-out ends it, nothing below sends, queues or arms a retry for it.
      const epoch = currentStopEpoch();
      stopRetryEpoch.current = epoch;
      // a re-read already on its way saw the job before the stop, so it is dropped when it lands; the read after the stop shows it
      readGen.current += 1;
      const current = guard.ticket();
      setStopNote(null);
      setStopError(null);
      try {
        const r = await getStore().actions.missionStop(jobId);
        // A sign-out while the request was out ended the session: no fence, no note, and no read started for it.
        if (!isStopEpoch(epoch)) return;
        const saved = takeStopObserved(sentShop, jobId);
        const stillSame = current() && shopRef.current === sentShop && shown.current === jobId;
        const liveLoaded = stillSame && jobLoadedRef.current;
        const fenceAt = liveLoaded ? jobAtRef.current : (saved?.at ?? observed?.at ?? Math.floor(Date.now() / 1000));
        const fenceRev = liveLoaded ? jobRevRef.current : (saved ? saved.rev : (observed ? observed.rev : null));
        recordStoppedFence(sentShop, jobId, fenceAt, fenceRev);
        if (!stillSame) {
          setStopSettled(sentShop, jobId, r.already);
          return;
        }
        stoppingRef.current = false;
        setStopping(false);
        setStopNote(r.already ? "already" : "stopped");
        setReads((n) => n + 1);
      } catch (e) {
        const failure = isBridgeError(e) && typeof e.message === "string" && e.message ? e.message : t("rt.change.noReply");
        if (!current()) {
          // This canvas closed (a tab switch or a close) while the request was out. The old canvas sends and shows nothing more,
          // but the failure is not lost: the host takes it over under the workspace and attempt it began with, as a retry when
          // one remains and as the final error when not.
          if (!isStopEpoch(epoch)) return;
          if (attempt < STOP_MAX_RETRIES) {
            onHandoffStopRetryRef.current?.(sentShop, jobId, epoch);
          } else {
            takeStopObserved(sentShop, jobId);
            setStopStatus(sentShop, jobId, { kind: "error", message: failure });
          }
          return;
        }
        if (shopRef.current !== sentShop || shown.current !== jobId) return;
        stoppingRef.current = false;
        setStopping(false);
        // A session that ended while the request was out leaves nothing to retry, queue or read for it.
        if (!isStopEpoch(epoch)) return;
        setReads((n) => n + 1);
        // The last attempt failed: show the error even if the link has since dropped, and queue nothing, so reconnecting never
        // sends one more Stop than the limit allows.
        if (attempt >= STOP_MAX_RETRIES) {
          takeStopObserved(sentShop, jobId);
          setStopRetrying(false);
          setStopError(failure);
          return;
        }
        // A retry remains, so while unreachable (offline, closed, or server trouble) it waits in the queue as the next attempt.
        if (!reaches(connRef.current)) {
          queueStop(sentShop, jobId, attempt + 1, observed);
          return;
        }
        setStopRetrying(true);
        stopRetryTimer.current = setTimeout(() => {
          stopRetryTimer.current = null;
          if (!isStopEpoch(epoch)) {
            setStopRetrying(false);
            return;
          }
          if (shopRef.current !== sentShop || shown.current !== jobId) {
            setStopRetrying(false);
            return;
          }
          // Offline, a closed link (`offline` lags it by up to 1.5 s), server trouble (showing cached data), or a workspace
          // switch under way: keep the retry for this workspace's return instead of burning it against an unreachable runtime.
          // Checked before `working`, because a read refused during a switch clears the job without proving it stopped.
          if (!reaches(connRef.current) || switchingRef.current) {
            setStopRetrying(false);
            queueStop(sentShop, jobId, attempt + 1, observed);
            return;
          }
          // Only a job read as no longer working ends the retry. One that is not loaded (a read refused during a switch cleared
          // it) is unknown, so the Stop the person asked for is still sent rather than dropped without a word.
          if (jobLoadedRef.current && !workingRef.current) {
            setStopRetrying(false);
            return;
          }
          void sendStop(jobId, sentShop, attempt + 1, observed);
        }, STOP_RETRY_MS);
      } finally {
        release();
      }
    },
    [clearStopRetry, disarmEsc, guard],
  );

  // Entry point for clicking Stop or pressing Esc twice: queues while unreachable, otherwise sends now.
  const requestStop = useCallback(() => {
    if (!workingRef.current || !mayStopRef.current || stoppingRef.current || stopQueuedRef.current || bgStopRetryingRef.current) return;
    const jobId = shown.current;
    if (!jobId) return;
    // A switch under way may already point the runtime at the other workspace, so a Stop for this one is not sent now.
    if (switchingRef.current) return;
    clearStopRetry();
    disarmEsc();
    // `offline` lags a closed link by up to 1.5 s, and server trouble shows cached data where writes are refused immediately,
    // so any `!reaches` state queues attempt 0 and preserves the automatic retry for when the runtime can be reached again.
    if (!reaches(connRef.current)) {
      // Move focus off Stop before React disables it so focus never drops to document.body while the Cancel control mounts.
      if (document.activeElement?.getAttribute("data-testid") === "job-stop") {
        focusUnqueueAfterQueue.current = true;
        document.querySelector<HTMLElement>('[data-testid="canvas"]')?.focus();
      }
      setStopNote(null);
      setStopError(null);
      clearStopStatus(shopRef.current, jobId);
      queueStop(shopRef.current, jobId, 0, jobLoadedRef.current ? { at: jobAtRef.current, rev: jobRevRef.current } : undefined);
      return;
    }
    void sendStop(jobId, shopRef.current, 0);
  }, [clearStopRetry, disarmEsc, sendStop]);

  // Flush a stop queued while unreachable the moment this workspace's connection can send writes again and the job is still working.
  const reachable = reaches(conn);
  useEffect(() => {
    // A job that is loaded and not working has its queued Stop cleared by the effect above. One that is not loaded (a read refused
    // during a switch dropped it, and nothing re-reads it) is unknown, so the Stop waits for no read that may never come.
    if (!reachable || switchingShop || !stopQueued || (job !== null && !working) || !mayStop) return;
    // Cancel is about to go with the queue entry: move focus to the pane first, unless focus has already moved elsewhere.
    if (document.activeElement?.getAttribute("data-testid") === "canvas-stop-unqueue") {
      document.querySelector<HTMLElement>('[data-testid="canvas"]')?.focus();
    }
    const entry = takeQueuedStopEntry(shop, id);
    if (entry === null) return;
    void sendStop(id, shop, entry.attempt, entry.observed);
  }, [reachable, switchingShop, stopQueued, working, job, mayStop, shop, id, sendStop]);

  // Esc twice to stop a working job (item 325b): first Esc arms a 2-second window with a status hint, second distinct
  // Esc triggers Stop (ignoring key repeat so holding Esc never stops by accident). Non-working jobs, helpers, and
  // already stopping or queued jobs return false so CanvasPane closes on the first Esc as before.
  const handleEscape = useCallback(
    (e: KeyboardEvent<HTMLElement>): boolean => {
      // An open Replay closes first from anywhere in the canvas (the trace-step list sits outside the scrubber's own handler),
      // and focus returns to its button; with Replay closed the next Esc closes the canvas as before.
      if (scrubberOpenRef.current) {
        e.preventDefault();
        setScrubber(null);
        focusInCanvas("canvas-replay");
        return true;
      }
      if (!workingRef.current || !mayStopRef.current || stoppingRef.current || stopQueuedRef.current || bgStopRetryingRef.current) return false;
      if (e.repeat) return true;
      if (escArmedRef.current) {
        disarmEsc();
        requestStop();
        return true;
      }
      escArmedRef.current = true;
      setEscArmed(true);
      if (escTimer.current !== null) clearTimeout(escTimer.current);
      escTimer.current = setTimeout(() => {
        escTimer.current = null;
        escArmedRef.current = false;
        setEscArmed(false);
      }, ESC_STOP_MS);
      return true;
    },
    [disarmEsc, requestStop],
  );

  useEffect(() => {
    if (!registerEscape) return;
    registerEscape({ onEscape: handleEscape, onOtherKey: disarmEsc });
    return () => registerEscape(null);
  }, [registerEscape, handleEscape, disarmEsc]);

  const onFrameKeyDown = registerEscape
    ? undefined
    : (e: KeyboardEvent<HTMLElement>) => {
        if (composing(e)) return;
        if (e.key !== "Escape") {
          disarmEsc();
          return;
        }
        if (e.defaultPrevented) return;
        if (handleEscape(e)) e.preventDefault();
      };

  /** Opens one panel and closes the other. Something was wrong starts afresh once its last correction went; Turn into routine
   *  opens the safe draft routine preview panel (RoutineDraftPanel), which sends nothing until Save as draft is pressed. */
  const openPanel = (which: JobPanel | null) => {
    if (which === "wrong" && wrong.sent !== null) {
      correction.next();
      wrongDispatch({ type: "reset" });
    }
    setPanel(which);
  };

  /** The correction goes to the member who did the job, in a thread about it, through the path the ask box uses. The canvas
   *  stays where it is, so the offer to remember can follow. */
  const tell = async () => {
    const words = wrong.text.trim();
    if (!job || !words || wrong.busy) return;
    wrongDispatch({ type: "begin" });
    const current = correction.ticket();
    const store = getStore();
    store.dispatch({ type: "error", message: null });
    const step = await tellStep(s, job, words, () => store.getState().lastError ?? "");
    if (current()) wrongDispatch(step);
  };

  /** The owner pressed Remember, and only then is anything kept (rememberStep). */
  const keep = async () => {
    const words = wrong.keep.trim();
    if (!words || wrong.busy || wrong.kept !== "open") return;
    wrongDispatch({ type: "begin" });
    const current = correction.ticket();
    const step = await rememberStep(s, s.shops.current, words);
    if (current()) wrongDispatch(step);
  };

  /** The owner's press of an offer (item 237o): once, with the press's own id. While one is on its way nothing more is sent. A
   *  press whose answer was lost keeps its id, so pressing the same offer again on this job is the same press, which the runtime
   *  does at most once; a press the runtime answered, either way, is done with, and the next press is a new one. Whatever the
   *  answer, the job is read again, so the canvas shows what it now holds. */
  const pressNext = async (act: JobNextAct) => {
    if (!job || nextBusy.current) return;
    nextBusy.current = true;
    const kept = nextPress.current;
    const press = kept && kept.act === act && kept.job === job.id ? kept : { act, job: job.id, id: pressId(), at: job.at };
    nextPress.current = press;
    setNext({ busy: act, done: null, error: null });
    const current = guard.ticket();
    const forShop = shopRef.current;
    // An answer for a job no longer shown, or another workspace, says nothing here: the canvas only lets go of the busy press,
    // which is the one press there can be, so the offers of what is shown now are not held disabled.
    const still = () => current() && shopRef.current === forShop && shown.current === press.job;
    const drop = () => setNext(NEXT_IDLE);
    try {
      const r = await getStore().actions.missionNext(press.job, act, press.id, press.at);
      nextPress.current = null;
      if (!still()) return drop();
      setNext({ busy: null, done: { act, job: r.job }, error: null });
      focusInCanvas("job-next-status");
    } catch (e) {
      const lost = !isBridgeError(e) || LOST_ANSWER.has(e.code);
      if (!lost) nextPress.current = null;
      if (!still()) return drop();
      setNext({ busy: null, done: null, error: lost ? { kind: "unknown" } : { kind: "refused", reason: e.message || t("rt.change.refused") } });
    } finally {
      nextBusy.current = false;
    }
    setReads((n) => n + 1);
  };

  const replayJob = async () => {
    if (!job || replay.busy) return;
    setReplay({ busy: true, made: null, error: null });
    const current = guard.ticket();
    const step = await replayStep(getStore().actions, job.id);
    if (current()) setReplay(step);
  };

  const write = (text: string): Promise<boolean> =>
    navigator.clipboard?.writeText(text).then(
      () => true,
      () => false,
    ) ?? Promise.resolve(false);

  const copyTrace = async () => {
    if (!job) return;
    setCopy((await write(traceText(job))) ? "done" : "failed");
  };

  const copyTheDraft = async () => {
    if (!job?.draft) return;
    setCopyDraft((await write(job.draft)) ? "done" : "failed");
  };

  const workers = s.bots.filter((b) => !b.is_default);
  const teamMembers = workers.map((b) => b.name);
  const pausedMembers = workers.filter((b) => b.paused).map((b) => b.name);
  // Only report "Paused with everyone" when team-wide pause is actually active, not when every member merely happens to
  // be paused individually.
  const teamPaused =
    workers.some((b) => b.paused_with_everyone === true) ||
    (s.automations?.some((a) => a.paused_with_everyone === true) ?? false);
  const memberNames = Object.fromEntries(s.bots.map((b) => [b.name, b.display_name]));
  // ShopRow has no time zone field yet; derive from the first loaded automation's zone when present, else DEFAULT_TIME_ZONE.
  const workspaceTimeZone = validZoneOrDefault(s.automations?.find((a) => a.time_zone)?.time_zone);

  const returnToSource = useCallback(
    (target: SourceReturnTarget) => {
      const parsed = chatTarget(target.chatKey);
      const threadId = target.threadId ?? parsed.session;
      if (threadId) {
        void s.openThread(parsed.bot, threadId);
      } else {
        void s.selectBot(parsed.bot);
      }
      if (coversNow.current) s.closeCanvas();
    },
    [s],
  );

  // Plan review mode (`canvas.job === "plan:<planId>"`): renders PlanReview inside the real canvas pane beside chat (#1156).
  if (planId !== null && activePlan !== null) {
    const planBot = s.bots.find((b) => b.name === activePlan.member);
    const planAvailability: PlanStartAvailability = {
      owner,
      offline: conn.offline || !conn.open,
      teamPaused,
      memberPaused: Boolean(planBot?.paused && !teamPaused),
      memberRemoved: s.bots.length > 0 && !planBot,
    };
    const starter: RunPlanStart =
      onStartPlan ??
      getPlanStarter(shop) ??
      (async ({ plan, startKey }) => {
        const list = await getStore().actions.missionJobs();
        const existing = list.jobs.find((row) => row.bot === plan.member) ?? list.jobs[0];
        return { jobId: existing?.id ?? startKey, already: false };
      });
    return (
      <div className="mpage jobv cv" data-kind="job" data-testid="page-job">
        <header className="cv-head">
          <div className="cv-titles">
            <h2 className="cv-title" data-testid="canvas-title">
              {activePlan.title}
            </h2>
            <div className="cv-meta">
              <Tag tone="wait" testId="canvas-tag">
                {t("job.plan.heading")}
              </Tag>
            </div>
          </div>
          <IconButton
            label={t("canvas.close")}
            className="cv-close"
            onClick={() => {
              markDeskDismissed(shop, id);
              s.closeCanvas();
            }}
            data-testid="canvas-close"
          >
            <Icon name="x" />
          </IconButton>
        </header>
        <div className="cv-body" data-testid="job-body">
          <PlanReview
            plan={activePlan}
            availability={planAvailability}
            onRevise={(nextDraft) => savePlanDraft(nextDraft)}
            onConfirmRevision={(nextDraft) => savePlanDraft(nextDraft)}
            onStart={(seenRev) => startPlanIdempotent(activePlan, seenRev, planAvailability, starter)}
            onOpenJob={(jobId) => s.openJob(jobId)}
            onReturnToSource={returnToSource}
            onClose={() => {
              markDeskDismissed(shop, id);
              s.closeCanvas();
            }}
          />
        </div>
      </div>
    );
  }

  // Compute middle-step recovery state and honest unavailable-control explanations from the live team snapshot (#1156).
  const jobBot = job ? s.bots.find((b) => b.name === job.bot) : undefined;
  const recovery = job
    ? evaluateJobRecovery(job, {
        owner,
        offline: conn.offline || !conn.open,
        teamPaused,
        memberPaused: Boolean(jobBot?.paused && !teamPaused),
        memberRemoved: s.bots.length > 0 && !jobBot,
      })
    : undefined;

  // When a `plan:` id is missing, evicted, or belongs to another workspace, show a clean unavailable state instead of hanging on Loading.
  const effectiveLoad: Load<Job> =
    planId !== null && activePlan === null
      ? { kind: "unavailable", code: "not_found", message: t("rt.notFound") }
      : state;

  return (
    <JobView
      load={effectiveLoad}
      kind={canvas.kind}
      onKind={(kind) => {
        if (kind !== "job") setScrubber(null);
        s.openCanvas({ kind, job: id });
      }}
      who={who}
      nowMs={Date.now()}
      onClose={() => {
        markDeskDismissed(shop, id);
        s.closeCanvas();
      }}
      offline={conn.offline}
      onNeeds={() => goTo("needs")}
      onPauseAll={() => goTo("team")}
      openStep={openStep}
      onStep={setOpenStep}
      allSteps={allSteps}
      onAllSteps={() => setAllSteps(true)}
      hood={hood}
      onHood={() => setHood((h) => !h)}
      panel={panel}
      onPanel={openPanel}
      wrong={wrong}
      onWrong={wrongDispatch}
      onTell={() => void tell()}
      onRemember={() => void keep()}
      canMakeRoutine={eligibleForRoutine}
      routineDraftPanel={
        panel === "again" && job && eligibleForRoutine ? (
          <RoutineDraftPanel
            key={`${shop ?? ""}:${job.id}`}
            job={job}
            shop={shop}
            owner={owner}
            timeZone={workspaceTimeZone}
            teamMembers={teamMembers}
            teamPaused={teamPaused}
            pausedMembers={pausedMembers}
            memberNames={memberNames}
            actions={{
              routineCreate: s.routineCreate,
              routineResume: s.routineResume,
              routineList: s.routineList,
            }}
            onClose={() => {
              draftPanelFocused.current = false;
              setPanel(null);
              focusInCanvas("job-again");
            }}
            onFocusWithinChange={(inside) => {
              draftPanelFocused.current = inside;
            }}
            onOpenAutomations={(key) => {
              s.openAutomations(key ?? null);
              if (coversNow.current) s.closeCanvas();
            }}
          />
        ) : null
      }
      replay={replay}
      onReplay={() => void replayJob()}
      onOpenReplay={(to) => s.openJob(to)}
      scrubber={scrubber}
      onScrubber={setScrubber}
      lookbackStep={lookbackStep}
      onLookbackStep={handleLookbackStep}
      typedNotice={deskTypedNotice({
        working: deskWorking,
        liveService: runtimeKind() === "http",
        who,
        askWho,
        phase: typedPhase,
      })}
      memberNameOf={(memberId) => memberName(s.bots, memberId)}
      onFrameKeyDown={onFrameKeyDown}
      onAsk={submit}
      askError={askError}
      scope={chatScope(`job:${id}`, s.shops.current, null, null)}
      onCopy={() => void copyTrace()}
      copy={copy}
      onCopyDraft={() => void copyTheDraft()}
      copyDraft={copyDraft}
      stop={
        !mayStop
          ? undefined
          : {
              onStop: requestStop,
              stopping,
              note: stopNote ?? (bgStop?.kind === "note" ? bgStop.note : null),
              error: stopError ?? (bgStop?.kind === "error" ? bgStop.message : null),
              queued: stopQueued,
              onUnqueue: () => {
                focusStopAfterUnqueue.current = true;
                if (document.activeElement?.getAttribute("data-testid") === "canvas-stop-unqueue") {
                  document.querySelector<HTMLElement>('[data-testid="canvas"]')?.focus();
                }
                unqueueStop(shop, id);
              },
              retrying: stopRetrying || bgStop?.kind === "retrying",
              escArmed,
            }
      }
      redo={redo}
      onRedo={(change) => {
        if (change === "open") setRedo({ ...REDO_IDLE, open: true });
        else if (change === "cancel") setRedo(REDO_IDLE);
        else void sendRedo();
      }}
      next={mayStop ? next : undefined}
      onNext={(act) => void pressNext(act)}
      onOpenRun={(to) => s.openJob(to)}
      onRedoNote={(note) => setRedo((r) => ({ ...r, note, ...(r.state === "going" ? {} : { state: "idle" as const, message: undefined }) }))}
      recovery={recovery}
      onCheckStatus={() => {
        setCheckingStatus(true);
        setReads((n) => n + 1);
      }}
      checkingStatus={checkingStatus}
      sourceReturn={
        sourceRecord
          ? {
              target: sourceRecord.source,
              deleted: sourceRecord.sourceDeleted,
              onReturn: returnToSource,
            }
          : undefined
      }
    />
  );
}
