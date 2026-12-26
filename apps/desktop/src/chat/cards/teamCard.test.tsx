// @vitest-environment jsdom
// The card of an ask of Manut or a team member (item 380b; docs/design/redesign/flows/approvals.md): a message reads as a message, a
// long one cannot be answered yes until all of it is shown, the main button names the act, the order is the act, Change, Not now, and
// the rest sits in one menu. A coding agent's ask keeps its own card. jsdom lays nothing out, so the heights the card compares are
// given here; e2e/approval-card.spec.ts checks the same rules against a real layout.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import type { ApprovalChoice } from "../../lib/protocol";
import { getStore, useStore, type ApprovalItem } from "../../state/store";
import { holdAsks, resetAskDisplay } from "../../windows/askDisplay";
import Cards from "./Cards.slot";
import { OPENED_HOLD_MS } from "./MessageBox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const link = vi.hoisted(() => ({ offline: false }));
vi.mock("../../runtime/link", async (original) => ({ ...(await original<object>()), useShowingCache: () => link.offline }));

const AT = new Date(2026, 10, 22, 14, 2).getTime();
const BOT = "nam";
const REPLY = "Yes, we do.\nIt takes 2 days.";

/** What an ask's event says over the reply every test starts from. */
type Over = Record<string, unknown>;
const reply = (over: Over = {}): Over => ({ title: "Reply to a customer", command: `Send on LINE: “${REPLY}”`, how: "Send on LINE", words: REPLY, revision: 1, choices: ["once", "deny"], kind: "reply", ...over });

/** The words' whole height, and the six lines the card cuts them at, in px. */
let whole = 0;
const SIX_LINES = 140;
const isWords = (el: Element) => (el as HTMLElement).dataset?.testid === "card-message-words";

let host: HTMLDivElement;
let root: Root;
let answers: [string, ApprovalChoice][];

const store = () => getStore();
const itemOf = (id: string) => store().getState().chats[BOT]?.items.find((i): i is ApprovalItem => i.kind === "approval" && i.request_id === id);

/** One ask's card, following the store as the chat's timeline does. */
function Live({ id }: { id: string }) {
  const item = useStore().chats[BOT]?.items.find((i): i is ApprovalItem => i.kind === "approval" && i.request_id === id);
  return item ? <Cards bot={BOT} item={item} /> : null;
}

const tell = (over: Over, id = "r1") => act(() => store().dispatch({ type: "event", now: AT, ev: { event: "approval.request", bot: BOT, request_id: id, ...over } as never }));
const show = (over: Over, id = "r1") => {
  tell(over, id);
  act(() => root.render(<Live id={id} />));
};

const find = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel);
const byId = <T extends HTMLElement = HTMLElement>(id: string) => find<T>(`[data-testid="${id}"]`);
const card = () => byId("card-approval")!;
const button = (choice: string) => find<HTMLButtonElement>(`[data-choice="${choice}"]`);
/** Every control in the order of the page, which is the order of Tab: by its words, or its name when it is an icon. */
const controls = () => [...card().querySelectorAll<HTMLElement>("button")].map((b) => b.textContent || b.getAttribute("aria-label"));

