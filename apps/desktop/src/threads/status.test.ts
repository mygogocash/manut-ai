import { describe, expect, it } from "vitest";
import type { AppState } from "../state/store";
import { THREAD_STATUSES, threadStatus, turnRuns, type ThreadFacts } from "./status";
import { rowStatus } from "./ThreadTree";
import type { ThreadRow } from "./types";

const f = (p: Partial<ThreadFacts>): ThreadFacts => ({ running: false, asks: 0, lastOutcome: null, ...p });

describe("threadStatus", () => {
  // the state table: every row
  const table: [string, Partial<ThreadFacts>, string][] = [
    ["nothing ran", {}, "idle"],
    ["a turn runs", { running: true }, "running"],
    ["an ask waits while the turn runs: needs you wins", { running: true, asks: 1 }, "needs_you"],
    ["an ask waits with no turn running", { asks: 2 }, "needs_you"],
    ["an ask waits after a failed turn", { asks: 1, lastOutcome: "error" }, "needs_you"],
    ["the last turn ended well", { lastOutcome: "done" }, "done"],
    ["an agent exited cleanly mid-turn", { lastOutcome: "ended" }, "done"],
    ["the last turn ended in an error", { lastOutcome: "error" }, "failed"],
    ["the person stopped the last turn", { lastOutcome: "interrupted" }, "failed"],
    ["a new turn runs after a failed one", { running: true, lastOutcome: "error" }, "running"],
    ["a new turn runs after a done one", { running: true, lastOutcome: "done" }, "running"],
  ];
  for (const [what, facts, want] of table) {
    it(what, () => expect(threadStatus(f(facts))).toBe(want));
  }

  it("answers only the five states", () => {
    expect([...THREAD_STATUSES].sort()).toEqual(["done", "failed", "idle", "needs_you", "running"]);
    const seen = new Set(table.map(([, facts]) => threadStatus(f(facts))));
    expect([...seen].sort()).toEqual([...THREAD_STATUSES].sort());
  });
});

describe("whether a listed chat's turn runs", () => {
  const read = { turn: null, loaded: true, openError: null };

  it("is what the chat says once it was read, whatever the list said before", () => {
    expect(turnRuns(read, true)).toBe(false);
    expect(turnRuns({ ...read, turn: {} }, false)).toBe(true);
  });

  it("is what the runtime listed while the chat does not say how it stands now", () => {
    const untold: Record<string, Parameters<typeof turnRuns>[0]> = {
      "never opened": undefined,
      "kept empty by a switch of workspace and back": { turn: null, loaded: false },
      "its read failed, which leaves it marked as loaded": { ...read, openError: "The computer did not answer" },
      "read before the connection was lost, and not since": { ...read, stale: true },
    };
    for (const [why, chat] of Object.entries(untold)) {
      expect(turnRuns(chat, true), why).toBe(true);
      expect(turnRuns(chat, false), why).toBe(false);
    }
  });

  it("is what the chat's own row in the side menu goes by", () => {
    const row: ThreadRow = { thread: "t1", title: "", cwd: "", started_at: 1, running: true, needs: false, message_count: 1 };
    const status = (chat: object) => rowStatus({ chats: { "fold:nam:t1": { items: [], lastTurn: null, ...chat } } } as unknown as AppState, "nam", row);
    expect(status({ ...read, openError: "The computer did not answer" })).toBe("running");
    expect(status(read)).toBe("idle");
  });
});
