// One subagent row and its timing/waiting helpers, extracted from Subagents.tsx as a leaf module so AgentChat.tsx and
// Activity.slot.tsx can import them without creating a circular dependency through FanoutCard's AgentChat usage.
import { useState } from "react";
import type { ChatItem, SubagentRow } from "../../state/store";
import { askOpen, subagentEnded } from "../../state/store";
import { ChevronRight, ModelIcon } from "../../ui";
import { elapsed } from "../../app/time";
import { t } from "../../i18n";
import { modelName } from "../../runs/format";
import { DiffView } from "./Work";
import { HarnessMark } from "../../harness/HarnessMark";
import { harness, harnessOf } from "../../harness/registry";

const STATE_KEY = {
  queued: "sub.queued",
  running: "sub.running",
  thinking: "sub.thinking",
  done: "sub.done",
  failed: "sub.failed",
  cancelled: "sub.cancelled",
} as const;

/** The first words of a goal, cut at a word near `n` characters. */
function fewWords(goal: string, n = 60): string {
  const s = goal.replace(/\s+/g, " ").trim();
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > n * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.;:]+$/, "")}…`;
}

/** A subagent's time: its own run time when it ended, else counted from when manut first heard of it. */
export const rowMs = (s: SubagentRow, now: number) => (s.seconds !== undefined ? s.seconds * 1000 : (s.endedAt ?? now) - s.startedAt);

/** The subagents whose approval or question is open in `items` (an ask that names its subagent). */
export function waitingSubs(items: ChatItem[] | undefined): Set<string> {
  const out = new Set<string>();
  for (const it of items ?? []) if ((it.kind === "approval" || it.kind === "clarify") && it.subagent?.id && askOpen(items!, it)) out.add(it.subagent.id);
  return out;
}

export function SubagentLine({
  sub,
  now,
  live = true,
  waiting = false,
  onChat,
}: {
  sub: SubagentRow;
  now: number;
  live?: boolean;
  waiting?: boolean;
  /** Open this subagent's session as a chat (src/harness/AgentChat); the row then carries a quiet "Open as chat". */
  onChat?: () => void;
}) {
  const ended = subagentEnded(sub);
  const [open, setOpen] = useState(false);
  // a turn that ended with the child still out and nothing more heard (the bridge dropped, the chat reopened); a
  // child whose ask is open waits on the person, and runs again once it is answered
  const state = !ended && !live ? "stopped" : !ended && waiting ? "waiting" : sub.state;
  const line = ended ? sub.summary : sub.step;
  // its name and its task: "general-purpose · Read a.txt first line"; either alone when the agent gives one
  const title = [sub.name, fewWords(sub.goal)].filter(Boolean).join(" · ") || t("sub.untitled", { n: sub.index + 1 });
  const canOpen = !!(sub.steps?.length || (ended && sub.summary));
  // a CLI session's own subagent is that CLI's; anything else Hermes ran is a Hermes child on some model
  const who = harnessOf({ executor: sub.agent, model: sub.model ?? "hermes" });
  return (
    <div className={`sa-row s-${state}${open ? " open" : ""}`} data-testid="subagent-row" data-state={state} data-sub={sub.id} data-agent={sub.agent}>
      {/* who works: the harness's mark (Hermes for its own children), then a Hermes child's model maker, smaller */}
      <span className="sa-mark" title={[harness(who.harness).label, sub.model ? modelName(sub.model) : ""].filter(Boolean).join(" · ")} data-harness={who.harness}>
        {who.harness === "hermes" ? (
          <>
            <HarnessMark id="hermes" size={12} />
            <ModelIcon model={sub.model} size={10} />
          </>
        ) : (
          <HarnessMark id={who.harness} size={12} />
        )}
      </span>
      <span className="sa-main">
        <button
          type="button"
          className="sa-top"
          aria-expanded={canOpen ? open : undefined}
          disabled={!canOpen}
          onClick={() => setOpen((v) => !v)}
          data-testid="subagent-open"
        >
          <span className="sa-goal" title={[sub.name, sub.goal].filter(Boolean).join(" · ")} data-testid="subagent-goal">
            {title}
          </span>
          <span className={`sa-st ${state}`} data-testid="subagent-state">
            {state === "stopped" ? t("sub.stopped") : state === "waiting" ? t("sub.waiting") : t(STATE_KEY[sub.state])}
          </span>
          <span className="sa-t" data-testid="subagent-time">
            {elapsed(rowMs(sub, now))}
          </span>
        </button>
        {onChat && (
          <button type="button" className="sa-chat" onClick={onChat} data-testid="subagent-chat">
            {t("harness.openChat")}
          </button>
        )}
        {line && !open && (
          <span className={`sa-line${ended ? " result" : ""}`} title={line} data-testid="subagent-line">
            {!ended && sub.tool ? <code>{line}</code> : line}
          </span>
        )}
        {open && (
          <span className="sa-det" data-testid="subagent-detail">
            {sub.steps?.map((s, i) => (s.diff?.length ? <EditStep key={i} text={s.text} diff={s.diff} /> : (
              <span key={i} className="sa-step" data-testid="subagent-step">
                <code>{s.text}</code>
              </span>
            )))}
            {ended && sub.summary && (
              <span className="sa-ans" data-testid="subagent-answer">
                {sub.summary}
              </span>
            )}
          </span>
        )}
      </span>
    </div>
  );
}

/** A subagent's file edit: its line opens to the same diff a session's own edit shows. */
function EditStep({ text, diff }: { text: string; diff: NonNullable<NonNullable<SubagentRow["steps"]>[number]["diff"]> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`sa-step sa-edit${open ? " open" : ""}`} aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid="subagent-step">
        <code>{text}</code>
        <span className="sa-chev" aria-hidden>
          <ChevronRight />
        </span>
      </button>
      {open && <DiffView files={diff} />}
    </>
  );
}
