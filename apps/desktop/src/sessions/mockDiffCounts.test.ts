// The browser stand-in's coding agent (MockHost) says what a lane's edit changed in two places, the counts on the file's header (the Diff's
// "+n −m") and the hunk's own lines, and the two must agree: item 358 found "+6 −1" over a hunk with one added line, which a person
// reads as a stand-in that cannot be trusted. Its answers come on timers, so the clock is faked.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MockHost, type ChatEvent } from "./host";

beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

/** Every word of `/kit <word>` that edits a file, and the turn it makes. */
const EDITING_WORDS = ["pass", "fail", "unread", "silent", "slow", "key", "shop"];

type Diffed = { path: string; lines: string[]; added: number; removed: number };

async function edits(word: string): Promise<{ diffs: Diffed[]; started: string[] }> {
  const host = new MockHost({});
  const events: ChatEvent[] = [];
  const id = await host.chatStart("claude", "/w/shop", (e) => events.push(e));
  await vi.advanceTimersByTimeAsync(2_000);
  await host.chatInput(id, { kind: "send", text: `/kit ${word}`, id: "local-s1" });
  await vi.advanceTimersByTimeAsync(6_000);
  const diffs = events.flatMap((e) => (e.event === "tool.diff" ? (e.files as Diffed[]) : []));
  const started = events.flatMap((e) => (e.event === "tool.start" && typeof e.detail === "string" ? [e.detail] : []));
  return { diffs, started };
}

test("each lane edit's counts are the plus and minus lines of its hunk, on the file and in the step's own words", async () => {
  for (const word of EDITING_WORDS) {
    const { diffs, started } = await edits(word);
    expect(diffs.length, word).toBeGreaterThan(0);
    for (const file of diffs) {
      // counted here from the lines, not by the stand-in's own helper, so the two can differ
      const body = file.lines.slice(1);
      const plus = body.filter((l) => l.startsWith("+")).length;
      const minus = body.filter((l) => l.startsWith("-")).length;
      expect({ word, path: file.path, added: file.added, removed: file.removed }, word).toEqual({ word, path: file.path, added: plus, removed: minus });
      // a step that names its file says the same numbers: "src/checkout.tsx +1 -1"
      const said = started.find((d) => d.startsWith(`${file.path} `));
      if (said) expect(said, word).toBe(`${file.path} +${plus} -${minus}`);
    }
  }
});

test("the checkout edit of /kit pass has one added line and one removed line, and its hunk header says what its lines hold", async () => {
  const { diffs } = await edits("pass");
  expect(diffs).toHaveLength(1);
  expect(diffs[0].path).toBe("src/checkout.tsx");
  expect(diffs[0].lines.filter((l) => l.startsWith("+"))).toHaveLength(1);
  expect(diffs[0].lines.filter((l) => l.startsWith("-"))).toHaveLength(1);
  // "@@ -12,2 +12,2 @@": a context line and the removed one before, a context line and the added one after
  expect(diffs[0].lines[0]).toBe("@@ -12,2 +12,2 @@");
});
