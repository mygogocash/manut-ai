// Stop everything's two steps (item 153f, rule S9). Ending a person's work is a press and never automatic, so the button in Settings
// only asks: `askToStop` reads how many programs run now and hands that number to a card, and nothing is stopped. Only the card's own
// Stop reaches `confirmStop`, which asks the shell to stop exactly the number the card named; the shell stops nothing when another
// number runs by then. Nothing else in the page calls `stopAll`. The shell's press is `daemon_stop`, the one a degraded helper's
// Restart makes too (item 153i), so its answers are that command's.
import type { DaemonFeed } from "./daemonFeed";

/** What Settings says after a press. */
export type StopSaid = { kind: "done" | "nothing" | "failed" } | { kind: "changed"; running: number } | { kind: "left"; running: number };

/** The button's press: a fresh count, for a card to name (`card`), or a line to say when nothing runs. Never stops anything. */
export async function askToStop(feed: DaemonFeed): Promise<{ card: number | null; said: StopSaid | null }> {
  const now = await feed.refresh();
  const n = now?.sessions ?? 0;
  return n === 0 ? { card: null, said: { kind: "nothing" } } : { card: n, said: null };
}

/** The card's Stop, with the number the card named. */
export async function confirmStop(feed: DaemonFeed, named: number): Promise<StopSaid> {
  try {
    const answer = await feed.stopAll(named);
    if (answer.result === "stopped") return { kind: "done" };
    if (answer.result === "count_changed") return { kind: "changed", running: answer.now };
    // some did not end in time: the shell left the helper as it is, and says how many still run
    if (answer.result === "still_running") return { kind: "left", running: answer.left };
    return { kind: "failed" };
  } catch {
    return { kind: "failed" };
  }
}
