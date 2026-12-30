// Buddy's AI (item 304): the choice as kept, the plain words for each failure, the conversation sent, Buddy answering
// through a key with streaming, and the choosing Buddy taking the road the person picked.
import { afterEach, describe, expect, it, vi } from "vitest";
import { CATALOG, parseCatalog } from "@manut/model-catalog";
import rawCatalog from "../../../../packages/model-catalog/src/catalog.json";
import catalogCases from "../../../../packages/model-catalog/test/catalog.cases.json";
import { setLang, t } from "../i18n";
import { turnEnds } from "../chat/parts/turnEnd";
import { createStore } from "../state/store";
import type { BuddyMind, BuddyOut, BuddyTurn } from "./mock/buddy";
import { MockHost as MockPracticeHost, MockRuntime } from "./mock";
import { resolveRouteStatus, type KeyProbe } from "./providerRoute";
import { MockHost } from "../sessions/host";
import { clearAllKeyLimitNotices, getKeyLimitNotice } from "../chat/keyLimit/keyLimitState";
import { MAX_CONTEXT_MESSAGES } from "./localChatLog";
import {
  lastRoute,
  MAX_BY_MEMBER_ROWS,
  MAX_TRACKED_SCOPES,
  routeScope,
  ChoosingBuddy,
  closeOpenFence,
  compareMeterMembers,
  decodeByFeature,
  decodeByMember,
  decodeHosted,
  decodeHostedStatus,
  failureSaid,
  classifyKeyStatusError,
  isOmittedOwnKeyReply,
  isOwnKeyProvider,
  KeyBuddy,
  linesFor,
  METER_BEFORE_MEMBERS,
  METER_FEATURES,
  METER_NO_MEMBER,
  METER_ROSTER_MEMBERS,
  ownKeyWindowCutoffId,
  parseChoice,
  readChoice,
  SampleBuddy,
  SEND_BYTES,
  SEND_MAX_MESSAGES,
  writeChoice,
  type AiChoice,
  type KeyEvent,
  type MeterMember,
  type OwnKeyHost,
  type OwnKeyWindowLine,
} from "./ownKey";

afterEach(() => setLang("en"));

/** A turn's out that records what the runtime would be told. */
function recorder() {
  const seen: { steps: string[]; said: string[]; omitted: boolean[]; end: string | null } = { steps: [], said: [], omitted: [], end: null };
  let done: () => void = () => {};
  const ended = new Promise<void>((r) => (done = r));
  const out: BuddyOut = {
    step: (_e, f) => seen.steps.push(String(f.text)),
    say: (s, opts) => {
      seen.said.push(s);
      seen.omitted.push(opts?.omitFromHistory === true);
    },
    ask: () => {
      throw new Error("the key's road never asks");
    },
    question: () => {
      throw new Error("the key's road never asks");
    },
    withdrawn: () => {},
    end: (o) => {
      seen.end = o;
      done();
    },
  };
  return { seen, out, ended };
}

const turn = (text = "hello"): BuddyTurn => ({ key: "buddy", text, before: [], prompt: "You are Buddy." });

/** A shell stand-in that answers each chat with `events`. */
function shell(events: KeyEvent[], kept = { openai: true, anthropic: false }): OwnKeyHost & { chats: unknown[][]; stops: number[] } {
  const h = {
    chats: [] as unknown[][],
    stops: [] as number[],
    ownKeyStatus: async () => kept,
    ownKeySave: async () => {},
    ownKeyClear: async () => {},
    ownKeyTest: async () => "ok" as const,
    ownKeyChat: async (provider: string, system: string, lines: unknown, onEvent: (ev: KeyEvent) => void) => {
      h.chats.push([provider, system, lines]);
      queueMicrotask(() => events.forEach(onEvent));
      return 7;
    },
    ownKeyStop: async (id: number) => {
      h.stops.push(id);
    },
  };
  return h;
}

describe("the choice of road", () => {
  it("reads a kept choice field by field, and anything else as automatic with OpenAI", () => {
    expect(parseChoice(JSON.stringify({ runtime: "own", provider: "anthropic" }))).toEqual({ runtime: "own", provider: "anthropic" });
    expect(parseChoice(JSON.stringify({ runtime: "own", provider: "gemini" }))).toEqual({ runtime: "own", provider: "gemini" });
    expect(parseChoice(JSON.stringify({ runtime: "bypass", provider: "unknown_maker" }))).toEqual({ runtime: "auto", provider: "openai" });
    expect(parseChoice("{not json")).toEqual({ runtime: "auto", provider: "openai" });
    expect(parseChoice(null)).toEqual({ runtime: "auto", provider: "openai" });
    // the store holds only the road and the provider, never a key
    const kept = new Map<string, string>();
    const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
    writeChoice(store, { runtime: "agent", provider: "anthropic", key: "sk-secret" } as AiChoice);
    expect([...kept.values()][0]).toBe('{"runtime":"agent","provider":"anthropic"}');
    expect(readChoice(store)).toEqual({ runtime: "agent", provider: "anthropic" });
    expect(readChoice({ getItem: () => { throw new Error("blocked"); }, setItem: () => {} })).toEqual({ runtime: "auto", provider: "openai" });
  });

  it("takes the hosted allowance as on only when the backend says exactly so", () => {
    expect(decodeHosted({ on: true, allowanceSatang: 0 })).toBe(true);
    for (const v of [{ on: "true" }, { on: 1 }, null, "on", {}]) expect(decodeHosted(v)).toBe(false);
  });
});

describe("the words for a key that could not answer", () => {
  it("says what to do in plain words, in every language, never the provider's own text", () => {
    expect(failureSaid("bad_key", "openai")).toContain("OpenAI did not accept this key");
    expect(failureSaid("no_credit", "anthropic")).toContain("Your Anthropic account has no credit left");
    expect(failureSaid("model", "openai")).toContain("gpt-6.1-terra");
    expect(failureSaid("model", "anthropic")).toContain("claude-sonnet-5-6");
    expect(failureSaid("offline", "openai")).toContain("internet connection");
    const enDeclined = failureSaid("declined", "anthropic");
    const enCut = failureSaid("cut", "openai");
    const enCutEmpty = t("bai.err.cutEmpty", { provider: "OpenAI" });
    expect(enDeclined).toContain("Anthropic would not answer this one");
    expect(enDeclined).toContain("Try asking it another way");
    expect(enCut).toContain("stops here");
    expect(enCut).toContain("Ask to continue");
    expect(enCutEmpty).toContain("before writing an answer");
    expect(failureSaid("none", "openai")).toContain("Settings › Manut's AI");
    const script: Record<"th" | "ja" | "ko" | "zh", RegExp> = {
      th: /[\u0E00-\u0E7F]/,
      ja: /[\u3040-\u30FF]/,
      ko: /[\uAC00-\uD7AF]/,
      zh: /[\u4E00-\u9FFF]/,
    };
    for (const lang of ["th", "ja", "ko", "zh"] as const) {
      setLang(lang);
      expect(failureSaid("bad_key", "openai")).toContain("OpenAI");
      expect(failureSaid("bad_key", "openai")).not.toContain("did not accept");
      const dec = failureSaid("declined", "anthropic");
      const cut = failureSaid("cut", "openai");
      const empty = t("bai.err.cutEmpty", { provider: "OpenAI" });
      expect(dec).toContain("Anthropic");
      expect(dec).not.toBe(enDeclined);
      expect(dec).toMatch(script[lang]);
      expect(cut).not.toBe(enCut);
      expect(cut).toMatch(script[lang]);
      expect(empty).toContain("OpenAI");
      expect(empty).not.toBe(enCutEmpty);
      expect(empty).toMatch(script[lang]);
    }
  });
});

