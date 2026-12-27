import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeHistoryEntry, isHistoryUnknownWhat } from "@manut/agent-events";
import type { ChatOpenResult } from "../lib/protocol";
import type { ThreadRow } from "../threads/types";
import { MockHost } from "./mock/host";
import { AgentBuddy, type BuddyMind, type BuddyOut, type BuddyTurn } from "./mock/buddy";
import { StandInBuddyHost } from "./mock/buddyKit";
import { SampleBuddy } from "./ownKey";
import { decodeChatPage } from "./http/chat";
import { historyEntriesToMsgs } from "./historyReader";
import { clearErrors, recentErrors, recordError } from "../report/errors";
import { buildReport } from "../report/report";
import {
  createMemoryChatLogHost,
  deleteAllLocalChats,
  getLocalChatUiState,
  MAIN_BUDDY_CHAT_ID,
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
});
