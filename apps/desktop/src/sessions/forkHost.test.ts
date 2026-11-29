import { expect, test } from "vitest";
import { MockHost, TauriHost, type MockCall, type MockGlobals, type ChatEvent } from "./host";

const source = "11111111-2222-4333-8444-555555555555";
class Host extends TauriHost {
  calls: [string, Record<string, unknown>][] = [];
  protected override async core() {
    return { invoke: async (cmd: string, args: Record<string, unknown>) => {
      this.calls.push([cmd, args]);
      return cmd === "chat_start" ? 7 : { branch: "kit/copy", base: "kit/original", dir: "/lanes/copy", worktree: "/lanes/copy" };
    }, Channel: class {} } as unknown as Awaited<ReturnType<TauriHost["core"]>>;
  }
}
test("the desktop bridge carries a copy request through chat_start and asks the shell for a snapshot", async () => {
  const h = new Host();
  expect(await h.laneForkWorktree("/lanes/original", ["kit/copy"])).toMatchObject({ branch: "kit/copy", worktree: "/lanes/copy" });
  expect(await h.chatStart("claude", "/lanes/copy", () => {}, source, "work", "s2", false, "default", true)).toBe(7);
  expect(h.calls[0]).toEqual(["lane_fork_worktree", { source: "/lanes/original", names: ["kit/copy"] }]);
  expect(h.calls[1]).toEqual(["chat_start", { agent: "claude", cwd: "/lanes/copy", resume: source, account: "work", session: "s2", suggest: false, mode: "default", fork: true, onEvent: expect.any(Object) }]);
});
test("the browser stand-in gives each copy a new conversation id and never sends a turn", async () => {
  const g: MockGlobals = { __manutSessionCalls: [] as MockCall[], __manutLanes: [{ worktree: "/lanes/original", dir: "/lanes/original", branch: "kit/original", base: "main", project: "/w/project", made: 1 }] };
  const h = new MockHost(g);
  const made = await h.laneForkWorktree("/lanes/original", ["kit/copy"]);
  // the copy is made from what the original was made from (`main`), not from the original's branch, so a pull request can go into it
  expect(made.base).toBe("main");
  expect(g.__manutLanes?.find(l => l.worktree === made.worktree)).toMatchObject({ branch: "kit/copy", base: "main" });
  const events: ChatEvent[] = [];
  // the stand-in keeps the shell's rule: a copy starts in Ask whatever mode the caller names, for either agent
  const id = await h.chatStart("claude", made.dir, ev => events.push(ev), source, undefined, "s2", false, "acceptEdits", true);
  const other = await h.chatStart("codex", made.dir, () => {}, source, undefined, "s3", false, "auto", true);
  await h.chatClose(other);
  const starts = (g.__manutSessionCalls ?? []).filter(c => c.op === "chat.start");
  expect(starts.map(c => [c.agent, c.mode, c.fork, c.resume])).toEqual([["claude", "default", true, source], ["codex", "ask", true, source]]);
  await expect(h.chatStart("omp", made.dir, () => {}, source, undefined, "s4", false, undefined, true)).rejects.toThrow("not a forkable conversation");
  await expect(h.chatStart("claude", made.dir, () => {}, undefined, undefined, "s5", false, undefined, true)).rejects.toThrow("not a forkable conversation");
  await new Promise(resolve => setTimeout(resolve, 40));
  const info = events.find(e => e.agent_session);
  expect(info?.agent_session).not.toBe(source);
  expect(info?.agent_session).toMatch(/^[a-f0-9-]{36}$/);
  expect(events.some(e => e.event === "turn.start")).toBe(false);
  expect(g.__manutSessionCalls?.some(c => c.op === "chat.input")).toBe(false);
  expect(g.__manutLanes?.find(l => l.worktree === "/lanes/original")?.branch).toBe("kit/original");
  await h.chatClose(id);
});
