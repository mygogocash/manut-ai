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
    expect(asksOf(asks, "nam").map((a) => a.bot)).toEqual(["nam", "fold:nam:t1"]);
    expect(asksOf(asks, "kit")).toEqual([]);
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
