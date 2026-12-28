// Buddy's chat on the session hosts: in the app, the shell's own Buddy commands (src-tauri/src/buddy_chat.rs), with only
// an agent id, Buddy's instructions and a conversation's input crossing; in a plain browser, the stand-in Claude Code on a
// list of its own, as the shell keeps Buddy's chats apart from the coding sessions.
import { describe, expect, it } from "vitest";
import { MockHost, TauriHost, type ChatEvent, type MockGlobals } from "./host";

class Host extends TauriHost {
  calls: [string, Record<string, unknown> | undefined][] = [];
  protected override async core() {
    const invoke = async (cmd: string, args?: Record<string, unknown>) => {
      this.calls.push([cmd, args]);
      return cmd === "buddy_start" ? 4 : undefined;
    };
    class Channel {
      onmessage: (ev: unknown) => void = () => {};
    }
    return { invoke, Channel } as unknown as Awaited<ReturnType<TauriHost["core"]>>;
  }
}

describe("Manut's chat in the app", () => {
  it("goes through the shell's Manut commands, never the coding sessions' chat ones", async () => {
    const h = new Host();
    expect(await h.buddyStart("claude", "You are Manut.", () => {})).toBe(4);
    await h.buddyInput(4, { kind: "send", text: "hi" });
    await h.buddyInput(4, { kind: "approve", request_id: "r1", choice: "once" });
    await h.buddyClose(4);
    await h.buddyCloseAll();
    expect(h.calls.map(([cmd]) => cmd)).toEqual(["buddy_start", "buddy_input", "buddy_input", "buddy_close", "buddy_close_all"]);
    expect(h.calls[0][1]).toMatchObject({ agent: "claude", prompt: "You are Manut." });
    expect(Object.keys(h.calls[0][1] ?? {}).sort()).toEqual(["agent", "onEvent", "prompt"]);
    expect(h.calls[1][1]).toEqual({ id: 4, input: { kind: "send", text: "hi" } });
  });

  it("sends the box's choices through the same Manut command, and an attached file's bytes raw to its own", async () => {
    const h = new Host();
    await h.buddyInput(4, { kind: "model", model: "opus" });
    await h.buddyInput(4, { kind: "effort", effort: "low" });
    await h.buddyInput(4, { kind: "mode", mode: "plan" });
    await h.buddySaveFile("메뉴 사진.png", new Uint8Array([1, 2, 3]));
    expect(h.calls.map(([cmd]) => cmd)).toEqual(["buddy_input", "buddy_input", "buddy_input", "buddy_file_save"]);
    expect(h.calls.slice(0, 3).map(([, a]) => a?.input)).toEqual([{ kind: "model", model: "opus" }, { kind: "effort", effort: "low" }, { kind: "mode", mode: "plan" }]);
    expect(h.calls[3][1]).toEqual(new Uint8Array([1, 2, 3]));
  });

  // Item 304: the person's own AI key crosses to the shell once, in the save, and in no other command; the chat names only a
  // provider, so the page can neither pick the host the key goes to nor be handed the key back.
  it("hands a pasted key to the shell only in the save, and names only a provider everywhere else", async () => {
    const h = new Host();
    const key = "sk-made-up-0000000000000000";
    await h.ownKeySave("openai", key);
    await h.ownKeySaveBox("openai", key, false, "Words go to OpenAI.");
    await h.ownKeyCancelSave("openai");
    await h.ownKeyStatus();
    await h.ownKeyConnections();
    await h.ownKeyConsents();
    await h.ownKeyTest("openai");
    await h.ownKeyChat("openai", "You are Buddy.", [{ role: "user", text: "hi" }], () => {});
    await h.ownKeyStop(3);
    await h.ownKeyClear("openai");
    expect(h.calls.map(([cmd]) => cmd)).toEqual([
      "own_key_save",
      "own_key_save_box",
      "own_key_cancel_save",
      "own_key_status",
      "own_key_connections",
      "own_key_consents",
      "own_key_test",
      "own_key_chat",
      "own_key_stop",
      "own_key_clear",
    ]);
    expect(h.calls[0][1]).toEqual({ provider: "openai", key });
    expect(h.calls[1][1]).toEqual({ provider: "openai", key, freeTier: false, consentWords: "Words go to OpenAI." });
    for (const [cmd, args] of h.calls.slice(2)) expect(JSON.stringify(args ?? {}), cmd).not.toContain(key);
    expect(Object.keys(h.calls[7][1] ?? {}).sort()).toEqual(["lines", "onEvent", "provider", "system"]);
  });
});

