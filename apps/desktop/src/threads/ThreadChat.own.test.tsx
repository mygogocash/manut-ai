// @vitest-environment jsdom
// Item 383c4a: a chat of its own has what the member's main chat has, since what is asked on Home is going to open in one. It takes a file
// with a message wherever the runtime sends one there, its box names the model the whole team's chats are answered with to the person who may
// pick it, and its header says which character Manut talks as. The team's work, which is listed beside the chats on Connected, takes no
// message at all, so it offers none of the three.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts } from "../app/drafts";
import { resetDraftShop, setDraftShop } from "../app/draftScope";
import { onShortcutKey } from "../app/shortcuts";
import { askModelMenu } from "../chat/box/askModel";
import { Header } from "../chat/parts/Header";
import { setLang } from "../i18n";
import type { AgentBox, Bot, ModelOptions } from "../lib/protocol";
import * as runtime from "../runtime";
import type { RuntimeKind } from "../runtime/adapter";
import { clearCharactersCache, draftFromPreset, getStudioRequest, saveCharacter, setActiveCharacterId } from "../runtime/characters";
import { getStore } from "../state/store";
import { ThreadChat } from "./ThreadChat";
import { threadKey, type ThreadRow } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The runtime these chats are on. The store's own is Practice, whose requests the test answers. */
const on = vi.hoisted(() => ({ kind: "http" as RuntimeKind }));
vi.mock("../runtime", async (original) => {
  const real = await original<typeof import("../runtime")>();
  const { HTTP_CAPABILITIES } = await import("../runtime/http");
  const { ALL_CAPABILITIES, MOCK_CAPABILITIES } = await import("../runtime/adapter");
  const has = { mock: MOCK_CAPABILITIES, http: HTTP_CAPABILITIES, websocket: ALL_CAPABILITIES };
  return { ...real, runtimeKind: () => on.kind, can: (feature: Parameters<typeof real.can>[0]) => has[on.kind][feature] };
});

