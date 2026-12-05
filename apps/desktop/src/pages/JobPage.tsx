// A job's page, as the design canvas draws it (Job.dc.html, "A job, two depths"). On top, for the owner: what was asked
// for, how it went from proposal to check, what happened, who it went to, what it cost and how long it took, and three
// ways to go on. Beside it, for developers, under the hood: the same job step by step, every tool call, model and cost.
// It is opened from a job in History, on Home or on a member's page, and returns to where it was opened from.
//
// The page shows what the runtime says of the job and nothing else. A runtime that cannot say (the connected one, for
// now) gets the unavailable state with its own words. The question goes to the member who did the job, through the one path
// Home's ask box uses. The three ways to answer "not yet" (Something was wrong, Do this whenever, Replay as a test) are
// jobActions.ts's, each a short exchange on this page that ends in a step the owner takes on purpose.
import { Fragment, useEffect, useReducer, useRef, useState } from "react";
import "./mission.css";
import { t } from "../i18n";
import type { Job } from "../runtime/mission";
import { getStore, useStore } from "../state/store";
import { ArrowLeft, IconButton } from "../ui";
import { Composer } from "../chat/parts/Composer";
import type { Bot } from "../lib/protocol";
import { MenuPageFrame } from "./MenuPage";
import { sendAsk } from "./home";
import { RoutineFormView } from "./CustomizePage";
import { formKeys } from "./formKeys";
import { answerGuard, rememberStep, replayStep, REPLAY_START, routineFormFor, tellStep, WRONG_START, wrongReduce, type JobPanel, type ReplayUi, type WrongAction, type WrongUi } from "./jobActions";
import { ROUTINES_START, routineCallsFor, routineDo, routinesReduce, type RoutinesAction, type RoutinesUi } from "./routines";
import { initialOf, recipientTag, resultWord, satangText, timeline, tokensText, tookText, traceRows, traceText, traceTotal } from "./job";
import { LOADING, load, type Load } from "./load";
import { Loading } from "./Loading";
import { Icon } from "../ui/icons";
import { memberName } from "../lib/lead";

export interface JobViewProps {
  load: Load<Job>;
  /** the member who does the job, as the app names them */
  who: string;
  nowMs: number;
  onBack: () => void;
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
  onCopy: () => void;
  /** how the last Copy trace went */
  copy: "idle" | "done" | "failed";
}

/** The question as the member reads it: the owner's words, with the job they are about. */
export const jobQuestion = (title: string, question: string): string => t("job.askAbout", { title, question: question.trim() });

function Chevron() {
  return (
    <Icon name="chevron-right" />
  );
}

/** Something was wrong: first the owner's words for the member, then, once they went, the offer to keep them as something the
 *  team knows. The offer is the owner's to accept, in words they can change first; Not now keeps nothing. */
