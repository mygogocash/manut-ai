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
import { Fragment, useEffect, useReducer, useRef, useState } from "react";
import "../pages/mission.css";
import { Button, Tag } from "@manut/ui-kit";
import { t } from "../i18n";
import { holdImeEnter } from "../lib/ime";
import type { Job } from "../runtime/mission";
import { isBridgeError } from "../lib/protocol";
import { canStopJobs } from "../lib/shops";
import { runtimeKind } from "../runtime";
import { getStore, useStore } from "../state/store";
import type { CanvasRef } from "../state/types";
import { IconButton } from "../ui";
import { Composer } from "../chat/parts/Composer";
import type { Bot } from "../lib/protocol";
import { chatScope } from "../chat/box/scope";
import type { Scope } from "../chat/box/carry";
import { sendAsk } from "../pages/home";
import { RoutineFormView } from "../pages/CustomizePage";
import { formKeys } from "../pages/formKeys";
import { answerGuard, rememberStep, replayStep, REPLAY_START, routineFormFor, tellStep, WRONG_START, wrongReduce, type JobPanel, type ReplayUi, type WrongAction, type WrongUi } from "../pages/jobActions";
import { ROUTINES_START, routineCallsFor, routineDo, routinesReduce, type RoutinesAction, type RoutinesUi } from "../pages/routines";
import { initialOf, recipientTag, resultWord, satangText, timeline, tokensText, tookText, traceRows, traceText, traceTotal } from "../pages/job";
import { LOADING, load, type Load } from "../pages/load";
import { Loading } from "../pages/Loading";
import { Icon } from "../ui/icons";
import { memberName } from "../lib/lead";
import { useConnection } from "../app/connection";
import { canvasSteps, canvasTag, foldSteps, jobEnded, liveStep, stepSaid, type CanvasStep } from "./steps";

/** A job still going is read again this often while its canvas is open, so its steps tick as they finish. */
export const REREAD_MS = 5_000;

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
  /** Do this whenever: Customize's New routine form, filled in from the job, and whether a routine was made from it */
  routine: RoutinesUi;
  onRoutine: (a: RoutinesAction) => void;
  onAddRoutine: () => void;
  routineAdded: boolean;
  /** Replay as a test, and opening the test job it made */
  replay: ReplayUi;
  onReplay: () => void;
  onOpenReplay: (job: string) => void;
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
}

/** What Stop shows. `note` is how the last stop went and stays after the read shows the job cancelled; `error` is the runtime's
 *  own words when the stop did not go (the job is then still shown as it was read). */
