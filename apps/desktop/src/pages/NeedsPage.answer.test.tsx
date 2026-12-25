// @vitest-environment jsdom
// Answering on Needs you (item 380d; docs/design/redesign/flows/approvals.md, "Needs you"): each ask is its whole card, the oldest first, and is
// answered here once, by the way its chat answers it. The page is the real one on the app's own store, so the card, the settlement and the
// count are the app's. What an ended ask leaves, where the focus goes, which presses are not taken, what a helper sees when their access
// changes, and how the list keeps still are each checked here; e2e/needs-answer.spec.ts checks the same rules in a browser, where cards have a
// place on the screen. The rules as plain functions are in needsStates.test.ts, the page's reads in NeedsPage.live.test.tsx.
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { reloadAnswers } from "../app/answers";
import Cards from "../chat/cards/Cards.slot";
import { OPENED_HOLD_MS } from "../chat/cards/MessageBox";
import { clearOperationLedger, recordOperation } from "../chat/cards/reconcileOp";
import { settleApproval } from "../chat/cards/respond";
import { setLang } from "../i18n";
import type { ApprovalChoice, AskShop, Bot } from "../lib/protocol";
import { pinComputerZone } from "../lib/zone";
import { getStore, selectAsks, type ApprovalItem, type ClarifyItem } from "../state/store";
import { holdAsks, resetAskDisplay } from "../windows/askDisplay";
import { buildAccessSnapshot, clearHelperPlaceCache, rememberHelperPlace, type HelperAccessSnapshot } from "./helperAccess";
import { askRowKey, type AsksRead } from "./needsStates";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const box = vi.hoisted(() => ({ read: "ready" as string, byItself: new Set<string>(), offline: false }));
vi.mock("./needsHooks", async (original) => ({ ...(await original<typeof import("./needsHooks")>()), useAsksRead: () => box.read as AsksRead }));
vi.mock("../code/kitAsks", async (original) => ({
  ...(await original<typeof import("../code/kitAsks")>()),
  kitAnswered: (chat: string, id: string) => (box.byItself.has(`${chat}:${id}`) ? { by: "reads" as const } : undefined),
}));
vi.mock("../runtime/link", async (original) => ({ ...(await original<object>()), useShowingCache: () => box.offline }));
vi.mock("../ui", async (original) => ({
  ...(await original<typeof import("../ui")>()),
  Avatar: ({ bot, size }: { bot: string; size: number }) => <i data-testid="face" data-who={bot} data-size={size} />,
  DrawnFace: ({ state, size }: { state: string; size: number }) => <i data-testid="drawn-face" data-state={state} data-size={size} />,
}));

const { NeedsPage, NeedsView, needRows } = await import("./NeedsPage");

const AT = Date.UTC(2026, 11, 11, 7, 0, 0); // 14:00 on 11 December in Bangkok
const TEAM = ["buddy", "nam", "pim", "ton", "kit"];
const named = (name: string): Bot => ({ name, display_name: name[0].toUpperCase() + name.slice(1), is_default: name === "buddy", model: "m", provider: "p", description: "", status: "online", running: false });
const HELPED: AskShop = { id: "pilot:b", name: "Ran Pa Noi", owner: "Noi", role: "helper" };
const OWNED: AskShop = { id: "pilot:a", name: "Northlight Studio", owner: "Fon", role: "owner" };

type Over = Record<string, unknown>;
const memory = new Map<string, string>();
let host: HTMLDivElement;
let root: Root;
let answers: [string, ApprovalChoice][];

const store = () => getStore();
const dispatch = (action: Parameters<ReturnType<typeof getStore>["dispatch"]>[0]) => act(() => store().dispatch(action));
/** A reply that waits since `min` minutes ago, with what `over` says in place of it. */
const ask = (bot: string, id: string, min: number, over: Over = {}) =>
  dispatch({
    type: "event",
    now: AT,
    ev: { event: "approval.request", bot, request_id: id, title: `Reply ${id}`, command: `Send on LINE: “Words of ${id}.”`, how: "Send on LINE", words: `Words of ${id}.`, revision: 1, choices: ["once", "deny"], kind: "reply", asked_at: AT / 1000 - min * 60, ...over } as never,
  });
const question = (bot: string, id: string, min: number, over: Over = {}) =>
  dispatch({ type: "event", now: AT - min * 60_000, ev: { event: "clarify.request", bot, request_id: id, question: `Question ${id}?`, choices: ["One", "Two"], ...over } as never });
const end = (bot: string, id: string, reason: "timeout" | "cancelled" | "resolved") => dispatch({ type: "event", now: AT, ev: { event: "prompt.expired", bot, request_id: id, reason } });
const itemOf = (bot: string, id: string) => store().getState().chats[bot].items.find((i): i is ApprovalItem => i.kind === "approval" && i.request_id === id)!;

const q = <T extends HTMLElement = HTMLElement>(id: string, at: ParentNode = host) => at.querySelector<T>(`[data-testid="${id}"]`);
const all = (id: string, at: ParentNode = host) => [...at.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
/** The page's row for one ask, by its chat and its request. */
const li = (bot: string, id: string) => [...host.querySelectorAll<HTMLElement>("li[data-ask]")].find((el) => el.dataset.ask?.startsWith(`${bot}:`) && el.dataset.ask.endsWith(`-${id}`))!;
const card = (bot: string, id: string) => li(bot, id).querySelector<HTMLElement>("[data-need-stop]")!;
const button = (bot: string, id: string, choice: string) => li(bot, id).querySelector<HTMLButtonElement>(`[data-choice="${choice}"]`)!;
/** What each row is, from the top: the request id, with "-" where it is over. */
const order = () => [...host.querySelectorAll<HTMLElement>("li[data-ask]")].map((el) => `${el.querySelector('[data-testid="needs-ended"]') ? "-" : ""}${el.dataset.ask!.replace(/^.*?-/, "")}`);

const open = () => act(async () => root.render(<NeedsPage />));
/** Types `words` over what a field holds. */
const type = (field: HTMLInputElement | HTMLTextAreaElement, words: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
/** A press the pointer makes, which says how many clicks in a row it was. It gives the button no focus, as WebKit does not. */
const point = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent("click", { detail: 1, bubbles: true, cancelable: true })));
/** A press the keyboard makes on the control that has the focus: the browser sends it as a click no pointer made. */
const enter = async (el: HTMLElement) => {
  act(() => el.focus());
  await act(async () => el.click());
};
const key = async (k: string, at: Element, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more });
  await act(async () => void at.dispatchEvent(e));
  return e;
};
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
/** Until presses are taken: every card has been where it is for the moment they are held. */
const settle = () => pass(OPENED_HOLD_MS);

