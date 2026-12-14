// @vitest-environment jsdom
// A chat a new page takes up from the core (`chatAdopt`) is still a lane's agent: what it changed before the page took it up, and what it
// changes after, is the lane's own work in the stand-in's answer about the main branch moving (item 358, CodeRabbit's finding on the first
// push). The host that adopts it starts with nothing recorded, so the replay of what the core held is read for it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MOCK_MOVED_ROOT } from "../code/mockMoved";
import { MockHost, type MockGlobals } from "./host.mock";

const SESSION = "11111111-2222-4333-8444-555555555555";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.useFakeTimers();
});

/** One page's host: every host shares `g`, as pages of one app share the shell's lane records, and `sessionStorage` stands for the core. */
const hostOn = (g: Record<string, unknown>) => new MockHost(g as unknown as MockGlobals);

describe("an adopted chat in a lane's folder", () => {
  it("has the work it did before the page took it up, and the work it does after, as its lane's own", async () => {
    const g: Record<string, unknown> = { __manutMockCore: true, __manutMockAgents: ["claude"], __manutBranches: { [MOCK_MOVED_ROOT]: "main" }, __manutMockTaken: [] };
    const first = hostOn(g);
    const lane = await first.laneWorktree(MOCK_MOVED_ROOT, ["kit/promptpay-qr"]);
    const id = await first.chatStart("claude", lane.dir, () => {}, undefined, undefined, SESSION);
    await vi.advanceTimersByTimeAsync(2_000);
    await first.chatInput(id, { kind: "send", text: "/kit pass", id: "local-s1" });
    await vi.advanceTimersByTimeAsync(6_000);
    expect((await first.mainMoved(lane.dir, { base: "main", branch: lane.branch }))?.ours).toEqual(["src/checkout.tsx"]);

    // a page that loads after the first one is gone: a new host, and the chat the core still runs
    const second = hostOn(g);
    expect((await second.mainMoved(lane.dir, { base: "main", branch: lane.branch }))?.ours).toEqual([]);
    const seen: { event: string }[] = [];
    await second.chatAdopt!(id, SESSION, (ev) => seen.push(ev));
    // the replay was played to the page, and read for the lane's work as it went by
    expect(seen.some((ev) => ev.event === "tool.diff")).toBe(true);
    expect((await second.mainMoved(lane.dir, { base: "main", branch: lane.branch }))?.ours).toEqual(["src/checkout.tsx"]);
    // and what the chat does from here is recorded as it is in a chat the host started itself
    await vi.advanceTimersByTimeAsync(2_000);
    await second.chatInput(id, { kind: "send", text: "/kit key", id: "local-s2" });
    await vi.advanceTimersByTimeAsync(6_000);
    expect((await second.mainMoved(lane.dir, { base: "main", branch: lane.branch }))?.ours).toEqual(["src/checkout.tsx", "src/config.ts"]);
  });
});