const SHOP = "shop-a";
const CHAT = "cht-1";
const member = (name: string, display_name: string): Bot => ({ name, display_name, is_default: name === "buddy", model: "", provider: "", description: "", status: "online", running: false });
const MANUT = member("buddy", "Manut");
const NAM = member("nam", "Nam");
/** What Connected answers the owner of a workspace: the models the team pays for, each with its price. */
const PRICED: ModelOptions = {
  providers: [{ slug: "anthropic", name: "Anthropic", models: ["claude-haiku-5-5", "claude-sonnet-5-5"] }],
  current: { model: "claude-haiku-5-5", provider: "anthropic", reasoning: "" },
  reasoning_levels: [],
  prices: { "claude-haiku-5-5": { inputSatangPerMillion: 350, outputSatangPerMillion: 1750 }, "claude-sonnet-5-5": { inputSatangPerMillion: 7000, outputSatangPerMillion: 35000 } },
};
/** What Practice answers for a chat of Manut's own: the coding agent on this computer answers there, and nothing was picked yet. */
const AGENT: AgentBox = { agent: "claude", label: "Claude Code", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default"], approval: "default" };
// jsdom has no layout to scroll
Element.prototype.scrollIntoView ??= () => {};

let host: HTMLDivElement;
let root: Root;
/** Every request the chat made, in order. */
let asked: [string, Record<string, unknown>][];
/** The box of the agent that answers in the chat, null where none does. */
let box: AgentBox | null;
const store = getStore();
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const sent = (what: string) => asked.filter(([op]) => op === what).map(([, params]) => params);

/** Opens `bot`'s chat of its own, which the runtime lists as `row` says. */
const open = async (bot: Bot = MANUT, row: Partial<ThreadRow> = { kind: "chat" }, role: "owner" | "helper" = "owner") => {
  store.dispatch({ type: "conn", status: "open" });
  store.dispatch({ type: "bots", bots: [MANUT, NAM] });
  store.dispatch({ type: "shops", list: [{ id: SHOP, name: "Northlight Studio", owner: "Fon", role }], current: SHOP, left: [] });
  store.dispatch({ type: "thread.upsert", bot: bot.name, row: { thread: CHAT, title: "Prices", cwd: "", started_at: 1, running: false, needs: false, message_count: 2, ...row } });
  store.dispatch({ type: "chat.opened", bot: threadKey(bot.name, CHAT), res: { session_id: CHAT, messages: [], running: false, model: "", provider: "", reasoning: "" }, now: 1 });
  store.dispatch({ type: "ui.thread", bot: bot.name, thread: CHAT });
  await act(async () => root.render(<ThreadChat bot={bot} thread={CHAT} />));
};
const press = (id: string) =>
  act(async () => {
    at(id)!.focus();
    at(id)!.click();
  });
const type = (words: string) =>
  act(async () => {
    const field = at("composer") as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  on.kind = "http";
  setLang("en");
  resetDraftShop();
  setDraftShop(SHOP);
  clearDrafts();
  asked = [];
  box = null;
  vi.spyOn(runtime.PracticeRuntime.prototype, "request").mockImplementation((async (what: string, params: Record<string, unknown>) => {
    asked.push([what, params]);
    if (what === "agent.box") return { box };
    if (what === "models.options") return PRICED;
    if (what === "chat.set_model") return { model: params.model, provider: params.provider, reasoning: "" };
    if (what === "chat.attach") return { kind: params.kind, name: params.name, text: params.name, ref_text: "", id: "file-1" };
    if (what === "chat.send") return { input_id: "cht-1/msg-1" };
    if (what === "chat.interrupt") return { ok: true };
    throw new Error(`not asked for here: ${what}`);
  }) as never);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  clearCharactersCache();
  clearDrafts();
  resetDraftShop();
  // the row too: the store adds what a later one says to what it holds, so the next test's chat would still be the team's work
  for (const bot of ["buddy", "nam"]) {
    store.dispatch({ type: "chat.forget", bot: threadKey(bot, CHAT) });
    store.dispatch({ type: "thread.gone", bot, thread: CHAT });
  }
  store.dispatch({ type: "ui.page", page: "home" });
});

describe("a file with a message in a chat of its own (item 383c4a)", () => {
  /** Pastes `file` in the box, types `words` and presses Enter. */
  const sendWith = async (file: File, words: string) => {
    await act(async () => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: { files: [file] } });
      at("composer")!.dispatchEvent(event);
    });
    await type(words);
    await act(async () => void at("composer")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  };

  it("goes with the next message of that chat on Connected", async () => {
    await open();
    expect(at("attach")).not.toBeNull();
    // the box asks each file for a byte before it goes, and jsdom's file has no way to give one
    vi.spyOn(Blob.prototype, "slice").mockReturnValue({ arrayBuffer: async () => new ArrayBuffer(1) } as unknown as Blob);
    await sendWith(new File(["rice,48\n"], "prices.csv", { type: "text/csv" }), "What is rice today?");
    await vi.waitFor(() => expect(sent("chat.send")).toHaveLength(1));
    expect(sent("chat.attach")).toEqual([expect.objectContaining({ bot: "buddy", kind: "file", name: "prices.csv" })]);
    expect(sent("chat.send")).toEqual([{ bot: "buddy", session: CHAT, text: "What is rice today?", files: ["file-1"] }]);
    // its chip goes once the message is taken, a moment after it was asked for
    await vi.waitFor(() => expect(at("attach-chips")).toBeNull());
  });

  it("is offered in any member's chat in Practice, before it is known what answers there", async () => {
    on.kind = "mock";
    await open(NAM, {});
    expect(at("attach")).not.toBeNull();
  });

  it("is not offered in the team's work, which takes no message", async () => {
    await open(MANUT, { kind: "task" });
    expect(at("composer")).not.toBeNull();
    expect(at("attach")).toBeNull();
  });

  it("is not offered on a gateway, which keeps a file for the main chat's next message", async () => {
    on.kind = "websocket";
    await open(MANUT, {});
    expect(at("composer")).not.toBeNull();
    expect(at("attach")).toBeNull();
  });
});

describe("the team's model in a chat of Manut's own (item 383c4a)", () => {
  it("is named beside Send for the owner on Connected, and a pick is made for the team and not for the chat", async () => {
    await open();
    expect(at("model-label")?.textContent).toBe("claude-haiku-5-5");
    await press("model-pill");
    const rows = [...host.querySelectorAll<HTMLElement>('[data-testid="model-opt"]')];
    expect(rows.map((r) => r.querySelector(".mp-n")?.firstChild?.textContent)).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
    await act(async () => rows[1].click());
    expect(sent("chat.set_model")).toEqual([{ bot: "buddy", model: "claude-sonnet-5-5", provider: "anthropic" }]);
    expect(at("model-label")?.textContent).toBe("claude-sonnet-5-5");
  });

  it("opens from the line under an answer that is slow, by the chat it stands in", async () => {
    await open();
    expect(at("model-pop")).toBeNull();
    let opened = false;
    await act(async () => void (opened = askModelMenu(threadKey("buddy", CHAT))));
    expect(opened).toBe(true);
    expect(at("model-pop")).not.toBeNull();
    // the main chat has no box on the screen, and its menu is not this one
    expect(askModelMenu("buddy")).toBe(false);
  });

  it.each([
    ["for a person who helps", "http", MANUT, { kind: "chat" }, "helper"],
    ["in the team's work", "http", MANUT, { kind: "task" }, "owner"],
    ["in another member's chat", "http", NAM, { kind: "chat" }, "owner"],
    ["on a gateway, whose members each have a model of their own", "websocket", MANUT, {}, "owner"],
  ] as const)("is not there %s, and is not asked about", async (_where, kind, bot, row, role) => {
    on.kind = kind;
    await open(bot, row, role);
    expect(at("composer")).not.toBeNull();
    expect(at("model-pill")).toBeNull();
    expect(sent("models.options")).toEqual([]);
  });
});