// the times on the page are the computer's own, so the tests give it the zone that a helper's hours are kept in
const zoneBefore = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Asia/Bangkok";
});
afterAll(() => {
  if (zoneBefore === undefined) delete process.env.TZ;
  else process.env.TZ = zoneBefore;
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AT);
  setLang("en");
  pinComputerZone("Asia/Bangkok");
  memory.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) });
  reloadAnswers();
  clearOperationLedger();
  box.read = "ready";
  box.byItself.clear();
  box.offline = false;
  answers = [];
  store().dispatch({ type: "bots", bots: TEAM.map(named) });
  vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice, bot) => {
    answers.push([id, choice]);
    store().dispatch({ type: "approval.resolved", bot: bot!, request_id: id, choice, resolvedAt: AT });
    return { ok: true };
  });
  vi.spyOn(store().actions, "respondClarify").mockImplementation(async (id, answer, bot) => {
    answers.push([id, answer as ApprovalChoice]);
    store().dispatch({ type: "clarify.resolved", bot: bot!, request_id: id, answer: String(answer) });
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.querySelectorAll("[data-stray]").forEach((el) => el.remove());
  resetAskDisplay();
  clearOperationLedger();
  clearHelperPlaceCache();
  for (const bot of [...TEAM, "agent:s1"]) store().dispatch({ type: "chat.forget", bot });
  store().dispatch({ type: "shops", list: [], current: null, left: [] });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("what waits", () => {
  it("is each ask's whole card, the oldest first, saying whose it is and since when, with a line over them that says how many", async () => {
    ask("pim", "late", 5);
    ask("nam", "early", 90, { member: "Nam", recipient: "Khun Anong" });
    question("ton", "mid", 30);
    await open();
    expect(order()).toEqual(["early", "mid", "late"]);
    expect(text(q("needs-live"))).toBe("3 waiting, oldest first");
    expect(q("needs-live")!.className).toBe("needs-count");
    const first = card("nam", "early");
    // the words that would be sent, to whom, and what may be answered: all of it is here
    expect(text(q("card-message-words", first))).toBe("Words of early.");
    expect(text(q("card-recipient", first))).toContain("Khun Anong");
    expect([...first.querySelectorAll("button")].map((b) => b.textContent || b.getAttribute("aria-label"))).toEqual(["Send it", "Change", "Not now", "Open the chat", "More choices"]);
    // the face at the card's size, and under what is asked who asks and since when, once: the chat's own "From Nam" is not said again
    expect(first.querySelector<HTMLElement>('.card-head [data-testid="face"]')!.dataset).toMatchObject({ who: "nam", size: "44" });
    expect(text(q("card-since", first))).toBe("Nam · Waiting since 12:30");
    expect(q("card-member", first)).toBeNull();
    expect(text(q("card-since", card("ton", "mid")))).toBe("Ton · Waiting since 13:30");
    // what a screen reader hears of the card: what is asked, then that line
    expect(first.getAttribute("aria-label")).toBe("Reply early");
    expect(document.getElementById(first.getAttribute("aria-describedby")!)).toBe(q("card-since", first));
  });

  it("says only how many when one waits, and says nothing of how many until every member's chat was read", async () => {
    ask("nam", "a", 3);
    box.read = "loading";
    await open();
    expect(order()).toEqual(["a"]);
    expect(text(q("needs-live"))).toBe("");
    box.read = "ready";
    await open();
    expect(text(q("needs-live"))).toBe("1 waiting");
    box.read = "failed";
    await open();
    expect(text(q("needs-live"))).toBe("");
    expect(order()).toEqual(["a"]);
  });

  it("names whose workspace each is where there are several, and draws another workspace's member in their own look, not the state of the one here", async () => {
    const shop = (id: string, name: string): AskShop => ({ id, name, owner: "Fon", role: "owner" });
    dispatch({ type: "shops", list: [shop("a", "Ban Khanom"), shop("b", "Ran Pa Noi")], current: "a", left: [] });
    ask("buddy", "here", 9, { member: "Nam", member_id: "nam", shop: shop("a", "Ban Khanom") });
    ask("buddy", "there", 5, { member: "Nam", member_id: "nam", shop: shop("b", "Ran Pa Noi") });
    await open();
    expect(text(q("card-since", card("buddy", "here")))).toBe("Nam · Ban Khanom · Waiting since 13:51");
    expect(text(q("card-since", card("buddy", "there")))).toBe("Nam · Ran Pa Noi · Waiting since 13:55");
    expect(q("card-shop")).toBeNull();
    expect(q("face", li("buddy", "here"))!.dataset.who).toBe("nam");
    expect(q("face", li("buddy", "there"))).toBeNull();
    expect(q("drawn-face", li("buddy", "there"))!.dataset).toMatchObject({ state: "ask", size: "44" });
  });

  it("masks a key and marks a character that does not show in a member's name, as its chat's card does", async () => {
    ask("buddy", "a", 1, { member: "Nam\u202Epostgres://admin:hunter2@db" });
    await open();
    expect(text(q("card-since"))).not.toContain("hunter2");
    expect(q("card-since")!.textContent).not.toContain("\u202E");
  });

  it("asks nothing for a request to read photos here: a row opens its chat, where that card is", async () => {
    ask("nam", "photos", 2, { kind: "photo_read", words: undefined, revision: undefined, how: undefined, title: "Read photos", command: `photo_read:${JSON.stringify({ jobId: "j", folderPath: "/Users/fon/Pictures/Menu", purpose: "Pick a menu photo", durationMs: 300_000 })}` });
    const jump = vi.spyOn(store().actions, "jumpToAsk").mockResolvedValue();
    await open();
    const row = li("nam", "photos");
    expect(row.querySelector(".card")).toBeNull();
    expect(text(row)).toContain("Pick a menu photo");
    expect(row.querySelector("[data-choice]")).toBeNull();
    await enter(q("needs-look", row)!);
    expect(jump).toHaveBeenCalledExactlyOnceWith("nam", itemOf("nam", "photos").id);
  });

  it("asks nothing for one it cannot read either, and never draws it as an approval that a press would say yes to", async () => {
    const photos = (id: string, min: number, over: Over) => ask("nam", id, min, { words: undefined, revision: undefined, how: undefined, title: "Read photos", ...over });
    // a folder that is not a whole path, another operation, a request that is no request, and one that only says what it is
    photos("a", 9, { kind: "photo_read", command: `photo_read:${JSON.stringify({ jobId: "j", folderPath: "Pictures/Menu" })}` });
    photos("b", 7, { kind: "photo_read", command: `photo_read:${JSON.stringify({ jobId: "j", folderPath: "/Users/fon/Pictures/Menu", operation: "photo_write" })}` });
    photos("c", 5, { kind: undefined, command: "photo_read:{" });
    photos("d", 3, { kind: "photo_read", command: "" });
    await open();
    expect(order()).toEqual(["a", "b", "c", "d"]);
    expect(host.querySelectorAll(".card, [data-choice]")).toHaveLength(0);
    expect(all("needs-look")).toHaveLength(4);
  });

  it("does not have each card say that it came, as a card in a chat does: the line over them says how many wait", async () => {
    ask("nam", "a", 3);
    await open();
    expect(all("card-live").map(text)).toEqual([""]);
    await act(async () => root.render(<Cards bot="nam" item={itemOf("nam", "a")} />));
    expect(text(q("card-live"))).not.toBe("");
  });
});

describe("an answer given here", () => {
  it("is the ask's one answer, given by its card as in its chat, and is counted as the person's", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    await open();
    await settle();
    await point(button("nam", "a", "once"));
    expect(answers).toEqual([["a", "once"]]);
    expect(store().actions.respondApproval).toHaveBeenCalledWith("a", "once", "nam", undefined, undefined, 1);
    expect(itemOf("nam", "a").resolved).toBe("once");
    expect(text(q("needs-answered"))).toBe("You answered 1 today.");
  });

  it("leaves the card's own line in its place, with who asked, until the page is left", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    ask("ton", "c", 1);
    await open();
    await settle();
    await point(button("pim", "b", "deny"));
    expect(order()).toEqual(["a", "-b", "c"]);
    expect(text(q("card-line", li("pim", "b")))).toBe("✕Not approved · 14:00 · Pim · Send on LINE: “Words of b.”");
    expect(li("pim", "b").querySelector("button")).toBeNull();
    expect(text(q("needs-live"))).toBe("2 waiting, oldest first");
    await act(async () => root.render(null));
    await open();
    expect(order()).toEqual(["a", "c"]);
  });

  it("says that nothing needs them under the lines that are left, once the last one is answered", async () => {
    ask("nam", "a", 9);
    await open();
    await settle();
    await point(button("nam", "a", "once"));
    expect(order()).toEqual(["-a"]);
    expect(text(q("needs-live"))).toBe("Nothing needs you");
    expect(q("needs-live")!.className).toBe("vh");
    expect(text(q("needs-empty"))).toContain("Nothing needs you");
    expect(q("needs-answered")!.parentElement).toBe(q("needs-empty"));
    // the list is no longer what waits for an answer
    expect(host.querySelector("ul.needs")!.hasAttribute("aria-label")).toBe(false);
  });

  it("keeps what became of an ask that ended without the person, and what its line still offers", async () => {
    const again = vi.spyOn(store().actions, "askAgain").mockResolvedValue({ ok: true, requestId: "a2" });
    ask("nam", "a", 9, { ask_again: true });
    ask("pim", "b", 5);
    await open();
    end("nam", "a", "timeout");
    end("pim", "b", "resolved");
    expect(order()).toEqual(["-a", "-b"]);
    expect(text(q("card-line", li("nam", "a")))).toContain("Timed out");
    expect(q("needs-answered")).toBeNull();
    await enter(q("card-ask-again", li("nam", "a"))!);
    expect(again).toHaveBeenCalledExactlyOnceWith("a", "nam");
    // the new ask is a card of its own, where the time it was asked puts it
    ask("nam", "a2", 0);
    expect(order()).toEqual(["-a", "-b", "a2"]);
    expect(text(q("card-asked-again", li("nam", "a")))).toBe("Asked again");
    expect(document.activeElement).toBe(q("card-asked-again"));
  });

  it("leaves no line of an ask the person's own setting answered by itself", async () => {
    ask("kit", "read", 3);
    ask("nam", "a", 2);
    await open();
    box.byItself.add("kit:read");
    dispatch({ type: "approval.resolved", bot: "kit", request_id: "read", choice: "once", resolvedAt: AT });
    expect(order()).toEqual(["a"]);
  });

  it("keeps a send that was refused as its card, with the reason and the words to copy, and the focus on it", async () => {
    vi.mocked(store().actions.respondApproval).mockImplementation(async (id, choice, bot) => {
      store().dispatch({ type: "approval.resolved", bot: bot!, request_id: id, choice, resolvedAt: AT, sendFailed: "LINE couldn't send this" });
      return { ok: true };
    });
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    await open();
    await enter(button("nam", "a", "once"));
    const failed = q("card-send-failed", li("nam", "a"))!;
    expect(document.activeElement).toBe(failed);
    expect(text(q("card-send-failed-reason", failed))).toContain("LINE couldn't send this");
    // whose it is, and no longer since when it waits
    expect(text(q("card-since", failed))).toBe("Nam");
    expect([...failed.querySelectorAll("button")].map(text)).toEqual(["Copy the text", "Open the chat"]);
    expect(order()).toEqual(["-a", "b"]);
  });

  it("offers Check status, and no answer, for a send whose answer was lost, and checking sends nothing", async () => {
    recordOperation({ operationId: "a", requestId: "a", revision: 1, bot: "nam", stage: "unknown" });
    vi.spyOn(store().actions, "rereadAsks").mockResolvedValue(true);
    ask("nam", "a", 9);
    await open();
    expect(text(q("card-unconfirmed-op", li("nam", "a")))).toBe("Outcome unconfirmed · Check status before trying again");
    expect(button("nam", "a", "once").disabled).toBe(true);
    expect(button("nam", "a", "deny").disabled).toBe(true);
    expect(q("needs-restricted")).toBeNull();
    // Review leads to the same answer, so the menu holds it with the reason
    await enter(q("card-more", li("nam", "a"))!);
    expect(q("card-review")!.getAttribute("aria-disabled")).toBe("true");
    await enter(q("card-check-status", li("nam", "a"))!);
    expect(text(q("card-unconfirmed-op", li("nam", "a")))).toBe("Still unconfirmed. Nothing was sent again.");
    expect(answers).toEqual([]);
  });

  it("offers no answer while its own window has the ask, or while this computer is offline, and still opens the chat", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    await open();
    act(() => void holdAsks("nam"));
    // the ask neither appears twice nor leaves the list that counts it
    expect(order()).toEqual(["a", "b"]);
    expect(text(q("card-message-words", li("nam", "a")))).toBe("Words of a.");
    expect(q("card-elsewhere", li("nam", "a"))).not.toBeNull();
    expect(li("nam", "a").querySelector("[data-choice]")).toBeNull();
    expect(q("needs-open", li("nam", "a"))).not.toBeNull();
    box.offline = true;
    await open();
    expect(button("pim", "b", "once").disabled).toBe(true);
    expect(q<HTMLButtonElement>("needs-open", li("pim", "b"))!.disabled).toBe(false);
  });
});

