// The one activity line per turn (design rule 6). Tool/skill calls never get their own timeline rows:
// while the turn runs, this line's text slides up in place; when it ends it collapses to
// "Worked for 2m 41s · 6 steps" and a click opens one detail row per step.
import { useLanded } from "../parts/arrival";
import { useState, type KeyboardEvent } from "react";
import type { SlotProps } from "../../features";
import { getStore, liveLabel, subagentEnded, THINKING, WORKING, type Step } from "../../state/store";
import { CapsuleGlyph, ChevronRight, Spinner, capsuleOf } from "../../ui";
import { elapsed } from "../../app/time";
import { useClock } from "../../app/clock";
import { t, t as tr, tx, type Key } from "../../i18n";
import { FanoutCard, rowMs } from "./Subagents";
import { DiffView, PlanList, ThinkingText } from "./Work";
import { isLaneChat } from "../../code/laneStore";
import { useCodeView } from "../../code/codeView";
import { ownerLane } from "../../code/ownerLane";
import { turnLineState, turnSummary } from "./turnLine";
import { usageWords } from "../parts/costWords";
import { foldId, releaseFold, useFinding, useForced } from "../find/folds";
import "./activity.css";

/** A fan-out still counts as running this long after its last event, though its turn ended (background). */
const FANOUT_QUIET_MS = 10 * 60_000;

export const slot = "activity";

/** Plain verbs for the detail rows. Unknown tools read as their own name, with underscores spaced. */
const VERBS: Record<string, Key> = {
  terminal: "act.ran",
  read_file: "act.read",
  search_files: "act.searched",
  web_search: "act.searchedWeb",
  web_extract: "act.read",
  write_file: "act.edited",
  patch: "act.edited",
  delegate_task: "act.asked",
  skill_view: "act.usedSkill",
  skill_use: "act.usedSkill",
  browser_navigate: "act.opened",
};
const stepVerb = (name: string) => (VERBS[name] ? tr(VERBS[name]) : name.replace(/_/g, " "));
const DAG_STATUS: Record<string, Key> = { failed: "act.dag.failed", working: "act.dag.working", stopped: "act.dag.stopped", returned: "act.dag.returned" };
/** Code-like details (commands, paths, URLs) render in mono; prose (a subagent's goal) stays text. */
const isCode = (name: string) => !["delegate_task", "web_search"].includes(name);

/** Step duration: "0.4s" under a second, else "38s" / "2m 41s". */
function stepTime(ms: number): string {
  return ms < 1000 ? `${(Math.max(0, ms) / 1000).toFixed(1)}s` : elapsed(ms);
}

interface Label {
  verb: string;
  code?: string;
}

/** A placeholder status word the store keeps in English, said in the current language. */
const shownLabel = (l: Label): Label => (l.verb === WORKING ? { ...l, verb: tr("act.working") } : l.verb === THINKING ? { ...l, verb: tr("row.thinking") } : l);

const labelText = (l: Label) => (l.code ? `${l.verb} ${l.code}` : l.verb);

/** How much of a command the live line shows: a glance, not the whole line across the chat (full text on hover). */
const CODE_MAX = 24;
const clipCode = (l: Label): Label => (l.code && l.code.length > CODE_MAX ? { ...l, code: `${l.code.slice(0, CODE_MAX - 1).trimEnd()}…` } : l);

function LabelView({ label }: { label: Label }) {
  return (
    <>
      {label.verb}
      {label.code && (
        <>
          {" "}
          <code>{label.code}</code>
        </>
      )}
    </>
  );
}

/** Old text moves up and fades, new text rises from below (one step of the board's Roll, activity.css; still under
 *  reduced motion). */
function Ticker({ label, still = false }: { label: Label; still?: boolean }) {
  const text = labelText(label);
  const [cur, setCur] = useState({ label, text, k: 0 });
  const [prev, setPrev] = useState<{ label: Label; k: number } | null>(null);
  if (text !== cur.text) {
    setPrev({ label: cur.label, k: cur.k });
    setCur({ label, text, k: cur.k + 1 });
  }
  return (
    <span className={`act-tick${still ? "" : " mo-shimmer"}`}>
      {prev && (
        <span key={`p${prev.k}`} className="act-tick-t out" aria-hidden onAnimationEnd={() => setPrev(null)}>
          <LabelView label={prev.label} />
        </span>
      )}
      <span key={`c${cur.k}`} className={`act-tick-t${cur.k > 0 ? " in" : ""}`} data-testid="activity-text">
        <LabelView label={cur.label} />
      </span>
    </span>
  );
}

/** "Assigned `t8-site` to a subagent · working": one plain line per dag part a delegate_task handed out. The
 *  status is read-only (nothing here reassigns); the run link opens the Runs tab on that run. */