export interface StopProps {
  onStop: () => void;
  stopping: boolean;
  note: "stopped" | "already" | null;
  error: string | null;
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

/** The mark in front of a step: a tick, the current dot, the wait, a cross, or a struck line. Words carry the state too. */
const STEP_ICON: Record<CanvasStep["state"], "check" | "circle-alert" | "circle-x" | "minus" | null> = {
  done: "check",
  current: null,
  waiting: "circle-alert",
  failed: "circle-x",
  stopped: "minus",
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

/** The job's steps, an ordered list: each reads its state first, a finished long job's steps fold into a count, and a step opens
 *  in place to say how long it took and what it cost. */
function Steps({ p, j }: { p: JobViewProps; j: Job }) {
  const steps = canvasSteps(j);
  const live = liveStep(steps);
  const { folded, rest } = foldSteps(steps, p.allSteps);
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
            const i = k + folded;
            const open = p.openStep === i;
            const icon = STEP_ICON[s.state];
            return (
              <li key={i} className="cv-step" data-state={s.state} data-testid="canvas-step">
                <button type="button" className="cv-steph" aria-expanded={open} onClick={() => p.onStep(open ? null : i)}>
                  <span className={`cv-mark${s.state === "current" ? " mo-loading" : ""}`} aria-hidden="true">
                    {icon && <Icon name={icon} size={14} />}
                  </span>
                  <span className="vh">{stepSaid(s)}</span>
                  <span className="cv-words" aria-hidden="true">
                    {s.words}
                  </span>
                </button>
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
                {/* the way to the request sits once, on the owner's wait, which is the last row; a run that waits with it has none */}
                {s.state === "waiting" && i === steps.length - 1 && <NeedsLink onNeeds={p.onNeeds} />}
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
  return (
    <section className="cv-draftbox" aria-label={t("canvas.draftOf", { who })} data-testid="canvas-draftbox">
      <div className="cv-drafth">
        <span className="mut">{t("canvas.draftOf", { who })}</span>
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
  const toggle = (which: JobPanel) => p.onPanel(p.panel === which ? null : which);

  const acts = job && (
    <>
      {p.stop && working && (
        <Button kind="secondary" onClick={p.stop.onStop} busy={p.stop.stopping} busyLabel={t("job.stopping")} testId="job-stop">
          {t("job.stop")}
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
        <Button kind="quiet" busy={p.replay.busy} title={t("job.replayHint")} onClick={p.onReplay} testId="canvas-replay">
          {t("job.replay")}
        </Button>
      )}
    </>
  );

  const head = (
    <header className="cv-head">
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
        </div>
      </div>
      <div className="cv-acts">{acts}</div>
      <IconButton label={t("canvas.close")} className="cv-close" onClick={p.onClose} data-testid="canvas-close">
        <Icon name="x" />
      </IconButton>
    </header>
  );
  const frame = (body: React.ReactNode) => (
    <div className="mpage jobv cv" data-kind={p.kind} data-testid="page-job">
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
      </div>,
    );

  const j = p.load.value;
  // The key the box keeps its unsent words under (drafts.ts): this job's, so a half-typed question about one job is not offered on another.
  const askBot: Bot = { name: `job:${j.id}`, display_name: p.who, is_default: false, model: "", provider: "", description: "", status: "online", running: false };
  const { day, chips } = timeline(j.steps, p.nowMs);
  const rows = traceRows(j.trace);
  const total = traceTotal(j.trace);
  const going = j.recipients.some((r) => r.status === "waiting");

  return frame(
    <>
      <div className="cv-body" data-arrive="job" data-arrive-rows=".to .rowl, .trace .tr:not(.total)" data-testid="job-body">
        {p.offline && (
          <p className="cv-banner" role="status" data-testid="canvas-offline">
            {t("canvas.offline", { who: p.who || j.bot })}
          </p>
        )}
        {p.stop?.note && (
          <p className="hint" role="status" data-testid="job-stop-note">
            {t(p.stop.note === "stopped" ? "job.stopped" : "job.stopAlready")}
          </p>
        )}
        {p.stop?.error && (
          <div className="cv-banner err" role="alert" data-testid="job-stop-error">
            <span>{t("canvas.stopFailed", { error: p.stop.error })}</span>
            <Button kind="secondary" onClick={p.onPauseAll} testId="canvas-pause-all">
              {t("canvas.pauseAll")}
            </Button>
          </div>
        )}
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
            <div className="you" data-testid="job-goal">
              {j.goal}
            </div>
            <div className="steps" data-testid="job-timeline">
              {day && <span className="mut">{day}</span>}
              {chips.map((c, i) => (
                <Fragment key={i}>
                  {i > 0 && <Chevron />}
                  <span className={c.cls}>{c.text}</span>
                </Fragment>
              ))}
            </div>
            <Steps p={p} j={j} />
            <div className="prose" data-testid="job-summary">
              <p>{j.summary}</p>
            </div>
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
          {p.kind === "job" && j.again && (
            <button type="button" className="chip first" aria-expanded={p.panel === "again"} onClick={() => toggle("again")} data-testid="job-again">
              {t("job.again", { when: j.again })}
            </button>
          )}
          {p.kind === "job" && (
            <button type="button" className="chip" aria-expanded={p.hood} onClick={p.onHood} data-testid="job-hood">
              {p.hood ? t("job.hoodClose") : t("job.hoodOpen")}
            </button>
          )}
        </div>
        {p.panel === "again" && p.routine.form && (
          <div className="jobfix brain" data-testid="job-again-panel">
            <p className="hint" data-testid="job-again-hint">
              {t("job.againHint")}
            </p>
            <RoutineFormView p={{ ui: p.routine, dispatch: p.onRoutine, onAdd: p.onAddRoutine }} f={p.routine.form} />
          </div>
        )}
        {p.routine.error && (
          <p className="msg err" role="alert" data-testid="job-again-error">
            {p.routine.error}
          </p>
        )}
        {p.routineAdded && (
          <p className="hint" role="status" data-testid="job-again-added">
            {t("job.againAdded")}
          </p>
        )}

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

export function JobCanvas({ canvas, covers = false }: { canvas: CanvasRef; covers?: boolean }) {
  const s = useStore();
  // A page opened from a canvas that covers the page would stay hidden under it, so the canvas closes; beside the page it stays
  // open (CodeRabbit on #527).
  const goTo = (page: "needs" | "team") => {
    s.openPage(page);
    if (covers) s.closeCanvas();
  };
  const id = canvas.job;
  const conn = useConnection();
  const [state, setState] = useState<Load<Job>>(LOADING);
  const [hood, setHood] = useState(false);
  const [openStep, setOpenStep] = useState<number | null>(null);
  const [allSteps, setAllSteps] = useState(false);
  const [panel, setPanel] = useState<JobPanel | null>(null);
  const [wrong, wrongDispatch] = useReducer(wrongReduce, WRONG_START);
  const [routine, routineDispatch] = useReducer(routinesReduce, ROUTINES_START);
  const [routineAdded, setRoutineAdded] = useState(false);
  const [replay, setReplay] = useState<ReplayUi>(REPLAY_START);
  const asking = useRef(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [copy, setCopy] = useState<"idle" | "done" | "failed">("idle");
  const [copyDraft, setCopyDraft] = useState<"idle" | "done" | "failed">("idle");
  const [stopping, setStopping] = useState(false);
  const [stopNote, setStopNote] = useState<"stopped" | "already" | null>(null);
  const [stopError, setStopError] = useState<string | null>(null);
  // A stop has the job read again, whatever the runtime answered, so the canvas shows what it now holds.
  const [redo, setRedo] = useState<RedoState>(REDO_IDLE);
  // The job the canvas shows now, for a redo that settles after the person moved to another one.
  const shown = useRef<string | null>(id);
  shown.current = id;
  // Each ask to do it again reads the job once more when it ends, so the canvas shows the new draft, or what the read says now.
  const [reads, setReads] = useState(0);
  // Moves on when another job is shown or a new correction starts, so a request still on its way answers nobody (answerGuard).
  const guard = useRef(answerGuard()).current;
  // The layout as the latest render has it: an answer that lands after the layout moved reads this, not the render that sent it.
  const coversNow = useRef(covers);
  coversNow.current = covers;
  // The panel the latest render shows, for a save that settles after another panel was opened.
  const panelNow = useRef<JobPanel | null>(null);
  // A correction's own: reopening Something was wrong moves only this on, so a Stop, a replay or a routine still on its way keeps its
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
  panelNow.current = panel;
  // Pausing or resuming the team moves a running job to paused and back, so the canvas reads the job again.
  const paused = s.bots.some((b) => b.paused);

  // Every read of the job moves this on, so a re-read still on its way when a newer read starts (the one Stop or a redo asks
  // for) is dropped when it lands: an old "working" never replaces the "stopped" that came after it (CodeRabbit on #527).
  const readGen = useRef(0);

  // CanvasHost draws one of these per job (its key), so another job starts afresh, from its loading state, with no panel open.
  useEffect(() => {
    const gen = ++readGen.current;
    let live = true;
    void load(() => getStore().actions.missionJob(id)).then((r) => {
      // A poll that started after this read is newer, so a slow answer here never replaces it (CodeRabbit on #527).
      if (live && readGen.current === gen) setState(r);
    });
    return () => {
      live = false;
    };
  }, [id, paused, reads]);

  // A job that could not be read stays unavailable, with nothing left to read it again, so the connection coming back reads it once
  // more (CodeRabbit on #527). Only the read: a Stop that failed is not tried again.
  const wasOpen = useRef(conn.open);
  useEffect(() => {
    if (conn.open && !wasOpen.current && state.kind === "unavailable") setReads((n) => n + 1);
    wasOpen.current = conn.open;
  }, [conn.open, state.kind]);

  const job = state.kind === "ready" ? state.value : null;
  const who = job ? memberName(s.bots, job.bot) : "";
  const going = job !== null && !jobEnded(job.stage);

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
      void load(() => getStore().actions.missionJob(id))
        .then((r) => {
          if (r.kind === "ready" && shown.current === id && readGen.current === gen) setState(r);
        })
        .finally(() => {
          busy = false;
        });
    }, REREAD_MS);
    return () => clearInterval(h);
  }, [going, id]);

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
      const message = e instanceof Error || (typeof e === "object" && e !== null && "message" in e) ? String((e as { message: unknown }).message) : "";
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
    // The question's thread opens behind a canvas that covers the page, where its answer and its send error could not be seen, so the
    // canvas gives the page back, as a page opened from it does; beside the chat it stays, and a thread that was not made keeps it open
    // (CodeRabbit on #527).
    else if (coversNow.current && sent.to === "thread" && current() && shown.current === jobAsked) s.closeCanvas();
    return !!sent;
  };

  // A shop the person only helps at has its jobs' stops with its owner, and a connected person with no shop has no team to stop.
  const mayStop = canStopJobs(s.shops, runtimeKind() === "http");
  const stopJob = async () => {
    if (!job || stopping) return;
    setStopping(true);
    // a re-read already on its way saw the job before the stop, so it is dropped when it lands; the read after the stop shows it
    readGen.current += 1;
    const current = guard.ticket();
    setStopNote(null);
    setStopError(null);
    try {
      const r = await getStore().actions.missionStop(job.id);
      if (current()) setStopNote(r.already ? "already" : "stopped");
    } catch (e) {
      if (current()) setStopError(isBridgeError(e) && typeof e.message === "string" && e.message ? e.message : t("rt.change.noReply"));
    }
    if (!current()) return;
    setStopping(false);
    setReads((n) => n + 1);
  };

  /** Opens one panel and closes the other. Something was wrong starts afresh once its last correction went; Do this whenever
   *  opens Customize's form filled in from the job, and nothing else: the routine is made only by the form's Add routine. */
  const openPanel = (which: JobPanel | null) => {
    if (which === "wrong" && wrong.sent !== null) {
      correction.next();
      wrongDispatch({ type: "reset" });
    }
    if (which === "again" && job) {
      setRoutineAdded(false);
      routineDispatch({ type: "open" });
      routineDispatch({ type: "set", patch: routineFormFor(job) });
    }
    if (which !== "again") routineDispatch({ type: "close" });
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

  /** Add routine: made by `routine.create` for the shop the switcher shows, exactly as Customize's form makes one. */
  const addRoutine = async () => {
    if (!routine.form || routine.saving) return;
    const form = routine.form;
    routineDispatch({ type: "begin", what: "save" });
    const current = guard.ticket();
    const step = await routineDo(routineCallsFor(s, s.shops.current), [], { what: "save", form });
    if (!current()) return;
    routineDispatch(step.action);
    if (step.action.type === "done") {
      setRoutineAdded(true);
      // The save is settled, but the panel closes only while it is still the routine form: a person who opened Something was wrong
      // meanwhile keeps that form and its focus (CodeRabbit on #615).
      if (panelNow.current === "again") {
        setPanel(null);
        // the form and its focused Add button go: the focus returns to the canvas, as for every other form that closes
        focusInCanvas("job-again");
      }
    }
  };

  const onRoutine = (a: RoutinesAction) => {
    routineDispatch(a);
    if (a.type === "close" && !routine.saving) {
      setPanel(null);
      // Esc in the form closes it, and its focused field goes: the canvas takes the focus, so the next Esc closes the canvas and does not
      // reach the app's Stop (CodeRabbit on #527)
      focusInCanvas("job-again");
    }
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

  return (
    <JobView
      load={state}
      kind={canvas.kind}
      onKind={(kind) => s.openCanvas({ kind, job: id })}
      who={who}
      nowMs={Date.now()}
      onClose={() => s.closeCanvas()}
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
      routine={routine}
      onRoutine={onRoutine}
      onAddRoutine={() => void addRoutine()}
      routineAdded={routineAdded}
      replay={replay}
      onReplay={() => void replayJob()}
      onOpenReplay={(to) => s.openJob(to)}
      onAsk={submit}
      askError={askError}
      scope={chatScope(`job:${id}`, s.shops.current, null, null)}
      onCopy={() => void copyTrace()}
      copy={copy}
      onCopyDraft={() => void copyTheDraft()}
      copyDraft={copyDraft}
      stop={!mayStop ? undefined : { onStop: () => void stopJob(), stopping, note: stopNote, error: stopError }}
      redo={redo}
      onRedo={(change) => {
        if (change === "open") setRedo({ ...REDO_IDLE, open: true });
        else if (change === "cancel") setRedo(REDO_IDLE);
        else void sendRedo();
      }}
      onRedoNote={(note) => setRedo((r) => ({ ...r, note, ...(r.state === "going" ? {} : { state: "idle" as const, message: undefined }) }))}
    />
  );
}