describe("Open the chat", () => {
  it("goes to the ask in its chat, and leaves the chat's card the focus it is asked for", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    const jump = vi.spyOn(store().actions, "jumpToAsk").mockResolvedValue();
    await open();
    await settle();
    await point(q("needs-open", li("pim", "b"))!);
    expect(jump).toHaveBeenCalledExactlyOnceWith("pim", itemOf("pim", "b").id);
    jump.mockRestore();
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    // the request to show it in its chat is made while this page is still here: this page's card must not take it as its own
    await act(async () => store().actions.jumpToAsk("pim", itemOf("pim", "b").id));
    expect(scrolled).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
    await act(async () => root.render(<Cards bot="pim" item={itemOf("pim", "b")} />));
    expect(document.activeElement).toBe(q("card-approval"));
    expect(scrolled).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  it("is not offered while the words are being changed, which leaving would lose", async () => {
    ask("nam", "a", 9);
    await open();
    await enter(q("card-change", li("nam", "a"))!);
    expect(q("card-change-words", li("nam", "a"))).not.toBeNull();
    expect(q("needs-open", li("nam", "a"))).toBeNull();
  });
});

describe("where the focus goes", () => {
  /** A chat's box in the same document, where a card in a chat hands the focus when nothing else waits. */
  const composer = () => {
    const el = document.createElement("textarea");
    el.dataset.testid = "composer";
    el.dataset.stray = "";
    document.body.append(el);
    return el;
  };

  it("is the card below when an ask is answered, never back at the top, and the last one's own line", async () => {
    const chatBox = composer();
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    ask("ton", "c", 1);
    await open();
    const seen = vi.fn();
    card("ton", "c").scrollIntoView = seen;
    await enter(button("pim", "b", "once"));
    expect(document.activeElement).toBe(card("ton", "c"));
    // brought into view, and no further than that
    expect(seen).toHaveBeenCalledExactlyOnceWith({ block: "nearest" });
    await enter(button("ton", "c", "once"));
    expect(document.activeElement).toBe(q("card-line", li("ton", "c")));
    expect(document.activeElement).not.toBe(chatBox);
    expect(order()).toEqual(["a", "-b", "-c"]);
  });

  it("is the card below when a question is answered, by its number, by its button, or by words", async () => {
    question("nam", "a", 9);
    question("pim", "b", 5, { choices: undefined });
    question("ton", "c", 3, { questions: [{ qid: "x", question: "How many?" }, { qid: "y", question: "Who packs?" }] });
    ask("kit", "d", 1);
    await open();
    await settle();
    card("nam", "a").focus();
    await key("2", card("nam", "a"));
    expect(answers).toEqual([["a", "Two"]]);
    expect(document.activeElement).toBe(card("pim", "b"));
    const field = li("pim", "b").querySelector<HTMLInputElement>("input.card-in")!;
    field.focus();
    await type(field, "Fon does.");
    await act(async () => li("pim", "b").querySelector("form")!.requestSubmit());
    expect(answers[1]).toEqual(["b", "Fon does."]);
    expect(document.activeElement).toBe(card("ton", "c"));
    await enter(li("ton", "c").querySelector<HTMLButtonElement>('button[type="submit"]')!);
    expect(answers).toHaveLength(3);
    expect(document.activeElement).toBe(card("kit", "d"));
    expect(text(q("card-line", li("nam", "a")))).toBe("✓Answered: Two · Nam · Question a?");
  });

  it("is the card below when a pointer answered a question, which in some browsers gives the button it pressed no focus", async () => {
    question("nam", "a", 9, { multi_select: true });
    question("pim", "b", 5, { questions: [{ qid: "x", question: "How many?" }, { qid: "y", question: "Who packs?" }] });
    ask("ton", "c", 1);
    await open();
    await settle();
    await point(li("nam", "a").querySelector(".iv-chip")!);
    // the person was at another card since, and the press on Answer takes the focus from it and gives it to nothing
    card("ton", "c").focus();
    card("ton", "c").blur();
    await point(li("nam", "a").querySelector(".card-btn.primary")!);
    expect(answers).toHaveLength(1);
    expect(document.activeElement).toBe(card("pim", "b"));
    await settle();
    // several questions, sent as they are, with no field touched
    card("ton", "c").focus();
    card("ton", "c").blur();
    await point(li("pim", "b").querySelector(".card-btn.primary")!);
    expect(answers).toHaveLength(2);
    expect(document.activeElement).toBe(card("ton", "c"));
  });

  it("is the card below when the ask they are at ends by itself, and the page is not scrolled for it", async () => {
    ask("nam", "a", 9);
    question("pim", "b", 5);
    ask("ton", "c", 1);
    await open();
    const seen = vi.fn();
    card("pim", "b").scrollIntoView = seen;
    card("ton", "c").scrollIntoView = seen;
    button("nam", "a", "once").focus();
    end("nam", "a", "timeout");
    expect(document.activeElement).toBe(card("pim", "b"));
    end("pim", "b", "timeout");
    expect(document.activeElement).toBe(card("ton", "c"));
    expect(seen).not.toHaveBeenCalled();
  });

  it("stays on nothing when they had pressed on blank space before the ask ended", async () => {
    ask("nam", "a", 9);
    question("pim", "b", 5);
    ask("ton", "c", 1);
    await open();
    for (const [bot, id] of [["nam", "a"], ["pim", "b"]]) {
      card(bot, id).focus();
      // a press on blank space takes the focus from the card and gives it to nothing
      card(bot, id).blur();
      end(bot, id, "timeout");
      expect(document.activeElement).toBe(document.body);
    }
  });

  it("does not take an answer that was refused for theirs when the ask ends by itself later", async () => {
    vi.mocked(store().actions.respondApproval).mockResolvedValue({ ok: false, code: "consent_required" });
    vi.mocked(store().actions.respondClarify).mockResolvedValue(undefined);
    ask("nam", "a", 9);
    question("pim", "b", 5);
    question("ton", "c", 3, { questions: [{ qid: "x", question: "How many?" }, { qid: "y", question: "Who packs?" }] });
    ask("kit", "d", 1);
    await open();
    await settle();
    await point(button("nam", "a", "once"));
    await point(li("pim", "b").querySelector(".iv-chip")!);
    await point(li("ton", "c").querySelector(".card-btn.primary")!);
    // each says why, and still waits
    expect(host.querySelectorAll(".card-err")).toHaveLength(3);
    expect(order()).toEqual(["a", "b", "c", "d"]);
    // then a press on blank space, and nothing has the focus
    (document.activeElement as HTMLElement).blur();
    for (const [bot, id] of [["nam", "a"], ["pim", "b"], ["ton", "c"]]) {
      end(bot, id, "timeout");
      expect(document.activeElement).toBe(document.body);
    }
  });

  it("does not take the phone's answer for theirs while they change the words here, and does take Save and send", async () => {
    vi.spyOn(store().actions, "reviseApproval").mockImplementation(async (id, words, revision, bot) => {
      store().dispatch({ type: "approval.revised", bot: bot!, request_id: id, revision: revision + 1, words, command: `Send on LINE: “${words}”` });
      return { ok: true, revision: revision + 1 };
    });
    const onPhone = (bot: string, id: string) => dispatch({ type: "approval.resolved", bot, request_id: id, choice: "once", resolvedAt: AT, by: "Fon's iPhone", via: "phone" });
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    ask("ton", "c", 3);
    ask("kit", "d", 1);
    await open();
    const seen = vi.fn();
    for (const [bot, id] of [["pim", "b"], ["ton", "c"], ["kit", "d"]]) card(bot, id).scrollIntoView = seen;
    await enter(q("card-change", li("nam", "a"))!);
    onPhone("nam", "a");
    expect(text(q("card-line", li("nam", "a")))).toContain("Answered on your phone");
    expect(document.activeElement).toBe(card("pim", "b"));
    // a Save and send that was refused is no answer of theirs either, and they have pressed on blank space since
    vi.mocked(store().actions.reviseApproval).mockResolvedValueOnce({ ok: false, code: "changed" });
    await enter(q("card-change", li("pim", "b"))!);
    await act(async () => q<HTMLFormElement>("card-change-form", li("pim", "b"))!.requestSubmit());
    expect(q("card-change-err", li("pim", "b"))).not.toBeNull();
    q("card-change-words", li("pim", "b"))!.blur();
    onPhone("pim", "b");
    expect(document.activeElement).toBe(document.body);
    expect(seen).not.toHaveBeenCalled();
    await enter(q("card-change", li("ton", "c"))!);
    await act(async () => q<HTMLFormElement>("card-change-form", li("ton", "c"))!.requestSubmit());
    expect(answers).toEqual([["c", "once"]]);
    expect(document.activeElement).toBe(card("kit", "d"));
    expect(seen).toHaveBeenCalledExactlyOnceWith({ block: "nearest" });
  });

  it("waits for what became of the answers to several questions that ended meanwhile, in a chat too", async () => {
    const several = { questions: [{ qid: "x", question: "How many?" }, { qid: "y", question: "Who packs?" }] };
    let finish!: () => void;
    vi.mocked(store().actions.respondClarify).mockImplementation(() => new Promise<void>((done) => (finish = done)));
    const taken = (bot: string, id: string) => store().dispatch({ type: "clarify.resolved", bot, request_id: id, answer: "Two, Nam" });
    question("nam", "a", 9, several);
    question("pim", "b", 5, several);
    ask("ton", "c", 1);
    await open();
    const seen = vi.fn();
    for (const [bot, id] of [["pim", "b"], ["ton", "c"]]) card(bot, id).scrollIntoView = seen;

    // the first is not taken: it closes as the ask that ended by itself, and the page stays where the person reads
    await enter(li("nam", "a").querySelector<HTMLElement>(".card-btn.primary")!);
    end("nam", "a", "timeout");
    expect(q("card-interview", li("nam", "a"))).not.toBeNull();
    expect(q("card-line", li("nam", "a"))).toBeNull();
    await act(async () => finish());
    expect(text(q("card-line", li("nam", "a")))).toContain("Timed out");
    expect(document.activeElement).toBe(card("pim", "b"));
    expect(seen).not.toHaveBeenCalled();

    // the second is: it closes as the person's own answer, and the next card comes into view
    await enter(li("pim", "b").querySelector<HTMLElement>(".card-btn.primary")!);
    end("pim", "b", "timeout");
    await act(async () => {
      taken("pim", "b");
      finish();
    });
    expect(text(q("card-line", li("pim", "b")))).toContain("Answered: Two, Nam");
    expect(document.activeElement).toBe(card("ton", "c"));
    expect(seen).toHaveBeenCalledExactlyOnceWith({ block: "nearest" });

    question("kit", "d", 0, several);
    const chat = () => act(async () => root.render(<Cards bot="kit" item={store().getState().chats.kit.items.at(-1) as ClarifyItem} />));
    await chat();
    await enter(host.querySelector<HTMLElement>(".card-btn.primary")!);
    end("kit", "d", "timeout");
    await chat();
    expect(q("card-interview")).not.toBeNull();
    await act(async () => finish());
    expect(q("card-interview")).toBeNull();
    expect(text(q("card-line"))).toContain("Timed out");
  });

  it("is left alone when a question is answered in its chat, as it was before", async () => {
    question("nam", "a", 9);
    question("pim", "b", 5);
    const inChat = (bot: string) => store().getState().chats[bot].items.at(-1) as ClarifyItem;
    const chat = () => act(async () => root.render(<div data-testid="timeline">{["nam", "pim"].map((bot) => <Cards key={bot} bot={bot} item={inChat(bot)} />)}</div>));
    await chat();
    await enter(q("card-clarify")!.querySelector<HTMLButtonElement>(".iv-chip")!);
    await chat();
    expect(text(q("card-line"))).toContain("Answered: One");
    expect(document.activeElement).toBe(document.body);
  });

  it("goes on in a chat as before, where an approval that had it hands it on even after it went to nothing", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    const chat = () => act(async () => root.render(<div data-testid="timeline">{[["nam", "a"], ["pim", "b"]].map(([bot, id]) => <Cards key={bot} bot={bot} item={itemOf(bot, id)} />)}</div>));
    await chat();
    const [first, second] = all("card-approval");
    first.focus();
    first.blur();
    end("nam", "a", "timeout");
    await chat();
    expect(text(q("card-line"))).toContain("Timed out");
    expect(document.activeElement).toBe(second);
  });

  it("stays where the person has put it since, whatever ends", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    await open();
    const elsewhere = composer();
    elsewhere.focus();
    end("nam", "a", "cancelled");
    expect(document.activeElement).toBe(elsewhere);
    card("pim", "b").focus();
    dispatch({ type: "event", now: AT, ev: { event: "prompt.expired", bot: "pim", request_id: "b", reason: "timeout" } });
    expect(document.activeElement).toBe(q("card-line", li("pim", "b")));
  });

  it("stays in the words being changed when their ask ends, which are kept there with why", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    await open();
    await enter(q("card-change", li("nam", "a"))!);
    const words = q<HTMLTextAreaElement>("card-change-words")!;
    expect(document.activeElement).toBe(words);
    await type(words, "Better words.");
    end("nam", "a", "timeout");
    expect(order()).toEqual(["-a", "b"]);
    const kept = q<HTMLTextAreaElement>("card-change-words")!;
    expect(kept.value).toBe("Better words.");
    expect(document.activeElement).toBe(kept);
    expect(q<HTMLButtonElement>("card-change-save")!.disabled).toBe(true);
  });

  it("is what took the place of Check status, once it is known what became of the send", async () => {
    const known = (bot: string, id: string, more: Over) => dispatch({ type: "event", now: AT, ev: { event: "approval.delivery", bot, request_id: id, at: AT, ...more } as never });
    vi.mocked(store().actions.respondApproval).mockImplementation(async (id, choice, bot) => {
      store().dispatch({ type: "approval.resolved", bot: bot!, request_id: id, choice, resolvedAt: AT, delivery: "unknown" });
      return { ok: true };
    });
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    ask("ton", "c", 1);
    await open();
    await enter(button("nam", "a", "once"));
    await enter(button("pim", "b", "once"));
    q("card-check-status", li("nam", "a"))!.focus();
    known("nam", "a", { delivery: "failed", reason: "LINE couldn't send this" });
    expect(document.activeElement).toBe(q("card-send-failed", li("nam", "a")));
    q("card-check-status", li("pim", "b"))!.focus();
    known("pim", "b", { delivery: "sent" });
    expect(text(q("card-line", li("pim", "b")))).toContain("Sent");
    expect(document.activeElement).toBe(q("card-line", li("pim", "b")));
  });

  it("is the card's again at once when a control in it goes by itself, not when the page is next drawn", async () => {
    dispatch({ type: "shops", list: [HELPED], current: HELPED.id, left: [] });
    ask("buddy", "a", 9, { shop: HELPED, choices: [], pass_on: true, kind: "money", words: undefined, revision: undefined, how: undefined });
    await open();
    await enter(q("card-ask-owner")!);
    const note = q("card-pass-note")!;
    expect(document.activeElement).toBe(note);
    const given = vi.spyOn(card("buddy", "a"), "focus");
    // Esc closes the note, which only the card knows: the page is not drawn for it
    await key("Escape", note);
    expect(q("card-pass-note")).toBeNull();
    expect(document.activeElement).toBe(card("buddy", "a"));
    // and does not scroll for it: the card is where it was
    expect(given).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  });
});

