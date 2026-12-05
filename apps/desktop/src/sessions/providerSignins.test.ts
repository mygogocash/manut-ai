// The + menu says "Not signed in" for Cursor and Antigravity from their own status commands' reads (item 260), reading
// each at most once a minute, never starting Grok's a second time, and saying nothing where a read is missing.
import { afterEach, describe, expect, it } from "vitest";
import type { AgentInfo } from "./agents";
import { providerSignedOut, providerSignins, readProviderSignins, reportSignin, reportTurnSignin, resetProviderSignins, setProviderSignin, SIGNIN_FRESH_MS } from "./providerSignins";
import { agentSignedOut } from "./signedOut";

const info = (id: string, path: string | null = `/bin/${id}`): AgentInfo => ({ id, label: id, path });
const none = { groups: null, status: {} };

afterEach(resetProviderSignins);

describe("a read of Cursor's or Antigravity's sign-in", () => {
  it("makes the + menu's row say not signed in, and only when the read says so", () => {
    setProviderSignin("cursor-agent", { logged_in: false });
    setProviderSignin("agy", { logged_in: true, email: "me@example.com" });
    expect(agentSignedOut(none, "cursor-agent", providerSignins())).toBe(true);
    expect(agentSignedOut(none, "agy", providerSignins())).toBe(false);
    expect(agentSignedOut(none, "gemini", providerSignins())).toBe(false);
  });

  it("is forgotten when the command later says nothing, so nothing stale shows as fact", () => {
    setProviderSignin("agy", { logged_in: false });
    setProviderSignin("agy", null);
    expect(providerSignedOut(providerSignins(), "agy")).toBe(false);
  });
});

describe("what a chat showed of an agent with no status command (item 260b)", () => {
  it("marks oh-my-pi, OpenCode, DeepSeek Harness and the ACP agents from their chats, and the + menu says so", () => {
    for (const id of ["omp", "opencode", "dsh", "kimi"]) {
      expect(providerSignins()[id], id).toBeUndefined();
      reportSignin(id, false);
      expect(agentSignedOut(none, id, providerSignins()), id).toBe(true);
      reportSignin(id, true);
      expect(agentSignedOut(none, id, providerSignins()), id).toBe(false);
      expect(providerSignins()[id], id).toEqual({ logged_in: true });
    }
  });

  it("a turn that ends signed_out clears an earlier signed-in mark, and an answered turn sets it", () => {
    reportTurnSignin("opencode", { outcome: "done" }, false);
    expect(providerSignins().opencode).toEqual({ logged_in: true });
    // the ACP adapter's refusal of a prompt: turn.end only, no session.error of kind signed_out
    reportTurnSignin("opencode", { outcome: "error", signed_out: true }, false);
    expect(providerSignins().opencode).toEqual({ logged_in: false });
    // a chat that already knows it is signed out is not marked signed in by its last turn
    reportTurnSignin("opencode", { outcome: "done" }, true);
    expect(providerSignins().opencode).toEqual({ logged_in: false });
  });

  it("never overrides an agent the app reads another way", () => {
    for (const id of ["claude", "codex", "grok", "cursor-agent", "agy"]) {
      reportSignin(id, false);
      expect(providerSignins()[id], id).toBeUndefined();
    }
  });
});

describe("reading them when the menu opens", () => {
  it("asks only installed agents whose status command is read, one at a time, and not Grok", async () => {
    const asked: string[] = [];
    const host = { providerSignin: async (id: string) => (asked.push(id), { logged_in: id !== "agy" }) };
    await readProviderSignins(host, [info("claude"), info("cursor-agent"), info("agy"), info("grok"), info("gemini"), info("agy-missing", null)]);
    expect(asked).toEqual(["cursor-agent", "agy"]);
    expect(providerSignedOut(providerSignins(), "agy")).toBe(true);
  });

  it("does not ask again inside a minute, and does after it", async () => {
    let n = 0;
    let clock = 1_000;
    const host = { providerSignin: async () => (n++, { logged_in: true }) };
    await readProviderSignins(host, [info("agy")], () => clock);
    clock += SIGNIN_FRESH_MS - 1;
    await readProviderSignins(host, [info("agy")], () => clock);
    expect(n).toBe(1);
    clock += 2;
    await readProviderSignins(host, [info("agy")], () => clock);
    expect(n).toBe(2);
  });

  it("keeps the older read when the command fails", async () => {
    setProviderSignin("agy", { logged_in: false }, 0);
    await readProviderSignins({ providerSignin: async () => Promise.reject(new Error("boom")) }, [info("agy")], () => SIGNIN_FRESH_MS + 5);
    expect(providerSignedOut(providerSignins(), "agy")).toBe(true);
  });

  it("does nothing on a shell that cannot read sign-ins", async () => {
    await readProviderSignins({}, [info("agy")]);
    expect(providerSignins()).toEqual({});
  });
});
