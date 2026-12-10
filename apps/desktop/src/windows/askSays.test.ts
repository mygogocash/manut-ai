// Item 221i: main's page gives the core Kit's line for an open ask of a lane, once per ask and generation.
import { describe, expect, it } from "vitest";
import { SAYS_SENT_MAX, SAYS_TRIES, startAskSays, type AskSaysDeps } from "./askSays";
import type { ApprovalItem, ChatItem } from "../state/types";

const ask = (rid: string, gen: number | undefined, extra: Partial<ApprovalItem> = {}): ApprovalItem =>
  ({ kind: "approval", id: `approval-${rid}`, request_id: rid, title: "Run", command: "npm run build", choices: ["deny", "once"], ...(gen === undefined ? {} : { ask_gen: gen }), ...extra }) as ApprovalItem;

function world(initial: ChatItem[]) {
  let items = initial;
  const listeners = new Set<() => void>();
  const calls: { session: string; rid: string; gen: number; says: readonly string[] }[] = [];
  const hold: { fail: boolean; reading: string[] } = { fail: false, reading: ["Kit says: this runs a script"] };
  const deps: AskSaysDeps = {
    store: { getState: () => ({ chats: { "agent:a": { items } } }) as never, subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)) },
    sessions: { getState: () => ({ list: [{ id: "a" }, { id: "plain" }] }) as never, chatKey: (id) => (id === "a" ? "agent:a" : id === "plain" ? "chat:plain" : null) },
    host: () => ({
      askSays: async (session, rid, gen, says) => {
        calls.push({ session, rid, gen, says });
        if (hold.fail) throw new Error("lost");
        return "kept";
      },
    }),
    reading: () => hold.reading,
  };
  return {
    calls,
    hold,
    deps,
    set(next: ChatItem[]) {
      items = next;
      for (const l of [...listeners]) l();
    },
  };
}
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe("giving the core Kit's line for an ask (item 221i)", () => {
  it("gives the line once for an open ask and generation, however often the page changes", async () => {
    const w = world([ask("r1", 4)]);
    const stop = startAskSays(w.deps);
    await flush();
    w.set([ask("r1", 4)]);
    w.set([ask("r1", 4)]);
    await flush();
    expect(w.calls).toEqual([{ session: "a", rid: "r1", gen: 4, says: ["Kit says: this runs a script"] }]);
    // a later ask that reused the request id is a new ask with its own line
    w.set([ask("r1", 5)]);
    await flush();
    expect(w.calls.map((c) => c.gen)).toEqual([4, 5]);
    stop();
  });

  it("gives nothing for a settled ask, another workspace's ask, an ask with no generation, or when Kit's words do not cover it", async () => {
    const w = world([ask("s", 1, { resolved: "deny" }), ask("e", 2, { expired: "timeout" }), ask("o", 3, { outdated: true }), ask("w", 4, { shop: "other" } as never), ask("n", undefined)]);
    const stop = startAskSays(w.deps);
    await flush();
    expect(w.calls).toEqual([]);
    w.hold.reading = [];
    w.set([ask("r1", 6)]);
    await flush();
    expect(w.calls).toEqual([]);
    // Kit's reading comes later (the folder was read): it is given then, once
    w.hold.reading = ["Kit says: later"];
    w.set([ask("r1", 6)]);
    await flush();
    expect(w.calls).toHaveLength(1);
    stop();
  });

  it("tries a line that could not be given again at later changes, up to a limit, and stops once the page is stopped", async () => {
    const w = world([ask("r1", 4)]);
    w.hold.fail = true;
    const stop = startAskSays(w.deps);
    await flush();
    for (let i = 0; i < SAYS_TRIES + 3; i++) {
      w.set([ask("r1", 4)]);
      await flush();
    }
    expect(w.calls).toHaveLength(SAYS_TRIES);
    stop();
    w.set([ask("r2", 9)]);
    await flush();
    expect(w.calls).toHaveLength(SAYS_TRIES);
  });

  it("gives nothing for a session that is not a lane's chat, and remembers no more than its limit", async () => {
    const many = Array.from({ length: SAYS_SENT_MAX + 5 }, (_, i) => ask(`r${i}`, i + 1));
    const w = world(many);
    const stop = startAskSays(w.deps);
    await flush();
    expect(w.calls).toHaveLength(SAYS_SENT_MAX + 5);
    expect(w.calls.every((c) => c.session === "a")).toBe(true);
    stop();
  });
});