function DagRows({ step, live }: { step: Step; live: boolean }) {
  const running = step.endedAt === undefined;
  const status = step.stopped ? "stopped" : step.ok === false ? "failed" : running ? (live ? "working" : "stopped") : "returned";
  return (
    <>
      {step.dag!.map((d) => (
        <div key={`${d.run}/${d.node}`} className={`act-step act-dag${step.ok === false ? " fail" : ""}`} data-testid="activity-dag">
          <span className="v prose">
            {tx("act.assigned", { node: <code>{d.node}</code> })}
          </span>
          <span className={`act-dag-st ${status}`} data-testid="activity-dag-status">
            {tr(DAG_STATUS[status])}
          </span>
          <button
            type="button"
            className="act-dag-open"
            onClick={() => getStore().actions.openRun(d.run)}
            data-testid="activity-dag-open"
            title={t("plans.open", { name: d.run })}
          >
            {d.run}
          </button>
        </div>
      ))}
    </>
  );
}

/** A stopped step's time: how long it had run at Stop, or, when the agent later said it finished, that it kept
 *  running and how long the command ran in all (from its own start, by the agent's count). */
function stoppedTime(step: Step, ms: number): string {
  if (!step.late) return stepTime(ms);
  return tr(step.late.ok ? "act.stepLate" : "act.stepLateFailed", { t: stepTime(step.late.ms) });
}

/** One step row. `io` (a read-only session view, `src/harness/AgentChat`): the call's full input and result, shown
 *  under the row when it is opened, the way a file edit opens to its diff. */
export function StepRow({ step, live, now, io }: { step: Step; live: boolean; now: number; io?: { input: string; result: string } }) {
  // a file edit that carries its change opens to it (closed by default: a long change never moves the chat)
  const [diffOpen, setDiffOpen] = useState(false);
  if (step.name === "delegate_task" && step.dag?.length) return <DagRows step={step} live={live} />;
  const stopped = !!step.stopped;
  const failed = step.ok === false && !stopped;
  const running = step.endedAt === undefined;
  const ms = (step.endedAt ?? now) - step.startedAt;
  const diff = step.diff?.length ? step.diff : null;
  const opens = !!diff || !!io;
  const row = (
    <div
      className={`act-step${failed ? " fail" : ""}${stopped ? " stopped" : ""}${opens ? " has-diff" : ""}${diffOpen ? " open" : ""}`}
      data-testid="activity-step"
      data-ok={stopped ? "stopped" : failed ? "false" : running ? "running" : "true"}
      {...(step.late ? { "data-late": step.late.ok ? "done" : "failed" } : {})}
      {...(opens
        ? {
            role: "button",
            tabIndex: 0,
            "aria-expanded": diffOpen,
            onClick: () => setDiffOpen((o) => !o),
            onKeyDown: (e: KeyboardEvent) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setDiffOpen((o) => !o);
              }
            },
          }
        : {})}
    >
      {stopped && <span className="act-ic interrupted" aria-hidden>■</span>}
      <span className="k">{stopped ? tr("act.stoppedVerb") : stepVerb(step.name)}</span>
      {step.detail &&
        (isCode(step.name) ? (
          <code className="v" title={step.detail}>
            {step.detail}
          </code>
        ) : (
          <span className="v prose" title={step.detail}>
            {step.detail}
          </span>
        ))}
      <span className="s" data-testid="activity-step-time">
        {step.untimed ? "" : running && live ? "…" : stopped ? stoppedTime(step, ms) : failed ? tr("act.stepFailed", { t: stepTime(ms) }) : stepTime(ms)}
      </span>
      {opens && (
        <span className="act-chev" aria-hidden>
          <ChevronRight />
        </span>
      )}
    </div>
  );
  if (!opens) return row;
  return (
    <>
      {row}
      {diffOpen && diff && <DiffView files={diff} />}
      {diffOpen && io && (
        <div className="act-io" data-testid="activity-step-io">
          {io.input && <pre className="act-io-in" data-testid="activity-step-input">{io.input}</pre>}
          {io.result && <pre className="act-io-out" data-testid="activity-step-result">{io.result}</pre>}
        </div>
      )}
    </>
  );
}