describe("the conversation sent with each message", () => {
  it("starts with the person, joins two lines of one role, and keeps the newest within its size", () => {
    expect(linesFor([], "hi")).toEqual([{ role: "user", text: "hi" }]);
    expect(linesFor([{ role: "assistant", text: "welcome" }, { role: "user", text: "a" }, { role: "assistant", text: "b" }, { role: "user", text: "c" }], "d")).toEqual([
      { role: "user", text: "a" },
      { role: "assistant", text: "b" },
      { role: "user", text: "c\n\nd" },
    ]);
    const long = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? ("assistant" as const) : ("user" as const), text: `${i}`.padEnd(5_000, "x") }));
    const sent = linesFor(long, "now");
    expect(new TextEncoder().encode(JSON.stringify(sent)).length).toBeLessThanOrEqual(150_000 + 1_000);
    expect(sent[sent.length - 1].text.endsWith("now")).toBe(true);
    expect(sent[0].role).toBe("user");
  });

  it("budgets the conversation in the bytes JSON writes, so control characters cannot push a short question over the limit", () => {
    // 40,000 control characters are 240,000 bytes in JSON: by characters they looked small
    const before = [
      { role: "user" as const, text: "\u0001".repeat(20_000) },
      { role: "assistant" as const, text: "\u0001".repeat(20_000) },
      { role: "user" as const, text: "ok" },
      { role: "assistant" as const, text: "fine" },
    ];
    const sent = linesFor(before, "and now?");
    expect(new TextEncoder().encode(JSON.stringify(sent)).length).toBeLessThan(200_000);
    expect(sent[sent.length - 1].text.endsWith("and now?")).toBe(true);
  });

  it("identifies the exact first kept message id in parity with linesFor and localChatLog.beforeLines() across byte caps, message caps, turn filtering, UTF-8, and leading-assistant trim", () => {
    const row = (id: string, role: "user" | "assistant", text: string, excluded?: boolean): OwnKeyWindowLine =>
      excluded ? { id, role, text, excluded } : { id, role, text };

    expect(SEND_MAX_MESSAGES).toBe(MAX_CONTEXT_MESSAGES);

    // Short chat (including one starting with a seed greeting) drops nothing by budget.
    expect(ownKeyWindowCutoffId([row("seed-buddy-0", "assistant", "Welcome"), row("u1", "user", "hi"), row("a1", "assistant", "hello")])).toBeNull();

    // Exact SEND_BYTES boundary across a completed turn fits with nothing dropped; one earlier completed turn triggers cutoff.
    const half = "x".repeat(SEND_BYTES / 2);
    expect(ownKeyWindowCutoffId([row("u1", "user", half), row("a1", "assistant", half)])).toBeNull();
    expect(ownKeyWindowCutoffId([row("u0", "user", "   "), row("a0", "assistant", "   "), row("u1", "user", half), row("a1", "assistant", half)])).toBeNull();
    expect(ownKeyWindowCutoffId([row("u0", "user", "z"), row("a0", "assistant", "ok"), row("u1", "user", half), row("a1", "assistant", half)])).toBe("u1");

    // Enforces SEND_MAX_MESSAGES (100) alongside SEND_BYTES: 50 short turns (100 messages < 150 KB) fit; 51 short turns (102 messages) cut at u2.
    const turns50: OwnKeyWindowLine[] = [];
    for (let i = 1; i <= 50; i += 1) {
      turns50.push(row(`u${i}`, "user", `q${i}`), row(`a${i}`, "assistant", `r${i}`));
    }
    expect(ownKeyWindowCutoffId(turns50)).toBeNull();
    // Seed greetings, failed turns, declined/PII-cancelled turns, and unanswered turns do not count toward the 100-message cap.
    expect(
      ownKeyWindowCutoffId([
        row("seed-buddy-0", "assistant", "Welcome"),
        row("u-fail", "user", "bad"),
        row("a-fail", "assistant", "error", true),
        row("u-declined", "user", "blocked"),
        row("a-declined", "assistant", failureSaid("declined", "openai")),
        row("u-pii", "user", "phone 081-234-5678"),
        row("a-pii", "assistant", t("bai.pii.cancelled")),
        row("u-unanswered", "user", "still waiting"),
        ...turns50,
      ]),
    ).toBeNull();
    const turns51 = [...turns50, row("u51", "user", "q51"), row("a51", "assistant", "r51")];
    expect(ownKeyWindowCutoffId(turns51)).toBe("u2");
    expect(linesFor(turns51, "next")[0]).toEqual({ role: "user", text: "q2" });

    // Recognizes declined notices (both catalog provider names and custom connection ids) and PII cancellations.
    expect(isOmittedOwnKeyReply(t("bai.pii.cancelled"))).toBe(true);
    expect(isOmittedOwnKeyReply(failureSaid("declined", "anthropic"))).toBe(true);
    expect(isOmittedOwnKeyReply(failureSaid("declined", "work-ant"))).toBe(true);
    expect(isOmittedOwnKeyReply("Here is your answer.")).toBe(false);

    // Leading-assistant trim right at the budget break: u2 exceeds SEND_BYTES so a2 is trimmed and cutoff lands on u3.
    const trimCase: OwnKeyWindowLine[] = [
      row("u1", "user", "a".repeat(50_000)),
      row("a1", "assistant", "b".repeat(50_000)),
      row("u2", "user", "c".repeat(50_000)),
      row("a2", "assistant", "d".repeat(40_000)),
      row("u3", "user", "e".repeat(40_000)),
      row("a3", "assistant", "f".repeat(40_000)),
    ];
    expect(ownKeyWindowCutoffId(trimCase)).toBe("u3");
    const sentTrim = linesFor(trimCase, "next");
    expect(sentTrim[0]).toEqual({ role: "user", text: trimCase[4].text });

    // Multibyte UTF-8 (Thai character = 3 UTF-8 bytes) and JSON-escaped control chars (\u0001 = 6 JSON bytes).
    const thaiCase: OwnKeyWindowLine[] = [
      row("u1", "user", "ก".repeat(30_000)), // 90,000 bytes
      row("a1", "assistant", "ข".repeat(30_000)), // 90,000 bytes
      row("u2", "user", "สวัสดี"),
      row("a2", "assistant", "ยินดี"),
    ];
    expect(ownKeyWindowCutoffId(thaiCase)).toBe("u2");
    expect(linesFor(thaiCase, "ต่อ")[0]).toEqual({ role: "user", text: "สวัสดี" });

    const ctrlCase: OwnKeyWindowLine[] = [
      row("u1", "user", "\u0001".repeat(20_000)), // 120,000 JSON bytes
      row("a1", "assistant", "\u0001".repeat(20_000)), // 120,000 JSON bytes
      row("u2", "user", "ok"),
      row("a2", "assistant", "fine"),
    ];
    expect(ownKeyWindowCutoffId(ctrlCase)).toBe("u2");
    expect(linesFor(ctrlCase, "and now?")[0]).toEqual({ role: "user", text: "ok" });

    // When all messages are dropped (leading assistant leaves kept empty), returns null.
    expect(ownKeyWindowCutoffId([row("u1", "user", "a".repeat(80_000)), row("a1", "assistant", "b".repeat(80_000))])).toBeNull();
  });

  it("classifies own-key providers and valid custom connectionIds without matching coding agents, sample, hosted, or single-word stubs", () => {
    for (const p of [
      "openai",
      "anthropic",
      "gemini",
      "deepseek",
      "openrouter",
      "ollama",
      "lmstudio",
      "gemini-free",
      "openai_work",
      "conn-work-openai",
      "work-ant",
    ]) {
      expect(isOwnKeyProvider(p), p).toBe(true);
    }
    // Single-segment custom connectionId matches when explicitly configured on AiChoice.
    expect(isOwnKeyProvider("workkey", CATALOG, "workkey")).toBe(true);
    for (const p of [
      undefined,
      "",
      "claude",
      "claude-code",
      "codex",
      "openai-codex",
      "omo",
      "pi",
      "omp",
      "grok",
      "cursor",
      "antigravity",
      "dsh",
      "sample",
      "manut",
      "practice",
      "p",
      "custom",
    ]) {
      expect(isOwnKeyProvider(p), String(p)).toBe(false);
    }
  });
});