describe("a press that lands as the cards move", () => {
  it("is not taken when a pointer made it: a double press answers one ask, and the next needs a press of its own", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    await open();
    await settle();
    await point(button("nam", "a", "once"));
    await point(button("pim", "b", "once"));
    await pass(OPENED_HOLD_MS - 1);
    await point(button("pim", "b", "once"));
    expect(answers).toEqual([["a", "once"]]);
    await pass(1);
    await point(button("pim", "b", "once"));
    expect(answers).toEqual([["a", "once"], ["b", "once"]]);
  });

  it("is taken once the cards were still, also where React mounts the page twice, as its strict mode does", async () => {
    ask("nam", "a", 9);
    await act(async () => root.render(<StrictMode><NeedsPage /></StrictMode>));
    await settle();
    await point(button("nam", "a", "once"));
    expect(answers).toEqual([["a", "once"]]);
  });

  it("is not taken on a card that has only just come, however it came", async () => {
    ask("nam", "a", 9);
    await open();
    await point(button("nam", "a", "once"));
    expect(answers).toEqual([]);
    await settle();
    ask("pim", "b", 5);
    await point(button("pim", "b", "once"));
    expect(answers).toEqual([]);
    // the card that was here before it has not moved, so its press is taken
    await point(button("nam", "a", "deny"));
    expect(answers).toEqual([["a", "deny"]]);
  });

  it("is not taken on a card that something above it pushed down, and is on one that stands where it did", async () => {
    ask("nam", "a", 3);
    ask("pim", "b", 2);
    await open();
    // a page with places: each card where the test says it is, in a list that starts 40 px down the window
    const at = { a: 0, b: 300, list: 40 };
    vi.spyOn(q("needs-col")!, "getBoundingClientRect").mockImplementation(() => ({ top: at.list }) as DOMRect);
    vi.spyOn(li("nam", "a"), "getBoundingClientRect").mockImplementation(() => ({ top: at.list + at.a }) as DOMRect);
    vi.spyOn(li("pim", "b"), "getBoundingClientRect").mockImplementation(() => ({ top: at.list + at.b }) as DOMRect);
    // a press beside the buttons, so that the page has seen where each card is
    await point(button("nam", "a", "deny").parentElement!);
    await settle();

    // an editor opened in the card above: the second is lower by its height, and the press meant for what was there is not taken
    at.b = 420;
    await point(button("pim", "b", "once"));
    expect(answers).toEqual([]);
    await settle();
    // the window scrolls under the list, and a zoomed one rounds: neither has moved a card within it
    at.list = -200;
    at.b = 420.6;
    await point(button("pim", "b", "once"));
    expect(answers).toEqual([["b", "once"]]);
  });

  it("is not taken on a card whose words changed, or whose ask was opened again, though it stands where it did", async () => {
    ask("nam", "a", 9);
    question("pim", "b", 5, { ask_gen: 1 });
    ask("ton", "c", 1);
    await open();
    await settle();
    dispatch({ type: "approval.revised", bot: "nam", request_id: "a", revision: 2, words: "Other words.", command: "Send on LINE: “Other words.”" });
    expect(text(q("card-message-words", li("nam", "a")))).toBe("Other words.");
    await point(button("nam", "a", "once"));
    question("pim", "b", 0, { ask_gen: 2, question: "Another question?" });
    expect(text(li("pim", "b").querySelector(".card-title"))).toBe("Another question?");
    await point(li("pim", "b").querySelector(".iv-chip")!);
    expect(answers).toEqual([]);
    // no other card is held for it
    await point(button("ton", "c", "deny"));
    expect(answers).toEqual([["c", "deny"]]);
    await settle();
    await point(button("nam", "a", "once"));
    await settle();
    await point(li("pim", "b").querySelector(".iv-chip")!);
    expect(answers).toEqual([["c", "deny"], ["a", "once"], ["b", "One"]]);

    // one opened again word for word is another asking too, which nothing on the page shows
    question("kit", "d", 3, { ask_gen: 1 });
    await settle();
    question("kit", "d", 3, { ask_gen: 2 });
    await key("1", card("kit", "d"));
    expect(answers).toHaveLength(3);
    await settle();
    await key("1", card("kit", "d"));
    expect(answers).toHaveLength(4);
  });

  it("is not taken on a card whose sum, or who it goes to, or question changed with nothing to say it did, and is when the same was told again", async () => {
    const bill = (over: Over) => ask("nam", "a", 9, { kind: "money", words: undefined, revision: undefined, how: undefined, command: "Pay the printer", amount_satang: 45_000, recipient: "Print Shop", ...over });
    bill({});
    question("pim", "b", 5);
    await open();
    await settle();
    const pressed = async () => {
      await point(button("nam", "a", "once"));
      const were = answers.length;
      await settle();
      return were;
    };
    bill({ amount_satang: 4_500_000 });
    expect(text(button("nam", "a", "once"))).toBe("Pay ฿45,000.00");
    expect(await pressed()).toBe(0);
    bill({ amount_satang: 4_500_000, recipient: "Another Shop" });
    expect(await pressed()).toBe(0);
    question("pim", "b", 5, { question: "Another question?" });
    await point(li("pim", "b").querySelector(".iv-chip")!);
    expect(answers).toEqual([]);
    await settle();

    // the same ask told again, as after a reconnect, changes nothing of what the person has read
    bill({ amount_satang: 4_500_000, recipient: "Another Shop" });
    question("pim", "b", 5, { question: "Another question?" });
    await point(li("pim", "b").querySelector(".iv-chip")!);
    await settle();
    expect(await pressed()).toBe(2);
    expect(answers).toEqual([["b", "One"], ["a", "once"]]);
  });

  it("is taken as soon as the page has come in, although a card's offset is then counted from another ancestor", async () => {
    ask("nam", "a", 3);
    let top = 61;
    const offset = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(() => top);
    await open();
    await settle();
    // the body that faded in places what is in it, and stops doing so when the fade ends: no card has moved
    top = 113;
    await point(button("nam", "a", "once"));
    expect(answers).toEqual([["a", "once"]]);
    offset.mockRestore();
  });

  it("holds a number key like a pointer, since it answers whichever card has the focus, and not Enter on a button the person went to", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    ask("ton", "c", 1);
    await open();
    await settle();
    card("nam", "a").focus();
    await key("2", card("nam", "a"));
    expect(document.activeElement).toBe(card("pim", "b"));
    const second = await key("2", document.activeElement!);
    expect(second.defaultPrevented).toBe(true);
    expect(answers).toEqual([["a", "once"]]);
    await enter(button("pim", "b", "deny"));
    expect(answers).toEqual([["a", "once"], ["b", "deny"]]);
    await settle();
    await key("2", card("ton", "c"));
    expect(answers).toHaveLength(3);
  });

  it("takes a key that is held down as one press, however long, and leaves a held space to scroll the page", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    await open();
    await settle();
    card("nam", "a").focus();
    await key("2", card("nam", "a"));
    await pass(5_000);
    await key("2", card("pim", "b"), { repeat: true });
    button("pim", "b", "once").focus();
    expect((await key("Enter", button("pim", "b", "once"), { repeat: true })).defaultPrevented).toBe(true);
    expect(answers).toEqual([["a", "once"]]);
    expect((await key(" ", card("pim", "b"), { repeat: true })).defaultPrevented).toBe(false);
  });

  it("leaves words being typed alone, a number among them, on a card that has just moved", async () => {
    ask("nam", "a", 9);
    question("pim", "b", 5, { choices: undefined });
    await open();
    const field = li("pim", "b").querySelector<HTMLInputElement>("input.card-in")!;
    field.focus();
    end("nam", "a", "cancelled");
    expect((await key("2", field)).defaultPrevented).toBe(false);
    expect((await key("2", field, { repeat: true })).defaultPrevented).toBe(false);
  });
});