function WrongPanel({ p, who }: { p: JobViewProps; who: string }) {
  const w = p.wrong;
  const close = () => p.onPanel(null);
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
            <button type="submit" className="btn dark" disabled={w.busy || !w.text.trim()} data-testid="job-wrong-send">
              {t("job.wrongSend", { who })}
            </button>
            <button type="button" className="btn" disabled={w.busy} onClick={close} data-testid="job-wrong-cancel">
              {t("job.cancel")}
            </button>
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
              onKeyDown={formKeys(() => p.onWrong({ type: "declined" }))}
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
                <button type="submit" className="btn dark" disabled={w.busy || !w.keep.trim()} data-testid="job-remember">
                  {t("job.remember")}
                </button>
                <button type="button" className="btn" disabled={w.busy} onClick={() => p.onWrong({ type: "declined" })} data-testid="job-remember-no">
                  {t("job.notNow")}
                </button>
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

export function JobView(p: JobViewProps) {
  const job = p.load.kind === "ready" ? p.load.value : null;
  const back = (
    <IconButton label={t("page.back")} className="head-back" onClick={p.onBack} data-testid="page-back">
      <ArrowLeft />
    </IconButton>
  );
  const frame = (body: React.ReactNode, acts?: React.ReactNode) => (
    <MenuPageFrame page="job" title={job?.title ?? t("job.title")} lead={back} middle={job && p.who ? <span className="tag">{p.who}</span> : undefined} acts={acts}>
      {body}
    </MenuPageFrame>
  );

  if (p.load.kind === "loading")
    return frame(
      <Loading label={t("job.loading")} testId="job-loading" strip={false} />,
    );
  if (p.load.kind === "unavailable")
    return frame(
      <div className="jobv-off" role="alert" data-testid="job-unavailable">
        <h2>{t("job.unavailable")}</h2>
        <p>{p.load.message}</p>
      </div>,
    );

  const j = p.load.value;
  // The key the box keeps its unsent words under (drafts.ts): this job's, so a half-typed question about one job is not offered on another.
  const askBot: Bot = { name: `job:${j.id}`, display_name: p.who, is_default: false, model: "", provider: "", description: "", status: "online", running: false };
  const { day, chips } = timeline(j.steps, p.nowMs);
  const rows = traceRows(j.trace);
  const total = traceTotal(j.trace);
  const going = j.recipients.some((r) => r.status === "waiting");
  const toggle = (which: JobPanel) => p.onPanel(p.panel === which ? null : which);

  return frame(
    <div className="jobv" data-arrive="job" data-arrive-rows=".to .rowl, .trace .tr:not(.total)" data-testid="job-body">
      <div className="main">
        <div className="col">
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
          <div className="prose" data-testid="job-summary">
            <p>{j.summary}</p>
          </div>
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
          <div className="acrow">
            <span>
              <span className="mut">{t("job.cost")}</span> <span className="v" data-testid="job-cost">{satangText(j.costSatang)}</span>
            </span>
            {j.tookSeconds !== null && (
              <span>
                <span className="mut">{t("job.took")}</span> <span className="v" data-testid="job-took">{tookText(j.tookSeconds)}</span>
              </span>
            )}
            <button type="button" className="chip first" aria-expanded={p.panel === "wrong"} onClick={() => toggle("wrong")} data-testid="job-wrong">
              {t("job.wrong")}
            </button>
            {j.again && (
              <button type="button" className="chip" aria-expanded={p.panel === "again"} onClick={() => toggle("again")} data-testid="job-again">
                {t("job.again", { when: j.again })}
              </button>
            )}
          </div>
          {p.panel === "wrong" && <WrongPanel p={p} who={p.who} />}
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
        </div>
        {/* The chat's own box (item 306), not a second one: the same surface, Send and keys as Home's and every member's. Its
            words go to the member who did the job, about this job, through the one send path (sendAsk). A send that could not go
            answers false, so the box keeps what was typed and the reason shows under it. */}
        <div className="ask follow" data-testid="job-ask-box">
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
            onSendFiles={undefined}
            onStop={() => undefined}
          />
          {p.askError && (
            <p className="err" role="alert" data-testid="job-ask-error">
              {t("card.notSent", { error: p.askError })}
            </p>
          )}
        </div>
      </div>
      {p.hood && (
        <aside className="side2" aria-label={t("job.hood")} data-testid="job-hoodpanel">
          <div className="hoodh">
            <h2 className="h2">{t("job.hood")}</h2>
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
            <button type="button" className="btn" onClick={p.onCopy} data-testid="job-copy">
              {t("job.copy")}
            </button>
            <button type="button" className="btn" disabled={p.replay.busy} title={t("job.replayHint")} onClick={p.onReplay} data-testid="job-replay">
              {t("job.replay")}
            </button>
          </div>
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
        </aside>
      )}
    </div>,
    <button type="button" className="btn" aria-expanded={p.hood} onClick={p.onHood} data-testid="job-hood">
      {p.hood ? t("job.hoodClose") : t("job.hoodOpen")}
    </button>,
  );
}

export function JobPage() {
  const s = useStore();
  const id = s.ui.job;
  const [state, setState] = useState<Load<Job>>(LOADING);
  const [hood, setHood] = useState(true);
  const [panel, setPanel] = useState<JobPanel | null>(null);
  const [wrong, wrongDispatch] = useReducer(wrongReduce, WRONG_START);
  const [routine, routineDispatch] = useReducer(routinesReduce, ROUTINES_START);
  const [routineAdded, setRoutineAdded] = useState(false);
  const [replay, setReplay] = useState<ReplayUi>(REPLAY_START);
  const asking = useRef(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [copy, setCopy] = useState<"idle" | "done" | "failed">("idle");
  // Moves on when another job is shown or a new correction starts, so a request still on its way answers nobody (answerGuard).
  const guard = useRef(answerGuard()).current;
  // Pausing or resuming the team moves a running job to paused and back, so the page reads the job again.
  const paused = s.bots.some((b) => b.paused);

  useEffect(() => {
    setState(LOADING);
    guard.next();
    setPanel(null);
    wrongDispatch({ type: "reset" });
    setRoutineAdded(false);
    routineDispatch({ type: "reset" });
    setReplay(REPLAY_START);
    setCopy("idle");
  }, [id, guard]);
  useEffect(() => {
    // A page opened with no job to show says so, in the runtime's own "not here" words, instead of waiting for ever.
    if (!id) {
      setState({ kind: "unavailable", code: "not_found", message: t("rt.notFound") });
      return;
    }
    let live = true;
    void load(() => getStore().actions.missionJob(id)).then((r) => {
      if (live) setState(r);
    });
    return () => {
      live = false;
    };
  }, [id, paused]);

  const job = state.kind === "ready" ? state.value : null;

  const submit = async (text: string): Promise<boolean> => {
    const words = text.trim();
    if (!job || !words || asking.current) return false;
    asking.current = true;
    setAskError(null);
    // The store reports a failed request only through lastError: clear it, then look after the call, as Home does.
    const store = getStore();
    store.dispatch({ type: "error", message: null });
    const sent = await sendAsk(s, { to: "thread", bot: job.bot }, jobQuestion(job.title, words));
    asking.current = false;
    if (!sent) setAskError(store.getState().lastError || t("card.notTaken"));
    return !!sent;
  };

  /** Opens one panel and closes the other. Something was wrong starts afresh once its last correction went; Do this whenever
   *  opens Customize's form filled in from the job, and nothing else: the routine is made only by the form's Add routine. */
  const openPanel = (which: JobPanel | null) => {
    if (which === "wrong" && wrong.sent !== null) {
      guard.next();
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

  /** The correction goes to the member who did the job, in a thread about it, through the path the ask box uses. The page stays
   *  where it is, so the offer to remember can follow. */
  const tell = async () => {
    const words = wrong.text.trim();
    if (!job || !words || wrong.busy) return;
    wrongDispatch({ type: "begin" });
    const current = guard.ticket();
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
    const current = guard.ticket();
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
      setPanel(null);
    }
  };

  const onRoutine = (a: RoutinesAction) => {
    routineDispatch(a);
    if (a.type === "close" && !routine.saving) setPanel(null);
  };

  const replayJob = async () => {
    if (!job || replay.busy) return;
    setReplay({ busy: true, made: null, error: null });
    const current = guard.ticket();
    const step = await replayStep(getStore().actions, job.id);
    if (current()) setReplay(step);
  };

  const copyTrace = async () => {
    if (!job) return;
    const ok = await (navigator.clipboard?.writeText(traceText(job)).then(
      () => true,
      () => false,
    ) ?? Promise.resolve(false));
    setCopy(ok ? "done" : "failed");
  };

  return (
    <JobView
      load={state}
      who={job ? memberName(s.bots, job.bot) : ""}
      nowMs={Date.now()}
      onBack={() => s.closeSettings()}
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
      onCopy={() => void copyTrace()}
      copy={copy}
    />
  );
}