describe("Buddy through a key", () => {
  it("streams each piece as it comes, then says the whole answer once", async () => {
    const host = shell([{ event: "delta", text: "Hel" }, { event: "delta", text: "lo" }, { event: "done" }]);
    const b = new KeyBuddy(() => host);
    const r = recorder();
    b.send(turn(), r.out);
    await r.ended;
    expect(r.seen).toEqual({ steps: ["Hel", "lo"], said: ["Hello"], omitted: [false], end: "done" });
    expect(host.chats[0]).toEqual(["openai", "You are Buddy.", [{ role: "user", text: "hello" }]]);
    expect(b.who()).toEqual({ model: "OpenAI (your key)", provider: "openai" });
  });

  it("ends a wrong key or no credit with the plain reason, after anything already said", async () => {
    const r = recorder();
    new KeyBuddy(() => shell([{ event: "error", kind: "bad_key" }])).send(turn(), r.out);
    await r.ended;
    expect(r.seen.said).toEqual([failureSaid("bad_key", "openai")]);
    expect(r.seen.end).toBe("error");
    const r2 = recorder();
    new KeyBuddy(() => shell([{ event: "delta", text: "Part" }, { event: "error", kind: "no_credit" }]), "anthropic").send(turn(), r2.out);
    await r2.ended;
    expect(r2.seen.said).toEqual([`Part\n\n${failureSaid("no_credit", "anthropic")}`]);
  });

  it("says where to add a key when none is kept, and Stop ends the request in the shell", async () => {
    const host = shell([]);
    host.ownKeyChat = async () => {
      throw new Error("none");
    };
    const r = recorder();
    new KeyBuddy(() => host).send(turn(), r.out);
    await r.ended;
    expect(r.seen.said[0]).toContain("No OpenAI key is saved yet");
    const slow = shell([]);
    const b = new KeyBuddy(() => slow);
    const r2 = recorder();
    b.send(turn(), r2.out);
    b.interrupt("buddy");
    await vi.waitFor(() => expect(slow.stops).toEqual([7]));
    expect(r2.seen.end).toBeNull();
  });

  it("closes an unclosed fenced code block before appending a trailing notice", () => {
    expect(closeOpenFence("plain text")).toBe("plain text");
    expect(closeOpenFence("```ts\nconst x = 1;\n```")).toBe("```ts\nconst x = 1;\n```");
    expect(closeOpenFence("inline ```code``` here")).toBe("inline ```code``` here");
    expect(closeOpenFence("Here:\n```ts\nconst x = 1;")).toBe("Here:\n```ts\nconst x = 1;\n```");
    expect(closeOpenFence("````md\n```ts\nlet a = 1;")).toBe("````md\n```ts\nlet a = 1;\n````");
    expect(closeOpenFence("~~~\nline")).toBe("~~~\nline\n~~~");
  });

  it("ends a declined answer with only the notice omitted from history, and a cut answer cleanly without an error end", async () => {
    // Mid-stream refusal replaces any partial text, marks the turn omitted from future context, and ends cleanly.
    const declined = recorder();
    new KeyBuddy(() => shell([{ event: "delta", text: "Started..." }, { event: "error", kind: "declined" }]), "anthropic").send(turn(), declined.out);
    await declined.ended;
    expect(declined.seen.said).toEqual([failureSaid("declined", "anthropic")]);
    expect(declined.seen.omitted).toEqual([true]);
    expect(declined.seen.end).toBe("done");

    // Cut inside an open code block closes the fence before the notice and ends done so no "No answer came." appears.
    const cut = recorder();
    new KeyBuddy(() => shell([{ event: "delta", text: "Code:\n```ts\nconst a = 1;" }, { event: "error", kind: "cut" }]), "openai").send(turn(), cut.out);
    await cut.ended;
    expect(cut.seen.steps).toEqual(["Code:\n```ts\nconst a = 1;"]);
    expect(cut.seen.said).toEqual([`Code:\n\`\`\`ts\nconst a = 1;\n\`\`\`\n\n${failureSaid("cut", "openai")}`]);
    expect(cut.seen.omitted).toEqual([false]);
    expect(cut.seen.end).toBe("done");

    // Cut before any visible text arrived (e.g. thinking consumed the whole token limit) says so plainly.
    const cutEmpty = recorder();
    new KeyBuddy(() => shell([{ event: "error", kind: "cut" }]), "anthropic").send(turn(), cutEmpty.out);
    await cutEmpty.ended;
    expect(cutEmpty.seen.said).toEqual([t("bai.err.cutEmpty", { provider: "Anthropic" })]);
    expect(cutEmpty.seen.omitted).toEqual([false]);
    expect(cutEmpty.seen.end).toBe("done");
  });

  it("shows no failed-turn banner on a cut answer, and never resends a refused turn on later messages", async () => {
    const queue: KeyEvent[][] = [
      [{ event: "delta", text: "First ok answer" }, { event: "done" }],
      [{ event: "delta", text: "Partial before refusal" }, { event: "error", kind: "declined" }],
      [{ event: "delta", text: "Code:\n```js\nlet x = 1;" }, { event: "error", kind: "cut" }],
    ];
    const sentLines: Array<Array<{ role: string; text: string }>> = [];
    const keyHost: OwnKeyHost = {
      ownKeyStatus: async () => ({ openai: false, anthropic: true }),
      ownKeySave: async () => {},
      ownKeyClear: async () => {},
      ownKeyTest: async () => "ok",
      ownKeyChat: async (_provider, _system, lines, onEvent) => {
        sentLines.push(lines.map((l) => ({ role: l.role, text: l.text })));
        const next = queue.shift() ?? [];
        queueMicrotask(() => next.forEach(onEvent));
        return sentLines.length;
      },
      ownKeyStop: async () => {},
    };
    const host = new MockPracticeHost({ buddy: new KeyBuddy(() => keyHost, "anthropic") });
    const rt = new MockRuntime(host);
    const store = createStore(rt);
    await store.actions.init();
    await store.actions.selectBot("buddy");

    const waitIdle = () => vi.waitFor(() => expect(store.getState().chats.buddy.turn).toBeNull());
    await store.actions.send("First question");
    await waitIdle();
    await store.actions.send("Refused question");
    await waitIdle();
    await store.actions.send("Follow-up question");
    await waitIdle();

    // Turn 3 must receive Turn 1's context plus Turn 3, never Turn 2's refused question, partial text or refusal notice.
    expect(sentLines[2]).toEqual([
      { role: "user", text: "First question" },
      { role: "assistant", text: "First ok answer" },
      { role: "user", text: "Follow-up question" },
    ]);

    const items = store.getState().chats.buddy.items;
    const answers = items.flatMap((i) => (i.kind === "assistant" ? [i.text] : []));
    // Refusal replaced the partial streamed text with only the plain notice; cut closed the fence before its notice.
    expect(answers).toContain(failureSaid("declined", "anthropic"));
    expect(answers.join("\n")).not.toContain("Partial before refusal");
    expect(answers).toContain(`Code:\n\`\`\`js\nlet x = 1;\n\`\`\`\n\n${failureSaid("cut", "anthropic")}`);
    // Neither the declined turn nor the cut turn triggers a red "No answer came." / "Try again" turnEnd line.
    expect(turnEnds(items).size).toBe(0);
  });

  it("offers one model and no other level, and takes no file", async () => {
    const o = new KeyBuddy(() => shell([]), "openai");
    expect(o.box("buddy")).toMatchObject({ agent: "openai", model: "gpt-6.1-terra", models: [{ id: "gpt-6.1-terra" }], approvals: ["default"] });
    const b = new KeyBuddy(() => shell([]), "anthropic");
    expect(b.box("buddy")).toMatchObject({ agent: "anthropic", model: "claude-sonnet-5-6", models: [{ id: "claude-sonnet-5-6" }], approvals: ["default"] });
    expect(() => b.set("buddy", { model: "claude-opus-5-6" })).toThrow();
    expect(() => b.set("buddy", { approval: "bypassPermissions" })).toThrow();
    await expect(b.saveFile("a.txt", new Uint8Array())).rejects.toThrow(/coding agent/);
    expect(b.commands()).toEqual([]);
  });
});