export default function Activity({ bot, item, live, waiting = false }: SlotProps["activity"]) {
  const t = item.turn;
  const [open, setOpen] = useState(false);
  // The chat's find bar (src/chat/find). While it is open, the steps are drawn even when the line is folded, hidden, so the
  // bar reads them the way it reads every other row; the group a match is in is held open while that match is the current
  // one (`forced`), and let go of when the person moves on. The steps show when the person opened the line or the find
  // holds it, so letting go puts it back as it was: shut if they never opened it, open if they had.
  const fold = foldId(bot, item.id);
  const finding = useFinding(bot);
  const forced = useForced(fold);
  const shown = open || forced;
  // the app's one clock: the elapsed time here and a subagent row's time below read the same instant
  const now = useClock(live);
  const total = elapsed((t.endedAt ?? now) - t.startedAt);
  // while the line names a subagent that is still out ("Asking `Count lines of b.txt`"), its time is that subagent's,
  // the number its row in the card shows; otherwise the turn's
  const last = t.steps[t.steps.length - 1];
  const named = live && last?.name === "delegate_task" && last.endedAt === undefined && liveLabel(t).code === last.detail;
  const sub = named ? t.fanouts?.flatMap((f) => f.subs).find((x) => x.id === last.id && !subagentEnded(x)) : undefined;
  const shownTime = sub ? elapsed(rowMs(sub, now)) : total;
  // what the details show: a delegate_task that handed out dag parts is one row per part
  const n = t.steps.reduce((k, st) => k + (st.name === "delegate_task" && st.dag?.length ? st.dag.length : 1), 0);
  const state = turnLineState(t, live);
  // Kit's note (item 251c): in a lane's owner's view the line is one line of what the turn did and does not open. Its commands, file
  // diffs, thinking, todo list and subagents are the developer's to read, so none of them is drawn, folded or not. Only a lane has an
  // owner's view: Buddy's and every other chat draw as they always did.
  const owner = ownerLane(useCodeView(), isLaneChat(bot));
  // what the capsule says of a turn that is working; a turn that waits on a card takes the amber dot below before it, and one that failed or
  // ended has none (capsuleOf)
  const capsule = live ? capsuleOf(t) : null;
  const canOpen = n > 0 && !owner;
  // the done mark settles only when the turn ended while the person watched, never on a line opened from history
  const landed = useLanded(state === "done");

  let summary = turnSummary(state, total, n, t.error);
  // what the turn used, as its runtime reported (item 247): a lane's trace and a chat's line both end with it, and a turn that reported
  // nothing ends with nothing
  const used = live ? "" : usageWords(t.usage);
  if (used) summary = `${summary} · ${used}`;
  // the developer's line is a button that opens the steps (a line the find holds open is shut by a click, as it looks open: the find lets go of it,
  // and the person's own state is shut); the owner's is a line of words, which a click does nothing to
  const Head = owner ? "div" : "button";
  const headProps = owner
    ? { className: "act-h", "data-testid": "activity-toggle", "data-owner": "" }
    : {
        type: "button" as const,
        className: "act-h",
        "data-testid": "activity-toggle",
        "aria-expanded": canOpen ? shown : undefined,
        disabled: !canOpen,
        onClick: () => {
          if (forced) {
            releaseFold(fold);
            setOpen(false);
          } else setOpen((o) => !o);
        },
      };

  return (
    <div className={`act${shown ? " open" : ""}`} data-testid="activity" data-state={state} data-waiting={waiting || undefined}>
      <Head {...headProps}>
        {state === "live" ? (
          // a turn that waits on a card is not being worked on: a still amber dot, not the spinner, and the line does not shimmer
          waiting ? (
            <span className="act-wait" aria-hidden data-testid="activity-wait" />
          ) : capsule ? (
            // the status capsule's grid takes the spinner's place (item 168), lit for the step the line names; the line's own words
            // are the capsule's word, shimmering beside it. A step that is not one of its five states keeps the spinner.
            <CapsuleGlyph state={capsule} testId="activity-capsule" />
          ) : (
            <Spinner size={11} label={tr("ui.working")} />
          )
        ) : (
          <span className={`act-ic ${state}${landed ? " mo-settle" : ""}`} aria-hidden>
            {state === "done" ? "✓" : state === "error" ? "!" : "■"}
          </span>
        )}
        {live &&
          t.skills.map((s) => (
            <span key={s} className="act-skill" data-testid="activity-skill">
              /{s}
            </span>
          ))}
        {live ? (
          <span className="act-live" title={labelText(shownLabel(liveLabel(t)))}>
            <Ticker label={clipCode(shownLabel(liveLabel(t)))} still={waiting} />
          </span>
        ) : (
          <span className={`act-sum${state === "error" ? " wrap" : ""}`} data-testid="activity-text">
            {summary}
          </span>
        )}
        {live && (
          <span className="act-el" data-testid="activity-elapsed">
            {shownTime}
          </span>
        )}
        {canOpen && (
          <span className="act-chev" aria-hidden>
            <ChevronRight />
          </span>
        )}
      </Head>
      {!owner && t.thinking && <ThinkingText text={t.thinking} />}
      {!owner && t.fanouts?.map((f) => (
        <FanoutCard key={f.key} fan={f} live={live || now - f.updatedAt < FANOUT_QUIET_MS} bot={bot} />
      ))}
      {(shown || finding) && canOpen && (
        <div className="act-det" data-testid="activity-details" hidden={!shown} {...(finding ? { "data-find-folded": "", "data-fold": fold } : {})}>
          {t.steps.map((s) => (
            <StepRow key={s.id} step={s} live={live} now={now} />
          ))}
        </div>
      )}
      {/* the agent's todo list: under the step rows, so a click on the line opens the steps right below it */}
      {!owner && t.plan && t.plan.length > 0 && <PlanList items={t.plan} />}
    </div>
  );
}
