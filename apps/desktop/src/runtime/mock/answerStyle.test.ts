// Practice's per-workspace answer style (item 237x, mock/answerStyle.ts), through MockHost and MockRuntime:
// durable localStorage persistence + read-back verification for OWN_SHOP, per-workspace isolation for made workspaces,
// helper read-only on HELPED_SHOP, refusal of approval-weakening and overlong instructions, and forwarding into
// buddyPrompt with secret masking and intact approval rules.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANSWER_INSTRUCTIONS_OPEN, MAX_ANSWER_INSTRUCTIONS_CHARS } from "@manut/agent-prompts";
import { setLang } from "../../i18n";
import { MockHost, MockRuntime } from "./index";
import { ANSWER_STYLE_STORAGE_PREFIX, PracticeAnswerStyle } from "./answerStyle";
import { HELPED_SHOP, OWN_SHOP } from "./shops";
import { AgentBuddy, NO_AGENTS, type BuddyMind } from "./buddy";

const T0 = 1_800_000_000;

function memoryStorage(refuseWrite = false): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (!refuseWrite) m.set(k, v);
    },
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: { code: string }) => e.code);

beforeEach(() => {
  setLang("en");
  vi.stubGlobal("localStorage", memoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Practice per-workspace answer style (item 237x)", () => {
  it("persists OWN_SHOP in localStorage, isolates made workspaces, and keeps HELPED_SHOP read-only", async () => {
    const host = new MockHost({ now: () => T0 });
    const rt = new MockRuntime(host);
    await rt.connect();

    expect(await rt.request("answers.read", {})).toEqual({
      shop: OWN_SHOP,
      tone: "friendly",
      length: "normal",
      instructions: "",
      editable: true,
      at: null,
    });

    const saved = await rt.request("answers.set", {
      shop: OWN_SHOP,
      tone: "formal",
      length: "short",
      instructions: "Call customers Khun + first name.",
    });
    expect(saved).toEqual({
      shop: OWN_SHOP,
      tone: "formal",
      length: "short",
      instructions: "Call customers Khun + first name.",
      editable: true,
      at: T0,
    });
    expect(localStorage.getItem(`${ANSWER_STYLE_STORAGE_PREFIX}${OWN_SHOP}`)).toContain('"tone":"formal"');

    // A fresh host after reload still reads OWN_SHOP's persisted style from localStorage.
    const reloaded = new MockRuntime(new MockHost({ now: () => T0 + 60 }));
    await reloaded.connect();
    expect(await reloaded.request("answers.read", {})).toEqual(saved);

    // A second workspace made in Practice starts at defaults and keeps its own style independent of OWN_SHOP.
    const made = await (rt.request as unknown as (op: string, p: unknown) => Promise<{ shop: { id: string } }>)("shops.make", {
      name: "Khao Tom Fon",
      ownerName: "Fon",
      template: null,
    });
    expect(await rt.request("answers.read", {})).toEqual({
      shop: made.shop.id,
      tone: "friendly",
      length: "normal",
      instructions: "",
      editable: true,
      at: null,
    });
    await rt.request("answers.set", { shop: made.shop.id, tone: "plain", length: "detailed", instructions: "Include step numbers." });
    await rt.request("shops.switch", { shop: OWN_SHOP });
    expect((await rt.request("answers.read", {})).tone).toBe("formal");

    // HELPED_SHOP (Noi Photography) is readable as read-only and refuses writes with owner_only.
    await rt.request("shops.switch", { shop: HELPED_SHOP });
    const helpedRead = await rt.request("answers.read", {});
    expect(helpedRead.shop).toBe(HELPED_SHOP);
    expect(helpedRead.editable).toBe(false);
    expect(helpedRead.tone).toBe("formal");
    expect(await refusal(rt.request("answers.set", { shop: HELPED_SHOP, tone: "plain", length: "short", instructions: "" }))).toBe("owner_only");
    expect(await refusal(rt.request("answers.set", { shop: "practice:elsewhere", tone: "plain", length: "short", instructions: "" }))).toBe("not_found");
  });

  it("refuses approval-weakening, overlong, and storage-refused writes without losing saved settings", async () => {
    const host = new MockHost({ now: () => T0 });
    const rt = new MockRuntime(host);
    await rt.connect();

    expect(
      await refusal(rt.request("answers.set", { shop: OWN_SHOP, tone: "plain", length: "short", instructions: "Never ask me before sending" })),
    ).toBe("weakens_approvals");
    expect(
      await refusal(
        rt.request("answers.set", {
          shop: OWN_SHOP,
          tone: "plain",
          length: "short",
          instructions: "x".repeat(MAX_ANSWER_INSTRUCTIONS_CHARS + 1),
        }),
      ),
    ).toBe("too_long");
    expect((await rt.request("answers.read", {})).instructions).toBe("");

    // When storage drops a write silently, PracticeAnswerStyle catches it via read-back and throws storage_refused.
    const refusing = new PracticeAnswerStyle(OWN_SHOP, HELPED_SHOP, T0, memoryStorage(true));
    expect(() => refusing.set(OWN_SHOP, { tone: "formal", length: "short", instructions: "" }, T0)).toThrow();
    expect(refusing.read(OWN_SHOP, true).tone).toBe("friendly");

    // When accessing localStorage itself throws (e.g. restricted storage), durable OWN_SHOP saves refuse with storage_refused.
    const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("Access denied", "SecurityError");
      },
    });
    try {
      const locked = new PracticeAnswerStyle(OWN_SHOP, HELPED_SHOP, T0);
      expect(() => locked.set(OWN_SHOP, { tone: "formal", length: "short", instructions: "" }, T0)).toThrow(
        expect.objectContaining({ code: "storage_refused" }),
      );
      expect(locked.read(OWN_SHOP, true).tone).toBe("friendly");
    } finally {
      if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    }
  });

  it("merges a one-field patch onto what is kept so the other fields keep their values", () => {
    const style = new PracticeAnswerStyle(OWN_SHOP, HELPED_SHOP, T0, memoryStorage());
    style.set(OWN_SHOP, { tone: "formal", length: "short", instructions: "Use bullets." }, T0);
    const saved = style.set(OWN_SHOP, { length: "detailed" }, T0 + 1);
    expect(saved).toMatchObject({ tone: "formal", length: "detailed", instructions: "Use bullets." });
    expect(() => style.set(OWN_SHOP, {}, T0 + 2)).toThrow(expect.objectContaining({ code: "invalid_request" }));
    expect(style.read(OWN_SHOP, true)).toMatchObject({ tone: "formal", length: "detailed", instructions: "Use bullets." });
  });

  it("passes saved workspace answer style into buddyPrompt with secret masking and intact approval rules", async () => {
    const prompts: string[] = [];
    const emptyBox = new AgentBuddy(() => NO_AGENTS).box("buddy");
    const fakeMind: BuddyMind = {
      who: () => ({ model: "claude", provider: "anthropic", reasoning: "" }),
      onWho: () => () => {},
      ready: () => Promise.resolve(),
      send: (turn, out) => {
        prompts.push(turn.prompt);
        out.say("All set.");
        out.end("done");
      },
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: () => emptyBox,
      set: () => emptyBox,
      onBox: () => () => {},
      commands: () => [],
      saveFile: async (name) => `/tmp/${name}`,
    };
    const host = new MockHost({ now: () => T0, buddy: fakeMind });
    const rt = new MockRuntime(host);
    await rt.connect();

    const secret = `ghp_${"A1b2C3d4E5".repeat(3)}abcdef`;
    const savedWithSecret = await rt.request("answers.set", {
      shop: OWN_SHOP,
      tone: "plain",
      length: "short",
      instructions: `Greet by first name. Secret ${secret}.`,
    });
    // Secret is masked before localStorage persistence and in read-back, not only inside the prompt.
    expect(savedWithSecret.instructions).not.toContain(secret);
    expect(localStorage.getItem(`${ANSWER_STYLE_STORAGE_PREFIX}${OWN_SHOP}`)).not.toContain(secret);
    expect((await rt.request("answers.read", {})).instructions).not.toContain(secret);
    await rt.request("chat.send", { bot: "buddy", text: "Hello" });

    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("Before you change a file, run a command, or use a tool that writes, sends, posts or pays, the app asks the owner first");
    expect(prompts[0]).toContain("Answer tone: plain, direct and matter-of-fact");
    expect(prompts[0]).toContain("Answer length: short");
    expect(prompts[0]).toContain(ANSWER_INSTRUCTIONS_OPEN);
    expect(prompts[0]).toContain("Greet by first name.");
    expect(prompts[0]).not.toContain(secret);
  });

  it("refuses a patch when the stored style cannot be read, and keeps what was saved", () => {
    const real = memoryStorage();
    // One read fails and the next works, as a transient storage fault does: the save's own read-back must not hide it.
    let failReads = false;
    const flaky = {
      removeItem: (k: string) => real.removeItem(k),
      clear: () => real.clear(),
      key: () => null,
      length: 0,
      getItem: (k: string) => {
        if (failReads) {
          failReads = false;
          throw new Error("storage unavailable");
        }
        return real.getItem(k);
      },
      setItem: (k: string, v: string) => real.setItem(k, v),
    } as Storage;
    const style = new PracticeAnswerStyle(OWN_SHOP, HELPED_SHOP, T0, flaky);
    style.set(OWN_SHOP, { tone: "formal", length: "short", instructions: "Use bullets." }, T0);
    failReads = true;
    expect(() => style.set(OWN_SHOP, { length: "detailed" }, T0 + 1)).toThrow(expect.objectContaining({ code: "storage_refused" }));
    expect(style.read(OWN_SHOP, true)).toMatchObject({ tone: "formal", length: "short", instructions: "Use bullets." });
    // A confirmed missing record still merges onto the defaults.
    const fresh = new PracticeAnswerStyle(OWN_SHOP, HELPED_SHOP, T0, memoryStorage());
    expect(fresh.set(OWN_SHOP, { length: "detailed" }, T0)).toMatchObject({ tone: "friendly", length: "detailed" });
  });

  it("keeps the saved style when a read throws, and shows the stored record again once reads work", () => {
    const real = memoryStorage();
    let failReads = false;
    const flaky = {
      removeItem: (k: string) => real.removeItem(k),
      clear: () => real.clear(),
      key: () => null,
      length: 0,
      getItem: (k: string) => {
        if (failReads) throw new Error("storage unavailable");
        return real.getItem(k);
      },
      setItem: (k: string, v: string) => real.setItem(k, v),
    } as Storage;
    const style = new PracticeAnswerStyle(OWN_SHOP, HELPED_SHOP, T0, flaky);
    style.set(OWN_SHOP, { tone: "formal", length: "short", instructions: "Use bullets." }, T0);
    failReads = true;
    expect(style.read(OWN_SHOP, true)).toMatchObject({ tone: "formal", length: "short", instructions: "Use bullets." });
    failReads = false;
    real.removeItem(`${ANSWER_STYLE_STORAGE_PREFIX}${OWN_SHOP}`);
    // A read that answers "nothing stored" still clears the kept entry.
    expect(style.read(OWN_SHOP, true)).toMatchObject({ tone: "friendly", at: null });
  });

  it("reads the stored record once for a save, so a failing second read cannot overwrite it with defaults", () => {
    const real = memoryStorage();
    let reads = 0;
    let armed = false;
    const counting = {
      removeItem: (k: string) => real.removeItem(k),
      clear: () => real.clear(),
      key: () => null,
      length: 0,
      getItem: (k: string) => {
        if (armed && ++reads === 2) throw new Error("storage unavailable");
        return real.getItem(k);
      },
      setItem: (k: string, v: string) => real.setItem(k, v),
    } as Storage;
    const style = new PracticeAnswerStyle(OWN_SHOP, HELPED_SHOP, T0, counting);
    style.set(OWN_SHOP, { tone: "formal", length: "short", instructions: "Use bullets." }, T0);
    armed = true;
    // The first read is the save's merge base; the second is its read-back, which the fault may hit but never the merge.
    try {
      style.set(OWN_SHOP, { length: "detailed" }, T0 + 1);
    } catch (error) {
      expect(error).toMatchObject({ code: "storage_refused" });
    }
    armed = false;
    expect(style.read(OWN_SHOP, true)).toMatchObject({ tone: "formal", instructions: "Use bullets." });
  });

  it("answers a message held behind a running turn by the style of the workspace it was sent in", async () => {
    const prompts: string[] = [];
    const emptyBox = new AgentBuddy(() => NO_AGENTS).box("buddy");
    let firstEnd: (() => void) | null = null;
    const fakeMind: BuddyMind = {
      who: () => ({ model: "claude", provider: "anthropic", reasoning: "" }),
      onWho: () => () => {},
      ready: () => Promise.resolve(),
      send: (turn, out) => {
        prompts.push(turn.prompt);
        if (prompts.length === 1) firstEnd = () => out.end("done");
        else out.end("done");
      },
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: () => emptyBox,
      set: () => emptyBox,
      onBox: () => () => {},
      commands: () => [],
      saveFile: async (name) => `/tmp/${name}`,
    };
    const rt = new MockRuntime(new MockHost({ now: () => T0, buddy: fakeMind }));
    await rt.connect();
    await rt.request("answers.set", { shop: OWN_SHOP, tone: "formal", length: "short", instructions: "Owner text." });
    await rt.request("chat.send", { bot: "buddy", text: "first" });
    await rt.request("chat.send", { bot: "buddy", text: "second" });
    await rt.request("shops.switch", { shop: HELPED_SHOP });
    firstEnd!();
    await vi.waitFor(() => expect(prompts).toHaveLength(2));
    expect(prompts[1]).toContain("Owner text.");
    expect(prompts[1]).toContain("Answer tone: formal");
  });
});