const press = async (el: HTMLElement | null) => {
  await act(async () => el!.click());
};
const key = async (k: string, at: HTMLElement = card(), more: KeyboardEventInit = {}) => {
  await act(async () => void at.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })));
};
const pass = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const openMenu = async () => {
  byId("card-more")!.focus();
  await key("Enter", byId("card-more")!);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AT);
  setLang("en");
  link.offline = false;
  whole = 60;
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) {
    return isWords(this) ? whole : 0;
  });
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
    return !isWords(this) ? 0 : this.classList.contains("clip") ? Math.min(whole, SIX_LINES) : whole;
  });
  store().dispatch({ type: "chat.forget", bot: BOT });
  answers = [];
  vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice) => {
    answers.push([id, choice]);
    store().dispatch({ type: "approval.resolved", bot: BOT, request_id: id, choice, resolvedAt: AT });
    return { ok: true };
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetAskDisplay();
  store().dispatch({ type: "chat.forget", bot: BOT });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the message", () => {
  it("draws the words that would be sent as a message, with how they go, and never as a command", () => {
    show(reply({ member: "Nam", recipient: "Khun Anong" }));
    expect(byId("card-command")).toBeNull();
    expect(byId("card-message-words")!.textContent).toBe(REPLY);
    expect(byId("card-message-how")!.textContent).toBe("Send on LINE");
    expect(byId("card-member")!.textContent).toContain("Nam");
    expect(byId("card-recipient")!.textContent).toContain("Khun Anong");
  });

  it("reads no command risk in a message, which runs nothing, and still reads it in a command", () => {
    const words = "Type sudo reboot, and it starts again.";
    show(reply({ words, command: `Send on LINE: “${words}”` }));
    expect(byId("card-message-words")!.textContent).toBe(words);
    expect(byId("card-risk")).toBeNull();
    show({ title: "Restart the printer", command: "sudo reboot", choices: ["once", "deny"], kind: "command" }, "r2");
    expect(byId("card-risk")).not.toBeNull();
  });

  it("takes the words from the event's text to copy when the runtime cannot change them", () => {
    show(reply({ words: undefined, revision: undefined, copy_text: "Your parcel left." }));
    expect(byId("card-message-words")!.textContent).toBe("Your parcel left.");
    expect(byId("card-command")).toBeNull();
  });

  it("says the whole sentence over the words when its runtime does not say how they go", () => {
    show(reply({ how: undefined }));
    expect(byId("card-message-how")!.textContent).toBe(`Send on LINE: “${REPLY}”`);
    expect(byId("card-message-words")!.textContent).toBe(REPLY);
  });

  it("keeps the command block for an ask that has only a sentence, and an ask read whole as it was", () => {
    show(reply({ words: undefined, revision: undefined, how: undefined }));
    expect(byId("card-command")!.textContent).toBe(`Send on LINE: “${REPLY}”`);
    expect(byId("card-message")).toBeNull();
    show(reply({ words: undefined, revision: undefined, how: undefined, whole: true, copy_text: "On the page, type “Yes”.", command: "On the page, type “Yes”." }), "r2");
    expect(find("pre.card-cmd.whole")!.textContent).toBe("On the page, type “Yes”.");
    expect(byId("card-message")).toBeNull();
  });

  it("shows a key unmasked, because it would be sent, and says that one may be there", () => {
    const words = "Here it is: API_KEY=made-up-4f9a2c7b1d";
    show(reply({ words }));
    expect(byId("card-message-words")!.textContent).toBe(words);
    expect(byId("card-cmd-key")!.textContent).toContain("This message may hold a key");
    expect(byId("card-cmd-hidden")).toBeNull();
  });

  it("shows each hidden character as a mark, and says that they are there", () => {
    show(reply({ words: "Pay 100\u202e001 baht" }));
    expect(byId("card-message-words")!.textContent).toBe("Pay 100⟨U+202E⟩001 baht");
    expect(byId("card-cmd-hidden")!.textContent).toContain("This message holds hidden characters");
    expect(byId("card-cmd-key")).toBeNull();
  });

  it("names its language to a screen reader when the words are Thai", () => {
    show(reply({ words: "ส่งได้ค่ะ ใช้เวลา 2 วัน" }));
    expect(byId("card-message-words")!.lang).toBe("th");
    show(reply(), "r2");
    expect(byId("card-message-words")!.hasAttribute("lang")).toBe(false);
  });

  it("turns into Change's editor, and back into the message", async () => {
    show(reply());
    await press(byId("card-change"));
    expect(byId("card-message")).toBeNull();
    expect(byId<HTMLTextAreaElement>("card-change-words")!.value).toBe(REPLY);
    await press(byId("card-change-cancel"));
    expect(byId("card-message-words")!.textContent).toBe(REPLY);
  });
});

