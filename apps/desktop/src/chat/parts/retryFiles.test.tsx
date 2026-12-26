// @vitest-environment jsdom
// Finding PRRT_kwDOV4SctM7JH5zH (item 383c4a): when the service refuses a message with files, Try again
// brings the files back to the chat box alongside the words. Files stay in memory by row id only for
// confirmed refusals (never when `unsure` is set), within a named limit, and are dropped on sign-out,
// workspace switch, removed chat and a send.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts } from "../../app/drafts";
import { resetDraftShop, setDraftShop } from "../../app/draftScope";
import { clearHalfDone } from "../../app/signOutClear";
import { setLang } from "../../i18n";
import type { Bot, ModelOptions } from "../../lib/protocol";
import * as runtime from "../../runtime";
import type { RuntimeKind } from "../../runtime/adapter";
import { UNCONFIRMED } from "../../runtime/opError";
import { createStore, getStore, type BridgeLike } from "../../state/store";
import type { BridgeStatus } from "../../lib/bridge";
import type { BridgeEvent } from "../../lib/protocol";
import { Chat } from "../Chat";
import { ThreadChat } from "../../threads/ThreadChat";
import { threadKey } from "../../threads/types";
import { dropRetryFilesForChat, dropRetryFilesForWorkspace, forgetRetryFiles, keepRetryFiles, MAX_RETRY_FILE_ROWS, retryFilesOf } from "./retryFiles";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const on = vi.hoisted(() => ({ kind: "http" as RuntimeKind }));
vi.mock("../../runtime", async (original) => {
  const real = await original<typeof import("../../runtime")>();
  const { HTTP_CAPABILITIES } = await import("../../runtime/http");
  const { ALL_CAPABILITIES, MOCK_CAPABILITIES } = await import("../../runtime/adapter");
  const has = { mock: MOCK_CAPABILITIES, http: HTTP_CAPABILITIES, websocket: ALL_CAPABILITIES };
  return { ...real, runtimeKind: () => on.kind, can: (feature: Parameters<typeof real.can>[0]) => has[on.kind][feature] };
});

const SHOP_A = "shop-a";
const SHOP_B = "shop-b";
const CHAT = "cht-retry-1";
const MANUT: Bot = { name: "buddy", display_name: "Manut", is_default: true, model: "", provider: "", description: "", status: "online", running: false };
const PRICED: ModelOptions = {
  providers: [{ slug: "anthropic", name: "Anthropic", models: ["claude-haiku-5-5"] }],
  current: { model: "claude-haiku-5-5", provider: "anthropic", reasoning: "" },
  reasoning_levels: [],
  prices: { "claude-haiku-5-5": { inputSatangPerMillion: 350, outputSatangPerMillion: 1750 } },
};
Element.prototype.scrollIntoView ??= () => {};

let host: HTMLDivElement;
let root: Root;
let sendOutcome: () => Promise<unknown>;
const store = getStore();
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];

const setupStore = (view: "main" | "thread") => {
  store.dispatch({ type: "conn", status: "open" });
  store.dispatch({ type: "bots", bots: [MANUT] });
  store.dispatch({
    type: "shops",
    list: [
      { id: SHOP_A, name: "Shop A", owner: "Fon", role: "owner" },
      { id: SHOP_B, name: "Shop B", owner: "Fon", role: "owner" },
    ],
    current: SHOP_A,
    left: [],
  });
  store.dispatch({ type: "select", bot: "buddy" });
  store.dispatch({ type: "chat.opened", bot: "buddy", res: { session_id: "main", messages: [], running: false, model: "", provider: "", reasoning: "" }, now: 1 });
  store.dispatch({ type: "thread.upsert", bot: "buddy", row: { thread: CHAT, title: "Prices", cwd: "", started_at: 1, running: false, needs: false, message_count: 0, kind: "chat" } });
  store.dispatch({ type: "chat.opened", bot: threadKey("buddy", CHAT), res: { session_id: CHAT, messages: [], running: false, model: "", provider: "", reasoning: "" }, now: 1 });
  if (view === "thread") store.dispatch({ type: "ui.thread", bot: "buddy", thread: CHAT });
};

