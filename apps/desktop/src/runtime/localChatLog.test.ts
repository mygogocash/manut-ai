import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeHistoryEntry, isHistoryUnknownWhat } from "@manut/agent-events";
import type { ChatOpenResult } from "../lib/protocol";
import { canRemove, type ThreadRow } from "../threads/types";
import { MockHost } from "./mock/host";
import { MockRuntime } from "./mock";
import { AgentBuddy, type BuddyMind, type BuddyOut, type BuddyTurn } from "./mock/buddy";
import { StandInBuddyHost } from "./mock/buddyKit";
import { SampleBuddy } from "./ownKey";
import { decodeChatPage } from "./http/chat";
import { historyEntriesToMsgs } from "./historyReader";
import { clearErrors, recentErrors, recordError } from "../report/errors";
import { buildReport } from "../report/report";
import { createStore } from "../state/createStore";
import { getDraft, setDraft } from "../app/drafts";
import { t } from "../i18n";
import {
  createMemoryChatLogHost,
  deleteAllLocalChats,
  getLocalChatUiState,
  isDeleteAllLocalChatsInProgress,
  LocalChatStore,
  MAIN_BUDDY_CHAT_ID,
  MAX_CONTEXT_MESSAGES,
  onBeforeLocalChatsDeleteAll,
  resetLocalChatUiState,
  type ChatLogHost,
  type LocalChatAppendInput,
} from "./localChatLog";

const T0 = 1_735_257_600;

