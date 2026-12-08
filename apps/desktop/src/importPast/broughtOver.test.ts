// History's conversations of the folders brought over (broughtOver.ts, item 101e): both agents asked for the same folders, one
// more than listed so History knows when there are more, newest first together, a failed read leaving only that agent out, and
// no read at all without a folder.
import { describe, expect, it, vi } from "vitest";
import type { PastChat } from "../sessions/host";
import { HISTORY_PER_AGENT, PAST_SEARCH_PER_AGENT, pastForSearchState, pastNote, readBroughtOver, searchedPast } from "./broughtOver";

const chat = (agent: PastChat["agent"], n: number, at: number): PastChat => ({ agent, id: `${agent}-${n}`, cwd: "/home/you/code/web-app", title: `${agent} ${n}`, named: false, at });

describe("readBroughtOver", () => {
  it("asks each agent for the folders, one more than listed, and lists them newest first together", async () => {
    const pastRecent = vi.fn(async (agent: PastChat["agent"]) => (agent === "claude" ? [chat("claude", 1, 300), chat("claude", 2, 100)] : [chat("codex", 1, 200)]));
    const got = await readBroughtOver({ pastRecent }, ["/home/you/code/web-app", "/home/you/code/api"]);
    expect(pastRecent.mock.calls).toEqual([
      ["claude", ["/home/you/code/web-app", "/home/you/code/api"], HISTORY_PER_AGENT + 1],
      ["codex", ["/home/you/code/web-app", "/home/you/code/api"], HISTORY_PER_AGENT + 1],
    ]);
    expect(got.chats.map((c) => c.id)).toEqual(["claude-1", "codex-1", "claude-2"]);
    expect(got.more).toBe(false);
  });

  it("lists at most its share of each agent and says there are more", async () => {
    const many = Array.from({ length: HISTORY_PER_AGENT + 1 }, (_, i) => chat("claude", i, 1_000 - i));
    const got = await readBroughtOver({ pastRecent: async (a) => (a === "claude" ? many : []) }, ["/w"]);
    expect(got.chats).toHaveLength(HISTORY_PER_AGENT);
    expect(got.more).toBe(true);
  });

  it("leaves out only the agent whose read failed, and reads nothing without a folder or on a shell that cannot", async () => {
    const got = await readBroughtOver({ pastRecent: async (a) => (a === "codex" ? Promise.reject(new Error("no home")) : [chat("claude", 1, 5)]) }, ["/w"]);
    expect(got.chats.map((c) => c.id)).toEqual(["claude-1"]);
    expect(got.failed).toEqual(["codex"]);
    const pastRecent = vi.fn(async () => []);
    expect(await readBroughtOver({ pastRecent }, [])).toEqual({ chats: [], more: false, failed: [] });
    expect(pastRecent).not.toHaveBeenCalled();
    expect(await readBroughtOver({}, ["/w"])).toEqual({ chats: [], more: false, failed: [] });
  });

  it("asks for the search's larger share when words are typed, and lists that many", async () => {
    const many = Array.from({ length: PAST_SEARCH_PER_AGENT + 1 }, (_, i) => chat("codex", i, 9_000 - i));
    const pastRecent = vi.fn(async (a: PastChat["agent"]) => (a === "codex" ? many : []));
    const got = await readBroughtOver({ pastRecent }, ["/w"], PAST_SEARCH_PER_AGENT);
    expect(pastRecent).toHaveBeenCalledWith("codex", ["/w"], PAST_SEARCH_PER_AGENT + 1);
    expect(got.chats).toHaveLength(PAST_SEARCH_PER_AGENT);
    expect(got.more).toBe(true);
  });
});

describe("searchedPast", () => {
  const normal = [chat("claude", 1, 300), chat("codex", 1, 200)];
  it("keeps the normal list while the larger one is still being read", () => {
    expect(searchedPast(normal, { chats: [], failed: [], loading: true })).toEqual(normal);
  });
  it("while reading, adds a kept earlier answer to the normal rows and never replaces them with it", () => {
    expect(searchedPast(normal, { chats: [], failed: [], loading: true })).toEqual(normal);
    const kept = [chat("claude", 1, 300), chat("claude", 9, 250)];
    expect(searchedPast(normal, { chats: kept, failed: [], loading: true }).map((c) => c.id)).toEqual(["claude-1", "claude-9", "codex-1"]);
  });
  it("uses the larger list, and an agent with a successful empty answer stays empty", () => {
    const found = { chats: [chat("claude", 1, 300), chat("claude", 2, 100)], failed: [], loading: false };
    expect(searchedPast(normal, found).map((c) => c.id)).toEqual(["claude-1", "claude-2"]);
  });
  it("keeps a failed agent's normal rows beside the other agent's larger list", () => {
    const found = { chats: [chat("claude", 1, 300), chat("claude", 2, 100)], failed: ["codex" as const], loading: false };
    expect(searchedPast(normal, found).map((c) => c.id)).toEqual(["claude-1", "codex-1", "claude-2"]);
  });
});

describe("pastForSearchState", () => {
  const kept = { key: "/w", chats: [] as PastChat[], failed: [] as const };
  it("is still loading on a kept answer until a read of this run lands", () => {
    expect(pastForSearchState(kept, null, "/w").loading).toBe(true);
    expect(pastForSearchState(kept, "/other", "/w").loading).toBe(true);
    expect(pastForSearchState(kept, "/w", "/w").loading).toBe(false);
  });
  it("never shows the list of other folders", () => {
    const got = { key: "/a", chats: [chat("claude", 1, 1)], failed: [] as const };
    expect(pastForSearchState(got, "/a", "/b")).toMatchObject({ chats: [], loading: true });
  });
});

describe("pastNote", () => {
  const done = (failed: PastChat["agent"][]) => ({ loading: false, failed });
  it("says nothing when no agent has more", () => {
    expect(pastNote(false, true, done(["codex"]))).toBe("none");
  });
  it("says the newest are shown with no words typed or while reading", () => {
    expect(pastNote(true, false, done([]))).toBe("newest");
    expect(pastNote(true, true, { loading: true, failed: [] })).toBe("newest");
  });
  it("says nothing once the search read everything, and says it is partial when one agent's read failed or both did", () => {
    expect(pastNote(true, true, done([]))).toBe("none");
    expect(pastNote(true, true, done(["codex"]))).toBe("partial");
    expect(pastNote(true, true, done(["claude", "codex"]))).toBe("partial");
  });
});