const pasteAndSend = async (file: File, words: string) => {
  await act(async () => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { files: [file] } });
    at("composer")!.dispatchEvent(event);
  });
  if (words) {
    await act(async () => {
      const field = at("composer") as HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, words);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  await act(async () => {
    at("composer")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
};

beforeEach(() => {
  on.kind = "http";
  setLang("en");
  resetDraftShop();
  setDraftShop(SHOP_A);
  clearDrafts();
  vi.spyOn(Blob.prototype, "slice").mockReturnValue({ arrayBuffer: async () => new ArrayBuffer(1) } as unknown as Blob);
  sendOutcome = async () => {
    throw { code: "rate_limited", message: "Too many messages" };
  };
  vi.spyOn(runtime.PracticeRuntime.prototype, "request").mockImplementation((async (what: string, params: Record<string, unknown>) => {
    if (what === "agent.box") return { box: null };
    if (what === "models.options") return PRICED;
    if (what === "chat.attach") return { kind: params.kind, name: params.name, text: params.name, ref_text: "", id: "file-1" };
    if (what === "chat.send") return sendOutcome();
    if (what === "thread.remove") return { ok: true };
    throw new Error(`unexpected op: ${what}`);
  }) as never);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  forgetRetryFiles();
  clearDrafts();
  resetDraftShop();
  store.dispatch({ type: "chat.forget", bot: "buddy" });
  store.dispatch({ type: "chat.forget", bot: threadKey("buddy", CHAT) });
  store.dispatch({ type: "thread.gone", bot: "buddy", thread: CHAT });
  store.dispatch({ type: "ui.page", page: "home" });
});

describe("Try again restores files on a confirmed refusal (main chat and thread)", () => {
  it("brings back both words and files in a chat of its own after a confirmed refusal", async () => {
    setupStore("thread");
    await act(async () => root.render(<ThreadChat bot={MANUT} thread={CHAT} />));

    await pasteAndSend(new File(["rice,48\n"], "prices.csv", { type: "text/csv" }), "Check these prices");
    await vi.waitFor(() => expect(at("bubble-error")).not.toBeNull());
    // Composer settles asynchronously right after handOver resolves.
    await vi.waitFor(() => expect(all("attach-chip")).toHaveLength(0));

    await act(async () => at("bubble-retry")!.click());
    expect((at("composer") as HTMLTextAreaElement).value).toBe("Check these prices");
    expect(all("attach-chip").map((c) => c.dataset.name)).toEqual(["prices.csv"]);
  });

  it("brings back files in Manut's main chat and works for a files-only refused message", async () => {
    setupStore("main");
    await act(async () => root.render(<Chat />));

    await pasteAndSend(new File(["rice,48\n"], "only-file.csv", { type: "text/csv" }), "");
    await vi.waitFor(() => expect(at("bubble-error")).not.toBeNull());
    await vi.waitFor(() => expect(all("attach-chip")).toHaveLength(0));
    expect(at("bubble-retry")).not.toBeNull();

    await act(async () => at("bubble-retry")!.click());
    expect(all("attach-chip").map((c) => c.dataset.name)).toEqual(["only-file.csv"]);
    expect(document.activeElement).toBe(at("composer"));
  });

  it("does not keep files when the delivery outcome is unknown (unsure)", async () => {
    sendOutcome = async () => {
      throw { code: UNCONFIRMED, message: "No answer came back" };
    };
    setupStore("thread");
    await act(async () => root.render(<ThreadChat bot={MANUT} thread={CHAT} />));

    await pasteAndSend(new File(["rice,48\n"], "secret.csv", { type: "text/csv" }), "Check these prices");
    await vi.waitFor(() => expect(at("bubble-error")).not.toBeNull());
    await vi.waitFor(() => expect(all("attach-chip")).toHaveLength(0));

    await act(async () => at("bubble-retry")!.click());
    expect((at("composer") as HTMLTextAreaElement).value).toBe("Check these prices");
    expect(all("attach-chip")).toHaveLength(0);
  });

  it("drops kept retry files on deliberate sign-out and on a subsequent send", async () => {
    setupStore("thread");
    await act(async () => root.render(<ThreadChat bot={MANUT} thread={CHAT} />));

    await pasteAndSend(new File(["rice,48\n"], "prices.csv", { type: "text/csv" }), "First try");
    await vi.waitFor(() => expect(at("bubble-error")).not.toBeNull());
    await vi.waitFor(() => expect(all("attach-chip")).toHaveLength(0));

    // A deliberate sign-out forgets kept retry files immediately.
    await act(async () => clearHalfDone(store));
    await act(async () => at("bubble-retry")!.click());
    expect(all("attach-chip")).toHaveLength(0);

    // Try again with another confirmed refusal, then send a plain message that succeeds: prior retry files are dropped.
    await pasteAndSend(new File(["rice,48\n"], "second.csv", { type: "text/csv" }), "Second try");
    await vi.waitFor(() => expect(all("bubble-error")).toHaveLength(2));
    await vi.waitFor(() => expect(all("attach-chip")).toHaveLength(0));

    sendOutcome = async () => ({ input_id: "ok-1" });
    await act(async () => {
      const field = at("composer") as HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Moving on");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      at("composer")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect((at("composer") as HTMLTextAreaElement).value).toBe(""));

    // Clicking Try again on the older refused bubble brings back only its words, not its files.
    await act(async () => all("bubble-retry")[1].click());
    expect(all("attach-chip")).toHaveLength(0);
  });
});

describe("retryFiles store limits, scoping and async races", () => {
  const fileNamed = (name: string) => new File(["x"], name, { type: "text/plain" });
  const outFile = (file: File) => ({
    name: file.name,
    size: file.size,
    kind: "file" as const,
    url: null,
    attach: "file" as const,
    read: async () => "eA==",
    file,
  });

  it("enforces MAX_RETRY_FILE_ROWS by dropping the oldest kept row on MAX_RETRY_FILE_ROWS + 1", () => {
    setDraftShop(SHOP_A);
    for (let i = 1; i <= MAX_RETRY_FILE_ROWS + 1; i += 1) {
      keepRetryFiles("buddy", `row-${i}`, [{ file: fileNamed(`f-${i}.txt`) }], SHOP_A);
    }
    // The oldest row was evicted; the newest MAX_RETRY_FILE_ROWS remain.
    expect(retryFilesOf("buddy", "row-1", SHOP_A)).toEqual([]);
    expect(retryFilesOf("buddy", "row-2", SHOP_A).map((f) => f.name)).toEqual(["f-2.txt"]);
    expect(retryFilesOf("buddy", `row-${MAX_RETRY_FILE_ROWS + 1}`, SHOP_A).map((f) => f.name)).toEqual([`f-${MAX_RETRY_FILE_ROWS + 1}.txt`]);
  });

  it("scopes by chat and workspace, adopts unfiled entries on first workspace, and clears on workspace switch or chat removal", () => {
    resetDraftShop();
    // Kept before the first workspace is learnt, then adopted by SHOP_A.
    keepRetryFiles("buddy", "row-early", [{ file: fileNamed("early.txt") }], "");
    setDraftShop(SHOP_A);
    expect(retryFilesOf("buddy", "row-early", SHOP_A).map((f) => f.name)).toEqual(["early.txt"]);
    expect(retryFilesOf("buddy", "row-early", SHOP_B)).toEqual([]);
    expect(retryFilesOf("nam", "row-early", SHOP_A)).toEqual([]);

    // Dropping one chat leaves another chat's kept files intact.
    keepRetryFiles("fold:buddy:t1", "row-t1", [{ file: fileNamed("t1.txt") }], SHOP_A);
    keepRetryFiles("fold:buddy:t2", "row-t2", [{ file: fileNamed("t2.txt") }], SHOP_A);
    dropRetryFilesForChat("fold:buddy:t1");
    expect(retryFilesOf("fold:buddy:t1", "row-t1", SHOP_A)).toEqual([]);
    expect(retryFilesOf("fold:buddy:t2", "row-t2", SHOP_A).map((f) => f.name)).toEqual(["t2.txt"]);

    // Workspace switch drops workspace chats while leaving coding chats alone.
    keepRetryFiles("agent:s1", "row-code", [{ file: fileNamed("patch.diff") }], "");
    dropRetryFilesForWorkspace();
    expect(retryFilesOf("buddy", "row-early", SHOP_A)).toEqual([]);
    expect(retryFilesOf("fold:buddy:t2", "row-t2", SHOP_A)).toEqual([]);
    expect(retryFilesOf("agent:s1", "row-code", "") .map((f) => f.name)).toEqual(["patch.diff"]);
  });

  it("drops kept files on workspace switch and removed chat, and ignores late refusals after sign-out, workspace switch, chat removal or a newer send", async () => {
    let statusH: ((s: BridgeStatus) => void) | null = null;
    let shown = SHOP_A;
    let refuseSwitch: { wait: Promise<void>; arrived: () => void } | null = null;
    const pendingSends: { resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = [];
    const bridge: BridgeLike = {
      connect: async () => statusH?.("open"),
      onAny: (_h: (ev: BridgeEvent) => void) => () => {},
      onStatus: (h) => ((statusH = h), () => {}),
      request: (async (op: string, params: Record<string, unknown>) => {
        switch (op) {
          case "hello":
            return { bridge: "mock", version: "0", hermes: { home: "/h" } };
          case "bots.list":
            return { bots: [MANUT] };
          case "chat.open":
            return { session_id: "s-buddy", messages: [], running: false, model: "", provider: "", reasoning: "" };
          case "shops.list":
            return {
              shops: [
                { id: SHOP_A, name: "A", owner: "Fon", role: "owner" },
                { id: SHOP_B, name: "B", owner: "Fon", role: "owner" },
              ],
              current: shown,
              left: [],
            };
          case "shops.switch":
            if (refuseSwitch) {
              const h = refuseSwitch;
              refuseSwitch = null;
              h.arrived();
              await h.wait;
              throw new Error("switch refused");
            }
            shown = String(params.shop);
            return { current: shown };
          case "models.options":
            return PRICED;
          case "elsewhere.list":
            return { sessions: [] };
          case "routines.list":
            return { routines: [] };
          case "automations.list":
            return { automations: [] };
          case "threads.list":
            return { threads: [{ thread: "t1", title: "One", cwd: "", started_at: 1, running: false, needs: false, message_count: 0, kind: "chat" }] };
          case "thread.open":
            return { session_id: String(params.thread), messages: [], running: false, model: "", provider: "", reasoning: "" };
          case "thread.remove":
            return { ok: true };
          case "agent.box":
            return { box: null };
          case "chat.attach":
            return { kind: params.kind, name: params.name, text: params.name, ref_text: "", id: "f-id" };
          case "chat.send":
            return new Promise<unknown>((resolve, reject) => {
              pendingSends.push({ resolve, reject });
            });
          default:
            throw new Error(`unexpected op: ${op}`);
        }
      }) as BridgeLike["request"],
    };

    const s = createStore(bridge, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await s.actions.init();

    // 1. Late refusal after workspace switch stores nothing.
    const f1 = fileNamed("late-switch.txt");
    const p1 = s.actions.sendWithFiles("hi", [outFile(f1)], undefined, "buddy", SHOP_A);
    await vi.waitFor(() => expect(pendingSends).toHaveLength(1));
    const id1 = s.getState().chats.buddy.items.find((i) => i.kind === "user")!.id;
    const send1 = pendingSends.shift()!;
    await s.actions.switchShop(SHOP_B);
    send1.reject({ code: "rate_limited", message: "refused" });
    await p1;
    expect(retryFilesOf("buddy", id1, SHOP_A)).toEqual([]);
    expect(retryFilesOf("buddy", id1, SHOP_B)).toEqual([]);

    // 2. Late refusal after deliberate sign-out stores nothing.
    const f2 = fileNamed("late-signout.txt");
    const p2 = s.actions.sendWithFiles("hi2", [outFile(f2)], undefined, "buddy", SHOP_B);
    await vi.waitFor(() => expect(pendingSends).toHaveLength(1));
    const id2 = s.getState().chats.buddy.items.find((i) => i.kind === "user")!.id;
    const send2 = pendingSends.shift()!;
    clearHalfDone(s);
    send2.reject({ code: "rate_limited", message: "refused" });
    await p2;
    expect(retryFilesOf("buddy", id2, SHOP_B)).toEqual([]);

    // 3. Removing a thread drops kept files and ignores a late refusal for that thread.
    await s.actions.openThread("buddy", "t1");
    const tKey = threadKey("buddy", "t1");
    const f3 = fileNamed("late-remove.txt");
    const p3 = s.actions.threadSendWithFiles("buddy", "t1", "hi3", [outFile(f3)], undefined, SHOP_B);
    await vi.waitFor(() => expect(pendingSends).toHaveLength(1));
    const id3 = s.getState().chats[tKey].items.find((i) => i.kind === "user")!.id;
    const send3 = pendingSends.shift()!;
    await s.actions.removeThread("buddy", "t1");
    send3.reject({ code: "rate_limited", message: "refused" });
    await p3;
    expect(retryFilesOf(tKey, id3, SHOP_B)).toEqual([]);

    // 4. A newer send in the same chat prevents an older in-flight send's late refusal from storing stale files.
    const f4 = fileNamed("older.txt");
    const p4a = s.actions.sendWithFiles("first", [outFile(f4)], undefined, "buddy", SHOP_B);
    await vi.waitFor(() => expect(pendingSends).toHaveLength(1));
    const id4a = s.getState().chats.buddy.items.filter((i) => i.kind === "user").at(-1)!.id;
    const send4a = pendingSends.shift()!;
    const p4b = s.actions.send("second");
    await vi.waitFor(() => expect(pendingSends).toHaveLength(1));
    const send4b = pendingSends.shift()!;
    send4a.reject({ code: "rate_limited", message: "refused" });
    await p4a;
    expect(retryFilesOf("buddy", id4a, SHOP_B)).toEqual([]);
    send4b.resolve({ input_id: "ok-4b" });
    await p4b;

    // 5. Overlap: an earlier send finishing (send.ok) while a newer send with files is refused keeps the newer send's files,
    // whether the earlier send finishes before or after the refusal.
    const f5a = fileNamed("overlap-a.csv");
    const q1 = s.actions.send("earlier question");
    await vi.waitFor(() => expect(pendingSends).toHaveLength(1));
    const sq1 = pendingSends.shift()!;
    const q2 = s.actions.sendWithFiles("with file", [outFile(f5a)], undefined, "buddy", SHOP_B);
    await vi.waitFor(() => expect(pendingSends).toHaveLength(1));
    const id5a = s.getState().chats.buddy.items.filter((i) => i.kind === "user").at(-1)!.id;
    const sq2 = pendingSends.shift()!;
    // Earlier send resolves first, then newer send is refused.
    sq1.resolve({ input_id: "ok-q1" });
    await q1;
    sq2.reject({ code: "rate_limited", message: "refused" });
    await q2;
    expect(retryFilesOf("buddy", id5a, SHOP_B).map((f) => f.name)).toEqual(["overlap-a.csv"]);

    // Reverse order: newer send is refused first, then earlier send resolves.
    const f5b = fileNamed("overlap-b.csv");
    const r1 = s.actions.send("earlier 2");
    await vi.waitFor(() => expect(pendingSends).toHaveLength(1));
    const sr1 = pendingSends.shift()!;
    const r2 = s.actions.sendWithFiles("with file 2", [outFile(f5b)], undefined, "buddy", SHOP_B);
    await vi.waitFor(() => expect(pendingSends).toHaveLength(1));
    const id5b = s.getState().chats.buddy.items.filter((i) => i.kind === "user").at(-1)!.id;
    const sr2 = pendingSends.shift()!;
    sr2.reject({ code: "rate_limited", message: "refused" });
    await r2;
    sr1.resolve({ input_id: "ok-r1" });
    await r1;
    expect(retryFilesOf("buddy", id5b, SHOP_B).map((f) => f.name)).toEqual(["overlap-b.csv"]);

    // 6. A refusal landing while a workspace switch is pending still keeps its files when that switch fails.
    let releaseSwitch!: () => void;
    let switchArrived!: () => void;
    const switchSeen = new Promise<void>((r) => (switchArrived = r));
    refuseSwitch = { wait: new Promise<void>((r) => (releaseSwitch = r)), arrived: switchArrived };
    const f6 = fileNamed("pending-switch.csv");
    const p6 = s.actions.sendWithFiles("during switch", [outFile(f6)], undefined, "buddy", SHOP_B);
    await vi.waitFor(() => expect(pendingSends).toHaveLength(1));
    const id6 = s.getState().chats.buddy.items.filter((i) => i.kind === "user").at(-1)!.id;
    const send6 = pendingSends.shift()!;
    const switching = s.actions.switchShop(SHOP_A);
    await switchSeen;
    send6.reject({ code: "rate_limited", message: "refused" });
    await p6;
    releaseSwitch();
    await switching;
    expect(s.getState().shops.current).toBe(SHOP_B);
    expect(retryFilesOf("buddy", id6, SHOP_B).map((f) => f.name)).toEqual(["pending-switch.csv"]);
  });
});
