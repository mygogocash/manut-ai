// The subagents of a fan-out in the chat: ONE card per delegate_task in the turn's activity, one row per subagent,
// updating in place from Hermes' subagent events. Running: "Running · 1 of 2 done · 41s", the way Plans counts;
// done: "Ran 2 subagents · 3m". Each row: the model's vendor mark, the goal in a few words, its state ("waiting" in
// amber while its approval or question waits on the person), its current step or its result line, and its time. The
// card's run name opens that run in Plans. Read-only: nothing here assigns, steers or stops a subagent.
// `SubagentLine` is the row alone, for any chat that shows subagents (SESSIONS too).
import { useState } from "react";
import type { Fanout, SubagentRow } from "../../state/store";
import { getStore, subagentEnded, useStore } from "../../state/store";
import { Spinner } from "../../ui";
import { elapsed } from "../../app/time";
import { useClock } from "../../app/clock";
import { t } from "../../i18n";
import { AgentChat } from "../../harness/AgentChat";
import { rowMs, SubagentLine, waitingSubs } from "./SubagentLine";

export { rowMs, SubagentLine, waitingSubs } from "./SubagentLine";

export function FanoutCard({ fan, live, bot }: { fan: Fanout; live: boolean; bot: string }) {
  const subs = fan.subs;
  const total = Math.max(fan.count, subs.length);
  const done = subs.filter(subagentEnded).length;
  const running = live && done < total;
  // the app's one clock (a quarter second): this card, the activity line above it and Plans read the same instant
  const now = useClock(running);
  // a row reads "waiting" while its own ask is open in this chat
  const waiting = waitingSubs(useStore().chats[bot]?.items);
  // the fan-out's elapsed time: from its first subagent's start (one that ended with its own time began that long
  // before it ended, which can be before manut heard of it) to now, or to its last end; never less than its longest row
  const begun = Math.min(fan.startedAt, ...subs.map((s) => (s.seconds !== undefined && s.endedAt !== undefined ? s.endedAt - s.seconds * 1000 : s.startedAt)));
  const ends = subs.map((s) => s.endedAt ?? s.startedAt + rowMs(s, now));
  const span = elapsed(Math.max((running ? now : Math.max(begun, ...ends)) - begun, ...subs.map((s) => rowMs(s, now))));
  const failed = subs.filter((s) => s.state === "failed").length;
  // every row still out waits on the person (its approval or question is open): the head says so, not "Running"
  const out = subs.filter((s) => !subagentEnded(s));
  const waits = running && out.length > 0 && out.length === total - done && out.every((s) => waiting.has(s.id));
  const run = subs.find((s) => s.dag)?.dag?.run ?? null;
  const open = () => getStore().actions.openRun(run ?? (fan.delegation ? `delegate:${fan.delegation}` : null));
  // one subagent's own session, opened in place under the card as a chat (Kami › that subagent › …)
  const [chat, setChat] = useState<SubagentRow | null>(null);
  const botRow = useStore().bots.find((b) => b.name === bot);
  return (
    <div className="sa-card" data-testid="fanout-card" data-state={running ? "running" : "done"} data-waiting={waits || undefined} data-delegation={fan.delegation}>
      <div className="sa-head">
        {waits ? (
          <span className="sa-ic waiting" aria-hidden="true" />
        ) : running ? (
          <Spinner size={10} label={t("ui.working")} />
        ) : (
          <span className={`sa-ic${failed ? " failed" : ""}`} aria-hidden="true" />
        )}
        <span className={`sa-sum${waits ? " waiting" : ""}`} data-testid="fanout-summary">
          {waits
            ? t("sub.waitingDone", { n: total, done, t: span })
            : running
            ? t("sub.runningDone", { n: total, done, t: span })
            : t(total === 1 ? "sub.ran1" : "sub.ranN", { n: total, t: span }) + (failed ? ` · ${t("sub.nfailed", { n: failed })}` : "")}
        </span>
        {(run || fan.delegation) && (
          <button type="button" className="sa-open" onClick={open} data-testid="fanout-open" title={t("plans.open", { name: run ?? t("plans.tab") })}>
            {run ?? t("plans.tab")}
          </button>
        )}
      </div>
      <div className="sa-rows">
        {subs.map((s) => (
          <SubagentLine key={s.id} sub={s} now={now} live={live} waiting={waiting.has(s.id)} onChat={() => setChat(chat?.id === s.id ? null : s)} />
        ))}
      </div>
      {chat && (
        <div className="sa-chatw" data-testid="subagent-chat-view">
          <AgentChat
            bot={bot}
            botName={botRow?.display_name}
            target={chat.dag ? { goal: `[dag:${chat.dag.run}/${chat.dag.node}]` } : { goal: chat.goal, since: Math.floor(chat.startedAt / 1000) - (chat.seconds ?? 0) - 120 }}
            title={chat.goal}
            facts={{ executor: chat.agent, model: chat.model }}
            running={!subagentEnded(chat)}
          />
        </div>
      )}
    </div>
  );
}
