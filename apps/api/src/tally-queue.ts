/// The reports of people's decisions on a routine's claimed replies that are waiting to be counted in the shop's object (item 237p).
///
/// A report is written in the same transaction as the decision it reports, and removed only once the shop's object has answered it
/// with a success. So a report that fails, or one lost with the object's memory, is sent again by the next decision's drain and
/// never silently forgotten: a forgotten "changed" or "declined" would leave the unchanged approvals before it standing as five in a
/// row, and offer the owner an allowance on a count that was not consecutive (CodeRabbit on #860). Reports are kept and sent in the
/// order the decisions were made, because the tally is a run of outcomes and an order that moved would change it. The tally counts
/// each request id once, so a report sent twice changes nothing.

import type { TallyOutcome } from "@manut/member-grants";

export interface TallyReport { tenant: string; routineId: string; requestId: string; outcome: TallyOutcome }

/// The part of `SyncKvStorage` this file uses.
export interface TallyKv {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
  delete(key: string): boolean;
  list<T>(options: { prefix: string }): Iterable<[string, T]>;
}

const PREFIX = "tally:";
const SEQ = "tally-seq";
/// How many reports wait at most. A shop whose tally route stays down for this many decisions drops its oldest, which can only make the
/// offer later or earlier by what was dropped, never grant anything: an offer is a question put to the owner, who still has to say yes.
export const MAX_PENDING_TALLIES = 200;
/// Zero-padded, so the keys sort in the order the reports were queued.
const keyOf = (seq: number) => `${PREFIX}${String(seq).padStart(12, "0")}`;

/// Queues `report` after the ones waiting. Called inside the decision's own transaction.
export function enqueueTally(kv: TallyKv, report: TallyReport): void {
  const seq = (kv.get<number>(SEQ) ?? 0) + 1;
  kv.put(SEQ, seq);
  kv.put(keyOf(seq), report);
  const waiting = [...kv.list<TallyReport>({ prefix: PREFIX })];
  for (const [key] of waiting.slice(0, Math.max(0, waiting.length - MAX_PENDING_TALLIES))) kv.delete(key);
}

/// What sending one report came to: counted or refused for good (the report can never succeed, so it goes), or not delivered (it stays,
/// and so does everything after it).
export type Sent = "done" | "retry";

/// Sends the waiting reports oldest first with `send`, removing each after it was delivered, and stops at the first that was not, so the
/// order holds. A 4xx other than a timeout or a rate limit is refused for good and removed; anything else is tried again later.
export async function drainTallies(kv: TallyKv, send: (report: TallyReport) => Promise<Sent>): Promise<void> {
  // One drain at a time per storage: two drains over the same snapshot would send every report twice, and the receiver remembers only
  // OFFER_SEEN_LIMIT ids, so a long queue sent twice could count its oldest reports again (CodeRabbit on #915). A drain that finds one
  // running leaves; the reports stay queued and the next decision's drain sends them.
  if (draining.has(kv)) return;
  draining.add(kv);
  try {
    // A report queued while this drain awaits a send is not in the snapshot taken before it, and a second drain leaves at once, so the
    // queue is read again after each pass until it is empty: that report is sent now and not left for the next decision (CodeRabbit
    // on #953). Every pass deletes what it sent, so the loop ends when the queue is empty or a send is not delivered.
    for (;;) {
      const waiting = [...kv.list<TallyReport>({ prefix: PREFIX })];
      if (waiting.length === 0) return;
      for (const [key, report] of waiting) {
        let sent: Sent;
        try {
          sent = await send(report);
        } catch {
          sent = "retry";
        }
        if (sent === "retry") return;
        kv.delete(key);
      }
    }
  } finally {
    draining.delete(kv);
  }
}
const draining = new WeakSet<TallyKv>();

/// Reads an HTTP status as `drainTallies` needs it.
export function sentOf(status: number): Sent {
  if (status >= 200 && status < 300) return "done";
  return status >= 400 && status < 500 && status !== 408 && status !== 429 ? "done" : "retry";
}
