// What keeps running, inside an open session (items 270 and 270b): the commands that one chat or terminal started and that
// still run, with how long they have run, their ports and Stop, in the session's own pane, so a person watching a lane or
// terminal does not have to go to the Code page to see that its dev server is still up. It reads the same feed and the same
// shell list as the Code page's panel (RunningPanel.tsx), so a row, its words and its Stop are the same ones; it draws nothing
// while the session has no command, and nothing where the shell cannot say what runs. `SessionRunningView` takes its rows as
// props and uses no hooks, so a test can draw it.
import "./running.css";
import { Button } from "@manut/ui-kit";
import { useEffect, useSyncExternalStore } from "react";
import { useNow } from "../elsewhere/useNow";
import { t } from "../i18n";
import { getSessions } from "../sessions/sessions";
import { POLL_MS, getRunningFeed, type RunningState } from "./feed";
import { type RunningRow } from "./model";
import { runningItems, type RunningItem } from "./RunningPanel";

/** The commands of one session: the rows the shell gave for that chat or terminal, none of a lane's preview (the lane's
 *  Preview view says that) and none of another session. Every other thing about a row is `runningItems`'. */
export function sessionItems(s: Pick<RunningState, "rows" | "seen" | "stopping" | "failed">, kind: RunningRow["kind"], session: number | null, now: number): RunningItem[] {
  if (session === null) return [];
  const mine = s.rows.filter((r) => r.kind === kind && r.session === session);
  return runningItems({ ...s, rows: mine }, { now, lane: () => null });
}

export function SessionRunningView({ items, onStop }: { items: RunningItem[]; onStop: (row: RunningRow) => void }) {
  if (items.length === 0) return null;
  return (
    <section className="runp runp-here" aria-label={t("run.here")} data-testid="session-running">
      <div className="band">
        <span>{t("run.here")}</span>
      </div>
      <ul className="rows">
        {items.map((it) => {
          const label = it.label || t("run.unnamed");
          const meta = [it.ran, it.ports].filter(Boolean).join(" · ");
          return (
            <li key={it.key} className="rowl" data-testid="session-running-row">
              <span className="tag run">{t("run.tag")}</span>
              <span className="grow">
                <span className="l1 mono" title={label} data-testid="session-running-command">
                  {label}
                </span>
                <span className="l2" data-testid="session-running-meta">
                  {meta}
                </span>
                {it.failed && (
                  <span className="l2 err" role="status" data-testid="session-running-failed">
                    {t("run.stopFailed")}
                  </span>
                )}
              </span>
              {/* the kit's button (item 328): busy says it is stopping and a second press does nothing, as the old one did by hand */}
              <Button
                aria-label={t("run.stopAria", { command: label })}
                busy={it.stopping}
                busyLabel={t("run.stopping")}
                onClick={() => {
                  if (!it.stopping) onStop(it.row);
                }}
                testId="session-running-stop"
              >
                {t("run.stop")}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const NOOP_SUBSCRIBE = () => () => undefined;

function RunningFor({ kind, resolve }: { kind: RunningRow["kind"]; resolve: () => number | null }) {
  const feed = getRunningFeed();
  useEffect(() => feed.start(), [feed]);
  const s = useSyncExternalStore(feed.subscribe, feed.getState, feed.getState);
  const sessions = getSessions();
  const subscribeSessions = typeof sessions.subscribe === "function" ? sessions.subscribe : NOOP_SUBSCRIBE;
  const session = useSyncExternalStore(subscribeSessions, resolve, resolve);
  const now = useNow(true, POLL_MS);
  if (!s.supported || !s.loaded) return null;
  return <SessionRunningView items={sessionItems(s, kind, session, now)} onStop={(r) => void feed.stop(r)} />;
}

/** What the chat with key `chatKey` started that still runs. The feed is asked only while this is on screen, as the panel's is. */
export function SessionRunning({ chatKey }: { chatKey: string }) {
  return (
    <RunningFor
      kind="chat"
      resolve={() => {
        const sessions = getSessions();
        const rec = typeof sessions.byKey === "function" ? sessions.byKey(chatKey) : null;
        return rec && typeof sessions.chatIdOf === "function" ? (sessions.chatIdOf(rec.id) ?? null) : null;
      }}
    />
  );
}

/** What the terminal for session `sessionId` started that still runs, including detached commands still in the session or
 *  process group of a Shell terminal whose shell leads its own session (not agent CLI terminals or `setsid` daemons; item 270b).
 *  It shares the feed, view and Stop path with `SessionRunning`, and draws nothing before the feed loads, before the terminal
 *  has a pty id, on unsupported platforms, or while no command has run long enough (`MIN_AGE_MS`) to be listed. */
export function TerminalRunning({ sessionId }: { sessionId: string }) {
  return (
    <RunningFor
      kind="pty"
      resolve={() => {
        const sessions = getSessions();
        return typeof sessions.ptyOf === "function" ? (sessions.ptyOf(sessionId) ?? null) : null;
      }}
    />
  );
}