/** A coding-agent Buddy stand-in: answers with its name, or none when `there` is false. */
function agentMind(there: boolean): BuddyMind & { sent: number } {
  const m = {
    sent: 0,
    who: () => ({ model: there ? "Claude Code" : "No coding agent", provider: there ? "claude" : "" }),
    onWho: () => () => {},
    ready: async () => {},
    send: (_t: BuddyTurn, out: BuddyOut) => {
      m.sent += 1;
      out.say("from the agent");
      out.end("done");
    },
    interrupt: () => {},
    approve: () => {},
    answer: () => {},
    close: () => {},
    closeAll: () => {},
    box: () => ({ agent: "claude", label: "Claude Code", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default", "plan"], approval: "default" }),
    set: () => {
      throw new Error("x");
    },
    onBox: () => () => {},
    commands: () => [],
    saveFile: async () => "/x",
  };
  return m;
}

describe("the choosing Buddy", () => {
  const roads = (choice: AiChoice, kept = { openai: false, anthropic: false }) => ({ choice: () => choice, keys: async () => kept, hosted: async () => false });

  it.each([
    ["sample", "empty", true, "sample", "practice_sample", "ready"],
    ["own", "saved", true, "openai", "own_key", "ready"],
    ["auto", "other", true, "anthropic", "own_key", "ready"],
    ["auto", "empty", true, "claude", "coding_agent", "ready"],
    ["agent", "locked", true, "claude", "coding_agent", "ready"],
    ["auto", "locked", true, "locked", "own_key", "locked_keychain"],
    ["own", "unavailable", true, "unavailable", "own_key", "no_keychain"],
    ["auto", "unavailable", true, "claude", "coding_agent", "ready"],
    ["auto", "unknown", true, "unknown", "own_key", "unknown"],
    ["auto", "empty", false, null, "own_key", "missing_credentials"],
  ] as const)("matches the bar to pick for %s with %s keys and agent %s", async (runtime, state, there, expected, routeKind, readiness) => {
    const choice = { runtime, provider: "openai" } as const;
    const kept = { openai: state === "saved", anthropic: state === "other" };
    const keys: KeyProbe = state === "locked" || state === "unavailable" || state === "unknown" ? { state } : { state: "ready", kept };
    const chooser = new ChoosingBuddy(agentMind(there), new KeyBuddy(() => shell([], kept)), {
      choice: () => choice,
      keys: async () => {
        if (state === "unknown") return null as unknown as typeof kept;
        if (state === "locked" || state === "unavailable") throw new Error(state === "locked" ? "keychain" : state);
        return kept;
      },
      hosted: async () => false,
    }, null, new SampleBuddy());
    const picked = await chooser.pick();
    const provider = typeof picked === "string" || !picked ? picked : picked.who().provider;
    expect(provider).toBe(expected);
    const bar = resolveRouteStatus({
      runtimeKind: "mock", started: { mode: "practice" }, saved: { mode: "practice" }, bot: "buddy", choice, keys,
      agents: { state: "ready", list: there ? [{ id: "claude", label: "Claude Code", path: "/bin/claude", off: false }] : [] },
      link: null, showingCache: false, conn: { open: true, offline: false, trouble: false, away: false },
    });
    expect([bar.routeKind, bar.readiness]).toEqual([routeKind, readiness]);
    if (picked !== null) expect(bar.responder).toBe(chooser.who().model);
    if (routeKind === "own_key" && picked !== null) expect(chooser.box("buddy").agent).toBe(state === "other" ? "anthropic" : "openai");
  });

  it("has a chat of its own start with what was picked for Manut's agent, whichever road answers now (item 383c4b)", async () => {
    for (const runtime of ["own", "sample", "agent"] as const) {
      const began: string[][] = [];
      const agent: BuddyMind = { ...agentMind(true), begin: (key, like) => void began.push([key, like]) };
      const buddy = new ChoosingBuddy(agent, new KeyBuddy(() => shell([])), roads({ runtime, provider: "openai" }, { openai: true, anthropic: false }), null, new SampleBuddy());
      await buddy.pick();
      expect(buddy.who().provider, runtime).toBe(runtime === "own" ? "openai" : runtime === "sample" ? "sample" : "claude");
      buddy.begin("buddy\u0000t1", "buddy");
      expect(began, runtime).toEqual([["buddy\u0000t1", "buddy"]]);
    }
  });

  it("keeps only the latest 50 sent routes, isolated by workspace and conversation", async () => {
    const buddy = new ChoosingBuddy(agentMind(false), new KeyBuddy(() => shell([])), roads({ runtime: "sample", provider: "openai" }), null, new SampleBuddy());
    for (let i = 0; i <= MAX_TRACKED_SCOPES; i++) {
      const r = recorder();
      buddy.send({ ...turn(), routeScope: routeScope("one", String(i)) }, r.out);
      await r.ended;
    }
    expect(lastRoute(routeScope("one", "0"))).toBeUndefined();
    expect(lastRoute(routeScope("one", "1"))).toBe("sample");
    expect(lastRoute(routeScope("two", "1"))).toBeUndefined();
    buddy.closeAll();
    expect(lastRoute(routeScope("one", "1"))).toBeUndefined();
  });

  it("on automatic answers through a kept key first, then the agent, and with neither says how to set one up", async () => {
    const agent = agentMind(true);
    const keyed = new ChoosingBuddy(agent, new KeyBuddy(() => shell([{ event: "delta", text: "k" }, { event: "done" }], { openai: false, anthropic: true })), roads({ runtime: "auto", provider: "openai" }, { openai: false, anthropic: true }));
    const r = recorder();
    keyed.send(turn(), r.out);
    await r.ended;
    expect(r.seen.said).toEqual(["k"]);
    expect(keyed.who().provider).toBe("anthropic");
    expect(agent.sent).toBe(0);

    const viaAgent = new ChoosingBuddy(agentMind(true), new KeyBuddy(() => shell([])), roads({ runtime: "auto", provider: "openai" }));
    const r2 = recorder();
    viaAgent.send(turn(), r2.out);
    await r2.ended;
    expect(r2.seen.said).toEqual(["from the agent"]);

    // a ChatGPT user with nothing set up is told the quickest way, not to open a terminal
    const neither = new ChoosingBuddy(agentMind(false), new KeyBuddy(() => shell([])), roads({ runtime: "auto", provider: "openai" }));
    const r3 = recorder();
    neither.send(turn(), r3.out);
    await r3.ended;
    expect(r3.seen.said[0]).toContain("paste a key from your own OpenAI (ChatGPT) or Anthropic account");
    expect(r3.seen.end).toBe("error");
  });

  it("keeps to the road chosen, and says the hosted allowance is coming while it is off", async () => {
    const agent = agentMind(true);
    const own = new ChoosingBuddy(agent, new KeyBuddy(() => shell([{ event: "error", kind: "bad_key" }])), roads({ runtime: "own", provider: "openai" }));
    const r = recorder();
    own.send(turn(), r.out);
    await r.ended;
    expect(r.seen.said).toEqual([failureSaid("bad_key", "openai")]);
    expect(agent.sent).toBe(0);
    const hosted = new ChoosingBuddy(agentMind(true), new KeyBuddy(() => shell([])), roads({ runtime: "hosted", provider: "openai" }));
    const r2 = recorder();
    hosted.send(turn(), r2.out);
    await r2.ended;
    expect(r2.seen.said[0]).toContain("free allowance is not open yet");
  });

  // Item 304b: the hosted road, taken only with a hosted Buddy and the backend saying it is on.
  const hostedRoads = (choice: AiChoice, on: () => Promise<boolean>, kept = { openai: true, anthropic: false }) => ({ choice: () => choice, keys: async () => kept, hosted: on });

  it("on automatic takes the allowance first when it is on, before a kept key", async () => {
    const hostedMind = agentMind(true);
    hostedMind.who = () => ({ model: "Manut AI's free allowance", provider: "manut" });
    const keyHost = shell([{ event: "delta", text: "k" }, { event: "done" }]);
    const buddy = new ChoosingBuddy(agentMind(true), new KeyBuddy(() => keyHost), hostedRoads({ runtime: "auto", provider: "openai" }, async () => true), hostedMind);
    const r = recorder();
    buddy.send(turn(), r.out);
    await r.ended;
    expect(hostedMind.sent).toBe(1);
    expect(keyHost.chats).toHaveLength(0);
    expect(buddy.who().provider).toBe("manut");
  });

  it("on automatic goes on to a kept key when the allowance is off, or its read fails", async () => {
    for (const on of [async () => false, () => Promise.reject(new Error("offline"))]) {
      const hostedMind = agentMind(true);
      const keyHost = shell([{ event: "delta", text: "k" }, { event: "done" }]);
      const buddy = new ChoosingBuddy(agentMind(true), new KeyBuddy(() => keyHost), hostedRoads({ runtime: "auto", provider: "openai" }, on), hostedMind);
      const r = recorder();
      buddy.send(turn(), r.out);
      await r.ended;
      expect(r.seen.said).toEqual(["k"]);
      expect(hostedMind.sent).toBe(0);
    }
  });

  it("a choice of the allowance answers there when it is on, says it is coming when it is off, and never reads the keychain", async () => {
    const keys = vi.fn(async () => ({ openai: true, anthropic: false }));
    for (const [on, sent] of [[true, 1], [false, 0]] as const) {
      const hostedMind = agentMind(true);
      const buddy = new ChoosingBuddy(agentMind(true), new KeyBuddy(() => shell([])), { choice: () => ({ runtime: "hosted", provider: "openai" }), keys, hosted: async () => on }, hostedMind);
      const r = recorder();
      buddy.send(turn(), r.out);
      await r.ended;
      expect(hostedMind.sent).toBe(sent);
      if (!on) expect(r.seen.said[0]).toContain("free allowance is not open yet");
    }
    expect(keys).not.toHaveBeenCalled();
  });

  it("an explicit key or agent never asks whether the allowance is on", async () => {
    const hosted = vi.fn(async () => true);
    const hostedMind = agentMind(true);
    const agent = agentMind(true);
    const buddy = new ChoosingBuddy(agent, new KeyBuddy(() => shell([])), { choice: () => ({ runtime: "agent", provider: "openai" }), keys: async () => ({ openai: false, anthropic: false }), hosted }, hostedMind);
    const r = recorder();
    buddy.send(turn(), r.out);
    await r.ended;
    expect(agent.sent).toBe(1);
    expect(hostedMind.sent).toBe(0);
    expect(hosted).not.toHaveBeenCalled();
  });

  it("closing a conversation, or all of them, closes it on the allowance's road too", () => {
    const hostedMind = agentMind(true);
    const close = vi.spyOn(hostedMind, "close");
    const closeAll = vi.spyOn(hostedMind, "closeAll");
    const buddy = new ChoosingBuddy(agentMind(true), new KeyBuddy(() => shell([])), hostedRoads({ runtime: "auto", provider: "openai" }, async () => true), hostedMind);
    buddy.close("buddy");
    buddy.closeAll();
    expect(close).toHaveBeenCalledWith("buddy");
    expect(closeAll).toHaveBeenCalledTimes(1);
  });
});

describe("the allowance's state", () => {
  it("is on only with both amounts in whole, non-negative satang", () => {
    expect(decodeHostedStatus({ on: false, allowanceSatang: null, spentSatang: null })).toEqual({ on: false });
    expect(
      decodeHostedStatus({
        on: true,
        allowanceSatang: 5000,
        spentSatang: 120,
        byFeature: [{ feature: "buddy_chat", spentSatang: 120 }],
        byMember: [{ member: "manut", spentSatang: 120 }],
      }),
    ).toEqual({
      on: true,
      allowanceSatang: 5000,
      spentSatang: 120,
      byFeature: [{ feature: "buddy_chat", spentSatang: 120 }],
      byMember: [{ member: "manut", spentSatang: 120 }],
    });
    // An API from before item 304f sends no breakdowns: the whole still reads, both breakdowns are unknown.
    expect(decodeHostedStatus({ on: true, allowanceSatang: 5000, spentSatang: 120 })).toEqual({
      on: true,
      allowanceSatang: 5000,
      spentSatang: 120,
      byFeature: "unknown",
      byMember: "unknown",
    });
    // An API from before item 412 sends byFeature alone: byFeature reads, byMember is unknown.
    expect(decodeHostedStatus({ on: true, allowanceSatang: 5000, spentSatang: 120, byFeature: [{ feature: "buddy_chat", spentSatang: 120 }] })).toEqual({
      on: true,
      allowanceSatang: 5000,
      spentSatang: 120,
      byFeature: [{ feature: "buddy_chat", spentSatang: 120 }],
      byMember: "unknown",
    });
    for (const v of [{ on: true, allowanceSatang: 1.5, spentSatang: 0 }, { on: true, allowanceSatang: -1, spentSatang: 0 }, { on: true, allowanceSatang: 10 }, { on: "true" }, null, [], "on"]) {
      expect(decodeHostedStatus(v)).toBeNull();
    }
  });
});

describe("the spend by team member", () => {
  it("reads roster ids, character ids, no_member and before_members once in whole satang, and empty as empty", () => {
    const sample = [
      ...METER_ROSTER_MEMBERS.map((member, i) => ({ member, spentSatang: i })),
      { member: "ch-writer-1a2b3c4d" as const, spentSatang: 42 },
      { member: METER_NO_MEMBER, spentSatang: 3 },
      { member: METER_BEFORE_MEMBERS, spentSatang: 1 },
    ];
    expect(decodeByMember(sample)).toEqual(sample);
    expect(decodeByMember([])).toEqual([]);
    const unsorted: MeterMember[] = [METER_BEFORE_MEMBERS, "ch-z-1111", METER_NO_MEMBER, "ton", "ch-a-1111", "manut"];
    expect([...unsorted].sort(compareMeterMembers)).toEqual(["manut", "ton", "ch-a-1111", "ch-z-1111", METER_NO_MEMBER, METER_BEFORE_MEMBERS]);
  });

  it("is unknown for anything invalid, duplicated, or past the row limit, never zero", () => {
    const one = { member: "manut", spentSatang: 10 };
    const overLimit = Array.from({ length: MAX_BY_MEMBER_ROWS + 1 }, (_, i) => ({ member: `ch-m-${i.toString(16).padStart(4, "0")}`, spentSatang: 1 }));
    for (const bad of [
      undefined,
      null,
      "[]",
      {},
      [null],
      [[]],
      ["manut"],
      [{ member: "buddy", spentSatang: 1 }],
      [{ member: "unknown_member", spentSatang: 1 }],
      [{ member: "Nam", spentSatang: 1 }],
      [{ member: "ch-BAD", spentSatang: 1 }],
      [{ member: "manut", spentSatang: 1.5 }],
      [{ member: "manut", spentSatang: -1 }],
      [{ member: "manut", spentSatang: "10" }],
      [{ member: "manut", spentSatang: Number.MAX_SAFE_INTEGER + 2 }],
      [{ member: "manut" }],
      [{ ...one, extra: 1 }],
      [one, one],
      overLimit,
    ]) {
      expect(decodeByMember(bad), String(JSON.stringify(bad)).slice(0, 80)).toBe("unknown");
    }
  });
});

describe("the spend by feature", () => {
  it("reads every known feature once, in whole non-negative satang, and an empty month as empty", () => {
    const all = METER_FEATURES.map((feature, i) => ({ feature, spentSatang: i }));
    expect(decodeByFeature(all)).toEqual(all);
    expect(decodeByFeature([])).toEqual([]);
  });

  it("is unknown for anything else: never a guess, never zero, never another feature's name", () => {
    const one = { feature: "manut_chat", spentSatang: 10 };
    for (const bad of [
      undefined, null, "[]", {}, [null], [[]], ["manut_chat"],
      [{ feature: "a_new_feature", spentSatang: 1 }],
      [{ feature: "Manut_chat", spentSatang: 1 }],
      [{ feature: "manut_chat", spentSatang: 1.5 }],
      [{ feature: "manut_chat", spentSatang: -1 }],
      [{ feature: "manut_chat", spentSatang: "10" }],
      [{ feature: "manut_chat", spentSatang: Number.MAX_SAFE_INTEGER + 2 }],
      [{ feature: "manut_chat" }],
      [{ ...one, extra: 1 }],
      [one, one],
      // One past the limit: more entries than there are features.
      [...METER_FEATURES.map((feature) => ({ feature, spentSatang: 1 })), one],
    ]) {
      expect(decodeByFeature(bad), JSON.stringify(bad)).toBe("unknown");
    }
  });
});

describe("the stand-in shell", () => {
  it("keeps only keys of each provider's shape and answers through one in Practice", async () => {
    const host = new MockHost({});
    const testKey = ["sk", "test", "0".repeat(22)].join("-");
    const badKey = ["sk", "bad", "0".repeat(24)].join("-");
    await expect(host.ownKeySave("openai", "hello")).rejects.toThrow("refused");
    await expect(host.ownKeySave("anthropic", testKey)).rejects.toThrow("refused");
    await host.ownKeySave("openai", testKey);
    expect(await host.ownKeyStatus()).toMatchObject({ openai: true, anthropic: false });
    expect(await host.ownKeyTest("openai")).toBe("ok");
    expect(await host.ownKeyTest("anthropic")).toBe("none");
    const r = recorder();
    new KeyBuddy(() => host).send(turn("สวัสดี"), r.out);
    await r.ended;
    expect(r.seen.said[0]).toContain("You said: สวัสดี");
    await host.ownKeySave("openai", badKey);
    expect(await host.ownKeyTest("openai")).toBe("bad_key");
    await host.ownKeyClear("openai");
    expect(await host.ownKeyStatus()).toMatchObject({ openai: false, anthropic: false });
  });

  it("a Stop that comes while the road is still being chosen means the provider is never asked", async () => {
    let release: (k: { openai: boolean; anthropic: boolean }) => void = () => {};
    const slow = { choice: (): AiChoice => ({ runtime: "own", provider: "openai" }), keys: () => new Promise<{ openai: boolean; anthropic: boolean }>((r) => (release = r)), hosted: async () => false };
    const host = shell([{ event: "delta", text: "k" }, { event: "done" }]);
    const buddy = new ChoosingBuddy(agentMind(true), new KeyBuddy(() => host), slow);
    const r = recorder();
    buddy.send(turn(), r.out);
    buddy.interrupt("buddy");
    release({ openai: true, anthropic: false });
    await new Promise((res) => setTimeout(res, 20));
    expect(host.chats).toHaveLength(0);
    expect(r.seen.end).toBe(null);
    // closing the conversation does the same
    const r2 = recorder();
    buddy.send(turn(), r2.out);
    buddy.close("buddy");
    release({ openai: true, anthropic: false });
    await new Promise((res) => setTimeout(res, 20));
    expect(host.chats).toHaveLength(0);
  });

  it("a slower earlier pick cannot write its road over a later one's", async () => {
    const releases: Array<(k: { openai: boolean; anthropic: boolean }) => void> = [];
    let choice: AiChoice = { runtime: "own", provider: "openai" };
    const roadsNow = { choice: () => choice, keys: () => new Promise<{ openai: boolean; anthropic: boolean }>((r) => releases.push(r)), hosted: async () => false };
    const buddy = new ChoosingBuddy(agentMind(true), new KeyBuddy(() => shell([])), roadsNow);
    // the constructor's own pick is the first, still waiting on keys
    choice = { runtime: "agent", provider: "openai" };
    const second = buddy.pick();
    await second;
    expect(buddy.who().provider).toBe("claude");
    choice = { runtime: "own", provider: "anthropic" };
    const third = buddy.pick();
    releases[releases.length - 1]({ openai: false, anthropic: true });
    await third;
    expect(buddy.who().provider).toBe("anthropic");
    // the first (own, openai) answers last and must not move the road back
    releases[0]({ openai: true, anthropic: true });
    await Promise.resolve();
    expect(buddy.who().provider).toBe("anthropic");
  });

  it("an explicit choice of the coding agent does not wait on the keychain read", async () => {
    const stuck = { choice: (): AiChoice => ({ runtime: "agent", provider: "openai" }), keys: () => new Promise<never>(() => {}), hosted: async () => false };
    const agent = agentMind(true);
    const buddy = new ChoosingBuddy(agent, new KeyBuddy(() => shell([])), stuck);
    const r = recorder();
    buddy.send(turn(), r.out);
    await r.ended;
    expect(agent.sent).toBe(1);
  });

  // UX G03 (#1112): Practice sample never contacts any provider, and a locked keychain never silently falls back.
  it("parses sample as a valid runtime and SampleBuddy answers locally with zero provider calls", async () => {
    expect(parseChoice(JSON.stringify({ runtime: "sample", provider: "openai" }))).toEqual({ runtime: "sample", provider: "openai" });
    const keys = vi.fn(async () => ({ openai: true, anthropic: true }));
    const hosted = vi.fn(async () => true);
    const agent = agentMind(true);
    const keyHost = shell([{ event: "delta", text: "nope" }, { event: "done" }]);
    const sample = new SampleBuddy();
    const buddy = new ChoosingBuddy(agent, new KeyBuddy(() => keyHost), { choice: () => ({ runtime: "sample", provider: "openai" }), keys, hosted }, agentMind(true), sample);
    const r = recorder();
    buddy.send(turn("hello sample"), r.out);
    await r.ended;
    expect(r.seen.end).toBe("done");
    expect(r.seen.said[0]).toContain("Practice sample reply");
    expect(keys).not.toHaveBeenCalled();
    expect(hosted).not.toHaveBeenCalled();
    expect(agent.sent).toBe(0);
    expect(keyHost.chats).toHaveLength(0);
    expect(buddy.who()).toEqual({ model: "Practice sample", provider: "sample" });
    await expect(sample.saveFile("a.txt", new Uint8Array())).rejects.toThrow(/Practice sample/);
    // Stop before microtask settles drops the pending sample reply (rule 1).
    const r2 = recorder();
    sample.send(turn("cancel me"), r2.out);
    sample.interrupt("buddy");
    await Promise.resolve();
    expect(r2.seen.end).toBeNull();
  });

  it("refuses a locked keychain without silently falling back to the coding agent or another provider", async () => {
    expect(classifyKeyStatusError("keychain")).toBe("locked");
    expect(classifyKeyStatusError("unavailable")).toBe("unavailable");
    expect(classifyKeyStatusError("provider")).toBe("unknown");
    const agent = agentMind(true);
    const keyHost = shell([{ event: "delta", text: "k" }, { event: "done" }]);
    const buddy = new ChoosingBuddy(
      agent,
      new KeyBuddy(() => keyHost),
      {
        choice: () => ({ runtime: "auto", provider: "openai" }),
        keys: async () => {
          throw "keychain";
        },
        hosted: async () => false,
      },
    );
    const r = recorder();
    buddy.send(turn("hello"), r.out);
    await r.ended;
    expect(r.seen.end).toBe("error");
    expect(r.seen.said[0]).toContain("keychain is locked");
    expect(agent.sent).toBe(0);
    expect(keyHost.chats).toHaveLength(0);

    // Explicit own-key with unavailable keychain also refuses instead of silently using the agent.
    const buddyUnavailable = new ChoosingBuddy(
      agent,
      new KeyBuddy(() => keyHost),
      {
        choice: () => ({ runtime: "own", provider: "openai" }),
        keys: async () => {
          throw new Error("unavailable");
        },
        hosted: async () => false,
      },
    );
    const r2 = recorder();
    buddyUnavailable.send(turn("hello"), r2.out);
    await r2.ended;
    expect(r2.seen.end).toBe("error");
    expect(r2.seen.said[0]).toContain("no keychain");
    expect(agent.sent).toBe(0);
  });

  it("reports locked keychain cleanly from KeyBuddy.send without falling back", async () => {
    const host = shell([]);
    host.ownKeyChat = async () => {
      throw "keychain";
    };
    const r = recorder();
    new KeyBuddy(() => host, "anthropic").send(turn("hi"), r.out);
    await r.ended;
    expect(r.seen.end).toBe("error");
    expect(r.seen.said[0]).toContain("keychain is locked");
  });

  it("saves, tests and chats through a made-up provider in a test catalogue with no code changes (item 394)", async () => {
    const extended = parseCatalog({ ...rawCatalog, providers: [...rawCatalog.providers, catalogCases.customProvider] });
    const host = new MockHost({ __manutModelCatalog: extended });
    const key = ["sk", "acme", "madeup", "0".repeat(16)].join("-");
    const wrongPrefix = ["sk", "test", "0".repeat(22)].join("-");
    const adminKey = ["sk", "acme", "admin", "0".repeat(16)].join("-");
    // Refuses wrong prefix and admin key, accepts the made-up provider's prefix.
    await expect(host.ownKeySave("acme", wrongPrefix)).rejects.toThrow("refused");
    await expect(host.ownKeySave("acme", adminKey)).rejects.toThrow("refused");
    await host.ownKeySave("acme", key);
    expect(await host.ownKeyStatus()).toMatchObject({ openai: false, anthropic: false, acme: true });
    expect(await host.ownKeyTest("acme")).toBe("ok");
    const conns = await host.ownKeyConnections();
    expect(conns).toHaveLength(1);
    expect(conns[0]).toMatchObject({ id: "acme", provider: "acme", label: "Acme AI", freeTier: false, kept: true });
    expect(JSON.stringify(conns)).not.toContain(key);

    const buddy = new ChoosingBuddy(
      agentMind(false),
      new KeyBuddy(() => host, "openai", extended),
      { choice: () => ({ runtime: "auto", provider: "openai" }), keys: () => host.ownKeyStatus(), hosted: async () => false },
      null,
      null,
      extended,
    );
    const r = recorder();
    buddy.send(turn("hello acme"), r.out);
    await r.ended;
    expect(r.seen.end).toBe("done");
    expect(r.seen.said[0]).toContain("through your Acme AI key");
    expect(r.seen.said[0]).toContain("You said: hello acme");
    expect(buddy.who()).toEqual({ model: "Acme AI (your key)", provider: "acme" });
    expect(buddy.box("buddy").model).toBe("acme-smart");
  });

  it("upgrades legacy page storage {runtime, provider} seamlessly without losing the chosen provider", () => {
    const kept = new Map<string, string>([["manut.buddy.ai", JSON.stringify({ runtime: "own", provider: "anthropic" })]]);
    const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
    const upgraded = readChoice(store);
    expect(upgraded).toEqual({ runtime: "own", provider: "anthropic" });
    // Writing back a distinct connection id preserves it; matching provider keeps the compact legacy form.
    writeChoice(store, { runtime: "own", provider: "anthropic", connectionId: "work-ant" });
    expect(readChoice(store)).toEqual({ runtime: "own", provider: "anthropic", connectionId: "work-ant" });
  });

  it("handles 80% warning without cutting an answer, and raises stop notices for cap_reached and rate_brake (item 395)", async () => {
    clearAllKeyLimitNotices();
    const warnHost = shell([
      { event: "delta", text: "full " },
      { event: "warning", kind: "near_limit" },
      { event: "delta", text: "reply" },
      { event: "done" },
    ]);
    const r1 = recorder();
    new KeyBuddy(() => warnHost, "openai").send(turn("hi"), r1.out);
    await r1.ended;
    expect(r1.seen.end).toBe("done");
    expect(r1.seen.said).toEqual(["full reply"]);
    expect(getKeyLimitNotice("buddy")).toEqual({ kind: "warn", provider: "openai" });

    clearAllKeyLimitNotices();
    const capHost: OwnKeyHost = {
      ...shell([]),
      ownKeyChat: async () => {
        throw new Error("cap_reached");
      },
    };
    const r2 = recorder();
    new KeyBuddy(() => capHost, "openai").send(turn("hi"), r2.out);
    await r2.ended;
    expect(r2.seen.end).toBe("error");
    expect(r2.seen.said[0]).toContain("spending limit for OpenAI in Manut has been reached");
    expect(getKeyLimitNotice("buddy")).toEqual({ kind: "stop", provider: "openai", reason: "cap_reached" });

    clearAllKeyLimitNotices();
    const brakeHost: OwnKeyHost = {
      ...shell([]),
      ownKeyChat: async () => {
        throw new Error("rate_brake");
      },
    };
    const r3 = recorder();
    new KeyBuddy(() => brakeHost, "anthropic").send(turn("hi"), r3.out);
    await r3.ended;
    expect(r3.seen.end).toBe("error");
    expect(r3.seen.said[0]).toContain("10 minutes");
    expect(getKeyLimitNotice("buddy")).toEqual({ kind: "stop", provider: "anthropic", reason: "rate_brake" });
    clearAllKeyLimitNotices();
  });

  it("clears a stale stop card on a subsequent successful turn, maps thread keys, and handles pre-stream no_credit", async () => {
    clearAllKeyLimitNotices();
    const stopHost: OwnKeyHost = {
      ...shell([]),
      ownKeyChat: async () => {
        throw new Error("no_credit");
      },
    };
    const r1 = recorder();
    new KeyBuddy(() => stopHost, "openai").send({ ...turn("hi"), key: "buddy\u0000t1" }, r1.out);
    await r1.ended;
    expect(r1.seen.said[0]).toContain("spending limit");
    expect(getKeyLimitNotice("fold:buddy:t1")).toEqual({ kind: "stop", provider: "openai", reason: "no_credit" });

    // A later successful turn clears the stale stop notice and allows an 80% warning to appear.
    const okHost = shell([
      { event: "delta", text: "ok" },
      { event: "warning", kind: "near_limit" },
      { event: "done" },
    ]);
    const r2 = recorder();
    new KeyBuddy(() => okHost, "openai").send({ ...turn("again"), key: "buddy\u0000t1" }, r2.out);
    await r2.ended;
    expect(r2.seen.end).toBe("done");
    expect(getKeyLimitNotice("fold:buddy:t1")).toEqual({ kind: "warn", provider: "openai" });
    clearAllKeyLimitNotices();
  });

  it("handles local model prompt_too_long, old_version, saved model metadata, and keyless who() labels (item 397)", async () => {
    expect(failureSaid("prompt_too_long", "ollama")).toContain("context window");
    expect(failureSaid("old_version", "ollama")).toContain("0.17.1");
    expect(failureSaid("model", "ollama", CATALOG, "gemma4:26b")).toContain("(gemma4:26b)");
    expect(failureSaid("model", "ollama")).not.toContain("()");

    const localHost: OwnKeyHost = {
      ...shell([{ event: "delta", text: "local ok" }, { event: "done" }]),
      ownKeyConnections: async () => [
        {
          id: "ollama",
          provider: "ollama",
          label: "Ollama (gemma4:26b)",
          freeTier: false,
          addedAt: "2026-12-27T00:00:00Z",
          limit: { mode: "unlimited" },
          tryout: null,
          model: "gemma4:26b",
          contextTokens: 32768,
          cloudBacked: false,
          kept: true,
        },
      ],
    };
    const kb = new KeyBuddy(() => localHost, "ollama");
    expect(kb.who().model).toBe("Ollama (on this computer)");
    const rOk = recorder();
    kb.send(turn("hi local"), rOk.out);
    await rOk.ended;
    expect(rOk.seen.end).toBe("done");
    expect(kb.box("buddy").model).toBe("gemma4:26b");

    const tooLongHost: OwnKeyHost = {
      ...shell([]),
      ownKeyChat: async () => {
        throw new Error("prompt_too_long");
      },
    };
    const rLong = recorder();
    new KeyBuddy(() => tooLongHost, "ollama").send(turn("too long"), rLong.out);
    await rLong.ended;
    expect(rLong.seen.end).toBe("error");
    expect(rLong.seen.said[0]).toContain("context window");

    const oldVerHost: OwnKeyHost = {
      ...shell([]),
      ownKeyChat: async () => {
        throw new Error("old_version");
      },
    };
    const rOld = recorder();
    new KeyBuddy(() => oldVerHost, "ollama").send(turn("old"), rOld.out);
    await rOld.ended;
    expect(rOld.seen.end).toBe("error");
    expect(rOld.seen.said[0]).toContain("0.17.1");
  });

  it("resolves KeyBuddy.box() and model failure text from the connection's chosen tier level (item 398)", async () => {
    const strongHost: OwnKeyHost = {
      ...shell([{ event: "error", kind: "model" }]),
      ownKeyConnections: async () => [
        {
          id: "openai",
          provider: "openai",
          label: "OpenAI",
          freeTier: false,
          addedAt: "2026-12-27T00:00:00Z",
          limit: { mode: "follow_key" },
          level: "strongest",
          tryout: null,
          kept: true,
        },
      ],
    };
    const kb = new KeyBuddy(() => strongHost, "openai");
    const r = recorder();
    kb.send(turn("hi strongest"), r.out);
    await r.ended;
    expect(kb.box("buddy").model).toBe("gpt-6.2-sol");
    expect(r.seen.end).toBe("error");
    expect(r.seen.said[0]).toContain("(gpt-6.2-sol)");
  });

  it("hydrates KeyBuddy.describeRoad() on a cold turn 1 for ollama, lmstudio, Ollama Cloud, and custom connectionIds", async () => {
    const connsHost: OwnKeyHost = {
      ...shell([]),
      ownKeyConnections: async () => [
        {
          id: "ollama",
          provider: "ollama",
          label: "Ollama",
          freeTier: false,
          addedAt: "2026-12-27T00:00:00Z",
          limit: { mode: "follow_key" },
          model: "qwen2.5:7b",
          cloudBacked: false,
          tryout: null,
          kept: true,
        },
        {
          id: "lmstudio",
          provider: "lmstudio",
          label: "LM Studio",
          freeTier: false,
          addedAt: "2026-12-27T00:00:00Z",
          limit: { mode: "follow_key" },
          model: "llama-3.3-70b-instruct",
          cloudBacked: false,
          tryout: null,
          kept: true,
        },
        {
          id: "conn-ollama-cloud",
          provider: "ollama",
          label: "Ollama Cloud",
          freeTier: false,
          addedAt: "2026-12-27T00:00:00Z",
          limit: { mode: "follow_key" },
          model: "gpt-oss:120b-cloud",
          cloudBacked: true,
          tryout: null,
          kept: true,
        },
        {
          id: "conn-work-openai",
          provider: "openai",
          label: "Work OpenAI",
          freeTier: false,
          addedAt: "2026-12-27T00:00:00Z",
          limit: { mode: "follow_key" },
          level: "strongest",
          tryout: null,
          kept: true,
        },
      ],
    };

    // Cold local Ollama -> hydrated model name, road = this_computer.
    expect(await new KeyBuddy(() => connsHost, "ollama").describeRoad()).toEqual({
      real: true,
      model: { road: "this_computer", maker: "ollama", name: "qwen2.5:7b" },
    });

    // Cold local LM Studio -> hydrated model name, road = this_computer.
    expect(await new KeyBuddy(() => connsHost, "lmstudio").describeRoad()).toEqual({
      real: true,
      model: { road: "this_computer", maker: "lmstudio", name: "llama-3.3-70b-instruct" },
    });

    // Cold Ollama Cloud (cloudBacked: true) -> off-device road = own_key, maker = ollama, hydrated model name.
    expect(await new KeyBuddy(() => connsHost, "conn-ollama-cloud").describeRoad()).toEqual({
      real: true,
      model: { road: "own_key", maker: "ollama", name: "gpt-oss:120b-cloud" },
    });

    // Cold custom connectionId -> resolves real provider as maker and tier model as name (never empty or raw connectionId).
    expect(await new KeyBuddy(() => connsHost, "conn-work-openai").describeRoad()).toEqual({
      real: true,
      model: { road: "own_key", maker: "openai", name: "gpt-6.2-sol" },
    });

    // When ownKeyConnections rejects (e.g. locked keychain) or returns no saved model, describeRoad() never throws
    // and guarantees non-empty bounded maker (<= 64 bytes) and name (<= 128 bytes) accepted by chat_log.rs.
    const lockedHost: OwnKeyHost = {
      ...shell([]),
      ownKeyConnections: async () => {
        throw new Error("keychain");
      },
    };
    const fallbackOllama = await new KeyBuddy(() => lockedHost, "ollama").describeRoad();
    expect(fallbackOllama).toEqual({
      real: true,
      model: { road: "this_computer", maker: "ollama", name: "ollama" },
    });

    const longCustomId = `conn-${"x".repeat(200)}`;
    const fallbackCustom = await new KeyBuddy(() => lockedHost, longCustomId).describeRoad();
    expect(fallbackCustom.real).toBe(true);
    expect(fallbackCustom.model?.road).toBe("own_key");
    expect(fallbackCustom.model?.maker.length).toBeGreaterThan(0);
    expect(fallbackCustom.model?.maker.length).toBeLessThanOrEqual(64);
    expect(fallbackCustom.model?.name.length).toBeGreaterThan(0);
    expect(fallbackCustom.model?.name.length).toBeLessThanOrEqual(128);

    // Multi-byte UTF-8 + emoji values are truncated strictly within Rust's 64-byte maker and 128-byte name caps.
    const utf8Encoder = new TextEncoder();
    const emojiId = `ไทย🚀`.repeat(30);
    const utf8Fallback = await new KeyBuddy(() => lockedHost, emojiId).describeRoad();
    expect(utf8Fallback.real).toBe(true);
    expect(utf8Fallback.model?.maker.length).toBeGreaterThan(0);
    expect(utf8Encoder.encode(utf8Fallback.model!.maker).length).toBeLessThanOrEqual(64);
    expect(utf8Fallback.model?.name.length).toBeGreaterThan(0);
    expect(utf8Encoder.encode(utf8Fallback.model!.name).length).toBeLessThanOrEqual(128);

    // Turn 2+ refresh: switching ollama from local (cloudBacked: false) to Ollama Cloud (cloudBacked: true) + new model
    // updates road to own_key and updates name; transient errors keep cached metadata; removed connection clears cache.
    let mode: "local" | "cloud" | "error" | "empty" | "whitespace" = "local";
    const dynamicHost: OwnKeyHost = {
      ...shell([]),
      ownKeyConnections: async () => {
        if (mode === "error") throw new Error("keychain");
        if (mode === "empty") return [];
        if (mode === "whitespace") {
          return [
            {
              id: "conn-ws",
              provider: "openai",
              label: "Whitespace model",
              freeTier: false,
              addedAt: "2026-12-27T00:00:00Z",
              limit: { mode: "follow_key" },
              model: "   ",
              level: "strongest",
              tryout: null,
              kept: true,
            },
          ];
        }
        return [
          {
            id: "ollama",
            provider: "ollama",
            label: "Ollama",
            freeTier: false,
            addedAt: "2026-12-27T00:00:00Z",
            limit: { mode: "follow_key" },
            model: mode === "local" ? "qwen2.5:7b" : "gpt-oss:120b-cloud",
            cloudBacked: mode === "cloud",
            tryout: null,
            kept: true,
          },
        ];
      },
    };
    const kb = new KeyBuddy(() => dynamicHost, "ollama");
    expect(await kb.describeRoad()).toEqual({
      real: true,
      model: { road: "this_computer", maker: "ollama", name: "qwen2.5:7b" },
    });
    mode = "cloud";
    expect(await kb.describeRoad()).toEqual({
      real: true,
      model: { road: "own_key", maker: "ollama", name: "gpt-oss:120b-cloud" },
    });
    mode = "error";
    expect(await kb.describeRoad()).toEqual({
      real: true,
      model: { road: "own_key", maker: "ollama", name: "gpt-oss:120b-cloud" },
    });
    mode = "empty";
    expect(await kb.describeRoad()).toEqual({
      real: true,
      model: { road: "this_computer", maker: "ollama", name: "ollama" },
    });
    mode = "whitespace";
    expect(await new KeyBuddy(() => dynamicHost, "conn-ws").describeRoad()).toEqual({
      real: true,
      model: { road: "own_key", maker: "openai", name: "gpt-6.2-sol" },
    });
  });
});
