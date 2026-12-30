// The one activity line per turn (design rule 6). Tool/skill calls never get their own timeline rows:
// while the turn runs, this line's text slides up in place; when it ends it collapses to
// "Worked for 2m 41s · 6 steps" and a click opens one detail row per step.
import { useLanded } from "../parts/arrival";
import { useRef, useState } from "react";
import type { SlotProps } from "../../features";
import type { ModelCall } from "../../lib/protocol";
import type { Turn } from "../../state/types";
import { liveLabel, subagentEnded, THINKING, WORKING } from "../../state/store";
import { CapsuleGlyph, ChevronRight, Spinner, capsuleOf } from "../../ui";
import { elapsed } from "../../app/time";
import { useClock } from "../../app/clock";
import { t as tr } from "../../i18n";
import { FanoutCard } from "./Subagents";
import { rowMs } from "./SubagentLine";
import { StepRow } from "./StepRow";
import { PlanList, ThinkingText } from "./Work";
import { isLaneChat } from "../../code/laneStore";
import { useCodeView } from "../../code/codeView";
import { ownerLane } from "../../code/ownerLane";
import { stepCount, turnLineState, turnSummary } from "./turnLine";
import { usageWords } from "../parts/costWords";
import { foldId, releaseFold, useFinding, useForced } from "../find/folds";
import "./activity.css";

export { StepRow } from "./StepRow";

/** A fan-out still counts as running this long after its last event, though its turn ended (background). */
const FANOUT_QUIET_MS = 10 * 60_000;

export const slot = "activity";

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
const groupDigits = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** Token breakdown for one model-call trace row (item 247c). Never shows baht or currency estimates. */
export function callTokensText(call: ModelCall): string {
  if (call.input_tokens !== undefined && call.output_tokens !== undefined) {
    return tr("act.callInOut", { in: groupDigits(call.input_tokens), out: groupDigits(call.output_tokens) });
  }
  if (call.input_tokens !== undefined) return tr("act.callIn", { n: groupDigits(call.input_tokens) });
  if (call.output_tokens !== undefined) return tr("act.callOut", { n: groupDigits(call.output_tokens) });
  return "";
}

/** True once the turn has streamed visible answer text after its latest tool cut. */
export function turnAnswerStarted(turn: Pick<Turn, "streaming" | "cut">): boolean {
  return turn.streaming.slice(turn.cut ?? 0).trim().length > 0;
}

/** True while a live turn has an active tool step in flight. */
export function turnToolRunning(turn: Pick<Turn, "steps">): boolean {
  return turn.steps.some((s) => s.endedAt === undefined);
}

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
  // what the details show: a delegate_task that handed out dag parts is one row per part; per-call model trace rows
  // (item 247c) open inside the same developer-view trace drawer
  const n = stepCount(t);
  const calls = t.calls ?? [];
  const state = turnLineState(t, live);
  // Kit's note (item 251c): in a lane's owner's view the line is one line of what the turn did and does not open. Its commands, file
  // diffs, thinking, todo list and subagents are the developer's to read, so none of them is drawn, folded or not. Only a lane has an
  // owner's view: Buddy's and every other chat draw as they always did.
  const owner = ownerLane(useCodeView(), isLaneChat(bot));
  // what the capsule says of a turn that is working; a turn that waits on a card takes the amber dot below before it, and one that failed or
  // ended has none (capsuleOf)
  const capsule = live ? capsuleOf(t) : null;
  const canOpen = (n > 0 || calls.length > 0) && !owner;
  // Track whether this turn's thinking phase is actively streaming so ThinkingText runs its live timer only during
  // reasoning, auto-folds once a tool call or visible answer starts, and never flickers open when `message` clears
  // `t.streaming` just before `turn.end`.
  const thinkingLen = t.thinking?.length ?? 0;
  const answerNow = turnAnswerStarted(t);
  const toolNow = turnToolRunning(t);
  const stepCountNow = t.steps.length;
  const thinkTrackRef = useRef({
    turnId: t.id,
    thinkingLen,
    stepCount: stepCountNow,
    resumed: false,
    everWaited: waiting,
    answeredAtStep: answerNow ? stepCountNow : -1,
  });
  if (thinkTrackRef.current.turnId !== t.id) {
    thinkTrackRef.current = {
      turnId: t.id,
      thinkingLen,
      stepCount: stepCountNow,
      resumed: false,
      everWaited: waiting,
      answeredAtStep: answerNow ? stepCountNow : -1,
    };
  } else {
    if (stepCountNow !== thinkTrackRef.current.stepCount) {
      thinkTrackRef.current.stepCount = stepCountNow;
      thinkTrackRef.current.resumed = false;
    }
    if (waiting) {
      thinkTrackRef.current.everWaited = true;
    }
    if (waiting || !live || toolNow) {
      thinkTrackRef.current.resumed = false;
    }
    if (answerNow) {
      thinkTrackRef.current.answeredAtStep = stepCountNow;
      thinkTrackRef.current.resumed = false;
    }
    if (thinkingLen > thinkTrackRef.current.thinkingLen) {
      thinkTrackRef.current.thinkingLen = thinkingLen;
      if (live && !waiting && !toolNow && !answerNow) {
        thinkTrackRef.current.resumed = true;
      }
    }
  }
  const answerStarted = answerNow || thinkTrackRef.current.answeredAtStep === stepCountNow;
  // Require `t.status === THINKING` (not `""`) for initial thinking because `doneWaiting` resets `t.status` to `""`
  // when a pre-step approval/clarify card settles; only fresh thinking deltas resume it afterwards.
  const thinkingLive =
    live &&
    !waiting &&
    !!t.thinking &&
    t.endedAt === undefined &&
    t.outcome === undefined &&
    !answerStarted &&
    !toolNow &&
    (stepCountNow === 0 ? t.status === THINKING || thinkTrackRef.current.resumed : thinkTrackRef.current.resumed);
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
      {!owner && t.thinking && (
        <ThinkingText
          key={t.id}
          text={t.thinking}
          live={thinkingLive}
          now={now}
          startedAt={stepCountNow === 0 && !thinkTrackRef.current.everWaited ? t.startedAt : undefined}
        />
      )}
      {!owner && t.fanouts?.map((f) => (
        <FanoutCard key={f.key} fan={f} live={live || now - f.updatedAt < FANOUT_QUIET_MS} bot={bot} />
      ))}
      {(shown || finding) && canOpen && (
        <div className="act-det" data-testid="activity-details" hidden={!shown} {...(finding ? { "data-find-folded": "", "data-fold": fold } : {})}>
          {t.steps.map((s) => (
            <StepRow key={s.id} step={s} live={live} now={now} />
          ))}
          {calls.map((call, idx) => (
            <div
              key={call.id}
              className={`act-step act-call${idx === 0 && t.steps.length > 0 ? " act-call-first" : ""}`}
              data-testid="activity-model-call"
              data-call-id={call.id}
            >
              <span className="k">{tr("act.modelCall", { n: idx + 1 })}</span>
              {call.model && (
                <code className="v" title={call.model}>
                  {call.model}
                </code>
              )}
              <span className="s" data-testid="activity-model-call-tokens">
                {callTokensText(call)}
              </span>
            </div>
          ))}
        </div>
      )}
      {/* the agent's todo list: under the step rows, so a click on the line opens the steps right below it */}
      {!owner && t.plan && t.plan.length > 0 && <PlanList items={t.plan} />}
    </div>
  );
}
