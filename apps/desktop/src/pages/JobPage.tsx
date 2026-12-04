// A job's page, as the design canvas draws it (Job.dc.html, "A job, two depths"). On top, for the owner: what was asked
// for, how it went from proposal to check, what happened, who it went to, what it cost and how long it took, and three
// ways to go on. Beside it, for developers, under the hood: the same job step by step, every tool call, model and cost.
// It is opened from a job in History, on Home or on a member's page, and returns to where it was opened from.
//
// The page shows what the runtime says of the job and nothing else. A runtime that cannot say (the connected one, for
// now) gets the unavailable state with its own words. An action that is not wired yet says "not yet" when pressed; the
// question goes to the member who did the job, or to whoever the runtime names (Buddy on Connected, where a member has no
// conversations), through the one path Home's ask box uses. A job the runtime says can be done again offers Do it again with a
// note (item 238g), sent once and read again when it ends.
import { Fragment, useEffect, useRef, useState } from "react";
import "./mission.css";
import { t } from "../i18n";
import { holdImeEnter } from "../lib/ime";
import type { Job } from "../runtime/mission";
import { getStore, useStore } from "../state/store";
import { ArrowLeft, IconButton } from "../ui";
import { MenuPageFrame } from "./MenuPage";
import { sendAsk } from "./home";
import { initialOf, recipientTag, resultWord, satangText, timeline, tokensText, tookText, traceRows, traceText, traceTotal } from "./job";
import { LOADING, load, type Load } from "./load";
import { Loading } from "./Loading";
import { Icon } from "../ui/icons";

/** The actions that do nothing yet. They say so when pressed instead of pretending. */
export type Unwired = "wrong" | "again" | "replay";

export interface JobViewProps {
  load: Load<Job>;
  /** the member who does the job, as the app names them */
  who: string;
  nowMs: number;
  onBack: () => void;
  /** Under the hood is open */
  hood: boolean;
  onHood: () => void;
  /** the action pressed that is not wired yet: its "not yet" line shows */
  unwired: Unwired | null;
  onUnwired: (which: Unwired) => void;
  /** the question typed about the job, and why the last one did not go (the box keeps its words) */
  ask: string;
  onAsk: (text: string) => void;
  onSubmitAsk: () => void;
  askError?: string | null;
  asking?: boolean;
  onCopy: () => void;
  /** how the last Copy trace went */
  copy: "idle" | "done" | "failed";
  /** Do it again with a note, for a job whose view says `redo`: the note box, and how the last ask went */
  redo?: RedoState;
  onRedo?: (change: "open" | "cancel" | "send") => void;
  onRedoNote?: (note: string) => void;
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
  return (
    <Icon name="chevron-right" />
  );
}
function SendGlyph() {
  return (
    <Icon name="arrow-up" />
  );
}

/** Do it again with a note: the button, then the note box with Ask again and Cancel, and how the last ask went. While the member
 *  works the box cannot be sent again, since a second ask would start a second run. */
