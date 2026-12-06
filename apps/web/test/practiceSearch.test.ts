// Practice mode's pretend Mac answers `search` (item 348b) with its own chats, by the real Mac's rule, so `/app/` and the
// phone can try it with no Mac: waiting asks first, then newest first, and a query the Mac would refuse refused here too.
import { readFound } from "@manut/machine-client";
import { describe, expect, it } from "vitest";
import { practiceBackend } from "../src/app/mac/practice";

/// Practice's waits, made immediate.
const quick = { set: (run: () => void) => setTimeout(run, 0), clear: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>) };

async function practiceLink() {
  const practice = practiceBackend({ paired: true, timers: quick });
  await practice.relay();
  const [mac] = await practice.vault.list();
  const connected = await practice.connect(mac!);
  if (!connected.ok) throw new Error("not connected");
  return connected.link;
}

describe("Practice's search", () => {
  it("is offered, and finds its own chats' words, waiting asks first and then newest first", async () => {
    const link = await practiceLink();
    const status = await link.request({ t: "status", id: 1 });
    expect(status?.requests).toContain("search");
    const found = readFound(await link.request({ t: "search", id: 2, q: "December" }))!;
    expect(found.partial).toBe(false);
    expect(found.hits.length).toBeGreaterThan(1);
    const waiting = found.hits.filter((h) => h.waiting);
    expect(found.hits.slice(0, waiting.length)).toEqual(waiting);
    const rest = found.hits.slice(waiting.length).map((h) => h.ts);
    expect(rest).toEqual([...rest].sort((a, b) => b - a));
    expect(found.hits.some((h) => h.chat === "launch" && h.kind === "ask" && h.ref === "broadcast" && h.waiting)).toBe(true);
    expect(readFound(await link.request({ t: "search", id: 3, q: "nothing like this" }))).toEqual({ hits: [], partial: false });
    expect(readFound(await link.request({ t: "search", id: 4, q: "December", limit: 1 }))!.hits).toHaveLength(1);
    link.close();
  });

  it("refuses what the Mac would refuse", async () => {
    const link = await practiceLink();
    for (const bad of [{ q: "" }, { q: "x".repeat(101) }, { q: "ok", limit: 0 }, { q: "ok", chat: "launch" }]) {
      expect(await link.request({ t: "search", id: 5, ...bad }), JSON.stringify(bad)).toMatchObject({ t: "refused", reason: "malformed" });
    }
    link.close();
  });
});
