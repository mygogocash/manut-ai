import { describe, expect, it } from "vitest";
import { drainTallies, enqueueTally, MAX_PENDING_TALLIES, sentOf, type TallyKv, type TallyReport } from "../src/tally-queue";

// Item 237p, CodeRabbit on #860: a report of a decision on a claimed reply is kept until the shop's object has counted it, so a failed
// report is sent again, in order, and the tally never sees five approvals in a row that were not.

function memoryKv(): TallyKv & { keys: () => string[] } {
  const m = new Map<string, unknown>();
  return {
    keys: () => [...m.keys()].sort(),
    get: <T>(k: string) => m.get(k) as T | undefined,
    put: (k, v) => void m.set(k, v),
    delete: (k) => m.delete(k),
    list: <T>({ prefix }: { prefix: string }) => [...m.entries()].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)) as [string, T][],
  };
}
const report = (requestId: string, outcome: TallyReport["outcome"] = "unchanged"): TallyReport => ({ tenant: "t", routineId: "r", requestId, outcome });

describe("the queue of tally reports", () => {
  it("keeps a report whose delivery failed, with every report after it, and sends them again in order", async () => {
    const kv = memoryKv();
    for (const id of ["a1", "a2", "a3", "a4"]) enqueueTally(kv, report(id));
    enqueueTally(kv, report("d1", "declined"));
    enqueueTally(kv, report("a5"));
    const seen: string[] = [];
    // the tally's object is down for the first try: nothing is lost and nothing later is sent past the failure
    await drainTallies(kv, async (r) => (seen.push(r.requestId), r.requestId === "a3" ? "retry" : "done"));
    expect(seen).toEqual(["a1", "a2", "a3"]);
    expect(kv.keys().filter((k) => k.startsWith("tally:"))).toHaveLength(4);
    const again: string[] = [];
    await drainTallies(kv, async (r) => (again.push(r.requestId), "done"));
    // in the order the decisions were made, so the decline still comes after the fourth approval and before the fifth
    expect(again).toEqual(["a3", "a4", "d1", "a5"]);
    expect(kv.keys().filter((k) => k.startsWith("tally:"))).toEqual([]);
  });

  it("lets a second drain leave while the first is waiting on a send, so no report is sent twice", async () => {
    const kv = memoryKv();
    for (const id of ["a1", "a2"]) enqueueTally(kv, report(id));
    const sent: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const first = drainTallies(kv, async (r) => (sent.push(r.requestId), r.requestId === "a1" ? (await gate, "done") : "done"));
    await drainTallies(kv, async (r) => (sent.push(`second:${r.requestId}`), "done"));
    release();
    await first;
    expect(sent).toEqual(["a1", "a2"]);
    expect(kv.keys().filter((k) => k.startsWith("tally:"))).toEqual([]);
  });

  it("sends a report queued while the active drain waits on a send, in the same run and in order", async () => {
    const kv = memoryKv();
    enqueueTally(kv, report("a1"));
    const sent: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const first = drainTallies(kv, async (r) => (sent.push(r.requestId), r.requestId === "a1" ? (await gate, "done") : "done"));
    // the second decision lands while a1 is on its way; its own drain leaves because one is running
    enqueueTally(kv, report("a2"));
    await drainTallies(kv, async () => "done");
    release();
    await first;
    expect(sent).toEqual(["a1", "a2"]);
    expect(kv.keys().filter((k) => k.startsWith("tally:"))).toEqual([]);
  });

  it("treats a thrown send as not delivered", async () => {
    const kv = memoryKv();
    enqueueTally(kv, report("a1"));
    await drainTallies(kv, async () => {
      throw new Error("down");
    });
    expect(kv.keys().filter((k) => k.startsWith("tally:"))).toHaveLength(1);
  });

  it("drops a report the tally refuses for good, so it cannot hold the ones behind it", async () => {
    const kv = memoryKv();
    enqueueTally(kv, report("bad"));
    enqueueTally(kv, report("a1"));
    const seen: string[] = [];
    await drainTallies(kv, async (r) => (seen.push(r.requestId), r.requestId === "bad" ? sentOf(400) : sentOf(200)));
    expect(seen).toEqual(["bad", "a1"]);
    expect(kv.keys().filter((k) => k.startsWith("tally:"))).toEqual([]);
  });

  it("reads a status: success and a final refusal are done, a timeout, a rate limit and a server fault are tried again", () => {
    expect([200, 204, 400, 404, 409].map(sentOf)).toEqual(["done", "done", "done", "done", "done"]);
    expect([408, 429, 500, 503].map(sentOf)).toEqual(["retry", "retry", "retry", "retry"]);
  });

  it("holds at most the limit, dropping the oldest, and the limit plus one is the case", () => {
    const kv = memoryKv();
    for (let i = 0; i < MAX_PENDING_TALLIES + 1; i++) enqueueTally(kv, report(`r${i}`));
    const waiting = [...kv.list<TallyReport>({ prefix: "tally:" })];
    expect(waiting).toHaveLength(MAX_PENDING_TALLIES);
    expect(waiting[0]![1].requestId).toBe("r1");
  });
});