describe("a long message", () => {
  beforeEach(() => {
    whole = 400;
  });

  it("is cut, and its main button opens it in place and sends nothing", async () => {
    show(reply());
    const act2 = button("once")!;
    expect(byId("card-message")!.className).toContain("cut");
    expect(act2.textContent).toBe("Read it all");
    expect(act2.getAttribute("aria-expanded")).toBe("false");

    await press(act2);
    expect(answers).toEqual([]);
    expect(byId("card-message")!.className).not.toContain("cut");
    expect(byId("card-message-words")!.textContent).toBe(REPLY);
    expect(button("once")!.textContent).toBe("Send it");
    expect(button("once")!.hasAttribute("aria-expanded")).toBe(false);
    // the words take the focus, so a second Enter cannot send what has just been shown
    expect(document.activeElement).toBe(byId("card-message-words"));
    expect(byId("card-live")!.textContent).toBe("All of it is shown. The button now says “Send it”.");
  });

  it("takes no yes in the moment after it opens, so a double press never sends", async () => {
    show(reply());
    await press(button("once"));
    await press(button("once"));
    await key("2");
    expect(answers).toEqual([]);
    expect(button("once")!.getAttribute("aria-disabled")).toBe("true");
    await pass(OPENED_HOLD_MS);
    expect(button("once")!.hasAttribute("aria-disabled")).toBe(false);
    await press(button("once"));
    expect(answers).toEqual([["r1", "once"]]);
  });

  it.each(["2", "3"])("is only opened by the key %s, which answers once all of it is shown", async (k) => {
    show(reply({ choices: ["once", "session", "deny"] }));
    card().focus();
    await key(k);
    expect(answers).toEqual([]);
    expect(button("once")!.textContent).toBe("Send it");
    // a key that is held down is one press
    await pass(OPENED_HOLD_MS);
    await key(k, card(), { repeat: true });
    expect(answers).toEqual([]);
    await key(k);
    expect(answers).toEqual([["r1", k === "2" ? "once" : "session"]]);
  });

  it("can be refused without reading it", async () => {
    show(reply());
    card().focus();
    await key("1");
    expect(answers).toEqual([["r1", "deny"]]);
  });

  it("is measured again at the press, so words that stopped fitting are opened and not sent", async () => {
    whole = 60;
    show(reply());
    expect(button("once")!.textContent).toBe("Send it");
    // the column became narrower, and no screen has been drawn since
    whole = 400;
    await press(button("once"));
    expect(answers).toEqual([]);
    expect(byId("card-message-words")!.className).not.toContain("clip");
  });

  it("is cut again when its words change after it was opened", async () => {
    show(reply());
    await press(button("once"));
    await pass(OPENED_HOLD_MS);
    expect(button("once")!.textContent).toBe("Send it");
    tell(reply({ words: "Other words, as long.", revision: 2 }));
    expect(byId("card-message-words")!.textContent).toBe("Other words, as long.");
    expect(button("once")!.textContent).toBe("Read it all");
    await press(button("once"));
    expect(answers).toEqual([]);
  });

  it("lets the menu's yes wait until it is read", async () => {
    show(reply({ choices: ["once", "session", "deny"] }));
    await openMenu();
    const session = find('[role="menuitem"][data-choice="session"]')!;
    expect(session.getAttribute("aria-disabled")).toBe("true");
    expect(session.title).toBe("Read it all first");
    await press(session);
    expect(answers).toEqual([]);
  });

  it("can still be opened while the app is offline, and cannot be answered", async () => {
    link.offline = true;
    show(reply());
    expect(button("once")!.disabled).toBe(false);
    await press(button("once"));
    await pass(OPENED_HOLD_MS);
    expect(button("once")!.textContent).toBe("Send it");
    expect(button("once")!.disabled).toBe(true);
    await key("2");
    expect(answers).toEqual([]);
    expect(byId("card-offline")).not.toBeNull();
  });

  it("is never cut where the card has no button to open it with", () => {
    // a helper who may only pass it on
    show(reply({ choices: [], shop: { id: "s1", name: "Ran Pa Noi", owner: "Noi", role: "helper" }, pass_on: true }));
    expect(byId("card-message-words")!.className).not.toContain("clip");
    expect(byId("card-ask-owner")).not.toBeNull();
    // one this version cannot answer
    show(reply({ choices: [], outdated: true }), "r2");
    expect(byId("card-message-words")!.className).not.toContain("clip");
    // one held in another window
    act(() => void holdAsks(BOT));
    show(reply(), "r3");
    expect(byId("card-message-words")!.className).not.toContain("clip");
    expect(byId("card-elsewhere")).not.toBeNull();
    expect(controls()).toEqual([]);
  });
});

