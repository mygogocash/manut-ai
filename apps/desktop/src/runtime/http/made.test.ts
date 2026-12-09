// What the team made, on the connected runtime (item 237q, made.ts): the drafts the read of the workspace already holds, a post as
// a post and the daily summary as a file; a reply's draft, which is to one customer, is not listed; and the kinds the API keeps
// nowhere yet are named.
import { describe, expect, it } from "vitest";
import type { ShopAttempt, ShopSnapshot, ShopTask } from "./shop";
import { CONNECTED_MISSING, madeOf } from "./made";

const T = Date.UTC(2026, 10, 24, 3, 0, 0);

const done = (over: Partial<ShopAttempt> = {}): ShopAttempt => ({
  id: "a1", executor: "pim", status: "done", outcome: "done", reason: "", claimedAt: T - 10_000, finishedAt: T - 6_000, deadline: T + 1_200_000,
  leaseUntil: T + 300_000, handedTo: null, costSatang: 38, tokens: 640, model: "m", skippedAt: null, ...over,
});
const task = (over: Partial<ShopTask> = {}): ShopTask => ({
  id: "t1", title: "Spring teaser", objective: "Write a post.", state: "draft", createdAt: T - 20_000, updatedAt: T - 10_000, actions: [], attempts: [done()],
  draft: null, raw: null, ...over,
});
const snap = (tasks: ShopTask[]): ShopSnapshot => ({ tasks, approvals: [], schedules: [], attention: [], attentionOff: false, unreadable: [], readAt: T });

describe("what the team made, read from the drafts", () => {
  it("lists a post draft as a post and the daily summary as a file, each opening Manut's chat with its job", () => {
    const items = madeOf(snap([
      task({ draft: { member: "pim", job: "post", text: "Spring is here.", at: T - 6_000 } }),
      task({ id: "t2", title: "Yesterday's sales", draft: { member: "ton", job: "daily_summary", text: "# Sales", at: T - 5_000 } }),
    ]), T);
    expect(items).toEqual([
      { id: "t1:draft", kind: "post", title: "Spring teaser", who: "pim", at: (T - 6_000) / 1000, status: "draft", body: { format: "text", text: "Spring is here." },
        chat: { bot: "buddy", job: "t1" } },
      { id: "t2:draft", kind: "file", title: "Yesterday's sales", who: "ton", at: (T - 5_000) / 1000, status: "draft", body: { format: "markdown", text: "# Sales" },
        chat: { bot: "buddy", job: "t2" } },
    ]);
  });

  it("leaves out a reply's draft, a task with no draft, and a draft with no time or no words", () => {
    expect(madeOf(snap([
      task({ draft: { member: "nam", job: "reply", text: "Dear Ann", at: T } }),
      task({ id: "t2" }),
      task({ id: "t3", draft: { member: "pim", job: "post", text: "x", at: null } }),
      task({ id: "t4", draft: { member: "pim", job: "post", text: "", at: T } }),
    ]), T)).toEqual([]);
  });

  it("says a post still being written is being made", () => {
    const live = done({ status: "active", outcome: "", finishedAt: null });
    const [item] = madeOf(snap([task({ attempts: [live], draft: { member: "pim", job: "post", text: "So far", at: T } })]), T);
    expect(item.status).toBe("making");
  });

  it("names pages and sheets as kept nowhere yet", () => {
    expect([...CONNECTED_MISSING]).toEqual(["page", "sheet"]);
  });
});