describe("J and K", () => {
  const step = (k: "j" | "k") => key(k, document.activeElement!, { code: k === "j" ? "KeyJ" : "KeyK" });

  it("go from card to card past the lines of what is over, and from such a line to the card below or above it", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    ask("ton", "c", 1);
    await open();
    end("pim", "b", "timeout");
    card("nam", "a").focus();
    await step("j");
    expect(document.activeElement).toBe(card("ton", "c"));
    q("card-line", li("pim", "b"))!.focus();
    await step("k");
    expect(document.activeElement).toBe(card("nam", "a"));
    q("card-line", li("pim", "b"))!.focus();
    await step("j");
    expect(document.activeElement).toBe(card("ton", "c"));
  });
});

describe("a helper whose access changed", () => {
  const snapshot = (over: Partial<HelperAccessSnapshot> = {}): HelperAccessSnapshot => ({
    ...buildAccessSnapshot({ shop: HELPED.id, row: { id: HELPED.id, name: HELPED.name, owner: HELPED.owner, role: "helper" }, place: null, nowMs: AT, timeZone: "Asia/Bangkok" }),
    ...over,
  });
  const drawn = (access: HelperAccessSnapshot | null) => act(async () => root.render(<NeedsView rows={needRows(store().getSnapshot(), AT, access)} />));
  beforeEach(() => dispatch({ type: "shops", list: [HELPED], current: HELPED.id, left: [] }));

  it("sees the card with its words and why it cannot be answered now, and no way to answer it", async () => {
    ask("buddy", "a", 9, { shop: HELPED });
    await drawn(snapshot());
    expect(q("needs-restricted")).toBeNull();
    expect(button("buddy", "a", "once")).not.toBeNull();
    await drawn(snapshot({ refreshFailed: true }));
    const barred = card("buddy", "a");
    expect(text(q("card-message-words", barred))).toBe("Words of a.");
    expect(text(q("needs-restricted", barred))).toBe("Confirm your access before acting.");
    expect(barred.querySelectorAll("button")).toHaveLength(0);
    barred.focus();
    await key("2", barred);
    expect(answers).toEqual([]);
  });

  it("is offered no Check status either, for a send whose answer was lost", async () => {
    recordOperation({ operationId: "a", requestId: "a", revision: 1, bot: "buddy", shopId: HELPED.id, stage: "unknown" });
    ask("buddy", "a", 9, { shop: HELPED });
    await drawn(snapshot());
    expect(q("card-check-status")).not.toBeNull();
    await drawn(snapshot({ refreshFailed: true }));
    expect(q("needs-restricted")).not.toBeNull();
    expect(q("card-unconfirmed-op")).toBeNull();
    expect(card("buddy", "a").querySelectorAll("button")).toHaveLength(0);
  });

  it("keeps what an ask that is over offers, which no longer waits for an answer", async () => {
    const over = (...ids: string[]) => selectAsks(store().getState()).filter((a) => ids.includes(a.item.request_id)).map(askRowKey);
    ask("buddy", "a", 9, { shop: HELPED });
    ask("nam", "b", 5, { shop: HELPED, ask_again: true });
    const ended = over("a", "b");
    dispatch({ type: "approval.resolved", bot: "buddy", request_id: "a", choice: "once", resolvedAt: AT, sendFailed: "LINE couldn't send this" });
    end("nam", "b", "timeout");
    await act(async () => root.render(<NeedsView rows={needRows(store().getSnapshot(), AT, snapshot({ refreshFailed: true }), ended)} />));
    expect(order()).toEqual(["-a", "-b"]);
    expect([...li("buddy", "a").querySelectorAll("button")].map(text)).toEqual(["Copy the text", "Open the chat"]);
    expect(q("card-ask-again", li("nam", "b"))).not.toBeNull();
  });

  it("finds the focus on the notice that takes the place of the words they were changing when their hours end, not on the card around it", async () => {
    rememberHelperPlace({ shop: HELPED.id, hours: { from: "09:00", to: "14:02" }, mayHours: true });
    ask("buddy", "a", 9, { shop: HELPED });
    await open();
    await enter(q("card-change")!);
    expect(document.activeElement).toBe(q("card-change-words"));
    await pass(3 * 60_000);
    expect(q("card-change-words")).toBeNull();
    const notice = q("card-change-revoked", card("buddy", "a"))!;
    expect(document.activeElement).toBe(notice.querySelector("button"));
  });

  it("keeps the words they were changing through a check that failed, and can send them once it works", async () => {
    ask("buddy", "a", 9, { shop: HELPED });
    await drawn(snapshot());
    await enter(q("card-change")!);
    const words = q<HTMLTextAreaElement>("card-change-words")!;
    await type(words, "Better words.");
    await drawn(snapshot({ refreshFailed: true }));
    expect(q("card-change-words")).toBe(words);
    expect(words.value).toBe("Better words.");
    expect(q<HTMLButtonElement>("card-change-save")!.disabled).toBe(true);
    await drawn(snapshot());
    expect(q("card-change-words")).toBe(words);
    expect(words.value).toBe("Better words.");
    expect(q<HTMLButtonElement>("card-change-save")!.disabled).toBe(false);
  });

  it("finds no answer in a Review that is open either, and keeps the words changed there until a check works", async () => {
    const inReview = <T extends HTMLElement = HTMLElement>(id: string) => q<T>(`review-${id}`, document.body);
    ask("buddy", "a", 9, { shop: HELPED });
    await drawn(snapshot());
    await enter(q("card-more")!);
    await enter(q("card-review")!);
    expect(inReview("confirm-step1")).not.toBeNull();
    inReview("decline")!.focus();
    await drawn(snapshot({ refreshFailed: true }));
    expect([inReview("confirm-step1"), inReview("confirm-hold"), inReview("decline"), inReview("edit")]).toEqual([null, null, null, null]);
    expect(text(inReview("blocked"))).toContain("Confirm your access before acting.");
    // the button they were on went with the answers: the focus is still in the dialog, where Escape is heard
    expect(document.activeElement).toBe(inReview("dialog")!.querySelector("h2"));

    await drawn(snapshot());
    expect(inReview("blocked")).toBeNull();
    await enter(inReview("edit")!);
    await type(inReview<HTMLTextAreaElement>("edit-words")!, "Better words.");
    await drawn(snapshot({ refreshFailed: true }));
    const words = inReview<HTMLTextAreaElement>("edit-words")!;
    expect([words.value, words.readOnly]).toEqual(["Better words.", true]);
    expect(inReview<HTMLButtonElement>("edit-save")!.disabled).toBe(true);
    await drawn(snapshot());
    expect(inReview("edit-words")).toBe(words);
    expect([words.value, words.readOnly]).toEqual(["Better words.", false]);
    expect(inReview<HTMLButtonElement>("edit-save")!.disabled).toBe(false);

    // access that is known to be gone is another thing: what was typed goes with it, as before
    await drawn(snapshot({ outsideHours: true }));
    expect(inReview("edit-words")).toBeNull();
    expect(answers).toEqual([]);
  });

  it("can still ask the owner to decide what only the owner may, which is that ask's own way", async () => {
    ask("buddy", "a", 9, { shop: HELPED, choices: [], pass_on: true, kind: "money", words: undefined, revision: undefined, how: undefined });
    await drawn(snapshot());
    expect(q("needs-restricted")).toBeNull();
    expect(text(q("card-ask-owner"))).toBe("Ask Noi");
    // the note they were writing is kept while they may not, and goes nowhere, however it is sent
    const passed = vi.spyOn(store().actions, "passOnApproval").mockResolvedValue();
    await enter(q("card-ask-owner")!);
    await type(q<HTMLTextAreaElement>("card-pass-note")!, "Is this refund right?");
    await drawn(snapshot({ outsideHours: true }));
    expect(q("needs-restricted")).not.toBeNull();
    expect(q("card-ask-owner")).toBeNull();
    const note = q<HTMLTextAreaElement>("card-pass-note")!;
    expect([note.value, note.disabled]).toEqual(["Is this refund right?", true]);
    await act(async () => note.form!.requestSubmit());
    expect(passed).not.toHaveBeenCalled();
    expect(refused()).toEqual([]);
    await drawn(snapshot());
    await act(async () => note.form!.requestSubmit());
    expect(passed).toHaveBeenCalledExactlyOnceWith("a", "Is this refund right?", "buddy");
  });

  /** Two minutes on, when the hours set to 14:02 are over and the page, which looks at the clock every five seconds, has not looked since. */
  const hoursEnd = () => void vi.setSystemTime(AT + 2 * 60_000);
  const untilTwoPastTwo = () => rememberHelperPlace({ shop: HELPED.id, hours: { from: "09:00", to: "14:02" }, mayHours: true });
  const OVER = "Your access changed. Outside your usual hours (09:00 to 14:02), this workspace is read-only.";
  const refused = (at: ParentNode = host) => [...at.querySelectorAll(".card-err")].map(text);
  /** An answer from the ask's own window that is on its way, and is not taken when `finish` is called. */
  const elsewhereFirst = () => {
    let finish!: () => void;
    vi.mocked(store().actions.respondApproval).mockImplementationOnce(() => new Promise((done) => (finish = () => done({ ok: false, code: "consent_required" }))));
    const first = settleApproval(store(), "buddy", itemOf("buddy", "a"), "once", undefined, { from: "window" });
    return () =>
      act(async () => {
        finish();
        await first;
      });
  };

  it("sends no answer once their hours are over, though the page has not looked at the clock since, and says why", async () => {
    untilTwoPastTwo();
    ask("buddy", "a", 9, { shop: HELPED });
    await open();
    await settle();
    hoursEnd();
    expect(button("buddy", "a", "once")).not.toBeNull();
    await point(button("buddy", "a", "once"));
    expect(refused()).toEqual([`Not sent · ${OVER}`]);
    await key("1", card("buddy", "a"));
    expect(refused()).toEqual([`Not sent · ${OVER}`]);
    expect(answers).toEqual([]);
    // the page looks: the card has no answers now, and gives the reason once
    await pass(5_000);
    expect(card("buddy", "a").querySelectorAll("button")).toHaveLength(0);
    expect(text(q("needs-restricted"))).toBe(OVER);
    expect(refused()).toEqual([]);
  });

  it("sends no note to the owner then either, and keeps it", async () => {
    untilTwoPastTwo();
    const passed = vi.spyOn(store().actions, "passOnApproval").mockResolvedValue();
    ask("buddy", "a", 9, { shop: HELPED, choices: [], pass_on: true, kind: "money", words: undefined, revision: undefined, how: undefined });
    await open();
    await enter(q("card-ask-owner")!);
    const note = q<HTMLTextAreaElement>("card-pass-note")!;
    await type(note, "Is this refund right?");
    hoursEnd();
    await act(async () => note.form!.requestSubmit());
    expect(passed).not.toHaveBeenCalled();
    expect(refused()).toEqual([`Not sent · ${OVER}`]);
    expect(q<HTMLTextAreaElement>("card-pass-note")!.value).toBe("Is this refund right?");
  });

  it("has an answer that waited for another one judged again when its turn comes, by the clock and by what the page has learned", async () => {
    untilTwoPastTwo();
    ask("buddy", "a", 9, { shop: HELPED });
    await open();
    let finish = elsewhereFirst();
    await enter(button("buddy", "a", "deny"));
    hoursEnd();
    await finish();
    expect(refused()).toEqual([`Not sent · ${OVER}`]);

    // a check that failed is known to the page only: the store and the clock would still say yes
    clearHelperPlaceCache();
    await drawn(snapshot());
    finish = elsewhereFirst();
    await enter(button("buddy", "a", "deny"));
    await drawn(snapshot({ refreshFailed: true }));
    await finish();
    expect(refused()).toEqual(["Not sent · Confirm your access before acting."]);
    expect(store().actions.respondApproval).toHaveBeenCalledTimes(2);
    // once a check works the answers are back, and nothing says to confirm what is confirmed
    await drawn(snapshot());
    expect(button("buddy", "a", "deny")).not.toBeNull();
    expect(refused()).toEqual([]);
    expect(answers).toEqual([]);
  });

  it("does not have their new words answered when their hours end as the words are taken", async () => {
    untilTwoPastTwo();
    vi.spyOn(store().actions, "reviseApproval").mockImplementation(async (id, words, revision, bot) => {
      store().dispatch({ type: "approval.revised", bot: bot!, request_id: id, revision: revision + 1, words, command: `Send on LINE: “${words}”` });
      hoursEnd();
      return { ok: true, revision: revision + 1 };
    });
    ask("buddy", "a", 9, { shop: HELPED });
    await open();
    await enter(q("card-change")!);
    await type(q<HTMLTextAreaElement>("card-change-words")!, "Better words.");
    await act(async () => q<HTMLFormElement>("card-change-form")!.requestSubmit());
    expect(itemOf("buddy", "a").words).toBe("Better words.");
    expect(answers).toEqual([]);
    // the page was drawn again for the new words, so the editor says it in its own way, and the card holds the words as they are now
    expect(text(q("card-change-revoked"))).toContain(OVER);
    await enter(q("card-change-revoked")!.querySelector("button")!);
    expect(text(q("card-message-words"))).toBe("Better words.");
    expect(card("buddy", "a").querySelectorAll("button")).toHaveLength(0);
  });

  it("has what they press in an open Review judged again when its turn comes too", async () => {
    const inReview = <T extends HTMLElement = HTMLElement>(id: string) => q<T>(`review-${id}`, document.body);
    const revised = vi.spyOn(store().actions, "reviseApproval").mockResolvedValue({ ok: false, code: "changed" });
    ask("buddy", "a", 9, { shop: HELPED });
    for (const press of [
      () => enter(inReview("decline")!),
      async () => {
        await enter(inReview("edit")!);
        await type(inReview<HTMLTextAreaElement>("edit-words")!, "Better words.");
        await enter(inReview("edit-save")!);
      },
    ]) {
      vi.setSystemTime(AT);
      untilTwoPastTwo();
      await open();
      await enter(q("card-more")!);
      await enter(q("card-review")!);
      const finish = elsewhereFirst();
      await press();
      hoursEnd();
      await finish();
      expect(text(inReview("dialog"))).toContain(OVER);
      await act(async () => root.render(null));
    }
    expect(answers).toEqual([]);
    expect(revised).not.toHaveBeenCalled();
  });

  it("goes by the hours they keep in the ask's own workspace, while they are at another one", async () => {
    dispatch({ type: "shops", list: [OWNED, HELPED], current: OWNED.id, left: [] });
    untilTwoPastTwo();
    ask("buddy", "a", 9, { shop: HELPED });
    ask("buddy", "b", 5, { shop: OWNED });
    await open();
    expect(q("needs-restricted")).toBeNull();
    await settle();
    hoursEnd();
    await point(button("buddy", "a", "once"));
    expect(refused(li("buddy", "a"))).toEqual([`Not sent · ${OVER}`]);
    await pass(5_000);
    expect(text(q("needs-restricted", li("buddy", "a")))).toBe(OVER);
    expect(card("buddy", "a").querySelectorAll("button")).toHaveLength(0);
    // their own workspace has no such hours, and its ask is answered as before
    await point(button("buddy", "b", "once"));
    expect(answers).toEqual([["b", "once"]]);
  });

  it("offers the answers where their hours in that workspace were never read, and its service judges", async () => {
    dispatch({ type: "shops", list: [OWNED, HELPED], current: OWNED.id, left: [] });
    vi.setSystemTime(AT + 12 * 3_600_000);
    ask("buddy", "a", 9, { shop: HELPED });
    await open();
    expect(q("needs-restricted")).toBeNull();
    await enter(button("buddy", "a", "once"));
    expect(answers).toEqual([["a", "once"]]);
  });

  it("leaves an answer given in the ask's chat to the service to judge, as before", async () => {
    untilTwoPastTwo();
    hoursEnd();
    ask("buddy", "a", 9, { shop: HELPED });
    await act(async () => root.render(<Cards bot="buddy" item={itemOf("buddy", "a")} />));
    await enter(host.querySelector<HTMLElement>('[data-choice="once"]')!);
    expect(answers).toEqual([["a", "once"]]);
  });

  it("loses the answers of the asks of the workspace the access was read for only, also while the store is at another one already", async () => {
    ask("buddy", "a", 9, { shop: HELPED });
    ask("buddy", "b", 5, { shop: OWNED });
    for (const current of [HELPED.id, OWNED.id]) {
      dispatch({ type: "shops", list: [HELPED, OWNED], current, left: [] });
      await drawn(snapshot({ refreshFailed: true }));
      expect(text(q("needs-restricted", li("buddy", "a")))).toBe("Confirm your access before acting.");
      expect(q("needs-restricted", li("buddy", "b"))).toBeNull();
      expect(button("buddy", "b", "once")).not.toBeNull();
    }
  });
});