describe("the buttons", () => {
  it("are the act, Change and Not now, in the order drawn and of Tab, with one menu for the rest", () => {
    show(reply({ choices: ["once", "session", "deny"] }));
    expect(controls()).toEqual(["Send it", "Change", "Not now", "More choices"]);
    expect(card().querySelectorAll("[tabindex]:not([tabindex='-1'])")).toHaveLength(0);
    // the keys keep their meaning by choice, and are no longer printed, since they do not follow this order
    expect(card().getAttribute("aria-keyshortcuts")).toBe("1 2 3");
    expect(find(".card-keys")).toBeNull();
  });

  it.each([
    ["public_post", {}, "Post it"],
    ["money", {}, "Approve"],
    ["money", { amount_satang: 148_000 }, "Pay ฿1,480.00"],
    ["command", {}, "Approve"],
    ["payment_confirmation", { amount_satang: 148_000 }, "Approve"],
  ] as const)("name the act of a %s ask %o as %s", (kind, more, says) => {
    show({ title: "One thing", command: "One thing, exactly", choices: ["once", "deny"], kind, ...more });
    expect(button("once")!.textContent).toBe(says);
    expect(byId("card-command")!.textContent).toBe("One thing, exactly");
  });

  it("answer by 1 as Not now and by 2 as the act, only while the card has the focus", async () => {
    show(reply());
    await key("2", document.body);
    expect(answers).toEqual([]);
    await key("2");
    expect(answers).toEqual([["r1", "once"]]);
    show(reply(), "r2");
    await key("1");
    expect(answers).toEqual([
      ["r1", "once"],
      ["r2", "deny"],
    ]);
  });

  it("take no Enter on the card itself, and an arriving card takes no focus", async () => {
    const box = document.createElement("textarea");
    document.body.append(box);
    box.focus();
    show(reply());
    expect(document.activeElement).toBe(box);
    box.remove();
    card().focus();
    await key("Enter");
    expect(answers).toEqual([]);
  });

  it("send once for two presses", async () => {
    show(reply());
    let done!: () => void;
    vi.mocked(store().actions.respondApproval).mockImplementation(
      (id, choice) =>
        new Promise((res) => {
          answers.push([id, choice]);
          done = () => {
            store().dispatch({ type: "approval.resolved", bot: BOT, request_id: id, choice, resolvedAt: AT });
            res({ ok: true });
          };
        }),
    );
    const send = button("once")!;
    await press(send);
    await press(send);
    await key("2");
    expect(answers).toEqual([["r1", "once"]]);
    expect(send.getAttribute("aria-busy")).toBe("true");
    expect(send.textContent).toContain("Sending…");
    expect(button("deny")!.disabled).toBe(true);
    expect(byId<HTMLButtonElement>("card-change")!.disabled).toBe(true);
    await act(async () => done());
    expect(answers).toHaveLength(1);
    expect(byId("card-line")).not.toBeNull();
  });
});

