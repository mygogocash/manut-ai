// One activity step row (tool call or DAG delegation rows), extracted from Activity.slot.tsx as a leaf module so
// AgentChat.tsx can render step rows without depending on Activity.slot.tsx and FanoutCard.
import { useState, type KeyboardEvent } from "react";
import { getStore, type Step } from "../../state/store";
import { ChevronRight } from "../../ui";
import { elapsed } from "../../app/time";
import { t, tx, type Key } from "../../i18n";
import { DiffView } from "./Work";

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
  "mcp__manut-computer__list_windows": "act.computer.listWindows",
  "mcp__manut-computer__get_app_state": "act.computer.look",
  "mcp__manut-computer__click": "act.computer.click",
  "mcp__manut-computer__click_at": "act.computer.clickAt",
  "mcp__manut-computer__set_value": "act.computer.setValue",
  "mcp__manut-computer__type_text": "act.computer.typeText",
  "mcp__manut-computer__press_key": "act.computer.pressKey",
  "mcp__manut-computer__choose_menu_item": "act.computer.menu",
  "mcp__manut-computer__scroll": "act.computer.scroll",
  "mcp__manut-computer__wait_until": "act.computer.waitUntil",
};
const stepVerb = (name: string) => (VERBS[name] ? t(VERBS[name]) : name.replace(/_/g, " "));
const DAG_STATUS: Record<string, Key> = { failed: "act.dag.failed", working: "act.dag.working", stopped: "act.dag.stopped", returned: "act.dag.returned" };
/** Code-like details (commands, paths, URLs) render in mono; prose (a subagent's goal) stays text. */
const isCode = (name: string) => !["delegate_task", "web_search"].includes(name);

/** Step duration: "0.4s" under a second, else "38s" / "2m 41s". */
function stepTime(ms: number): string {
  return ms < 1000 ? `${(Math.max(0, ms) / 1000).toFixed(1)}s` : elapsed(ms);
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
            {t(DAG_STATUS[status])}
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
  return t(step.late.ok ? "act.stepLate" : "act.stepLateFailed", { t: stepTime(step.late.ms) });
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
      <span className="k">{stopped ? t("act.stoppedVerb") : stepVerb(step.name)}</span>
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
        {step.untimed ? "" : running && live ? "…" : stopped ? stoppedTime(step, ms) : failed ? t("act.stepFailed", { t: stepTime(ms) }) : stepTime(ms)}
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