describe("HistoryEntryV1 one reader and local chat log (item 400)", () => {
  afterEach(() => {
    resetLocalChatUiState();
  });

  it("keeps unknown what.type entries intact while drawing nothing for them, and refuses v !== 1", () => {
    const entries = [
      decodeHistoryEntry({
        v: 1,
        id: "e-1",
        chat: MAIN_BUDDY_CHAT_ID,
        seq: 1,
        at: T0 * 1000,
        place: "computer",
        by: { kind: "owner" },
        what: { type: "message", text: "Hello" },
      })!,
      decodeHistoryEntry({
        v: 1,
        id: "e-2",
        chat: MAIN_BUDDY_CHAT_ID,
        seq: 2,
        at: (T0 + 1) * 1000,
        place: "computer",
        by: { kind: "member", id: "buddy" },
        what: { type: "approval", requestId: "req-9", state: "pending" },
      })!,
      decodeHistoryEntry({
        v: 1,
        id: "e-3",
        chat: MAIN_BUDDY_CHAT_ID,
        seq: 3,
        at: (T0 + 2) * 1000,
        place: "computer",
        by: { kind: "member", id: "buddy" },
        what: { type: "message", text: "Hi there!", ended: "whole" },
        model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" },
      })!,
    ];

    expect(isHistoryUnknownWhat(entries[1].what)).toBe(true);
    const msgs = historyEntriesToMsgs(entries, { running: false });
    expect(msgs.map((m) => [m.id, m.role, m.text])).toEqual([
      ["e-1", "user", "Hello"],
      ["e-3", "assistant", "Hi there!"],
    ]);

    // Server page decoder uses the same HistoryEntryV1 contract and refuses newer versions (v: 2).
    const baseThread = {
      id: "cht-000000001-abc-12345678",
      title: "Sales",
      createdAt: "2026-12-27T00:00:00.000Z",
      updatedAt: "2026-12-27T00:01:00.000Z",
      messageCount: 1,
    };
    const v2Page = decodeChatPage({
      thread: baseThread,
      messages: [{ id: "m1", from: "owner", text: "Hi", at: "2026-12-27T00:00:00.000Z" }],
      entries: [
        {
          v: 2,
          id: "cht-000000001-abc-12345678/m1",
          chat: "cht-000000001-abc-12345678",
          seq: 1,
          at: T0 * 1000,
          place: "cloud",
          by: { kind: "owner" },
          what: { type: "message", text: "Hi" },
        },
      ],
      next: null,
    });
    expect(v2Page).toBeNull();
  });

  it("writes user message before calling the model, writes the answer once when it ends, and never persists sample turns", async () => {
    const order: string[] = [];
    const mem = createMemoryChatLogHost();
    const chatLog: ChatLogHost = {
      ...mem,
      async chatLogAppend(input: LocalChatAppendInput) {
        order.push(`append:${input.by.kind}`);
        return mem.chatLogAppend(input);
      },
    };

    const customMind: BuddyMind = {
      who: () => ({ model: "gpt-4.1-mini", provider: "openai" }),
      onWho: () => () => {},
      ready: async () => {},
      describeRoad: async () => ({
        real: true,
        model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" },
      }),
      send(_turn: BuddyTurn, out: BuddyOut) {
        order.push("model:send");
        out.say("First paragraph");
        out.say("Second paragraph");
        out.end("done");
      },
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: () => ({ agent: "openai", label: "OpenAI", models: [], model: "gpt-4.1-mini", running: "gpt-4.1-mini", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      set: () => ({ agent: "openai", label: "OpenAI", models: [], model: "gpt-4.1-mini", running: "gpt-4.1-mini", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      onBox: () => () => {},
      commands: () => [],
      saveFile: async () => "",
    };

    const host = new MockHost({ now: () => T0, pace: 0, buddy: customMind, chatLog });
    await host.handle("chat.send", { bot: "buddy", text: "Draft a price list" });
    await new Promise((r) => setTimeout(r, 15));

    // Owner message written BEFORE model call; answer written ONCE when turn ends.
    expect(order).toEqual(["append:owner", "model:send", "append:member"]);

    // Restart with a brand-new MockHost reading the same chatLog: conversation comes back from disk!
    const restarted = new MockHost({ now: () => T0 + 10, pace: 0, buddy: customMind, chatLog });
    const opened = (await restarted.handle("chat.open", { bot: "buddy" })) as ChatOpenResult;
    expect(opened.messages.map((m) => [m.role, m.text])).toEqual([
      ["user", "Draft a price list"],
      ["assistant", "First paragraph\n\nSecond paragraph"],
    ]);

    // SampleBuddy turns and scripted /approve commands NEVER write to chatLog.
    const sampleAppends = vi.fn(mem.chatLogAppend);
    const sampleHost = new MockHost({
      now: () => T0,
      pace: 0,
      buddy: new SampleBuddy(),
      chatLog: { ...mem, chatLogAppend: sampleAppends },
    });
    await sampleHost.handle("chat.send", { bot: "buddy", text: "Hello sample" });
    await sampleHost.handle("chat.send", { bot: "buddy", text: "/approve" });
    await sampleHost.handle("chat.send", { bot: "nam", text: "Hi Nam" });
    await new Promise((r) => setTimeout(r, 15));
    expect(sampleAppends).not.toHaveBeenCalled();
  });

  it("marks an unanswered user message after restart as cut_short without auto-resending", async () => {
    const mem = createMemoryChatLogHost();
    let modelCalls = 0;
    const crashingMind: BuddyMind = {
      who: () => ({ model: "gpt-4.1-mini", provider: "openai" }),
      onWho: () => () => {},
      ready: async () => {},
      describeRoad: async () => ({
        real: true,
        model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" },
      }),
      send() {
        modelCalls += 1;
        // Simulate app killed before model answers: out.end never runs.
      },
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      set: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      onBox: () => () => {},
      commands: () => [],
      saveFile: async () => "",
    };

    const beforeCrash = new MockHost({ now: () => T0, pace: 0, buddy: crashingMind, chatLog: mem });
    await beforeCrash.handle("chat.send", { bot: "buddy", text: "Summarize today" });
    await new Promise((r) => setTimeout(r, 10));
    expect(modelCalls).toBe(1);

    // After restart: reopening shows the unanswered message marked cut_short and does NOT call the model again.
    const afterRestart = new MockHost({ now: () => T0 + 30, pace: 0, buddy: crashingMind, chatLog: mem });
    const opened = (await afterRestart.handle("chat.open", { bot: "buddy" })) as ChatOpenResult;
    expect(opened.messages).toHaveLength(1);
    expect(opened.messages[0]).toMatchObject({ role: "user", text: "Summarize today", cut_short: true });
    expect(modelCalls).toBe(1);
  });

  it("refuses chat_full before calling model, reports unavailable on non-keychain OS, reports unreadable, and deletes one or all chats", async () => {
    // 1. 32 MB full refuses without calling the model and marks chat full.
    const mem = createMemoryChatLogHost();
    const fullLog: ChatLogHost = {
      ...mem,
      async chatLogAppend() {
        throw new Error("chat_full");
      },
    };
    const sendSpy = vi.fn();
    const mind: BuddyMind = {
      who: () => ({ model: "claude", provider: "claude" }),
      onWho: () => () => {},
      ready: async () => {},
      describeRoad: async () => ({ real: true, model: { road: "coding_agent", maker: "claude", name: "claude" } }),
      send: sendSpy,
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: () => ({ agent: "claude", label: "Claude", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      set: () => ({ agent: "claude", label: "Claude", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      onBox: () => () => {},
      commands: () => [],
      saveFile: async () => "",
    };
    const fullHost = new MockHost({ now: () => T0, pace: 0, buddy: mind, chatLog: fullLog });
    await expect(fullHost.handle("chat.send", { bot: "buddy", text: "Overflow" })).rejects.toMatchObject({ code: "chat_full" });
    expect(sendSpy).not.toHaveBeenCalled();
    expect(getLocalChatUiState().fullChats.has(MAIN_BUDDY_CHAT_ID)).toBe(true);

    // 2. Non-keychain OS (unavailable) keeps nothing on disk and sets storage = "unavailable".
    resetLocalChatUiState();
    const unavailLog: ChatLogHost = {
      chatLogStatus: async () => "unavailable",
      chatLogAppend: async () => {
        throw new Error("unavailable");
      },
      chatLogRead: async () => ({ status: "unavailable" }),
      chatLogList: async () => ({ status: "unavailable" }),
      chatLogDelete: async () => {},
      chatLogDeleteAll: async () => {},
    };
    const unavailHost = new MockHost({ now: () => T0, pace: 0, buddy: mind, chatLog: unavailLog });
    await unavailHost.handle("chat.open", { bot: "buddy" });
    expect(getLocalChatUiState().storage).toBe("unavailable");

    // 3. Unreadable file shows unreadable: true with no crash.
    resetLocalChatUiState();
    const corruptLog: ChatLogHost = {
      ...mem,
      chatLogRead: async () => ({ status: "unreadable", reason: "corrupt" }),
    };
    const corruptHost = new MockHost({ now: () => T0, pace: 0, buddy: mind, chatLog: corruptLog });
    const opened = (await corruptHost.handle("chat.open", { bot: "buddy" })) as ChatOpenResult;
    expect(opened.unreadable).toBe(true);
    expect(opened.messages).toEqual([]);

    // 4. Persisted Buddy thread survives restart, deletes individually, and deleteAll removes everything.
    resetLocalChatUiState();
    const standIn = new StandInBuddyHost();
    const agentBuddy = new AgentBuddy(() => standIn);
    await agentBuddy.ready();
    const liveMem = createMemoryChatLogHost();
    const host1 = new MockHost({ now: () => T0, pace: 0, buddy: agentBuddy, chatLog: liveMem });
    const t1 = (await host1.handle("thread.create", { bot: "buddy" })) as ThreadRow;
    const t2 = (await host1.handle("thread.create", { bot: "buddy" })) as ThreadRow;
    await host1.handle("chat.send", { bot: "buddy", session: t1.thread, text: "Thread one question" });
    await host1.handle("chat.send", { bot: "buddy", session: t2.thread, text: "Thread two question" });
    await new Promise((r) => setTimeout(r, 20));

    // Restarted host lists both threads from disk!
    const host2 = new MockHost({ now: () => T0 + 60, pace: 0, buddy: agentBuddy, chatLog: liveMem });
    const listed = (await host2.handle("thread.list", { bot: "buddy" })) as { threads: ThreadRow[] };
    expect(listed.threads.map((r) => r.thread).sort()).toEqual([t1.thread, t2.thread].sort());

    // Delete one removes only t1.
    await host2.handle("thread.remove", { bot: "buddy", thread: t1.thread });
    const listedAfterOne = (await host2.handle("thread.list", { bot: "buddy" })) as { threads: ThreadRow[] };
    expect(listedAfterOne.threads.map((r) => r.thread)).toEqual([t2.thread]);

    // Delete all removes t2 and clears host2's folders.
    await deleteAllLocalChats(liveMem);
    const listedAfterAll = (await host2.handle("thread.list", { bot: "buddy" })) as { threads: ThreadRow[] };
    expect(listedAfterAll.threads).toEqual([]);
  });

  it("keeps chat text out of error messages, console logs, and Settings > Report a problem", async () => {
    const sentinel = "PRIVATE_ORDER_NOTE_774411";
    clearErrors();
    const consoleCalls: unknown[][] = [];
    const spies = (["log", "warn", "error", "info", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        consoleCalls.push(args);
      }),
    );

    const mind: BuddyMind = {
      who: () => ({ model: "claude", provider: "claude" }),
      onWho: () => () => {},
      ready: async () => {},
      describeRoad: async () => ({ real: true, model: { road: "coding_agent", maker: "claude", name: "claude" } }),
      send: () => {},
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: () => ({ agent: "claude", label: "Claude", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      set: () => ({ agent: "claude", label: "Claude", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      onBox: () => () => {},
      commands: () => [],
      saveFile: async () => "",
    };

    try {
      const failureModes = [
        "chat_full",
        "chats_full",
        "keychain",
        "corrupt",
        "unsupported_version",
        `unexpected shell failure echoing ${sentinel}`,
      ];
      const caughtMessages: string[] = [];

      for (const mode of failureModes) {
        resetLocalChatUiState();
        const failingLog: ChatLogHost = {
          chatLogStatus: async () => "ready",
          chatLogAppend: async () => {
            throw new Error(mode);
          },
          chatLogRead: async () => ({ status: "unreadable", reason: "corrupt" }),
          chatLogList: async () => ({ status: "ok", chats: [] }),
          chatLogDelete: async () => {},
          chatLogDeleteAll: async () => {},
        };
        const host = new MockHost({ now: () => T0, pace: 0, buddy: mind, chatLog: failingLog });
        try {
          await host.handle("chat.send", { bot: "buddy", text: `Customer note: ${sentinel}` });
          throw new Error("expected chat.send to reject");
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          caughtMessages.push(msg);
          // Mirror createStore.ts (`send.failed` / `chat.failed`), which feeds Settings > Report a problem.
          recordError("chat", msg, T0 * 1000);
        }
        await host.handle("chat.open", { bot: "buddy" });
      }

      const report = buildReport({
        app: "0.1.2",
        edition: "github",
        macos: "15.4",
        chip: "Apple M2",
        agents: [],
        git: { installed: true, version: "2.45.0" },
        errors: recentErrors(),
        switches: [],
        home: "/Users/test",
      });

      expect(caughtMessages.length).toBe(failureModes.length);
      for (const msg of caughtMessages) {
        expect(msg).not.toContain(sentinel);
      }
      for (const err of recentErrors()) {
        expect(err.text).not.toContain(sentinel);
      }
      expect(report).not.toContain(sentinel);
      expect(JSON.stringify(consoleCalls)).not.toContain(sentinel);
    } finally {
      clearErrors();
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("persists omitted turns across restarts for cancel and refusal, across pages, on failed write, and across two chats", async () => {
    // 1. Cancel / omit persists across restart, omits the paired answer too, and keeps messages visible in the chat.
    const mem = createMemoryChatLogHost();
    const store1 = new LocalChatStore(() => mem);
    await store1.appendUser(MAIN_BUDDY_CHAT_ID, "u-ok", "Normal question", T0 * 1000);
    await store1.appendAnswer(MAIN_BUDDY_CHAT_ID, "a-ok", "Normal answer", "whole", undefined, (T0 + 1) * 1000);
    await store1.appendUser(MAIN_BUDDY_CHAT_ID, "u-cancel", "My Thai ID is 1100700123456", (T0 + 2) * 1000);
    await store1.appendAnswer(MAIN_BUDDY_CHAT_ID, "a-cancel", "Cancelled at privacy card", "whole", undefined, (T0 + 3) * 1000);
    await store1.omitFromContext(MAIN_BUDDY_CHAT_ID, "u-cancel", (T0 + 4) * 1000);

    // Simulate app restart: brand new LocalChatStore reading the same persisted log.
    const store2 = new LocalChatStore(() => mem);
    await store2.appendUser(MAIN_BUDDY_CHAT_ID, "u-next", "What is today's plan?", (T0 + 5) * 1000);
    const priorAfterRestart = await store2.beforeLines(MAIN_BUDDY_CHAT_ID, "What is today's plan?", "u-next");
    expect(priorAfterRestart).toEqual([
      { role: "user", text: "Normal question" },
      { role: "assistant", text: "Normal answer" },
    ]);
    // The person still sees the omitted turn in the chat timeline, and omit itself draws no bubble.
    const visible = await store2.open(MAIN_BUDDY_CHAT_ID, false);
    expect(visible.unreadable).toBeUndefined();
    expect(visible.messages.map((m) => m.id)).toEqual(["u-ok", "a-ok", "u-cancel", "a-cancel", "u-next"]);

    // 2. Provider refusal via MockHost (`out.say(..., { omitFromHistory: true })`) persists across restart.
    const refusalMem = createMemoryChatLogHost();
    const seenBefores: Array<readonly { role: string; text: string }[]> = [];
    const makeRefusingMind = (refuseFirst: boolean): BuddyMind => {
      let count = 0;
      return {
        who: () => ({ model: "gpt-4.1-mini", provider: "openai" }),
        onWho: () => () => {},
        ready: async () => {},
        describeRoad: async () => ({ real: true, model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" } }),
        send: (turn: BuddyTurn, out: BuddyOut) => {
          seenBefores.push(turn.before);
          count += 1;
          if (refuseFirst && count === 1) {
            out.say("Refused by provider", { omitFromHistory: true });
            out.end("done");
          } else {
            out.say(`Reply ${count}`);
            out.end("done");
          }
        },
        interrupt: () => {},
        approve: () => {},
        answer: () => {},
        close: () => {},
        closeAll: () => {},
        box: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
        set: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
        onBox: () => () => {},
        commands: () => [],
        saveFile: async () => "",
      };
    };
    const hostA = new MockHost({ now: () => T0, pace: 0, buddy: makeRefusingMind(true), chatLog: refusalMem });
    await hostA.handle("chat.send", { bot: "buddy", text: "Forbidden prompt text" });
    await new Promise((r) => setTimeout(r, 20));

    // Restart MockHost on the same log and send a follow-up: neither the refused prompt nor refusal notice is sent.
    const hostB = new MockHost({ now: () => T0 + 10, pace: 0, buddy: makeRefusingMind(false), chatLog: refusalMem });
    await hostB.handle("chat.send", { bot: "buddy", text: "Safe follow-up" });
    await new Promise((r) => setTimeout(r, 20));
    expect(seenBefores[1]).toEqual([]);
    const reopenedRefusal = (await hostB.handle("chat.open", { bot: "buddy" })) as ChatOpenResult;
    expect(reopenedRefusal.messages.map((m) => m.text)).toContain("Forbidden prompt text");
    expect(reopenedRefusal.messages.map((m) => m.text)).toContain("Refused by provider");

    // 3. Omission entry sits on a DIFFERENT page (>200 entries away) from the message and its paired answer,
    //    while total non-omitted messages fit within the 100-message context budget so page 2 is still walked.
    const pagedMem = createMemoryChatLogHost();
    const paged1 = new LocalChatStore(() => pagedMem);
    await paged1.appendUser(MAIN_BUDDY_CHAT_ID, "u-old-secret", "Old private passport 998877", T0 * 1000);
    await paged1.appendAnswer(MAIN_BUDDY_CHAT_ID, "a-old-secret", "Old answer touching 998877", "whole", undefined, (T0 + 1) * 1000);
    await paged1.appendUser(MAIN_BUDDY_CHAT_ID, "u-old-page-omit", "Early secret omitted on older page 112233", (T0 + 2) * 1000);
    await paged1.appendAnswer(MAIN_BUDDY_CHAT_ID, "a-old-page-omit", "Early reply touching 112233", "whole", undefined, (T0 + 3) * 1000);
    await paged1.omitFromContext(MAIN_BUDDY_CHAT_ID, "u-old-page-omit", (T0 + 4) * 1000);
    await paged1.appendUser(MAIN_BUDDY_CHAT_ID, "u-fill-1", "Fill Q 1", (T0 + 5) * 1000);
    await paged1.appendAnswer(MAIN_BUDDY_CHAT_ID, "a-fill-1", "Fill A 1", "whole", undefined, (T0 + 6) * 1000);
    // Insert >180 non-message future entries so u-old-secret and u-fill-1 sit strictly on page 2 (>200 entries back).
    for (let i = 1; i <= 185; i += 1) {
      await pagedMem.chatLogAppend({
        chat: MAIN_BUDDY_CHAT_ID,
        id: `x-pad-${i}`,
        at: (T0 + 10 + i) * 1000,
        place: "computer",
        by: { kind: "member", id: "buddy" },
        what: { type: "job", taskId: `t-${i}` },
      });
    }
    for (let i = 2; i <= 20; i += 1) {
      await paged1.appendUser(MAIN_BUDDY_CHAT_ID, `u-fill-${i}`, `Fill Q ${i}`, (T0 + 300 + i * 2) * 1000);
      await paged1.appendAnswer(MAIN_BUDDY_CHAT_ID, `a-fill-${i}`, `Fill A ${i}`, "whole", undefined, (T0 + 300 + i * 2 + 1) * 1000);
    }
    // Append omit >220 entries later (on the newest page, while u-old-secret/a-old-secret are on page 2).
    await paged1.omitFromContext(MAIN_BUDDY_CHAT_ID, "u-old-secret", (T0 + 500) * 1000);
    const paged2 = new LocalChatStore(() => pagedMem);
    await paged2.appendUser(MAIN_BUDDY_CHAT_ID, "u-after-pages", "Final question", (T0 + 501) * 1000);
    const pagedBefore = await paged2.beforeLines(MAIN_BUDDY_CHAT_ID, "Final question", "u-after-pages");
    expect(pagedBefore.some((l) => l.text.includes("998877"))).toBe(false);
    expect(pagedBefore.some((l) => l.text.includes("112233"))).toBe(false);
    expect(pagedBefore.some((l) => l.text === "Fill Q 1")).toBe(true);
    expect(pagedBefore.some((l) => l.text === "Fill Q 20")).toBe(true);

    // 4. Failed write of the omission: stays out of context in this session AND fails closed after restart.
    const failBase = createMemoryChatLogHost();
    let failOmits = true;
    const failLog: ChatLogHost = {
      ...failBase,
      async chatLogAppend(input) {
        if (failOmits && (input.what as { type?: string }).type === "omit") {
          throw new Error("chat_full");
        }
        return failBase.chatLogAppend(input);
      },
    };
    const fail1 = new LocalChatStore(() => failLog);
    await fail1.appendUser(MAIN_BUDDY_CHAT_ID, "u-good", "Safe earlier", T0 * 1000);
    await fail1.appendAnswer(MAIN_BUDDY_CHAT_ID, "a-good", "Safe reply", "whole", undefined, (T0 + 1) * 1000);
    await fail1.appendUser(MAIN_BUDDY_CHAT_ID, "u-fail-omit", "Cancelled personal tax id 554433", (T0 + 2) * 1000);
    await fail1.omitFromContext(MAIN_BUDDY_CHAT_ID, "u-fail-omit", (T0 + 3) * 1000);
    // Same session: omitted even though disk write failed.
    await fail1.appendUser(MAIN_BUDDY_CHAT_ID, "u-same-sess", "Next in same session", (T0 + 4) * 1000);
    const sameSessBefore = await fail1.beforeLines(MAIN_BUDDY_CHAT_ID, "Next in same session", "u-same-sess");
    expect(sameSessBefore.some((l) => l.text.includes("554433"))).toBe(false);
    // Restart on the same log (disk has u-fail-omit with no answer and no omit line): still omitted!
    failOmits = false;
    const fail2 = new LocalChatStore(() => failLog);
    await fail2.appendUser(MAIN_BUDDY_CHAT_ID, "u-after-restart", "Next after restart", (T0 + 5) * 1000);
    const restartFailBefore = await fail2.beforeLines(MAIN_BUDDY_CHAT_ID, "Next after restart", "u-after-restart");
    expect(restartFailBefore.some((l) => l.text.includes("554433"))).toBe(false);
    expect(restartFailBefore).toEqual([
      { role: "user", text: "Safe earlier" },
      { role: "assistant", text: "Safe reply" },
    ]);

    // 5. Two chats stay isolated across restart.
    const twoMem = createMemoryChatLogHost();
    const two1 = new LocalChatStore(() => twoMem);
    await two1.appendUser("lcht-chat-a", "u-1", "Secret in chat A", T0 * 1000);
    await two1.appendAnswer("lcht-chat-a", "a-1", "Reply A", "whole", undefined, (T0 + 1) * 1000);
    await two1.omitFromContext("lcht-chat-a", "u-1", (T0 + 2) * 1000);
    await two1.appendUser("lcht-chat-b", "u-1", "Normal in chat B", T0 * 1000);
    await two1.appendAnswer("lcht-chat-b", "a-1", "Reply B", "whole", undefined, (T0 + 1) * 1000);

    const two2 = new LocalChatStore(() => twoMem);
    await two2.appendUser("lcht-chat-a", "u-2", "Follow-up A", (T0 + 3) * 1000);
    await two2.appendUser("lcht-chat-b", "u-2", "Follow-up B", (T0 + 3) * 1000);
    expect(await two2.beforeLines("lcht-chat-a", "Follow-up A", "u-2")).toEqual([]);
    expect(await two2.beforeLines("lcht-chat-b", "Follow-up B", "u-2")).toEqual([
      { role: "user", text: "Normal in chat B" },
      { role: "assistant", text: "Reply B" },
    ]);

    // 6. Refusal via MockHost whose omit write FAILS: stays out in this session and fails closed after restart.
    const failRefusalBase = createMemoryChatLogHost();
    let failRefusalOmits = true;
    const failRefusalLog: ChatLogHost = {
      ...failRefusalBase,
      async chatLogAppend(input) {
        if (failRefusalOmits && (input.what as { type?: string }).type === "omit") {
          throw new Error("chat_full");
        }
        return failRefusalBase.chatLogAppend(input);
      },
    };
    const seenAfterFailRefusal: Array<readonly { role: string; text: string }[]> = [];
    const makeFailRefusalMind = (refuseFirst: boolean): BuddyMind => {
      let n = 0;
      return {
        who: () => ({ model: "gpt-4.1-mini", provider: "openai" }),
        onWho: () => () => {},
        ready: async () => {},
        describeRoad: async () => ({ real: true, model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" } }),
        send: (turn: BuddyTurn, out: BuddyOut) => {
          seenAfterFailRefusal.push(turn.before);
          n += 1;
          if (refuseFirst && n === 1) {
            out.say("Refused despite full log", { omitFromHistory: true });
            out.end("done");
          } else {
            out.say("Clean reply");
            out.end("done");
          }
        },
        interrupt: () => {},
        approve: () => {},
        answer: () => {},
        close: () => {},
        closeAll: () => {},
        box: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
        set: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
        onBox: () => () => {},
        commands: () => [],
        saveFile: async () => "",
      };
    };
    const frHost1 = new MockHost({ now: () => T0, pace: 0, buddy: makeFailRefusalMind(true), chatLog: failRefusalLog });
    await frHost1.handle("chat.send", { bot: "buddy", text: "Blocked secret prompt 667788" });
    await new Promise((r) => setTimeout(r, 20));
    failRefusalOmits = false;
    const frHost2 = new MockHost({ now: () => T0 + 10, pace: 0, buddy: makeFailRefusalMind(false), chatLog: failRefusalLog });
    await frHost2.handle("chat.send", { bot: "buddy", text: "Normal next turn" });
    await new Promise((r) => setTimeout(r, 20));
    expect(seenAfterFailRefusal[1]).toEqual([]);

    // 7. Older-build unknown `what.type` tolerance: an unknown-what omit entry draws nothing and never marks unreadable.
    const olderMsgs = historyEntriesToMsgs([
      {
        v: 1,
        id: "u-older",
        chat: MAIN_BUDDY_CHAT_ID,
        seq: 1,
        at: T0 * 1000,
        place: "computer",
        by: { kind: "owner" },
        what: { type: "message", text: "Visible message" },
      },
      {
        v: 1,
        id: "o-older",
        chat: MAIN_BUDDY_CHAT_ID,
        seq: 2,
        at: (T0 + 1) * 1000,
        place: "computer",
        by: { kind: "owner" },
        what: { type: "omit", unknown: true, raw: { type: "omit", ids: ["u-older"] } },
      },
    ]);
    expect(olderMsgs.map((m) => m.id)).toEqual(["u-older"]);
  });

  it("enforces auto_title omission, masked thread title, queued turn order, live agent close, awaited finishTurn, interrupt cut, locked keychain, retry dedupe, and error mapping", async () => {
    // 1. thread.auto_title MUST NOT send omitted/refused turns to titleRun.
    const autoMem = createMemoryChatLogHost();
    const titleCalls: unknown[] = [];
    const closeCalls: string[] = [];
    const refuseMind: BuddyMind = {
      who: () => ({ model: "gpt-4.1-mini", provider: "openai" }),
      onWho: () => () => {},
      ready: async () => {},
      describeRoad: async () => ({ real: true, model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" } }),
      send: (_turn, out) => {
        out.say("Refused by provider", { omitFromHistory: true });
        out.end("done");
      },
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: (key) => closeCalls.push(key),
      closeAll: () => {},
      box: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      set: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      onBox: () => () => {},
      commands: () => [],
      saveFile: async () => "",
    };
    const hostTitle = new MockHost({
      now: () => T0,
      pace: 0,
      buddy: refuseMind,
      chatLog: autoMem,
      titleRun: async (req) => {
        titleCalls.push(req);
        return { title: "Should Not Run", body: "" };
      },
    });
    const events: Array<{ event: string; title?: string }> = [];
    hostTitle.subscribe((ev) => events.push(ev));
    const created = (await hostTitle.handle("thread.create", { bot: "buddy" })) as ThreadRow;
    const canaryKey = ["sk", "proj", "canaryTitleKey9876543210ABCDEFGHIJKLMNOPQRSTUVWXYZ1234"].join("-");
    await hostTitle.handle("chat.send", { bot: "buddy", session: created.thread, text: `Customer private key ${canaryKey}` });
    await new Promise((r) => setTimeout(r, 20));

    // Broadcasted initial thread title MUST mask secrets (not leak unmasked key prefix).
    const titleEv = events.find((e) => e.event === "session.title");
    expect(titleEv?.title).toBeDefined();
    expect(titleEv?.title).not.toContain(["sk", "proj", ""].join("-"));

    // Omitting a turn MUST close the live agent session so a live CLI process cannot retain it.
    expect(closeCalls).toContain(`buddy\u0000${created.thread}`);

    // auto_title MUST skip omitted turns and never call titleRun.
    const autoRes = (await hostTitle.handle("thread.auto_title", { bot: "buddy", thread: created.thread })) as { generated: boolean };
    expect(autoRes.generated).toBe(false);
    expect(titleCalls).toEqual([]);

    // 2. older() and deleteChat() MUST map rejected bridge errors without leaking sentinel text.
    const sentinel = "BRIDGE_LEAK_SENTINEL_883322";
    const leakyBridge: ChatLogHost = {
      chatLogStatus: async () => "ready",
      chatLogAppend: async () => { throw new Error(`append failed: ${sentinel}`); },
      chatLogRead: async () => { throw new Error(`read failed: ${sentinel}`); },
      chatLogList: async () => { throw new Error(`list failed: ${sentinel}`); },
      chatLogDelete: async () => { throw new Error(`delete failed: ${sentinel}`); },
      chatLogDeleteAll: async () => { throw new Error(`deleteAll failed: ${sentinel}`); },
    };
    const leakyStore = new LocalChatStore(() => leakyBridge);
    await expect(leakyStore.older(MAIN_BUDDY_CHAT_ID, "5")).rejects.toMatchObject({ code: "unreadable" });
    try {
      await leakyStore.older(MAIN_BUDDY_CHAT_ID, "5");
    } catch (e) {
      expect(String(e)).not.toContain(sentinel);
    }
    try {
      await leakyStore.deleteChat(MAIN_BUDDY_CHAT_ID);
      throw new Error("expected deleteChat to reject");
    } catch (e) {
      expect(String(e)).not.toContain(sentinel);
    }

    // 3. Queued Buddy send U2 while Turn 1 (U1) runs MUST NOT interleave [U1, U2, A1],
    //    and Turn 3 MUST still receive U1, A1, U2, A2 in order across restart.
    const qMem = createMemoryChatLogHost();
    let finishTurn1!: () => void;
    const seenQueueBefores: Array<readonly { role: string; text: string }[]> = [];
    let qTurn = 0;
    const queueMind: BuddyMind = {
      who: () => ({ model: "gpt-4.1-mini", provider: "openai" }),
      onWho: () => () => {},
      ready: async () => {},
      describeRoad: async () => ({ real: true, model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" } }),
      send: (turn, out) => {
        seenQueueBefores.push(turn.before);
        qTurn += 1;
        if (qTurn === 1) {
          finishTurn1 = () => {
            out.say("Answer 1");
            out.end("done");
          };
        } else {
          out.say(`Answer ${qTurn}`);
          out.end("done");
        }
      },
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      set: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      onBox: () => () => {},
      commands: () => [],
      saveFile: async () => "",
    };
    const qHost1 = new MockHost({ now: () => T0, pace: 0, buddy: queueMind, chatLog: qMem });
    await qHost1.handle("chat.send", { bot: "buddy", text: "Budget is 50,000 THB" });
    // Queue U2 while Turn 1 is still active.
    await qHost1.handle("chat.send", { bot: "buddy", text: "Keep tone friendly", queued: true });
    finishTurn1();
    await new Promise((r) => setTimeout(r, 40));
    // Turn 2 must have seen U1 + A1!
    expect(seenQueueBefores[1]).toEqual([
      { role: "user", text: "Budget is 50,000 THB" },
      { role: "assistant", text: "Answer 1" },
    ]);
    // After restart, Turn 3 must still receive both U1+A1 and U2+A2!
    const qHost2 = new MockHost({ now: () => T0 + 10, pace: 0, buddy: queueMind, chatLog: qMem });
    await qHost2.handle("chat.send", { bot: "buddy", text: "Summarize plan" });
    await new Promise((r) => setTimeout(r, 20));
    expect(seenQueueBefores[2]).toEqual([
      { role: "user", text: "Budget is 50,000 THB" },
      { role: "assistant", text: "Answer 1" },
      { role: "user", text: "Keep tone friendly" },
      { role: "assistant", text: "Answer 2" },
    ]);

    // 4. turn.end MUST wait until finishTurn completes on disk.
    const slowBase = createMemoryChatLogHost();
    let releaseAnswerWrite!: () => void;
    let answerWriteStarted = false;
    const slowLog: ChatLogHost = {
      ...slowBase,
      async chatLogAppend(input) {
        if (input.by.kind === "member") {
          answerWriteStarted = true;
          await new Promise<void>((r) => {
            releaseAnswerWrite = r;
          });
        }
        return slowBase.chatLogAppend(input);
      },
    };
    const orderEvents: string[] = [];
    const fastMind: BuddyMind = {
      who: () => ({ model: "gpt-4.1-mini", provider: "openai" }),
      onWho: () => () => {},
      ready: async () => {},
      describeRoad: async () => ({ real: true, model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" } }),
      send: (_turn, out) => {
        out.say("Synced answer");
        out.end("done");
      },
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      set: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      onBox: () => () => {},
      commands: () => [],
      saveFile: async () => "",
    };
    const syncHost = new MockHost({ now: () => T0, pace: 0, buddy: fastMind, chatLog: slowLog });
    syncHost.subscribe((ev) => {
      if (ev.event === "turn.end") orderEvents.push("turn.end");
    });
    await syncHost.handle("chat.send", { bot: "buddy", text: "Wait for disk sync" });
    await new Promise((r) => setTimeout(r, 10));
    expect(answerWriteStarted).toBe(true);
    expect(orderEvents).toEqual([]); // turn.end has NOT fired while disk write is still pending!
    releaseAnswerWrite();
    await new Promise((r) => setTimeout(r, 20));
    expect(orderEvents).toEqual(["turn.end"]);

    // 5. chat.interrupt mid-answer MUST persist partial answer with ended="cut".
    const cutMem = createMemoryChatLogHost();
    const midMind: BuddyMind = {
      who: () => ({ model: "claude", provider: "claude" }),
      onWho: () => () => {},
      ready: async () => {},
      describeRoad: async () => ({ real: true, model: { road: "coding_agent", maker: "claude", name: "claude" } }),
      send: (_turn, out) => {
        out.say("Partial paragraph before stop");
      },
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: () => ({ agent: "claude", label: "Claude", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      set: () => ({ agent: "claude", label: "Claude", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      onBox: () => () => {},
      commands: () => [],
      saveFile: async () => "",
    };
    const cutHost = new MockHost({ now: () => T0, pace: 0, buddy: midMind, chatLog: cutMem });
    await cutHost.handle("chat.send", { bot: "buddy", text: "Start long answer" });
    await cutHost.handle("chat.interrupt", { bot: "buddy" });
    await new Promise((r) => setTimeout(r, 20));
    const cutReopen = await new LocalChatStore(() => cutMem).open(MAIN_BUDDY_CHAT_ID, false);
    expect(cutReopen.messages.map((m) => [m.role, m.text, m.cut_short])).toEqual([
      ["user", "Start long answer", undefined],
      ["assistant", "Partial paragraph before stop", true],
    ]);

    // 6. Locked keychain sets storage="locked" without falsely reporting unreadable=true,
    //    and appendUser throws local-chat locked message (not saved AI key message).
    resetLocalChatUiState();
    const lockedLog: ChatLogHost = {
      chatLogStatus: async () => "locked",
      chatLogAppend: async () => { throw new Error("keychain"); },
      chatLogRead: async () => ({ status: "locked" }),
      chatLogList: async () => ({ status: "locked" }),
      chatLogDelete: async () => {},
      chatLogDeleteAll: async () => {},
    };
    const lockedStore = new LocalChatStore(() => lockedLog);
    const lockedOpen = await lockedStore.open(MAIN_BUDDY_CHAT_ID, false);
    expect(lockedOpen.unreadable).toBeUndefined();
    expect(getLocalChatUiState().storage).toBe("locked");
    await expect(lockedStore.appendUser(MAIN_BUDDY_CHAT_ID, "u-1", "Hi", T0 * 1000)).rejects.toMatchObject({
      code: "keychain",
      message: expect.not.stringContaining("saved AI key"),
    });

    // 7. Retrying a cut-short unanswered user message reuses its disk entry instead of doubling it.
    const retryMem = createMemoryChatLogHost();
    await new LocalChatStore(() => retryMem).appendUser(MAIN_BUDDY_CHAT_ID, "u-cut-orig", "Check yesterday's numbers", T0 * 1000);
    const retryHost = new MockHost({ now: () => T0 + 10, pace: 0, buddy: fastMind, chatLog: retryMem });
    await retryHost.handle("chat.send", { bot: "buddy", text: "Check yesterday's numbers" });
    await new Promise((r) => setTimeout(r, 20));
    const afterRetry = await new LocalChatStore(() => retryMem).open(MAIN_BUDDY_CHAT_ID, false);
    expect(afterRetry.messages.filter((m) => m.role === "user")).toHaveLength(1);
    expect(afterRetry.messages.map((m) => m.role)).toEqual(["user", "assistant"]);

    // 8. Decode raw wire JSON (including unknown future type and omit) through open() with zero unreadable error.
    const rawMem = createMemoryChatLogHost();
    await rawMem.chatLogAppend({
      chat: MAIN_BUDDY_CHAT_ID,
      id: "u-wire",
      at: T0 * 1000,
      place: "computer",
      by: { kind: "owner" },
      what: { type: "message", text: "Wire test" },
    });
    await rawMem.chatLogAppend({
      chat: MAIN_BUDDY_CHAT_ID,
      id: "x-future",
      at: (T0 + 1) * 1000,
      place: "computer",
      by: { kind: "member", id: "buddy" },
      what: { type: "approval", requestId: "req-9" },
    });
    await rawMem.chatLogAppend({
      chat: MAIN_BUDDY_CHAT_ID,
      id: "o-wire",
      at: (T0 + 2) * 1000,
      place: "computer",
      by: { kind: "owner" },
      what: { type: "omit", ids: ["u-wire"] },
    });
    const wireOpen = await new LocalChatStore(() => rawMem).open(MAIN_BUDDY_CHAT_ID, false);
    expect(wireOpen.unreadable).toBeUndefined();
    expect(wireOpen.messages.map((m) => m.id)).toEqual(["u-wire"]);
  });

  it("aborts active streams, bumps hostGen, and drains in-flight writes before deleteAllLocalChats deletes disk files", async () => {
    const makeStubBox = () => ({
      agent: "openai" as const,
      label: "OpenAI",
      models: [],
      model: "",
      running: "",
      efforts: [],
      effort: "",
      approvals: ["default"],
      approval: "default",
    });

    // A. An answer write (`finishTurn` -> `chatLogAppend`) already in flight MUST finish BEFORE `chatLogDeleteAll` runs,
    //    so zero messages remain on disk after `deleteAllLocalChats` resolves.
    const baseA = createMemoryChatLogHost();
    let releaseAnswerWrite!: () => void;
    let answerWriteStarted = false;
    let deleteStartedBeforeWriteFinished = false;
    let answerWriteFinished = false;
    const logA: ChatLogHost = {
      ...baseA,
      async chatLogAppend(input) {
        if (input.by.kind === "member") {
          answerWriteStarted = true;
          await new Promise<void>((r) => {
            releaseAnswerWrite = r;
          });
          const res = await baseA.chatLogAppend(input);
          answerWriteFinished = true;
          return res;
        }
        return baseA.chatLogAppend(input);
      },
      async chatLogDeleteAll() {
        if (!answerWriteFinished) deleteStartedBeforeWriteFinished = true;
        return baseA.chatLogDeleteAll();
      },
    };
    const mindA: BuddyMind = {
      who: () => ({ model: "gpt-4.1-mini", provider: "openai" }),
      onWho: () => () => {},
      ready: async () => {},
      describeRoad: async () => ({ real: true, model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" } }),
      send: (_turn, out) => {
        out.say("In-flight answer text");
        out.end("done");
      },
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: makeStubBox,
      set: makeStubBox,
      onBox: () => () => {},
      commands: () => [],
      saveFile: async () => "",
    };
    const hostA = new MockHost({ now: () => T0, pace: 0, buddy: mindA, chatLog: logA });
    await hostA.handle("chat.send", { bot: "buddy", text: "Prompt A" });
    await new Promise((r) => setTimeout(r, 10));
    expect(answerWriteStarted).toBe(true);
    const delA = deleteAllLocalChats(logA);
    await new Promise((r) => setTimeout(r, 10));
    expect(deleteStartedBeforeWriteFinished).toBe(false);
    releaseAnswerWrite();
    await delA;
    expect(deleteStartedBeforeWriteFinished).toBe(false);
    expect(await baseA.chatLogRead(MAIN_BUDDY_CHAT_ID)).toMatchObject({ status: "ok", entries: [], total: 0 });
    expect(await baseA.chatLogList()).toEqual({ status: "ok", chats: [] });

    // B. A streaming answer finishing WHILE `chatLogDeleteAll` is running MUST be aborted and leave zero entries on disk.
    const baseB = createMemoryChatLogHost();
    let releaseDeleteB!: () => void;
    let deleteEnteredB = false;
    const eventsB: string[] = [];
    const logB: ChatLogHost = {
      ...baseB,
      async chatLogDeleteAll() {
        eventsB.push("deleteAll:start");
        deleteEnteredB = true;
        await new Promise<void>((r) => {
          releaseDeleteB = r;
        });
        await baseB.chatLogDeleteAll();
        eventsB.push("deleteAll:done");
      },
    };
    let capturedOutB!: BuddyOut;
    const mindB: BuddyMind = {
      who: () => ({ model: "gpt-4.1-mini", provider: "openai" }),
      onWho: () => () => {},
      ready: async () => {},
      describeRoad: async () => ({ real: true, model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" } }),
      send: (_turn, out) => {
        capturedOutB = out;
        out.say("Streaming partial");
      },
      interrupt: () => {
        eventsB.push("mind:interrupt");
      },
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: makeStubBox,
      set: makeStubBox,
      onBox: () => () => {},
      commands: () => [],
      saveFile: async () => "",
    };
    const hostB = new MockHost({ now: () => T0, pace: 0, buddy: mindB, chatLog: logB });
    await hostB.handle("chat.send", { bot: "buddy", text: "Prompt B" });
    await new Promise((r) => setTimeout(r, 10));
    const delB = deleteAllLocalChats(logB);
    await new Promise((r) => setTimeout(r, 10));
    expect(deleteEnteredB).toBe(true);
    // Stream tries to finish right in the middle of `chatLogDeleteAll`.
    capturedOutB.say("Late secret text");
    capturedOutB.end("done");
    releaseDeleteB();
    await delB;
    await new Promise((r) => setTimeout(r, 20));
    expect(eventsB.indexOf("mind:interrupt")).toBeGreaterThanOrEqual(0);
    expect(eventsB.indexOf("mind:interrupt")).toBeLessThan(eventsB.indexOf("deleteAll:start"));
    expect(await baseB.chatLogRead(MAIN_BUDDY_CHAT_ID)).toMatchObject({ status: "ok", entries: [], total: 0 });
    expect(await baseB.chatLogList()).toEqual({ status: "ok", chats: [] });

    // C. A send still awaiting `describeRoad()` when `deleteAllLocalChats` runs MUST drop cleanly (hostGen bumped)
    //    and write neither user message nor answer afterwards.
    const baseC = createMemoryChatLogHost();
    let resolveRoadC!: (v: { real: boolean; model?: { road: "own_key"; maker: string; name: string } }) => void;
    let roadEnteredC = false;
    const sendSpyC = vi.fn();
    const mindC: BuddyMind = {
      who: () => ({ model: "gpt-4.1-mini", provider: "openai" }),
      onWho: () => () => {},
      ready: async () => {},
      describeRoad: () => {
        roadEnteredC = true;
        return new Promise((r) => {
          resolveRoadC = r;
        });
      },
      send: sendSpyC,
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: makeStubBox,
      set: makeStubBox,
      onBox: () => () => {},
      commands: () => [],
      saveFile: async () => "",
    };
    const hostC = new MockHost({ now: () => T0, pace: 0, buddy: mindC, chatLog: baseC });
    const pendingSendC = hostC.handle("chat.send", { bot: "buddy", text: "Message waiting on describeRoad" });
    await new Promise((r) => setTimeout(r, 10));
    expect(roadEnteredC).toBe(true);
    await deleteAllLocalChats(baseC);
    resolveRoadC({ real: true, model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" } });
    await pendingSendC;
    await new Promise((r) => setTimeout(r, 20));
    expect(sendSpyC).not.toHaveBeenCalled();
    expect(await baseC.chatLogRead(MAIN_BUDDY_CHAT_ID)).toMatchObject({ status: "ok", entries: [], total: 0 });
    expect(await baseC.chatLogList()).toEqual({ status: "ok", chats: [] });
  });

  it("offers single-chat Remove on local Buddy threads, answers { approval: null } on thread.removal.ask, and loads older main-chat pages via chatOlder", async () => {
    const mem = createMemoryChatLogHost();
    let capturedOut!: BuddyOut;
    const mind: BuddyMind = {
      who: () => ({ model: "gpt-4.1-mini", provider: "openai" }),
      onWho: () => () => {},
      ready: async () => {},
      describeRoad: async () => ({ real: true, model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" } }),
      send: (_turn, out) => {
        capturedOut = out;
        out.say("Working on it");
      },
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      set: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      onBox: () => () => {},
      commands: () => [],
      saveFile: async () => "",
    };
    const host = new MockHost({ now: () => T0, pace: 0, buddy: mind, chatLog: mem });
    const created = (await host.handle("thread.create", { bot: "buddy" })) as ThreadRow;
    expect(created.kind).toBe("chat");
    expect(canRemove(created)).toBe(true);

    await host.handle("chat.send", { bot: "buddy", session: created.thread, text: "Single thread prompt" });
    await new Promise((r) => setTimeout(r, 15));

    const listed = (await host.handle("thread.list", { bot: "buddy" })) as { threads: ThreadRow[] };
    expect(listed.threads).toHaveLength(1);
    expect(listed.threads[0].kind).toBe("chat");
    expect(canRemove(listed.threads[0])).toBe(true);

    // `thread.removal.ask` answers `{ approval: null }` for Buddy threads, rejects main-buddy, and refuses non-Buddy bots.
    expect(await host.handle("thread.removal.ask", { bot: "buddy", thread: created.thread, title: "Single thread prompt" })).toEqual({ approval: null });
    await expect(Promise.resolve().then(() => host.handle("thread.removal.ask", { bot: "buddy", thread: MAIN_BUDDY_CHAT_ID, title: "Main" }))).rejects.toMatchObject({ code: "bad_request" });
    await expect(Promise.resolve().then(() => host.handle("thread.removal.ask", { bot: "nam", thread: "t-1", title: "Nam" }))).rejects.toMatchObject({ code: "not_yet" });

    // Removing the thread aborts its active stream so a late `out.end` leaves zero file behind.
    const removed = await host.handle("thread.remove", { bot: "buddy", thread: created.thread });
    expect(removed).toEqual({ thread: created.thread, archived: false });
    capturedOut.say("Late after single remove");
    capturedOut.end("done");
    await new Promise((r) => setTimeout(r, 15));
    expect(await mem.chatLogRead(created.thread)).toMatchObject({ status: "ok", entries: [], total: 0 });

    // Seed 75 messages into the main Buddy chat and verify `chatOlder("buddy")` loads the older 25 messages cleanly.
    for (let i = 1; i <= 75; i += 1) {
      await mem.chatLogAppend({
        chat: MAIN_BUDDY_CHAT_ID,
        id: `m-${i}`,
        at: (T0 + i) * 1000,
        place: "computer",
        by: i % 2 === 1 ? { kind: "owner" } : { kind: "member", id: "buddy" },
        what: { type: "message", text: `Main msg ${i}`, ...(i % 2 === 0 ? { ended: "whole" } : {}) },
      });
    }
    const rt = new MockRuntime(new MockHost({ now: () => T0 + 100, pace: 0, buddy: mind, chatLog: mem }));
    const store = createStore(rt, { firstRoster: "all" });
    await store.actions.init();
    await store.actions.selectBot("buddy");
    expect(store.getState().chats.buddy?.items).toHaveLength(50);
    expect(store.getState().chats.buddy?.older).toBe("26");
    await store.actions.chatOlder("buddy");
    expect(store.getState().chats.buddy?.items).toHaveLength(75);
    expect(store.getState().chats.buddy?.older).toBeUndefined();
    expect(store.getState().chats.buddy?.items[0]).toMatchObject({ id: "m-1", text: "Main msg 1" });
    rt.close();
  });

  it("restores a failed deferred queued Buddy message back to the composer box with its exact error", async () => {
    const base = createMemoryChatLogHost();
    let userAppends = 0;
    const fullOnSecond: ChatLogHost = {
      ...base,
      async chatLogAppend(input) {
        if (input.by.kind === "owner") {
          userAppends += 1;
          if (userAppends === 2) throw new Error("chat_full");
        }
        return base.chatLogAppend(input);
      },
    };
    let finishTurn1!: () => void;
    const mind: BuddyMind = {
      who: () => ({ model: "gpt-4.1-mini", provider: "openai" }),
      onWho: () => () => {},
      ready: async () => {},
      describeRoad: async () => ({ real: true, model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" } }),
      send: (_turn, out) => {
        finishTurn1 = () => {
          out.say("Answer 1");
          out.end("done");
        };
      },
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      set: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      onBox: () => () => {},
      commands: () => [],
      saveFile: async () => "",
    };
    const host = new MockHost({ now: () => T0, pace: 0, buddy: mind, chatLog: fullOnSecond });
    const rt = new MockRuntime(host);
    const store = createStore(rt, { firstRoster: "all" });
    setDraft("buddy", "");
    await store.actions.init();
    await store.actions.selectBot("buddy");

    await host.handle("chat.send", { bot: "buddy", text: "First prompt" });
    await host.handle("chat.send", { bot: "buddy", text: "Do not lose this queued message", queued: true });
    finishTurn1();
    await new Promise((r) => setTimeout(r, 40));

    expect(store.getState().ui.draft).toMatchObject({ bot: "buddy", text: "Do not lose this queued message" });
    expect(getDraft("buddy")).toBe("Do not lose this queued message");
    expect(store.getState().lastError).toBe(t("chat.localFull"));
    setDraft("buddy", "");
    rt.close();
  });

  it("reads only the newest pages needed for model context instead of scanning the entire chat on every send", async () => {
    const base = createMemoryChatLogHost();
    for (let i = 1; i <= 300; i += 1) {
      await base.chatLogAppend({
        chat: MAIN_BUDDY_CHAT_ID,
        id: `u-long-${i}`,
        at: (T0 + i * 2) * 1000,
        place: "computer",
        by: { kind: "owner" },
        what: { type: "message", text: `Long history question ${i}` },
      });
      await base.chatLogAppend({
        chat: MAIN_BUDDY_CHAT_ID,
        id: `a-long-${i}`,
        at: (T0 + i * 2 + 1) * 1000,
        place: "computer",
        by: { kind: "member", id: "buddy" },
        what: { type: "message", text: `Long history answer ${i}`, ended: "whole" },
      });
    }
    let readCalls = 0;
    const countingLog: ChatLogHost = {
      ...base,
      async chatLogRead(chat, beforeSeq, limit) {
        readCalls += 1;
        return base.chatLogRead(chat, beforeSeq, limit);
      },
    };
    const store = new LocalChatStore(() => countingLog);
    await store.appendUser(MAIN_BUDDY_CHAT_ID, "u-long-next", "Latest question", (T0 + 10_000) * 1000);
    readCalls = 0;
    const context = await store.beforeLines(MAIN_BUDDY_CHAT_ID, "Latest question", "u-long-next");
    // 600 entries = 3 pages of 200, yet `beforeLines` stops after reading ONLY 1 page!
    expect(readCalls).toBe(1);
    expect(context.length).toBeLessThanOrEqual(MAX_CONTEXT_MESSAGES);
    expect(context[0].role).toBe("user");
    expect(context[context.length - 1]).toEqual({ role: "assistant", text: "Long history answer 300" });
  });

  it("refuses case-insensitive main-buddy variants and uppercase thread ids on thread.open/removal.ask/remove", async () => {
    const base = createMemoryChatLogHost();
    await base.chatLogAppend({
      chat: MAIN_BUDDY_CHAT_ID,
      id: "u-main-safe",
      at: T0 * 1000,
      place: "computer",
      by: { kind: "owner" },
      what: { type: "message", text: "Main Buddy history must survive" },
    });
    // Simulate a case-insensitive filesystem (default macOS APFS) where MAIN-BUDDY.jsonl aliases main-buddy.jsonl.
    const apfsLike: ChatLogHost = {
      ...base,
      chatLogRead: (chat, beforeSeq, limit) => base.chatLogRead(chat.toLowerCase(), beforeSeq, limit),
      chatLogDelete: (chat) => base.chatLogDelete(chat.toLowerCase()),
    };
    const host = new MockHost({ now: () => T0, pace: 0, chatLog: apfsLike });
    try {
      for (const variant of ["MAIN-BUDDY", "Main-Buddy", "main-BUDDY"]) {
        await expect(Promise.resolve().then(() => host.handle("thread.open", { bot: "buddy", thread: variant }))).rejects.toMatchObject({ code: "bad_request" });
        await expect(Promise.resolve().then(() => host.handle("thread.removal.ask", { bot: "buddy", thread: variant, title: "Main" }))).rejects.toMatchObject({ code: "bad_request" });
        await expect(Promise.resolve().then(() => host.handle("thread.remove", { bot: "buddy", thread: variant }))).rejects.toMatchObject({ code: "bad_request" });
      }
      await expect(Promise.resolve().then(() => host.handle("thread.open", { bot: "buddy", thread: "LCHT-UPPER-1" }))).rejects.toMatchObject({ code: "not_found" });
      const listed = (await host.handle("thread.list", { bot: "buddy" })) as { threads: ThreadRow[] };
      expect(listed.threads).toEqual([]);
      expect(await base.chatLogRead(MAIN_BUDDY_CHAT_ID)).toMatchObject({ status: "ok", total: 1 });
    } finally {
      host.dispose();
    }
  });

  it("serializes overlapping deleteAllLocalChats calls without clobbering the barrier and rejects chat.send during Phases 1 and 2", async () => {
    // 1. Two overlapping deleteAllLocalChats calls MUST serialize and never let an enqueued write run during delete #2.
    const baseSer = createMemoryChatLogHost();
    let activeDeletes = 0;
    let maxConcurrentDeletes = 0;
    let deleteCount = 0;
    let writeRanDuringDelete = false;
    const releaseDeletes: Array<() => void> = [];
    const serLog: ChatLogHost = {
      ...baseSer,
      async chatLogAppend(input) {
        if (activeDeletes > 0) writeRanDuringDelete = true;
        return baseSer.chatLogAppend(input);
      },
      async chatLogDeleteAll() {
        activeDeletes += 1;
        deleteCount += 1;
        maxConcurrentDeletes = Math.max(maxConcurrentDeletes, activeDeletes);
        try {
          await new Promise<void>((r) => {
            releaseDeletes.push(r);
          });
          await baseSer.chatLogDeleteAll();
        } finally {
          activeDeletes -= 1;
        }
      },
    };
    const storeSer = new LocalChatStore(() => serLog);
    const unsubSer = onBeforeLocalChatsDeleteAll(() => storeSer.drainAllWrites());
    try {
      const del1 = deleteAllLocalChats(serLog);
      const del2 = deleteAllLocalChats(serLog);
      expect(isDeleteAllLocalChatsInProgress()).toBe(true);
      await new Promise((r) => setTimeout(r, 10));
      expect(deleteCount).toBe(1);
      expect(maxConcurrentDeletes).toBe(1);

      // Enqueue a write while delete #1 is holding the barrier; it MUST never run while delete #1 or delete #2 is active.
      const queuedWrite = storeSer.appendUser("lcht-after-both", "u-after", "After both deletes", T0 * 1000);
      releaseDeletes.shift()!();
      await new Promise((r) => setTimeout(r, 15));
      expect(deleteCount).toBe(2);
      expect(maxConcurrentDeletes).toBe(1);
      expect(isDeleteAllLocalChatsInProgress()).toBe(true);
      expect(writeRanDuringDelete).toBe(false);

      releaseDeletes.shift()!();
      await Promise.all([del1, del2, queuedWrite]);
      expect(isDeleteAllLocalChatsInProgress()).toBe(false);
      expect(writeRanDuringDelete).toBe(false);
    } finally {
      unsubSer();
    }

    // 2. A Buddy chat.send arriving during Phase 1 drainAllWrites() or Phase 2 chatLogDeleteAll() MUST be rejected with
    //    `busy` and leave zero files or orphaned assistant entries on disk.
    const baseRace = createMemoryChatLogHost();
    let releaseSlowWrite!: () => void;
    let slowWritePaused = false;
    let releaseDeletePhase2!: () => void;
    let deletePhase2Paused = false;
    const raceLog: ChatLogHost = {
      ...baseRace,
      async chatLogAppend(input) {
        if (input.by.kind === "member" && !slowWritePaused) {
          slowWritePaused = true;
          await new Promise<void>((r) => {
            releaseSlowWrite = r;
          });
        }
        return baseRace.chatLogAppend(input);
      },
      async chatLogDeleteAll() {
        deletePhase2Paused = true;
        await new Promise<void>((r) => {
          releaseDeletePhase2 = r;
        });
        await baseRace.chatLogDeleteAll();
      },
    };
    const sendSpy = vi.fn((_turn: BuddyTurn, out: BuddyOut) => {
      out.say("Answer A");
      out.end("done");
    });
    const raceMind: BuddyMind = {
      who: () => ({ model: "gpt-4.1-mini", provider: "openai" }),
      onWho: () => () => {},
      ready: async () => {},
      describeRoad: async () => ({ real: true, model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" } }),
      send: sendSpy,
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      set: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      onBox: () => () => {},
      commands: () => [],
      saveFile: async () => "",
    };
    const raceHost = new MockHost({ now: () => T0, pace: 0, buddy: raceMind, chatLog: raceLog });
    try {
      const threadB = (await raceHost.handle("thread.create", { bot: "buddy" })) as ThreadRow;
      await raceHost.handle("chat.send", { bot: "buddy", text: "Turn A" });
      await new Promise((r) => setTimeout(r, 15));
      expect(slowWritePaused).toBe(true);

      // Start deleteAllLocalChats -> enters Phase 1 drainAllWrites(), blocked on Turn A's answer write.
      const delRace = deleteAllLocalChats(raceLog);
      await new Promise((r) => setTimeout(r, 10));
      expect(isDeleteAllLocalChatsInProgress()).toBe(true);
      expect(deletePhase2Paused).toBe(false);

      // New chat.send during Phase 1 drain MUST be rejected with `busy` (never reaches model or disk).
      await expect(raceHost.handle("chat.send", { bot: "buddy", session: threadB.thread, text: "Sent during phase 1" })).rejects.toMatchObject({ code: "busy" });

      // Release Phase 1 write -> advances to Phase 2 chatLogDeleteAll().
      releaseSlowWrite();
      await new Promise((r) => setTimeout(r, 15));
      expect(deletePhase2Paused).toBe(true);

      // New chat.send during Phase 2 disk deletion MUST also be rejected with `busy`.
      await expect(raceHost.handle("chat.send", { bot: "buddy", text: "Sent during phase 2" })).rejects.toMatchObject({ code: "busy" });

      releaseDeletePhase2();
      await delRace;
      await new Promise((r) => setTimeout(r, 15));
      expect(isDeleteAllLocalChatsInProgress()).toBe(false);
      expect(sendSpy).toHaveBeenCalledTimes(1);
      expect(await baseRace.chatLogList()).toEqual({ status: "ok", chats: [] });
      expect(await baseRace.chatLogRead(MAIN_BUDDY_CHAT_ID)).toMatchObject({ status: "ok", entries: [], total: 0 });
      expect(await baseRace.chatLogRead(threadB.thread)).toMatchObject({ status: "ok", entries: [], total: 0 });
    } finally {
      raceHost.dispose();
    }
  });

  it("drains later queued Buddy messages when head deferred write fails, restores draft to originating shop, and guards stale chatOlder", async () => {
    const base = createMemoryChatLogHost();
    let ownerWrites = 0;
    const failSecondOnly: ChatLogHost = {
      ...base,
      async chatLogAppend(input) {
        if (input.by.kind === "owner") {
          ownerWrites += 1;
          if (ownerWrites === 2) throw new Error("chat_full");
        }
        return base.chatLogAppend(input);
      },
    };
    let finishTurn1!: () => void;
    const seenPrompts: string[] = [];
    const mind: BuddyMind = {
      who: () => ({ model: "gpt-4.1-mini", provider: "openai" }),
      onWho: () => () => {},
      ready: async () => {},
      describeRoad: async () => ({ real: true, model: { road: "own_key", maker: "openai", name: "gpt-4.1-mini" } }),
      send: (turn, out) => {
        seenPrompts.push(turn.text);
        if (seenPrompts.length === 1) {
          finishTurn1 = () => {
            out.say("Answer 1");
            out.end("done");
          };
          return;
        }
        out.say(`Answer for: ${turn.text}`);
        out.end("done");
      },
      interrupt: () => {},
      approve: () => {},
      answer: () => {},
      close: () => {},
      closeAll: () => {},
      box: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      set: () => ({ agent: "openai", label: "OpenAI", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" }),
      onBox: () => () => {},
      commands: () => [],
      saveFile: async () => "",
    };
    const host = new MockHost({ now: () => T0, pace: 0, buddy: mind, chatLog: failSecondOnly });
    const rt = new MockRuntime(host);
    const store = createStore(rt, { firstRoster: "all" });
    try {
      await store.actions.init();
      await store.actions.selectBot("buddy");
      const ownShop = store.getState().shops?.current ?? "";
      setDraft("buddy", "", ownShop);
      setDraft("buddy", "Other shop draft", "helped");

      // Queue U2 (will fail appendUser) and U3 (must NOT be stranded!) while U1 runs in ownShop.
      await host.handle("chat.send", { bot: "buddy", text: "Prompt U1" });
      await host.handle("chat.send", { bot: "buddy", text: "Prompt U2 fails write", queued: true });
      await host.handle("chat.send", { bot: "buddy", text: "Prompt U3 must still run", queued: true });

      // Switch visible workspace before U1 finishes and U2 fails.
      store.dispatch({
        type: "shops",
        list: store.getState().shops?.list ?? [],
        current: "helped",
        left: store.getState().shops?.left ?? [],
      });
      finishTurn1();
      await new Promise((r) => setTimeout(r, 60));

      // U2 was restored to its originating shop (`ownShop`) without clobbering the currently viewed shop (`helped`).
      expect(getDraft("buddy", ownShop)).toBe("Prompt U2 fails write");
      expect(getDraft("buddy", "helped")).toBe("Other shop draft");
      // U3 was NOT stranded behind U2 and ran to completion!
      expect(seenPrompts).toEqual(["Prompt U1", "Prompt U3 must still run"]);

      // Guard stale chatOlder: if shop changes while thread.older is in flight, stale older page is ignored.
      const pagedBase = createMemoryChatLogHost();
      for (let i = 1; i <= 60; i += 1) {
        await pagedBase.chatLogAppend({
          chat: MAIN_BUDDY_CHAT_ID,
          id: `pg-${i}`,
          at: (T0 + i) * 1000,
          place: "computer",
          by: i % 2 === 1 ? { kind: "owner" } : { kind: "member", id: "buddy" },
          what: { type: "message", text: `Paged ${i}`, ...(i % 2 === 0 ? { ended: "whole" } : {}) },
        });
      }
      let releaseOlder!: () => void;
      const slowOlderLog: ChatLogHost = {
        ...pagedBase,
        async chatLogRead(chat, beforeSeq, limit) {
          if (beforeSeq !== undefined) {
            await new Promise<void>((r) => {
              releaseOlder = r;
            });
          }
          return pagedBase.chatLogRead(chat, beforeSeq, limit);
        },
      };
      const hostOlder = new MockHost({ now: () => T0 + 200, pace: 0, buddy: mind, chatLog: slowOlderLog });
      const rtOlder = new MockRuntime(hostOlder);
      const storeOlder = createStore(rtOlder, { firstRoster: "all" });
      try {
        await storeOlder.actions.init();
        await storeOlder.actions.selectBot("buddy");
        expect(storeOlder.getState().chats.buddy?.items).toHaveLength(50);
        const pendingOlder = storeOlder.actions.chatOlder("buddy");
        await new Promise((r) => setTimeout(r, 10));
        // Switch shop while chatOlder is in flight.
        storeOlder.dispatch({
          type: "shops",
          list: storeOlder.getState().shops?.list ?? [],
          current: "helped",
          left: storeOlder.getState().shops?.left ?? [],
        });
        releaseOlder();
        await pendingOlder;
        // Stale older page MUST be ignored (still 50 items, never merged into the switched workspace).
        expect(storeOlder.getState().chats.buddy?.items).toHaveLength(50);
      } finally {
        rtOlder.close();
        hostOlder.dispose();
      }
      setDraft("buddy", "", ownShop);
      setDraft("buddy", "", "helped");
    } finally {
      rt.close();
      host.dispose();
    }
  });
});
