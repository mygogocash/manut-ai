// What the browser stand-in (MockHost) says of the main branch moving, lane by lane (item 358). The shell answers with what the lane's own
// branch changed since it was made (`ours`) and what its base changed since (`theirs`), and a file needs both changes only when both
// lists hold it (`movedOf`). The stand-in used to answer with the canvas's three changed files for every lane, so a lane that had done
// nothing yet looked as if main had moved under it, in every lane's row and card. Its agent's answers come on timers, so the clock is faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOCK_MOVED, MOCK_MOVED_ROOT } from "../code/mockMoved";
import { movedOf, readMoved, readSides } from "../code/moved";
import { MockHost, type MockCall } from "./host";

beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

function setup(extra: Record<string, unknown> = {}) {
  const g = { __manutBranches: { [MOCK_MOVED_ROOT]: "main" }, __manutMockTaken: [] as string[], __manutSessionCalls: [] as MockCall[], ...extra } as Record<string, unknown>;
  return { g, h: new MockHost(g as never) };
}

/** The lane's agent is started in its folder and asked `text`, and the clock runs on until it has answered. */
async function asks(h: MockHost, dir: string, text: string): Promise<void> {
  const id = await h.chatStart("claude", dir, () => {});
  await vi.advanceTimersByTimeAsync(2_000);
  await h.chatInput(id, { kind: "send", text, id: "local-s1" });
  await vi.advanceTimersByTimeAsync(6_000);
}

/** The lane's agent is asked to do `word` (`/kit pass` edits src/checkout.tsx, `/kit key` src/config.ts). */
const works = (h: MockHost, dir: string, word: string) => asks(h, dir, `/kit ${word}`);

/** What the page reads for a lane: the state of its note, which is null when no file needs both changes. */
const noteOf = (h: MockHost, lane: { dir: string; branch: string }) => readMoved(h, lane.dir, { base: "main", branch: lane.branch });

describe("a lane's own work in the stand-in's answer", () => {
  it("is nothing for a lane that has changed nothing yet, so no file needs both changes and no note is drawn", async () => {
    const { h } = setup();
    const lane = await h.laneWorktree(MOCK_MOVED_ROOT, ["kit/promptpay-qr"]);
    const view = await h.mainMoved(lane.dir, { base: "main", branch: lane.branch });
    // what main changed is main's, whatever the lane did; what the lane changed is the lane's
    expect(view).toMatchObject({ branch: "kit/promptpay-qr", base: "main", ours: [], theirs: MOCK_MOVED.theirs });
    expect(movedOf(view, lane.branch)).toBeNull();
    expect(await noteOf(h, lane)).toBeNull();
  });

  it("is the files its agent edited, so a lane whose agent edited a file main changed has the note, and no other file is in it", async () => {
    const { h } = setup();
    const lane = await h.laneWorktree(MOCK_MOVED_ROOT, ["kit/promptpay-qr"]);
    await works(h, lane.dir, "pass");
    const view = await h.mainMoved(lane.dir, { base: "main", branch: lane.branch });
    expect(view?.ours).toEqual(["src/checkout.tsx"]);
    expect(await noteOf(h, lane)).toEqual({ branch: "kit/promptpay-qr", base: "main", files: ["src/checkout.tsx"] });
  });

  it("has no note when what its agent edited is not a file main changed", async () => {
    const { h } = setup();
    const lane = await h.laneWorktree(MOCK_MOVED_ROOT, ["kit/promptpay-qr"]);
    await works(h, lane.dir, "key");
    expect((await h.mainMoved(lane.dir, { base: "main", branch: lane.branch }))?.ours).toEqual(["src/config.ts"]);
    expect(await noteOf(h, lane)).toBeNull();
  });

  it("is the canvas's changed files for a lane a spec says has changed files or commits, as the lane's own status reads say too", async () => {
    for (const staged of ["__manutLaneChanged", "__manutLaneAhead"]) {
      const { g, h } = setup();
      const lane = await h.laneWorktree(MOCK_MOVED_ROOT, ["kit/promptpay-qr"]);
      g[staged] = { [lane.worktree]: 2 };
      expect((await h.mainMoved(lane.dir, { base: "main", branch: lane.branch }))?.ours, staged).toEqual(MOCK_MOVED.ours);
      expect((await noteOf(h, lane))?.files, staged).toEqual(["src/checkout.tsx"]);
      // a count of nothing is nothing
      g[staged] = { [lane.worktree]: 0 };
      expect((await h.mainMoved(lane.dir, { base: "main", branch: lane.branch }))?.ours, staged).toEqual([]);
    }
  });

  it("is each lane's own: one lane's edit does not make another lane's folder look moved", async () => {
    const { h } = setup();
    const a = await h.laneWorktree(MOCK_MOVED_ROOT, ["kit/a"]);
    const b = await h.laneWorktree(MOCK_MOVED_ROOT, ["kit/b"]);
    await works(h, a.dir, "pass");
    expect(await noteOf(h, a)).not.toBeNull();
    expect(await noteOf(h, b)).toBeNull();
  });

  it("is as it was for the developer's own folder, which no lane covers: the project's note keeps the canvas's three files", async () => {
    const { h } = setup();
    expect((await h.mainMoved(MOCK_MOVED_ROOT, { base: "main" }))?.ours).toEqual(MOCK_MOVED.ours);
  });

  it("is the spec's own where a spec stages the answer: a lane with no work gets exactly the files it staged", async () => {
    const staged = { ...MOCK_MOVED, ours: ["README.md"] };
    const { h } = setup({ __manutMoved: { [MOCK_MOVED_ROOT]: staged } });
    const lane = await h.laneWorktree(MOCK_MOVED_ROOT, ["kit/promptpay-qr"]);
    expect((await h.mainMoved(lane.dir, { base: "main", branch: lane.branch }))?.ours).toEqual(["README.md"]);
  });
});