describe("the character Manut talks as, in the header of each of his chats (item 383c4a)", () => {
  const talksAs = async (name: string) => {
    const saved = await saveCharacter(SHOP, { ...draftFromPreset("sales_closer"), name });
    if (!saved.ok) throw new Error(saved.reason);
    await act(async () => setActiveCharacterId(SHOP, saved.character.id));
    return saved.character;
  };

  it("is named in his main chat too, and in no other member's", async () => {
    await open();
    await talksAs("Fah");
    await act(async () => root.render(<Header bot={MANUT} />));
    expect(at("header")).not.toBeNull();
    expect(at("head-char-badge")?.textContent).toBe("Fah");
    await act(async () => root.render(<Header bot={NAM} />));
    expect(at("header")).not.toBeNull();
    expect(at("head-char-badge")).toBeNull();
  });

  it("is named there with what they are good at, and Escape closes that and gives the focus back", async () => {
    await open();
    expect(at("head-char-badge")).toBeNull();
    const fah = await talksAs("Fah");
    expect(at("head-char-badge")?.textContent).toBe("Fah");
    expect(at("char-inspector")).toBeNull();
    await press("head-char-badge");
    expect(at("head-char-badge")?.getAttribute("aria-expanded")).toBe("true");
    expect(at("char-inspector")?.textContent).toContain(fah.role);
    // from inside the card, whose own button goes with it
    at("char-inspector-edit")!.focus();
    await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(at("head-char-badge")?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(at("head-char-badge"));
  });

  it("consumes Escape while the card is open so a running answer is not stopped, and lets a second Escape stop it", async () => {
    await open();
    await talksAs("Fah");
    // Open Manut's main chat with an active running turn and the global shortcut listener attached.
    store.dispatch({ type: "ui.firstRun", flow: null });
    store.dispatch({ type: "select", bot: "buddy" });
    store.dispatch({ type: "chat.opened", bot: "buddy", res: { session_id: "main", messages: [], running: true, model: "", provider: "", reasoning: "" }, now: 1 });
    await act(async () => root.render(<Header bot={MANUT} />));
    expect(store.getState().ui.view).toBe("chat");
    expect(store.getState().chats.buddy?.turn).not.toBeNull();
    window.addEventListener("keydown", onShortcutKey);
    try {
      // Focus stays on the pill badge (outside the popover dialog), as after keyboard or mouse click.
      await press("head-char-badge");
      expect(at("head-char-badge")?.getAttribute("aria-expanded")).toBe("true");
      await act(async () => {
        at("head-char-badge")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
      });
      expect(at("head-char-badge")?.getAttribute("aria-expanded")).toBe("false");
      expect(sent("chat.interrupt")).toEqual([]);
      // A second Escape, with the card closed, stops the running answer.
      await act(async () => {
        at("head-char-badge")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
      });
      expect(sent("chat.interrupt")).toEqual([{ bot: "buddy" }]);
    } finally {
      window.removeEventListener("keydown", onShortcutKey);
      store.dispatch({ type: "chat.forget", bot: "buddy" });
    }
  });

  it("closes the card at a press elsewhere, which moves the focus nowhere, and when he talks as somebody else", async () => {
    await open();
    await talksAs("Fah");
    // a mouse leaves the focus where it is, in the app's own browser (WebKit)
    at("composer")!.focus();
    await act(async () => at("head-char-badge")!.click());
    expect(at("head-char-badge")?.getAttribute("aria-expanded")).toBe("true");
    await act(async () => void at("thread-title")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(at("head-char-badge")?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(at("composer"));
    await press("head-char-badge");
    expect(at("head-char-badge")?.getAttribute("aria-expanded")).toBe("true");
    await talksAs("Bo");
    expect(at("head-char-badge")?.textContent).toBe("Bo");
    expect(at("char-inspector")).toBeNull();
  });

  it("opens the character in the studio from there", async () => {
    await open();
    const fah = await talksAs("Fah");
    await press("head-char-badge");
    await press("char-inspector-edit");
    expect(getStudioRequest()).toEqual({ id: fah.id });
    expect(store.getState().ui.view).toBe("team");
  });

  it("is offered by @ beside the members there, as in his main chat, where an agent on this computer answers", async () => {
    on.kind = "mock";
    box = AGENT;
    await open(MANUT, {});
    const fah = await talksAs("Fah");
    await type("Ask @");
    expect([...host.querySelectorAll<HTMLElement>('[data-testid="mention-option"]')].map((row) => row.dataset.name)).toEqual(["nam", fah.id]);
  });

  it("is not named in the team's work or in another member's chat, where nobody talks as them", async () => {
    await open(MANUT, { kind: "task" });
    await talksAs("Fah");
    expect(at("thread-header")).not.toBeNull();
    expect(at("head-char-badge")).toBeNull();
    on.kind = "mock";
    await open(NAM, {});
    expect(at("head-char-badge")).toBeNull();
  });
});
