// @vitest-environment jsdom
// The mock host with its core on (item 218c): the ids it gives, and what reaches the journal from a send, a steer and an exit
// (CodeRabbit's findings on #947). Each holds the host to what `agent_chat/live.rs` does.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MockHost, type MockGlobals } from "./host.mock";
import { CORE_DISK_KEY, MOCK_PLAIN_CHAT_BASE } from "./mockCore";

const journal = (session: string) => {
  const j = JSON.parse(localStorage.getItem(CORE_DISK_KEY) || "{}") as Record<string, { entries: { event: { event: string; text?: string } }[] }>;
  return (j[session]?.entries ?? []).map((e) => `${e.event.event}${e.event.text ? `:${e.event.text}` : ""}`);
};
const host = () => new MockHost({ __manutMockCore: true, __manutMockAgents: ["claude", "codex", "omh"] } as unknown as MockGlobals);
const quiet = () => undefined;

describe("the mock host with its core", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.useFakeTimers();
  });

  it("gives a chat the core does not record an id the core never gives, so the two are never one chat", async () => {
    const h = host();
    const recorded = await h.chatStart("claude", "/x", quiet, undefined, undefined, "s1");
    const plain = await h.chatStart("claude", "/x", quiet);
    expect(plain).toBeGreaterThanOrEqual(MOCK_PLAIN_CHAT_BASE);
    expect(recorded).not.toBe(plain);
    // each key still reaches its own chat: a send to the recorded one is the journal's, a send to the plain one is nobody's
    await h.chatInput(recorded, { kind: "send", text: "to the recorded", id: "b1" });
    await h.chatInput(plain, { kind: "send", text: "to the plain", id: "b2" });
    expect(journal("s1").filter((l) => l.startsWith("user.message"))).toEqual(["user.message:to the recorded"]);
  });

  it("journals a send to a chat that ended no more than the chat accepted it", async () => {
    const h = host();
    const id = await h.chatStart("claude", "/x", quiet, undefined, undefined, "s1");
    await h.chatInput(id, { kind: "send", text: "/quit", id: "b1" });
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(h.chatInput(id, { kind: "send", text: "late", id: "b2" })).rejects.toThrow();
    expect(journal("s1").filter((l) => l.startsWith("user.message"))).toEqual(["user.message:/quit"]);
  });

  it("journals a steer into a running answer, and not one the chat refused", async () => {
    const h = host();
    const id = await h.chatStart("claude", "/x", quiet, undefined, undefined, "s1");
    await expect(h.chatInput(id, { kind: "steer", text: "too early", id: "b0" })).rejects.toThrow();
    await h.chatInput(id, { kind: "send", text: "work", id: "b1" });
    await h.chatInput(id, { kind: "steer", text: "also this", id: "b2" });
    expect(journal("s1").filter((l) => l.startsWith("user.message"))).toEqual(["user.message:work", "user.message:also this"]);
  });

  it("keeps the exit of a chat that died in the journal", async () => {
    const h = host();
    const id = await h.chatStart("claude", "/x", quiet, undefined, undefined, "s1");
    await h.chatInput(id, { kind: "send", text: "/quit", id: "b1" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(journal("s1")).toContain("exit");
  });
});
