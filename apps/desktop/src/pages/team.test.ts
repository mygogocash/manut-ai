// The Team page's status word for each member, decided from what the store already holds.
import { describe, expect, it } from "vitest";
import { asksOf, memberActions, memberStatus } from "./team";
import type { Ask, Chat } from "../state/store";

const bot = (over: { status?: "online" | "offline" | "starting"; running?: boolean; paused?: boolean } = {}) => ({
  status: over.status ?? "online",
  running: over.running ?? false,
  ...(over.paused ? { paused: true } : {}),
});
const chat = (over: { turn?: boolean; outcome?: "done" | "interrupted" | "ended" | "error" } = {}) =>
  ({
    turn: over.turn ? { id: "t" } : null,
    lastTurn: over.outcome ? { id: "l", outcome: over.outcome } : null,
  }) as unknown as Pick<Chat, "turn" | "lastTurn">;

describe("a member's status", () => {
  it("is Needs you while an ask of theirs waits, whatever else holds", () => {
    expect(memberStatus(bot({ running: true }), chat({ turn: true }), 1)).toBe("needs");
    expect(memberStatus(bot({ status: "offline" }), undefined, 2)).toBe("needs");
  });

  it("is Paused while Pause everyone holds them, whatever else holds, even an ask that waits for the owner", () => {
    expect(memberStatus(bot({ paused: true }), undefined, 0)).toBe("paused");
    expect(memberStatus(bot({ paused: true, running: true }), chat({ turn: true }), 0)).toBe("paused");
    expect(memberStatus(bot({ paused: true }), chat({ outcome: "error" }), 2)).toBe("paused");
    expect(memberStatus(bot({ paused: false }), undefined, 0)).toBe("idle");
  });

  it("is Not connected when the runtime cannot reach them", () => {
    expect(memberStatus(bot({ status: "offline" }), chat({ outcome: "error" }), 0)).toBe("offline");
  });

  // The team flow's Partial state: a member whose status is not known yet says Checking… and is never guessed idle or working.
  it("is Checking while their agent is starting, and never guessed from what else is known", () => {
    expect(memberStatus(bot({ status: "starting" }), undefined, 0)).toBe("checking");
    expect(memberStatus(bot({ status: "starting", running: true }), chat({ turn: true }), 0)).toBe("checking");
    expect(memberStatus(bot({ status: "starting" }), chat({ outcome: "error" }), 0)).toBe("checking");
  });

  it("keeps Paused and Needs you above Checking: both are known whatever the agent is doing", () => {
    expect(memberStatus(bot({ status: "starting", paused: true }), undefined, 0)).toBe("paused");
    expect(memberStatus(bot({ status: "starting" }), undefined, 1)).toBe("needs");
  });

  it("is Working while a turn runs in their chat, or the runtime says they are busy", () => {
    expect(memberStatus(bot(), chat({ turn: true }), 0)).toBe("working");
    expect(memberStatus(bot({ running: true }), undefined, 0)).toBe("working");
  });

  it("is Could not finish when their last turn ended in an error", () => {
    expect(memberStatus(bot(), chat({ outcome: "error" }), 0)).toBe("stuck");
  });

  // Item 359b (docs/decisions/359-team-pages.md): a member whose newest job failed or is unconfirmed needs a look, even
  // when their chat had no errored turn; a newer finished job clears it, and paused/needs/offline/checking/working take precedence.
  it("is stuck when their newest job failed or is unconfirmed, and cleared once a newer job finishes (item 359b)", () => {
    expect(memberStatus(bot(), undefined, 0, [{ stage: "failed", at: 10 }])).toBe("stuck");
    expect(memberStatus(bot(), undefined, 0, [{ stage: "unconfirmed", at: 10 }])).toBe("stuck");
    expect(memberStatus(bot(), undefined, 0, [{ stage: "checked", at: 5 }, { stage: "failed", at: 10 }])).toBe("stuck");
    expect(memberStatus(bot(), undefined, 0, [{ stage: "failed", at: 5 }, { stage: "checked", at: 10 }])).toBe("idle");
    expect(memberStatus(bot(), undefined, 0, [{ stage: "cancelled", at: 10 }])).toBe("idle");
    expect(memberStatus(bot(), undefined, 0, [{ stage: "partly", at: 10 }])).toBe("idle");
    // Higher-priority statuses keep winning over a failed newest job.
    expect(memberStatus(bot({ paused: true }), undefined, 0, [{ stage: "failed", at: 10 }])).toBe("paused");
    expect(memberStatus(bot(), undefined, 1, [{ stage: "failed", at: 10 }])).toBe("needs");
    expect(memberStatus(bot({ status: "offline" }), undefined, 0, [{ stage: "failed", at: 10 }])).toBe("offline");
    expect(memberStatus(bot({ status: "starting" }), undefined, 0, [{ stage: "failed", at: 10 }])).toBe("checking");
    expect(memberStatus(bot({ running: true }), undefined, 0, [{ stage: "failed", at: 10 }])).toBe("working");
  });

  // Item 381a: the runtime says a member works while a job of theirs runs. Practice lists the job as working and leaves the member's own
  // flag to its chat, so the job is heard too. The lead's list also holds the tasks nobody has taken up, which the live service calls
  // working for as long as they lie there, so for the lead only the runtime's own word counts.
  it("is Working while a job of theirs runs, and a task that only lies in the lead's list makes nobody work (item 381a)", () => {
    expect(memberStatus(bot(), undefined, 0, [{ stage: "working", at: 10 }])).toBe("working");
    // a job that runs is what they do now, whatever the newest one that ended says
    expect(memberStatus(bot(), undefined, 0, [{ stage: "failed", at: 20 }, { stage: "working", at: 10 }])).toBe("working");
    expect(memberStatus({ ...bot(), is_default: true }, undefined, 0, [{ stage: "working", at: 10 }])).toBe("idle");
    expect(memberStatus({ ...bot({ running: true }), is_default: true }, undefined, 0, [])).toBe("working");
    // what is known of them comes first, as ever
    expect(memberStatus(bot({ paused: true }), undefined, 0, [{ stage: "working", at: 10 }])).toBe("paused");
    expect(memberStatus(bot(), undefined, 1, [{ stage: "working", at: 10 }])).toBe("needs");
    expect(memberStatus(bot({ status: "offline" }), undefined, 0, [{ stage: "working", at: 10 }])).toBe("offline");
  });

  // CodeRabbit on #1308: Show older reads a page of the tasks before the newest, once. A job in it may have ended since.
  it("does not go by a job that Show older read, which is told as it stood then", () => {
    expect(memberStatus(bot(), undefined, 0, [{ stage: "working", at: 10, older: true }])).toBe("idle");
    expect(memberStatus(bot(), undefined, 0, [{ stage: "failed", at: 10, older: true }])).toBe("idle");
    expect(memberStatus(bot(), undefined, 0, [{ stage: "working", at: 10, older: true }, { stage: "failed", at: 5 }])).toBe("stuck");
    expect(memberStatus(bot(), undefined, 0, [{ stage: "checked", at: 20 }, { stage: "working", at: 10 }])).toBe("working");
  });

  // Free says that nothing of theirs runs and nothing of theirs failed, which only the jobs can say.
  it("is never Free before the jobs were read, nor when they could not be: Checking first, then that it could not be checked (item 381a)", () => {
    expect(memberStatus(bot(), undefined, 0, [], "loading")).toBe("checking");
    expect(memberStatus(bot(), undefined, 0, [], "failed")).toBe("unread");
    expect(memberStatus(bot(), undefined, 0, [], "ready")).toBe("idle");
    // the jobs of an earlier read say how things stood then, not now
    expect(memberStatus(bot(), undefined, 0, [{ stage: "working", at: 10 }], "failed")).toBe("unread");
    expect(memberStatus(bot(), undefined, 0, [{ stage: "failed", at: 10 }], "failed")).toBe("unread");
    // what the store knows without them is still said
    for (const read of ["loading", "failed"] as const) {
      expect(memberStatus(bot({ paused: true }), undefined, 0, [], read), read).toBe("paused");
      expect(memberStatus(bot(), undefined, 1, [], read), read).toBe("needs");
      expect(memberStatus(bot({ status: "offline" }), undefined, 0, [], read), read).toBe("offline");
      expect(memberStatus(bot({ running: true }), undefined, 0, [], read), read).toBe("working");
      expect(memberStatus(bot(), chat({ outcome: "error" }), 0, [], read), read).toBe("stuck");
    }
  });

  it("is Idle otherwise, including after a turn the person stopped", () => {
    expect(memberStatus(bot(), undefined, 0)).toBe("idle");
    expect(memberStatus(bot(), chat({ outcome: "done" }), 0)).toBe("idle");
    expect(memberStatus(bot(), chat({ outcome: "interrupted" }), 0)).toBe("idle");
  });
});