function RedoBox(p: { redo: RedoState; who: string; onRedo?: JobViewProps["onRedo"]; onRedoNote?: JobViewProps["onRedoNote"] }) {
  const going = p.redo.state === "going";
  return (
    <div className="redo" data-testid="job-redo-box">
      {!p.redo.open ? (
        <button type="button" className="chip" onClick={() => p.onRedo?.("open")} data-testid="job-redo">
          {t("job.redo")}
        </button>
      ) : (
        <form
          className="ask follow"
          onKeyDown={holdImeEnter}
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
            value={p.redo.note}
            placeholder={t("job.redo.note")}
            disabled={going}
            onChange={(e) => p.onRedoNote?.(e.target.value)}
            data-testid="job-redo-note"
          />
          <div className="askrow">
            <button type="button" className="btn" disabled={going} onClick={() => p.onRedo?.("cancel")} data-testid="job-redo-cancel">
              {t("job.redo.cancel")}
            </button>
            <button type="submit" className="btn pri" disabled={going || !p.redo.note.trim()} data-testid="job-redo-send">
              {t("job.redo.send")}
            </button>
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
  const { day, chips } = timeline(j.steps, p.nowMs);
  const rows = traceRows(j.trace);
  const total = traceTotal(j.trace);
  const going = j.recipients.some((r) => r.status === "waiting");
  const unwiredLabel = p.unwired === "wrong" ? t("job.wrong") : p.unwired === "again" ? t("job.again", { when: j.again ?? "" }) : p.unwired === "replay" ? t("job.replay") : "";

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
            <button type="button" className="chip first" onClick={() => p.onUnwired("wrong")} data-testid="job-wrong">
              {t("job.wrong")}
            </button>
            {j.again && (
              <button type="button" className="chip" onClick={() => p.onUnwired("again")} data-testid="job-again">
                {t("job.again", { when: j.again })}
              </button>
            )}
          </div>
          {j.redo && p.redo && (
            <RedoBox redo={p.redo} who={p.who || j.bot} onRedo={p.onRedo} onRedoNote={p.onRedoNote} />
          )}
          {p.unwired && (
            <p className="hint" role="status" data-testid="job-notyet">
              {t("job.notYet", { action: unwiredLabel })}
            </p>
          )}
        </div>
        <form
          className="ask follow"
          onKeyDown={holdImeEnter}
          onSubmit={(e) => {
            e.preventDefault();
            p.onSubmitAsk();
          }}
        >
          <label className="vh" htmlFor="job-follow">
            {t("job.ask")}
          </label>
          <input
            id="job-follow"
            className="askin"
            type="text"
            autoComplete="off"
            value={p.ask}
            placeholder={t("job.ask")}
            onChange={(e) => p.onAsk(e.target.value)}
            data-testid="job-ask"
          />
          <div className="askrow">
            <button type="submit" className="send" aria-label={t("cmp.send")} title={t("cmp.send")} disabled={!p.ask.trim() || p.asking} data-testid="job-ask-send">
              <SendGlyph />
            </button>
          </div>
          {p.askError && (
            <p className="err" role="alert" data-testid="job-ask-error">
              {t("card.notSent", { error: p.askError })}
            </p>
          )}
        </form>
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
            <button type="button" className="btn" onClick={() => p.onUnwired("replay")} data-testid="job-replay">
              {t("job.replay")}
            </button>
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
  const [unwired, setUnwired] = useState<Unwired | null>(null);
  const [ask, setAsk] = useState("");
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [copy, setCopy] = useState<"idle" | "done" | "failed">("idle");
  const [redo, setRedo] = useState<RedoState>(REDO_IDLE);
  // The job the page shows now, for a redo that settles after the person moved to another one.
  const shown = useRef<string | null>(id);
  shown.current = id;
  // Each ask to do it again reads the job once more when it ends, so the page shows the new draft, or what the read says now.
  const [reads, setReads] = useState(0);
  // Pausing or resuming the team moves a running job to paused and back, so the page reads the job again.
  const paused = s.bots.some((b) => b.paused);

  useEffect(() => {
    setState(LOADING);
    setUnwired(null);
    setCopy("idle");
    setRedo(REDO_IDLE);
  }, [id]);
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
  }, [id, paused, reads]);

  const job = state.kind === "ready" ? state.value : null;
  const who = job ? (s.bots.find((b) => b.name === job.bot)?.display_name ?? job.bot) : "";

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

  const submit = async () => {
    const words = ask.trim();
    if (!job || !words || asking) return;
    setAsking(true);
    setAskError(null);
    // The store reports a failed request only through lastError: clear it, then look after the call, as Home does.
    const store = getStore();
    store.dispatch({ type: "error", message: null });
    // A new conversation with whoever the runtime says takes questions about the job: the member, or Buddy on Connected, where a
    // member has no conversations.
    const sent = await sendAsk(s, { to: "thread", bot: job.askTo ?? job.bot }, jobQuestion(job.title, words));
    setAsking(false);
    if (sent) setAsk("");
    else setAskError(store.getState().lastError || t("card.notTaken"));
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
      who={who}
      nowMs={Date.now()}
      onBack={() => s.closeSettings()}
      hood={hood}
      onHood={() => setHood((h) => !h)}
      unwired={unwired}
      onUnwired={setUnwired}
      ask={ask}
      onAsk={(words) => {
        setAsk(words);
        setAskError(null);
      }}
      onSubmitAsk={() => void submit()}
      askError={askError}
      asking={asking}
      onCopy={() => void copyTrace()}
      copy={copy}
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
