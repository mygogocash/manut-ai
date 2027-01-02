// @vitest-environment jsdom
// Item 383c4d: a chat's header matches the approved drawing (title at the left; cost, overlapping faces and "..." at
// the right; no slash, status glyph, or "Chat" pill; "Team's work" only on task rows; in-place rename shared with
// Recents; faces opening Manut's main chat or a given member's page with a way back).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts } from "../app/drafts";
import { resetDraftShop, setDraftShop } from "../app/draftScope";
import { setLang } from "../i18n";
import type { Bot, ModelOptions } from "../lib/protocol";
import { activeSpecialistOrigin, clearAllSpecialistPaths, returnToSource } from "../pages/specialistPath";
import * as runtime from "../runtime";
import type { RuntimeKind } from "../runtime/adapter";
import { clearCharactersCache, draftFromPreset, saveCharacter, setActiveCharacterId, setChatCharacterId } from "../runtime/characters";
import { getRowMarks, resetRowMarks, threadRowKey } from "../sidebar/rows";
import { getStore, setChatRoute } from "../state/store";
import { chatParticipants, MAX_HEADER_FACES } from "./faces";
import { ThreadChat } from "./ThreadChat";
import { threadKey, type ThreadRow } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const on = vi.hoisted(() => ({ kind: "http" as RuntimeKind }));
vi.mock("../runtime", async (original) => {
  const real = await original<typeof import("../runtime")>();
  const { HTTP_CAPABILITIES } = await import("../runtime/http");
  const { ALL_CAPABILITIES, MOCK_CAPABILITIES } = await import("../runtime/adapter");
  const has = { mock: MOCK_CAPABILITIES, http: HTTP_CAPABILITIES, websocket: ALL_CAPABILITIES };
  return { ...real, runtimeKind: () => on.kind, can: (feature: Parameters<typeof real.can>[0]) => has[on.kind][feature] };
});

const SHOP = "shop-a";
const CHAT = "cht-head-1";
const member = (name: string, display_name: string): Bot => ({
  name,
  display_name,
  is_default: name === "buddy",
  model: "",
  provider: "",
  description: "",
  status: "online",
  running: false,
});
const MANUT = member("buddy", "Manut");
const NAM = member("nam", "Nam");
const PIM = member("pim", "Pim");
const TON = member("ton", "Ton");
const KIT = member("kit", "Kit");
const PRICED: ModelOptions = {
  providers: [{ slug: "anthropic", name: "Anthropic", models: ["claude-haiku-5-5"] }],
  current: { model: "claude-haiku-5-5", provider: "anthropic", reasoning: "" },
  reasoning_levels: [],
  prices: { "claude-haiku-5-5": { inputSatangPerMillion: 350, outputSatangPerMillion: 1750 } },
};
Element.prototype.scrollIntoView ??= () => {};

let host: HTMLDivElement;
let root: Root;
let asked: [string, Record<string, unknown>][];
const store = getStore();
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

const open = async (opts: {
  bot?: Bot;
  row?: Partial<ThreadRow>;
  givenMembers?: readonly string[];
  spent?: { cost_usd: number };
  role?: "owner" | "helper";
} = {}) => {
  const bot = opts.bot ?? MANUT;
  const key = threadKey(bot.name, CHAT);
  store.dispatch({ type: "conn", status: "open" });
  store.dispatch({ type: "bots", bots: [MANUT, NAM, PIM, TON, KIT] });
  store.dispatch({ type: "shops", list: [{ id: SHOP, name: "Ban Khanom", owner: "Fon", role: opts.role ?? "owner" }], current: SHOP, left: [] });
  store.dispatch({
    type: "thread.upsert",
    bot: bot.name,
    row: { thread: CHAT, title: "Reply to the 3 customers", cwd: "", started_at: 1, running: false, needs: false, message_count: 2, kind: "chat", ...opts.row },
  });
  const messages = (opts.givenMembers ?? []).map((m, i) => ({
    id: `m-g-${i + 1}`,
    role: "assistant" as const,
    text: "",
    ts: 10 + i,
    job: { id: `job-${i + 1}`, draft: false },
    given: { kind: "reply", member: m },
  }));
  store.dispatch({
    type: "chat.opened",
    bot: key,
    res: { session_id: CHAT, messages, running: false, model: "", provider: "", reasoning: "" },
    now: 1,
  });
  if (opts.spent) {
    store.dispatch({ type: "turn.end", bot: key, turn_id: "t1", usage: { input: 10, output: 10, cost_usd: opts.spent.cost_usd }, now: 2 } as never);
  }
  store.dispatch({ type: "ui.thread", bot: bot.name, thread: CHAT });
  await act(async () => root.render(<ThreadChat bot={bot} thread={CHAT} />));
};