describe("a member's asks", () => {
  const ask = (key: string) => ({ bot: key, ts: 1, item: { id: key } }) as unknown as Ask;

  it("are the ones in their main chat and in their threads", () => {
    const asks = [ask("nam"), ask("fold:nam:t1"), ask("pim"), ask("fold:pim:t2"), ask("agent:s1")];
    expect(asksOf(asks, "nam", null).map((a) => a.bot)).toEqual(["nam", "fold:nam:t1"]);
    expect(asksOf(asks, "kit", null)).toEqual([]);
  });

  // Item 381a: the live service raises every request in Manut's chat, so the member who asks is what the ask says, not where it is.
  const sent = (key: string, item: Record<string, unknown>) => ({ bot: key, ts: 1, item: { kind: "approval", ...item } }) as unknown as Ask;
  const shop = (id: string) => ({ id, name: id, role: "owner" as const });

  it("belong to the member who asks when the ask names one, and not to Manut, whose chat they are in (item 381a)", () => {
    const asks = [sent("buddy", { id: "1", memberId: "nam" }), sent("buddy", { id: "2" }), sent("buddy", { id: "3", memberId: "pim" })];
    expect(asksOf(asks, "nam", null).map((a) => a.item.id)).toEqual(["1"]);
    expect(asksOf(asks, "buddy", null).map((a) => a.item.id)).toEqual(["2"]);
  });

  it("of another workspace are nobody's here, whoever asks there (item 381a)", () => {
    const asks = [sent("buddy", { id: "1", memberId: "nam", shop: shop("a") }), sent("buddy", { id: "2", memberId: "nam", shop: shop("b") }), sent("buddy", { id: "3", shop: shop("b") })];
    expect(asksOf(asks, "nam", "a").map((a) => a.item.id)).toEqual(["1"]);
    expect(asksOf(asks, "buddy", "a")).toEqual([]);
    expect(asksOf(asks, "nam", "b").map((a) => a.item.id)).toEqual(["2"]);
    // which workspace is shown is not known yet: an ask that names one is not guessed to be this one's
    expect(asksOf(asks, "nam", null)).toEqual([]);
    // a question names its workspace too, and one that names none is about the one there is
    const question = (id: string, shopId?: string) => ({ bot: "buddy", ts: 1, item: { kind: "clarify", id, question: "When are you open?", ...(shopId ? { shopId } : {}) } }) as unknown as Ask;
    expect(asksOf([question("q1", "a"), question("q2", "b"), question("q3")], "buddy", "a").map((a) => a.item.id)).toEqual(["q1", "q3"]);
  });
});

// The old member rows in the sidebar had a menu: a new thread with the member, pin to top, restart. The Team page's rows
// have it now, and this is the rule for what each member's menu offers.
describe("a member's menu", () => {
  const m = (over: Partial<Parameters<typeof memberActions>[0]> = {}) => ({ pinned: false, offline: false, remote: false, canRestart: false, ...over });

  it("opens with a new thread, then pinning, then a restart where the runtime can restart", () => {
    expect(memberActions(m())).toEqual(["new", "pin"]);
    expect(memberActions(m({ canRestart: true }))).toEqual(["new", "pin", "restart"]);
  });

  it("offers a pinned member Unpin in the place of Pin", () => {
    expect(memberActions(m({ pinned: true, canRestart: true }))).toEqual(["new", "unpin", "restart"]);
  });

  it("offers a member the runtime cannot reach no new thread, and Start in the place of Restart", () => {
    expect(memberActions(m({ offline: true, canRestart: true }))).toEqual(["pin", "start"]);
    expect(memberActions(m({ offline: true }))).toEqual(["pin"]);
  });

  it("offers no new thread to a member that runs on another computer", () => {
    expect(memberActions(m({ remote: true, canRestart: true }))).toEqual(["pin", "restart"]);
  });
});