describe("the list keeps still while the page is open", () => {
  const fill = (bot: string, n: number, from = 0) => {
    for (let i = from; i < from + n; i += 1) ask(bot, `${bot}${i}`, 200 - i);
  };

  it("lets a twenty-first ask join the flat list, with the words the person was changing still in their card", async () => {
    fill("nam", 20);
    await open();
    await enter(q("card-change", li("nam", "nam3"))!);
    const words = q<HTMLTextAreaElement>("card-change-words")!;
    fill("pim", 1, 150);
    expect(all("needs-group")).toHaveLength(0);
    expect(order()).toHaveLength(21);
    expect(q("card-change-words")).toBe(words);
    expect(text(q("needs-live"))).toBe("21 waiting, oldest first");
    // left and opened again, it is grouped
    await act(async () => root.render(null));
    await open();
    expect(all("needs-group").map((g) => g.getAttribute("aria-label"))).toEqual(["Nam, 20 waiting", "Pim, 1 waiting"]);
  });

  it("lets it join while the start's reads are still on their way too, once the person has stepped into a card", async () => {
    box.read = "loading";
    fill("nam", 20);
    await open();
    await enter(q("card-change", li("nam", "nam3"))!);
    const words = q<HTMLTextAreaElement>("card-change-words")!;
    await type(words, "Better words.");
    fill("pim", 1, 150);
    expect(all("needs-group")).toHaveLength(0);
    expect(order()).toHaveLength(21);
    expect(q("card-change-words")).toBe(words);
    expect(words.value).toBe("Better words.");
    // and the end of the reads is no reason to arrange them another way
    box.read = "ready";
    await open();
    expect(all("needs-group")).toHaveLength(0);
    expect(q("card-change-words")).toBe(words);
  });

  it("follows how many wait until then, and to open a group is not to step into a card", async () => {
    box.read = "loading";
    fill("nam", 21);
    await open();
    expect(all("needs-group")).toHaveLength(1);
    await enter(all("needs-group")[0]);
    end("nam", "nam0", "timeout");
    expect(all("needs-group")).toHaveLength(0);
  });

  it("takes the focus in a card for a step, and a press of the pointer, which may give none, for one too", async () => {
    vi.spyOn(store().actions, "jumpToAsk").mockResolvedValue();
    box.read = "loading";
    const steps = [() => act(async () => card("nam", "nam3").focus()), () => point(q("needs-open", li("nam", "nam3"))!)];
    for (const step of [undefined, ...steps]) {
      fill("nam", 20);
      await open();
      await settle();
      expect(document.activeElement).toBe(document.body);
      await step?.();
      fill("pim", 1, 150);
      expect(all("needs-group")).toHaveLength(step ? 0 : 2);
      await act(async () => root.render(null));
      for (const bot of ["nam", "pim"]) dispatch({ type: "chat.forget", bot });
    }
    expect(store().actions.jumpToAsk).toHaveBeenCalledOnce();
  });

  it("stays grouped as the person answers it down, each group in its place with how many still wait", async () => {
    fill("nam", 11);
    fill("pim", 10);
    await open();
    expect(text(q("needs-live"))).toBe("21 waiting");
    await act(async () => all("needs-group")[0].click());
    for (const i of [0, 1, 2]) await enter(button("nam", `nam${i}`, "once"));
    expect(all("needs-group").map((g) => g.getAttribute("aria-label"))).toEqual(["Nam, 8 waiting", "Pim, 10 waiting"]);
    expect(all("needs-ended")).toHaveLength(3);
    // the face of a heading is the small one
    expect(q("face", all("needs-group")[0])!.dataset.size).toBe("32");
  });

  it("keeps two members of one name apart", async () => {
    dispatch({ type: "bots", bots: [named("nam"), { ...named("nam2"), display_name: "Nam" }] });
    fill("nam", 11);
    for (let i = 0; i < 10; i += 1) ask("nam2", `other${i}`, 60 - i);
    await open();
    expect(all("needs-group").map((g) => g.getAttribute("aria-label"))).toEqual(["Nam, 11 waiting", "Nam, 10 waiting"]);
    dispatch({ type: "chat.forget", bot: "nam2" });
  });
});

it("counts every ask the store has open, so the page and the side menu never differ", async () => {
  ask("nam", "a", 9);
  question("pim", "b", 5);
  ask("kit", "c", 1, { tool: { kind: "command", line: "pnpm test" }, kind: undefined, words: undefined, revision: undefined, how: undefined, command: "pnpm test" });
  await open();
  expect(order()).toHaveLength(selectAsks(store().getState()).length);
  // a coding ask keeps its own buttons and their order here too
  expect([...card("kit", "c").querySelectorAll("button")].map(text)).toEqual(["Not now", "Approve", "Open the chat"]);
});