beforeEach(() => {
  on.kind = "http";
  setLang("en");
  resetDraftShop();
  setDraftShop(SHOP);
  clearDrafts();
  resetRowMarks();
  clearAllSpecialistPaths();
  asked = [];
  vi.spyOn(runtime.PracticeRuntime.prototype, "request").mockImplementation((async (what: string, params: Record<string, unknown>) => {
    asked.push([what, params]);
    if (what === "agent.box") return { box: null };
    if (what === "models.options") return PRICED;
    if (what === "thread.rename") return { thread: params.thread, title: params.title };
    throw new Error(`unexpected op: ${what}`);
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
  resetRowMarks();
  clearAllSpecialistPaths();
  resetDraftShop();
  const key = threadKey("buddy", CHAT);
  setChatRoute(key, null);
  store.dispatch({ type: "chat.forget", bot: key });
  store.dispatch({ type: "thread.gone", bot: "buddy", thread: CHAT });
  store.dispatch({ type: "ui.page", page: "home" });
});

describe("chat header layout, faces and menu (item 383c4d)", () => {
  it("puts the title first, leaves out the slash, status glyph and Chat pill, and puts faces and ... at the right", async () => {
    const saved = await saveCharacter(SHOP, { ...draftFromPreset("sales_closer"), name: "Fah" });
    if (!saved.ok) throw new Error(saved.reason);
    setActiveCharacterId(SHOP, saved.character.id);

    await open({ givenMembers: ["nam", "nam", "pim"] });
    const header = at("thread-header")!;
    expect(header.querySelector(".th-head-sep")).toBeNull();
    expect(at("thread-kind")).toBeNull();
    // Title comes first, before character pill, and the right group comes last.
    const kids = [...header.children];
    expect(kids[0].getAttribute("data-testid")).toBe("thread-title");
    expect(kids[kids.length - 1].getAttribute("data-testid")).toBe("thread-head-right");
    expect(header.querySelector('[data-testid="head-char-badge"]')).not.toBeNull();

    // Faces: Manut + deduplicated Nam and Pim, in order, each with a screen-reader label saying where it leads.
    const faces = at("thread-faces")!;
    const buttons = [...faces.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons.map((b) => b.dataset.testid)).toEqual(["thread-back", "thread-face-nam", "thread-face-pim"]);
    expect(buttons[0].getAttribute("aria-label")).toBe("Open Manut's main chat");
    expect(buttons[1].getAttribute("aria-label")).toBe("Open Nam's page");
    expect(buttons[2].getAttribute("aria-label")).toBe("Open Pim's page");

    // Task rows still keep "Team's work".
    await open({ row: { kind: "task" } });
    expect(at("thread-kind")?.textContent).toBe("Team's work");
  });

  it("opens a member's page via openSpecialistPath from their header face and returns focus to that face on Back", async () => {
    await open({ givenMembers: ["nam"] });
    const key = threadKey("buddy", CHAT);
    await act(async () => at("thread-face-nam")!.click());

    const origin = activeSpecialistOrigin(SHOP);
    expect(origin).not.toBeNull();
    expect(origin?.sourceChat).toBe(key);
    expect(origin?.signedMemberId).toBe("nam");
    expect(store.getState().ui.view).toBe("team");

    // Returning from the specialist page reopens this chat and restores focus onto Nam's header face, not onto GivenLine.
    const reopened = vi.fn();
    setChatRoute(key, { send: vi.fn(), interrupt: vi.fn(), approve: vi.fn(), clarify: vi.fn(), label: "Manut", open: reopened });
    act(() => root.unmount());
    returnToSource(origin!, vi.fn());
    expect(reopened).toHaveBeenCalledTimes(1);

    root = createRoot(host);
    store.dispatch({ type: "ui.thread", bot: "buddy", thread: CHAT });
    await act(async () => root.render(<ThreadChat bot={MANUT} thread={CHAT} />));
    expect(document.activeElement).toBe(at("thread-face-nam"));
  });

  it("caps overlapping faces at 4 and puts extra members in a reachable +N popover", async () => {
    await open({ givenMembers: ["nam", "pim", "ton", "kit"] });
    const faces = at("thread-faces")!;
    // Manut + Nam + Pim + Ton = 4 direct faces, plus "+1" overflow trigger for Kit.
    const direct = [...faces.querySelectorAll<HTMLButtonElement>(":scope > button, :scope > .th-faces-more-wrap > button")];
    expect(direct.map((b) => b.dataset.testid)).toEqual([
      "thread-back",
      "thread-face-nam",
      "thread-face-pim",
      "thread-face-ton",
      "thread-faces-more",
    ]);
    expect(at("thread-faces-more")?.textContent).toBe("+1");
    expect(at("thread-faces-more")?.getAttribute("aria-label")).toBe("1 more team member in this chat");
    expect(at("thread-faces-pop")).toBeNull();

    // Open the overflow popover, verify Kit is listed, and close on Escape returning focus to +1.
    await act(async () => at("thread-faces-more")!.click());
    expect(at("thread-faces-pop")).not.toBeNull();
    expect(at("thread-face-kit")?.textContent).toContain("Kit");
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(at("thread-faces-more")?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(at("thread-faces-more"));

    // Clicking Kit inside the overflow popover opens Kit's specialist page via openSpecialistPath.
    await act(async () => at("thread-faces-more")!.click());
    await act(async () => at("thread-face-kit")!.click());
    expect(activeSpecialistOrigin(SHOP)?.signedMemberId).toBe("kit");
  });

  it("opens the chat's row menu from ... and supports Pin and in-place Rename", async () => {
    await open();
    const more = at("thread-more")!;
    expect(more).not.toBeNull();
    await act(async () => more.click());
    expect(at("row-menu")).not.toBeNull();

    // Pin marks the exact same row key Recents uses.
    await act(async () => at("row-pin")!.click());
    expect(getRowMarks()[threadRowKey("buddy", CHAT)]?.pinned).toBeTypeOf("number");

    // Rename in place replaces the header title with the shared inline rename input and saves via thread.rename.
    await act(async () => more.click());
    await act(async () => at("row-rename")!.click());
    const input = at("row-rename-input") as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.value).toBe("Reply to the 3 customers");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Friday customer replies");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(at("row-rename-input")).toBeNull());
    expect(asked.find(([op]) => op === "thread.rename")?.[1]).toEqual({ bot: "buddy", thread: CHAT, title: "Friday customer replies", shop: SHOP });
    expect(document.activeElement).toBe(at("thread-more"));
  });

  it("restores focus to +N on Back from an overflow member, and preserves helper routing and task-row menu limits", async () => {
    await open({ givenMembers: ["nam", "pim", "ton", "kit"] });
    const key = threadKey("buddy", CHAT);
    await act(async () => at("thread-faces-more")!.click());
    await act(async () => at("thread-face-kit")!.click());
    const origin = activeSpecialistOrigin(SHOP)!;
    expect(origin.signedMemberId).toBe("kit");
    expect(origin.returnFocusSelector).toBe('[data-testid="thread-faces-more"]');

    const reopened = vi.fn();
    setChatRoute(key, { send: vi.fn(), interrupt: vi.fn(), approve: vi.fn(), clarify: vi.fn(), label: "Manut", open: reopened });
    act(() => root.unmount());
    returnToSource(origin, vi.fn());
    root = createRoot(host);
    store.dispatch({ type: "ui.thread", bot: "buddy", thread: CHAT });
    await act(async () => root.render(<ThreadChat bot={MANUT} thread={CHAT} />));
    expect(document.activeElement).toBe(at("thread-faces-more"));

    // For a helper, a member's face says it opens their main chat and does not record an owner-only specialist path.
    await open({ givenMembers: ["nam"], role: "helper" });
    expect(at("thread-face-nam")?.getAttribute("aria-label")).toBe("Open Nam's main chat");
    await act(async () => at("thread-face-nam")!.click());
    expect(activeSpecialistOrigin(SHOP)).toBeNull();

    // On a task row, Rename is unavailable with a reason and Delete is absent.
    await open({ row: { kind: "task" } });
    await act(async () => at("thread-more")!.click());
    expect(at("row-rename")?.getAttribute("aria-disabled")).toBe("true");
    expect(at("row-remove")).toBeNull();
  });

  it("cancels header rename on Escape back to ... and shows inline validation error on empty submit", async () => {
    await open();
    await act(async () => at("thread-more")!.click());
    await act(async () => at("row-rename")!.click());
    const input = at("row-rename-input") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "   ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(at("row-rename-error")).not.toBeNull();
    expect(at("row-rename-input")).not.toBeNull();

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(at("row-rename-input")).toBeNull();
    expect(document.activeElement).toBe(at("thread-more"));
  });

  it("collects deduplicated chat participants in first-seen order, updating jobId and splitting past MAX_HEADER_FACES", () => {
    const items = [
      { kind: "given" as const, id: "g1", member: "nam", work: "reply", job: { id: "j1", draft: false }, ts: 1 },
      { kind: "given" as const, id: "g2", member: "buddy", work: "reply", job: { id: "j-self", draft: false }, ts: 2 },
      { kind: "given" as const, id: "g3", member: "  ", work: "reply", job: { id: "j-empty", draft: false }, ts: 3 },
      { kind: "given" as const, id: "g4", member: "pim", work: "post", job: { id: "j2", draft: false }, ts: 4 },
      { kind: "given" as const, id: "g5", member: "nam", work: "reply", job: { id: "j3", draft: false }, ts: 5 },
      { kind: "given" as const, id: "g6", member: "ton", work: "books", job: { id: "j4", draft: false }, ts: 6 },
      { kind: "given" as const, id: "g7", member: "kit", work: "order", job: { id: "j5", draft: false }, ts: 7 },
    ];
    const res = chatParticipants(MANUT, items, [MANUT, NAM, PIM, TON, KIT]);
    expect(MAX_HEADER_FACES).toBe(4);
    expect(res.shown.map((p) => [p.id, p.owner, p.jobId])).toEqual([
      ["buddy", true, null],
      ["nam", false, "j3"],
      ["pim", false, "j2"],
      ["ton", false, "j4"],
    ]);
    expect(res.overflow.map((p) => [p.id, p.owner, p.jobId])).toEqual([["kit", false, "j5"]]);
  });

  it("shows each own chat's bound character independently of the workspace active character (item 383m)", async () => {
    const mali = await saveCharacter(SHOP, { ...draftFromPreset("sales_closer"), name: "Mali" });
    const fah = await saveCharacter(SHOP, { ...draftFromPreset("bookkeeper"), name: "Fah" });
    if (!mali.ok || !fah.ok) throw new Error("save failed");

    const chatA = "cht-char-a";
    const chatB = "cht-char-b";
    const chatManut = "cht-char-manut";
    setChatCharacterId(SHOP, threadKey("buddy", chatA), mali.character.id);
    setChatCharacterId(SHOP, threadKey("buddy", chatB), fah.character.id);
    setChatCharacterId(SHOP, threadKey("buddy", chatManut), null);
    // Reset active character (as after a restart) and verify each chat keeps its own pill.
    setActiveCharacterId(SHOP, null);

    try {
      store.dispatch({ type: "conn", status: "open" });
      store.dispatch({ type: "bots", bots: [MANUT, NAM, PIM, TON, KIT] });
      store.dispatch({ type: "shops", list: [{ id: SHOP, name: "Ban Khanom", owner: "Fon", role: "owner" }], current: SHOP, left: [] });
      for (const [id, title] of [
        [chatA, "Chat with Mali"],
        [chatB, "Chat with Fah"],
        [chatManut, "Chat with Manut"],
      ] as const) {
        store.dispatch({
          type: "thread.upsert",
          bot: "buddy",
          row: { thread: id, title, cwd: "", started_at: 1, running: false, needs: false, message_count: 2, kind: "chat" },
        });
      }

      await act(async () => {
        store.dispatch({ type: "ui.thread", bot: "buddy", thread: chatA });
        root.render(<ThreadChat bot={MANUT} thread={chatA} />);
      });
      expect(at("head-char-badge")?.textContent).toBe("Mali");

      // Switching workspace active character to Fah must not change chatA or chatManut.
      await act(async () => setActiveCharacterId(SHOP, fah.character.id));
      expect(at("head-char-badge")?.textContent).toBe("Mali");

      await act(async () => {
        store.dispatch({ type: "ui.thread", bot: "buddy", thread: chatB });
        root.render(<ThreadChat bot={MANUT} thread={chatB} />);
      });
      expect(at("head-char-badge")?.textContent).toBe("Fah");

      await act(async () => {
        store.dispatch({ type: "ui.thread", bot: "buddy", thread: chatManut });
        root.render(<ThreadChat bot={MANUT} thread={chatManut} />);
      });
      expect(at("head-char-badge")).toBeNull();

      // Reopening chatA after switching away keeps Mali.
      await act(async () => {
        store.dispatch({ type: "ui.thread", bot: "buddy", thread: chatA });
        root.render(<ThreadChat bot={MANUT} thread={chatA} />);
      });
      expect(at("head-char-badge")?.textContent).toBe("Mali");
    } finally {
      await act(async () => {
        for (const id of [chatA, chatB, chatManut]) {
          store.dispatch({ type: "chat.forget", bot: threadKey("buddy", id) });
          store.dispatch({ type: "thread.gone", bot: "buddy", thread: id });
        }
      });
    }
  });
});
