// Stop everything's two steps (item 153f, rule S9). Ending a person's work is a press and never automatic, so the button in Settings
// only asks: `askToStop` reads how many programs run now and hands that number to a card, and nothing is stopped. Only the card's own
// Stop reaches `confirmStop`, which asks the shell to stop exactly the number the card named; the shell stops nothing when another
// number runs by then. Nothing else in the page calls `stopAll`.
import type { DaemonFeed } from "./daemonFeed";

/** What Settings says after a press. */
export type StopSaid = { kind: "done" | "nothing" | "failed" } | { kind: "changed"; running: number };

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
    return answer.result === "stopped" ? { kind: "done" } : answer.result === "changed" ? { kind: "changed", running: answer.running } : { kind: "failed" };
  } catch {
    return { kind: "failed" };
  }
}