// CodeRabbit's findings on the first push (item 358): the work of a lane is every way the stand-in's agent changes a file, it goes with the
// folder when the lane is copied, and a file that came to overlap by a lane's own edit has two sides to show.
describe("what counts as a lane's own work, and what goes with it", () => {
  it("includes a sub-agent's edit, which comes as `subagent` with its diff, not as `tool.diff`", async () => {
    const { h } = setup();
    const lane = await h.laneWorktree(MOCK_MOVED_ROOT, ["kit/promptpay-qr"]);
    await asks(h, lane.dir, "/subedit");
    expect((await h.mainMoved(lane.dir, { base: "main", branch: lane.branch }))?.ours).toEqual(["README.md", "calc.py"]);
    // README.md is a file main changed too
    expect((await noteOf(h, lane))?.files).toEqual(["README.md"]);
  });

  it("gives Show me both two sides for a file only the lane's own edit made overlap, and still none for a file that does not overlap", async () => {
    const { h } = setup();
    const lane = await h.laneWorktree(MOCK_MOVED_ROOT, ["kit/promptpay-qr"]);
    await asks(h, lane.dir, "/subedit");
    const sides = await readSides(h, lane.dir, ["README.md"], "main", lane.branch);
    expect(sides).toHaveLength(1);
    expect(sides![0]!.path).toBe("README.md");
    // each side is something to draw: one removed and one added line, not an empty area
    for (const side of [sides![0]!.theirs, sides![0]!.ours]) expect([side.added, side.removed]).toEqual([1, 1]);
    // the canvas's own file keeps the canvas's text, and calc.py (which main did not change) is not a file that needs both changes
    const checkout = await readSides(h, MOCK_MOVED_ROOT, ["src/checkout.tsx"], "main");
    expect(checkout![0]!.ours.added).toBe(6);
    expect(await readSides(h, lane.dir, ["calc.py"], "main", lane.branch)).toEqual([]);
  });

  it("does not add sides to a staged answer: a spec's answer with no text for a path has none", async () => {
    const staged = { ...MOCK_MOVED, ours: ["README.md"], both: [] };
    const { h } = setup({ __manutMoved: { [MOCK_MOVED_ROOT]: staged } });
    const lane = await h.laneWorktree(MOCK_MOVED_ROOT, ["kit/promptpay-qr"]);
    expect(await readSides(h, lane.dir, ["README.md"], "main", lane.branch)).toEqual([]);
  });

  it("goes with the folder when the lane is copied (Try another way from here), in a set of the copy's own", async () => {
    const { h } = setup();
    const source = await h.laneWorktree(MOCK_MOVED_ROOT, ["kit/promptpay-qr"]);
    await works(h, source.dir, "pass");
    const copy = await h.laneForkWorktree(source.worktree, ["kit/promptpay-qr-2"]);
    expect((await h.mainMoved(copy.dir, { base: "main", branch: copy.branch }))?.ours).toEqual(["src/checkout.tsx"]);
    expect((await noteOf(h, copy))?.files).toEqual(["src/checkout.tsx"]);
    // a later edit in the source is the source's: the copy's files are what it was made with
    await works(h, source.dir, "key");
    expect((await h.mainMoved(source.dir, { base: "main", branch: source.branch }))?.ours).toEqual(["src/checkout.tsx", "src/config.ts"]);
    expect((await h.mainMoved(copy.dir, { base: "main", branch: copy.branch }))?.ours).toEqual(["src/checkout.tsx"]);
    // a copy of a lane that had changed nothing has changed nothing
    const bare = await h.laneWorktree(MOCK_MOVED_ROOT, ["kit/bare"]);
    const bareCopy = await h.laneForkWorktree(bare.worktree, ["kit/bare-2"]);
    expect(await noteOf(h, bareCopy)).toBeNull();
  });
});