describe("the menu", () => {
  it("opens Review from the keyboard, and gives the focus back to its button when Review closes", async () => {
    show(reply());
    expect(byId("card-review")).toBeNull();
    await openMenu();
    expect(document.activeElement).toBe(byId("card-review"));
    expect(byId("card-review")!.textContent).toBe("Review");
    await press(byId("card-review"));
    const dialog = document.querySelector<HTMLElement>('[data-testid="review-dialog"]')!;
    expect(dialog).not.toBeNull();
    await key("Escape", dialog);
    await pass(50);
    expect(document.querySelector('[data-testid="review-dialog"]')).toBeNull();
    expect(document.activeElement).toBe(byId("card-more"));
    expect(answers).toEqual([]);
  });

  it("offers Allow for the rest of this chat only where the runtime does, and sends it from there", async () => {
    show(reply());
    await openMenu();
    expect(find('[data-choice="session"]')).toBeNull();

    show(reply({ choices: ["once", "session", "deny"] }), "r2");
    await openMenu();
    const session = find('[role="menuitem"][data-choice="session"]')!;
    expect(session.textContent).toBe("Allow for the rest of this chat");
    await press(session);
    expect(answers).toEqual([["r2", "session"]]);
  });

  it("keeps its keys to itself: a digit answers nothing, and End does not reach the chat, which would jump to its bottom", async () => {
    // the timeline listens for End above the card, as this does
    const heard: string[] = [];
    tell(reply({ choices: ["once", "session", "deny"] }));
    act(() =>
      root.render(
        <div onKeyDown={(e) => heard.push(e.key)}>
          <Live id="r1" />
        </div>,
      ),
    );
    await openMenu();
    const first = document.activeElement as HTMLElement;
    for (const k of ["1", "2", "3"]) await key(k, first);
    expect(answers).toEqual([]);
    expect(byId("card-more-menu")).not.toBeNull();
    await key("End", first);
    expect(document.activeElement).toBe(find('[role="menuitem"][data-choice="session"]'));
    expect(heard).not.toContain("End");
  });

  it("is not drawn when there is nothing to put in it", () => {
    show({ title: "Make an issue", command: "Make an issue in Linear", choices: ["once", "deny"], kind: "command" });
    expect(controls()).toEqual(["Approve", "Not now"]);
  });

  it("stays while the app is offline, with what is in it unavailable and why", async () => {
    link.offline = true;
    show(reply({ choices: ["once", "session", "deny"] }));
    await openMenu();
    for (const item of card().querySelectorAll<HTMLElement>('[role="menuitem"]')) {
      expect(item.getAttribute("aria-disabled")).toBe("true");
      expect(item.title).toBe("Connect to answer this");
    }
    await press(byId("card-review"));
    expect(document.querySelector('[data-testid="review-dialog"]')).toBeNull();
  });
});