describe("Manut's chat in a plain browser", () => {
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  it("answers through the stand-in Claude Code, which says it is a stand-in, on a list apart from the sessions", async () => {
    const g: MockGlobals = {};
    const h = new MockHost(g);
    const events: ChatEvent[] = [];
    const id = await h.buddyStart("claude", "You are Manut.", (ev) => events.push(ev));
    await h.buddyInput(id, { kind: "send", text: "hi" });
    await wait(800);
    expect(events.filter((e) => e.event === "message").map((e) => e.text)).toEqual(["(Claude Code, Practice) You said: hi"]);
    expect(g.__manutSessionCalls?.map((c) => c.op)).toEqual(["buddy.start", "buddy.input"]);
    // a coding session's reset leaves Buddy's chat alone; Buddy's own closes it
    await h.reset();
    await h.buddyInput(id, { kind: "send", text: "still there?" });
    await h.buddyCloseAll();
    await expect(h.buddyInput(id, { kind: "send", text: "gone" })).rejects.toThrow("no such session");
  });

  it("takes the box's choices as the shell does: Manut's own levels, and a model the stand-in listed", async () => {
    const h = new MockHost({});
    const events: ChatEvent[] = [];
    const id = await h.buddyStart("claude", "You are Manut.", (ev) => events.push(ev));
    await wait(50);
    expect(events.find((e) => e.event === "session.models")).toBeTruthy();
    await h.buddyInput(id, { kind: "mode", mode: "plan" });
    await h.buddyInput(id, { kind: "model", model: "haiku" });
    await expect(h.buddyInput(id, { kind: "mode", mode: "acceptEdits" })).rejects.toThrow("Manut's chat takes");
    // item 356: Auto is set on the running chat; Bypass only at a start, which is never switched on a running one
    await h.buddyInput(id, { kind: "mode", mode: "auto" });
    await expect(h.buddyInput(id, { kind: "mode", mode: "bypassPermissions" })).rejects.toThrow("Bypass starts Manut's chat again");
    await expect(h.buddyInput(id, { kind: "mode", mode: "dontAsk" })).rejects.toThrow("Manut's chat takes");
    await expect(h.buddyInput(id, { kind: "model", model: "gpt-6.1-sol" })).rejects.toThrow("not a model Claude Code offered");
    expect(await h.buddySaveFile("notes.txt", new Uint8Array([104, 105]))).toBe("/home/you/.manut/buddy/files/1-notes.txt");
    expect(await h.buddySaveFile("notes.txt", new Uint8Array([104]))).toBe("/home/you/.manut/buddy/files/2-notes.txt");
    await h.buddyCloseAll();
  });

  it("starts in Bypass only as the shell would (item 356): from the main window, without Manut's computer use", async () => {
    const events: ChatEvent[] = [];
    const h = new MockHost({});
    await h.buddyStart("claude", "You are Manut.", (ev) => events.push(ev), "bypassPermissions");
    await wait(50);
    const info = events.find((e) => e.event === "session.info") as { mode?: string; mcp?: { name: string }[] } | undefined;
    expect(info?.mode).toBe("bypassPermissions");
    expect(info?.mcp?.map((s) => s.name)).not.toContain("manut-computer");
    for (const mode of ["plan", "auto", "acceptEdits", "dontAsk"]) await expect(new MockHost({}).buddyStart("claude", "You are Manut.", () => {}, mode)).rejects.toThrow("starts in Ask or Bypass");
    await expect(new MockHost({ __manutMockNotMain: true }).buddyStart("claude", "You are Manut.", () => {}, "bypassPermissions")).rejects.toThrow("only from this chat's own approval menu in the main window");
    await h.buddyCloseAll();
  });

  it("refuses an agent that does not answer as Manut, or one that is not installed", async () => {
    await expect(new MockHost({}).buddyStart("codex", "You are Manut.", () => {})).rejects.toThrow("cannot answer as Manut");
    await expect(new MockHost({ __manutMockAgents: ["codex"] }).buddyStart("claude", "You are Manut.", () => {})).rejects.toThrow("Claude Code is not installed");
  });

  it("says Claude Code is not signed in when a test signs it out", async () => {
    const h = new MockHost({ __manutMockBuddySignedOut: true });
    const events: ChatEvent[] = [];
    const id = await h.buddyStart("claude", "You are Manut.", (ev) => events.push(ev));
    await h.buddyInput(id, { kind: "send", text: "hi" });
    await wait(100);
    expect(events.find((e) => e.event === "turn.end")).toMatchObject({ outcome: "error", error: expect.stringContaining("is not signed in") });
  });

  it("forwards disallowedMcp only when non-empty and filters denied MCP servers in MockHost", async () => {
    const tauri = new Host();
    await tauri.buddyStart("claude", "You are Manut.", () => {}, undefined, ["slack", "notion"]);
    expect(tauri.calls[0][1]).toMatchObject({ agent: "claude", prompt: "You are Manut.", disallowedMcp: ["slack", "notion"] });
    await tauri.buddyStart("claude", "You are Manut.", () => {}, undefined, []);
    expect(Object.keys(tauri.calls[1][1] ?? {}).sort()).toEqual(["agent", "onEvent", "prompt"]);

    const events: ChatEvent[] = [];
    const mock = new MockHost({});
    await mock.buddyStart("claude", "You are Manut.", (ev) => events.push(ev), undefined, ["slack", "notion"]);
    await wait(50);
    const info = events.find((e) => e.event === "session.info") as { mcp?: { name: string }[] } | undefined;
    expect(info?.mcp?.map((s) => s.name)).toContain("github");
    expect(info?.mcp?.map((s) => s.name)).not.toContain("slack");
    expect(info?.mcp?.map((s) => s.name)).not.toContain("notion");
    await expect(mock.buddyStart("claude", "You are Manut.", () => {}, undefined, ["bad name"])).rejects.toThrow("invalid MCP server name");
    await mock.buddyCloseAll();
  });
});