describe("the colour that means yes (item 380c)", () => {
  /** The words of each button drawn in it. */
  const coloured = () => [...host.querySelectorAll(".card-btn.yes")].map((b) => b.textContent);
  const filled = () => [...host.querySelectorAll(".card-btn.once, .card-btn.primary")].map((b) => b.textContent);

  it.each([
    ["reply", {}, "Send it"],
    ["message", {}, "Send it"],
    [undefined, {}, "Send it"],
    ["public_post", { words: undefined, revision: undefined }, "Post it"],
    ["money", { words: undefined, revision: undefined, amount_satang: 148_000 }, "Pay ฿1,480.00"],
    ["payment_confirmation", { words: undefined, revision: undefined }, "Approve"],
  ])("is on the one button that sends, posts or pays, and on no other (%s)", async (kind, over, says) => {
    show(reply({ kind, choices: ["once", "session", "deny"], ...over }));
    await openMenu();
    expect(coloured()).toEqual([says]);
    // it takes the place of the black, so a card never has two filled buttons
    expect(filled()).toEqual([]);
  });

  it("is not on a command, which reaches nobody: its button is the black one", () => {
    show({ title: "Restart the printer", command: "Restart the printer in the back room", choices: ["once", "deny"], kind: "command" });
    expect(coloured()).toEqual([]);
    expect(filled()).toEqual(["Approve"]);
  });

  it("is not on Read it all, which sends nothing, and comes with the act once all of it is shown", async () => {
    whole = 400;
    show(reply());
    expect(coloured()).toEqual([]);
    expect(filled()).toEqual(["Read it all"]);
    await press(button("once"));
    expect(coloured()).toEqual(["Send it"]);
    expect(filled()).toEqual([]);
  });

  it("stays while the answer is on its way, and while the app is offline", async () => {
    let answer!: (r: { ok: true }) => void;
    vi.spyOn(store().actions, "respondApproval").mockImplementation(() => new Promise((res) => (answer = res)));
    // an id of its own: while it is on its way no other answer is taken for it (respond.ts), in this test or the next
    show(reply(), "on-its-way");
    await press(button("once"));
    expect(button("once")!.getAttribute("aria-busy")).toBe("true");
    expect(button("once")!.className).toContain("yes");
    await act(async () => answer({ ok: true }));
    link.offline = true;
    show(reply(), "offline");
    expect(coloured()).toEqual(["Send it"]);
    expect(button("once")!.disabled).toBe(true);
  });

  it("is on Save and send too, which sends the changed words and takes the act's place", async () => {
    show(reply());
    await press(byId("card-change"));
    expect(coloured()).toEqual(["Save and send"]);
    expect(filled()).toEqual([]);
    await press(byId("card-change-cancel"));
    expect(coloured()).toEqual(["Send it"]);
  });

  it("is not on Send to the owner, which reaches nobody outside the workspace", async () => {
    show({ title: "Refund an order", command: "Refund ฿120 for order RP-118", choices: [], kind: "money", shop: { id: "s1", name: "Ran Pa Noi", owner: "Noi", role: "helper" }, pass_on: true }, "r2");
    await press(byId("card-ask-owner"));
    expect(coloured()).toEqual([]);
    expect(filled()).toEqual(["Send to Noi"]);
  });
});

describe("where Esc on a waiting turn lands", () => {
  const esc = (id: string) => act(() => store().dispatch({ type: "ui.focusAsk", bot: BOT, id: itemOf(id)!.id, button: true }));

  it("is the card itself, so an Enter after it sends nothing", async () => {
    Element.prototype.scrollIntoView = () => {};
    show(reply());
    esc("r1");
    expect(document.activeElement).toBe(card());
  });

  it("is still the first answer on a coding agent's card, which is Not now", () => {
    Element.prototype.scrollIntoView = () => {};
    show({ title: "Run shell command", command: "git status", choices: ["once", "session", "deny"] });
    esc("r1");
    expect(document.activeElement).toBe(button("deny"));
  });
});

describe("a coding agent's card", () => {
  it("keeps its buttons, their order and words, its command block and its printed keys", async () => {
    show({ title: "Run shell command", command: "rm -rf build/", choices: ["once", "session", "deny"], tool: { kind: "command", name: "Bash", line: "rm -rf build/" } });
    expect(controls()).toEqual(["Not now", "Approve", "Allow for the rest of this chat"]);
    expect(byId("card-command")!.textContent).toBe("rm -rf build/");
    expect(byId("card-risk")).not.toBeNull();
    expect(find(".card-keys")!.textContent).toBe("1 · 2 · 3");
    expect(byId("card-more")).toBeNull();
    // Approve stays the black button: the colour that means yes is the act of Manut's and a team member's cards (item 380c)
    expect(button("once")!.className).toBe("card-btn soft once");
    expect(find(".yes")).toBeNull();
    await key("2");
    expect(answers).toEqual([["r1", "once"]]);
  });
});
