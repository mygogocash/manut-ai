// @vitest-environment jsdom
// Who gets what is typed on Home (item 382b): the chip in the box's bar and its menu on their own, then the whole of Home over Practice's
// team, on a store of its own: a pick, the words that were typed before it, and where they go. Who is listed is home.test.ts's.
import { act, createElement, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts, getDraft } from "../app/drafts";
import { LANGS, setLang } from "../i18n";
import type { AgentBox } from "../lib/protocol";
import type { BoxChange, Store } from "../state/store";
import { HOME_BOX, type Recipient, type RecipientKey } from "./home";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const app = vi.hoisted(() => ({ store: null as unknown, cannot: [] as string[] }));
// what the running runtime can do, less what a test takes away
vi.mock("../runtime", async (original) => {
  const runtime = await original<typeof import("../runtime")>();
  return { ...runtime, can: (feature: Parameters<typeof runtime.can>[0]) => !app.cannot.includes(feature) && runtime.can(feature) };
});
vi.mock("../state/store", async (original) => ({
  ...(await original<typeof import("../state/store")>()),
  getStore: () => app.store as Store,
  useStore: () => {
    const st = app.store as Store;
    return useSyncExternalStore(st.subscribe, st.getSnapshot, st.getSnapshot);
  },
}));

const { createStore, folderKey } = await import("../state/store");
const { MockHost } = await import("../runtime/mock/host");
const { MockRuntime } = await import("../runtime/mock");
const { MADE_SHOP } = await import("../runtime/mock/shops");
const { clearCharactersCache, draftFromPreset, getActiveCharacterId, saveCharacter, setActiveCharacterId } = await import("../runtime/characters");
const { HomeBox } = await import("./HomeBox");
const { HomePage } = await import("./HomePage");
const { WhoGets } = await import("./WhoGets");

const MANUT: Recipient = { key: "manut", name: "Manut", line: "Ask anything", face: { bot: "buddy" }, route: { to: "main", bot: "buddy" } };
/** Manut where each thing asked of him is a chat of its own (item 383c4b), as it is here; `MANUT` is he on a gateway of one's own. */
const MANUT_OWN: Recipient = { ...MANUT, route: { to: "thread", bot: "buddy" } };
const NAM: Recipient = { key: "member:nam", name: "Nam", line: "Customer messages", face: { bot: "nam" }, route: { to: "thread", bot: "nam" } };
const TON: Recipient = { key: "member:ton", name: "Ton", line: "Invoices", face: { bot: "ton" }, route: { to: "thread", bot: "ton" } };
const MAC: Recipient = {
  key: "mac",
  name: "Kit",
  line: "On this Mac, with Claude Code",
  face: { bot: "kit" },
  route: { to: "lane", mac: { agent: "claude", agentWord: "Claude Code", folder: "/Users/mali/northlight-portal", account: "" } },
};

let host: HTMLDivElement;
let root: Root;
/** The demo runtime under the store, so a test can have it change as another screen would change it. */
let rt: InstanceType<typeof MockRuntime>;
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const chip = () => at("nc-to")!;
const items = () => [...host.querySelectorAll<HTMLElement>('[data-testid="nc-to-menu"] [role="menuitemradio"]')];
const item = (name: string) => items().find((i) => i.querySelector(".k-mi-two > span")?.textContent === name)!;
const press = (el: HTMLElement) => act(async () => el.click());
const field = () => at("composer") as HTMLTextAreaElement;
/** Types into the box as a person does, through the field's own setter so React hears it. */
const type = (words: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), words);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
/** Presses Enter in the box, or with `cmd` the other one, which is Ctrl+Enter here: a test's window is no Mac's. */
const enter = (cmd = false) => act(async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: cmd, bubbles: true, cancelable: true })));
/** Lets what the demo runtime was asked come back: its answers are promises already kept. */
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
const store = () => app.store as Store;
/** What the person sent to chat `key`, each with why it did not go. */
const said = (key: string) => (store().getState().chats[key]?.items ?? []).flatMap((i) => (i.kind === "user" ? [[i.text, i.error ?? null]] : []));
/** The chats of their own that `bot` has, by title. */
const threads = (bot: string) => store().getState().threads[bot] ?? [];
/** What was sent in the chat of Manut's own that `title` names. */
const saidIn = (title: string) => said(folderKey("buddy", threads("buddy").find((r) => r.title === title)!.thread));

beforeEach(async () => {
  setLang("en");
  app.cannot = [];
  rt = new MockRuntime(new MockHost());
  app.store = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  await store().actions.init();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  host.remove();
  clearDrafts();
  clearCharactersCache();
  setLang("en");
});

describe("the chip that says who gets it", () => {
  const draw = (to: Recipient | null, list: readonly Recipient[], onPick: (key: RecipientKey) => void = () => {}) => act(() => root.render(createElement(WhoGets, { to, list, onPick })));

  it("names who gets it, and opens a choice of one with each one's name, what they do and a tick on the one it is", async () => {
    draw(NAM, [MANUT, NAM, TON]);
    expect(chip().textContent).toBe("To Nam");
    expect(chip().getAttribute("title")).toBe("Who gets this");
    expect(chip().querySelector('[data-face="nam"]')).not.toBeNull();
    await press(chip());
    expect(at("nc-to-menu")!.getAttribute("aria-label")).toBe("Who gets this");
    expect(items().map((i) => [i.querySelector(".k-mi-two > span")!.textContent, i.querySelector(".k-mi-line")!.textContent, i.getAttribute("aria-checked")])).toEqual([
      ["Manut", "Ask anything", "false"],
      ["Nam", "Customer messages", "true"],
      ["Ton", "Invoices", "false"],
    ]);
    // it opens where the choice stands, so one arrow is the next one
    expect(document.activeElement).toBe(item("Nam"));
  });

  it("says only the words where there is nobody else to pick, and nothing while nobody is known", () => {
    draw(MANUT, [MANUT]);
    expect(chip().tagName).toBe("SPAN");
    expect(chip().textContent).toBe("To Manut");
    expect(host.querySelector("button")).toBeNull();
    draw(null, []);
    expect(host.textContent).toBe("");
  });

  it("keeps someone who cannot be asked now in the menu with the reason, and does not pick them", async () => {
    const onPick = vi.fn();
    draw(MANUT, [MANUT, { ...NAM, line: "Paused", why: "Paused" }, TON], onPick);
    await press(chip());
    expect(item("Nam").getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(item("Nam").getAttribute("aria-describedby")!)!.textContent).toBe("Paused");
    await press(item("Nam"));
    expect(onPick).not.toHaveBeenCalled();
    await press(item("Ton"));
    expect(onPick.mock.calls).toEqual([["member:ton"]]);
  });

  it("keeps the keyboard on the one it is on when the team changes under the open menu", async () => {
    draw(MANUT, [MANUT, NAM, TON]);
    await press(chip());
    act(() => item("Ton").focus());
    const ton = document.activeElement;
    draw(MANUT, [MANUT, { ...NAM, key: "member:pim", name: "Pim", line: "Content" }, NAM, { ...TON, name: "Ton S." }]);
    expect(document.activeElement).toBe(ton);
    expect(ton).toBe(item("Ton S."));
  });

  it("draws a character with the look it was given", async () => {
    draw(MANUT, [MANUT, { key: "character:luna", name: "Luna", line: "Social posts", face: { look: { colour: "lilac", accessory: "none" } }, route: MANUT.route }]);
    await press(chip());
    expect(item("Luna").querySelector("svg")).not.toBeNull();
    expect(item("Luna").querySelector("[data-face]")).toBeNull();
  });

  it("puts the name where each language has it", () => {
    const said: Record<string, string | null> = {};
    for (const lang of LANGS) {
      setLang(lang);
      draw(NAM, [MANUT, NAM]);
      said[lang] = chip().textContent;
      draw(null, []);
    }
    expect(said).toEqual({ en: "To Nam", th: "ถึง Nam", ja: "Namへ", ko: "Nam에게", zh: "发给 Nam" });
  });
});

describe("Home's box and who gets it", () => {
  const draw = async () => {
    await act(async () => root.render(createElement(HomePage)));
    await settle();
  };
  const pick = async (name: string) => {
    await press(chip());
    await press(item(name));
  };
  const starters = () => [...host.querySelectorAll('[data-testid="nc-starter"]')].map((e) => e.textContent);

  it("is Manut's unless changed: the words start a chat of their own with him, open, and nobody else gets one (item 383c4b)", async () => {
    await draw();
    expect(chip().textContent).toBe("To Manut");
    await type("What sold best this week?");
    await press(at("send")!);
    await settle();
    expect(threads("buddy").map((r) => r.title)).toEqual(["What sold best this week?"]);
    expect(saidIn("What sold best this week?")).toEqual([["What sold best this week?", null]]);
    expect(store().getState()).toMatchObject({ selectedBot: "buddy", ui: { view: "chat", thread: threads("buddy")[0].thread } });
    // none of it is in his main chat
    expect(said("buddy")).toEqual([]);
    for (const bot of ["nam", "pim", "ton", "kit"]) expect(threads(bot), bot).toEqual([]);
  });

  it("sends Manut's words to his main chat where a chat of its own takes no file: the box offers one with them (item 383c4b)", async () => {
    app.cannot = ["threadFiles"];
    await draw();
    await type("What sold best this week?");
    await press(at("send")!);
    await settle();
    expect(said("buddy")).toEqual([["What sold best this week?", null]]);
    for (const bot of ["buddy", "nam", "pim", "ton", "kit"]) expect(threads(bot), bot).toEqual([]);
  });

  it("changes hands with the words already typed: the box is ready to send, and they go to a new chat with the one picked", async () => {
    await draw();
    await type("Tell Ploy her order is on its way");
    await pick("Nam");
    expect(chip().textContent).toBe("To Nam");
    expect(field().value).toBe("Tell Ploy her order is on its way");
    // the words are next, so the cursor is in them, not on the chip
    expect(document.activeElement).toBe(field());
    expect(field().getAttribute("aria-label")).toBe("Message Nam");
    await press(at("send")!);
    await settle();
    expect(threads("nam").map((t) => t.title)).toEqual(["Tell Ploy her order is on its way"]);
    expect(threads("buddy")).toEqual([]);
    expect(getDraft(HOME_BOX)).toBe("");
  });

  it("offers what each one can start with: Manut's, Kit's, and none for a member whose work the app does not know", async () => {
    await draw();
    expect(starters()).toEqual(["Reply to waiting customers", "Explain yesterday’s sales", "Draft a 12.12 post"]);
    await pick("Kit");
    expect(starters()).toEqual(["Build a client portal page", "Fix the stock sync", "Make a booking form"]);
    await pick("Nam");
    expect(at("nc-starters")).toBeNull();
    await pick("Manut");
    expect(starters()).toHaveLength(3);
  });

  it("offers nobody else where the runtime takes no message for a member", async () => {
    app.cannot = ["memberChats"];
    await draw();
    expect(chip().textContent).toBe("To Manut");
    expect(chip().tagName).toBe("SPAN");
  });

  /** A character of the person's own, Luna, whom Manut can talk as. */
  const luna = async (shop: string) => {
    const saved = await saveCharacter(shop, { ...draftFromPreset("sales_closer"), name: "Luna" });
    if (!saved.ok) throw new Error("the character was not saved");
    return saved;
  };

  it("has a character talk in the chat with Manut that the words start (item 383c4b)", async () => {
    const shop = store().getState().shops.current!;
    const saved = await luna(shop);
    await draw();
    await pick("Luna");
    await type("Two caption ideas for the studio");
    await enter();
    await settle();
    expect(saidIn("Two caption ideas for the studio")).toEqual([["Two caption ideas for the studio", null]]);
    expect(said("buddy")).toEqual([]);
    expect(getActiveCharacterId(shop)).toBe(saved.character.id);
  });

  it("has a character talk for Manut once they are picked, and Manut again once Manut is", async () => {
    const shop = store().getState().shops.current!;
    const saved = await luna(shop);
    await draw();
    await pick("Luna");
    expect(chip().textContent).toBe("To Luna");
    expect(getActiveCharacterId(shop)).toBe(saved.character.id);
    // someone else is asked instead, and whom Manut talks as stays as it was
    await pick("Ton");
    expect(getActiveCharacterId(shop)).toBe(saved.character.id);
    await pick("Manut");
    expect(chip().textContent).toBe("To Manut");
    expect(getActiveCharacterId(shop)).toBeNull();
    // whom Manut talks as can change in the side menu too, and the box goes by the same thing
    await pick("Luna");
    await act(async () => setActiveCharacterId(shop, null));
    expect(chip().textContent).toBe("To Manut");
  });

  it("says who got the words by the name they were picked by, a character by the character's own", async () => {
    await luna(store().getState().shops.current!);
    await draw();
    await pick("Luna");
    await type("Two caption ideas for the studio");
    await enter(true);
    await settle();
    expect(at("home-started")!.textContent).toContain("Sent to Luna: Two caption ideas for the studio");
    // the line stays true to that send, whoever is picked next
    await pick("Nam");
    expect(at("home-started")!.textContent).toContain("Sent to Luna: Two caption ideas for the studio");
  });

  it("keeps whom the words are for in each workspace: another one starts with its own Manut, and coming back finds the pick", async () => {
    await draw();
    const own = store().getState().shops.current!;
    await pick("Nam");
    // a second workspace of the person's own, whose team has a Nam too: a Nam who was not picked there
    await act(async () => {
      await rt.request("shops.make", { name: "Second studio", ownerName: "Mali", template: null });
    });
    await settle();
    expect(store().getState().shops.current).toBe(`${MADE_SHOP}1`);
    expect(chip().textContent).toBe("To Manut");
    await press(chip());
    expect(item("Nam").getAttribute("aria-checked")).toBe("false");
    await press(chip());
    await act(async () => store().actions.switchShop(own));
    await settle();
    expect(chip().textContent).toBe("To Nam");
  });

  it("says why the words did not go to someone who has stopped since, keeps them, and lets go of the reason once someone else is picked", async () => {
    await draw();
    await type("Tell Ploy her order is on its way");
    await pick("Nam");
    // paused elsewhere since the pick: the words stay Nam's and are not handed to Manut without a word
    await act(async () => {
      await rt.request("team.pause", {});
    });
    await settle();
    expect(store().getState().bots.find((b) => b.name === "nam")).toMatchObject({ paused: true });
    expect(chip().textContent).toBe("To Nam");
    await press(at("send")!);
    await settle();
    expect(at("home-send-error")!.textContent).toMatch(/^Didn't send · .*paused/i);
    expect(threads("nam")).toEqual([]);
    expect(field().value).toBe("Tell Ploy her order is on its way");
    await pick("Manut");
    expect(at("home-send-error")).toBeNull();
    expect(field().value).toBe("Tell Ploy her order is on its way");
  });
});

describe("a send that stayed on Home and was not taken", () => {
  const draw = async () => {
    await act(async () => root.render(createElement(HomePage)));
    await settle();
  };
  const words = "Tell Ploy her order is on its way";

  it("says so and not that it went to Nam, whose chat was made and who was paused before the words came", async () => {
    await draw();
    await press(chip());
    await press(item("Nam"));
    await type(words);
    const make = store().actions.newThread;
    store().actions.newThread = async (...a: Parameters<typeof make>) => {
      const made = await make(...a);
      await rt.request("team.pause", {});
      return made;
    };
    await enter(true);
    await settle();
    expect(at("home-started")!.getAttribute("role")).toBe("alert");
    expect(at("home-started")!.textContent).toMatch(/^Didn't send · .*paused.* · Tell Ploy her order is on its way/i);
    // The words are in Nam's chat, marked as not sent, and in no other place they could go from a second time.
    const [made] = store().getState().threads.nam;
    expect(said(folderKey("nam", made.thread))).toEqual([[words, expect.stringMatching(/paused/i)]]);
    expect(field().value).toBe("");
    expect(getDraft(HOME_BOX)).toBe("");
    await press(at("home-started-open")!);
    expect(store().getState()).toMatchObject({ selectedBot: "nam", ui: { view: "chat", thread: made.thread } });
  });

  it("says so of a chat with Manut too, and a send that goes says it went", async () => {
    const ask = rt.request.bind(rt);
    let refuses = true;
    let why: unknown = new Error("This Mac is signed out");
    vi.spyOn(rt, "request").mockImplementation(((op: Parameters<typeof ask>[0], p: Parameters<typeof ask>[1]) => (op === "chat.send" && refuses ? Promise.reject(why) : ask(op, p))));
    await draw();
    await type("What sold best this week?");
    await enter(true);
    await settle();
    expect(at("home-started")!.textContent).toMatch(/^Didn't send · This Mac is signed out · What sold best this week\?/);
    expect(saidIn("What sold best this week?")).toEqual([["What sold best this week?", "This Mac is signed out"]]);
    expect(field().value).toBe("");
    // one whose answer was lost is said as not known (item 383c3b)
    why = { code: "unconfirmed", message: "No answer came back." };
    await type("And this month?");
    await enter(true);
    await settle();
    expect(at("home-started")!.getAttribute("role")).toBe("alert");
    expect(at("home-started")!.textContent).toMatch(/^No answer came back\. · And this month\?/);
    expect(field().value).toBe("");
    refuses = false;
    await type("And last week?");
    await enter(true);
    await settle();
    expect(at("home-started")!.getAttribute("role")).toBe("status");
    expect(at("home-started")!.textContent).toMatch(/^Sent to Manut: And last week\?/);
  });
});

describe("what the box holds when who gets it changes", () => {
  const onSent = vi.fn();
  const draw = (to: Recipient, list: readonly Recipient[] = [MANUT, NAM, TON, MAC]) =>
    act(async () => root.render(createElement(HomeBox, { to, recipients: list, onTo: () => {}, after: "open", onSent })));
  beforeEach(() => onSent.mockReset());
  const BOX: AgentBox = {
    agent: "claude",
    label: "Claude Code",
    models: [
      { id: "default", label: "Default" },
      { id: "opus", label: "Opus 5.5" },
    ],
    model: "default",
    running: "",
    efforts: [],
    effort: "",
    approvals: ["default", "plan"],
    approval: "default",
  };

  it("holds the message, and says why, while it has a file that the one who gets it now cannot take", async () => {
    await draw(MAC);
    await type("Make a page like this one");
    // words alone are what Kit on this Mac starts with
    expect((at("send") as HTMLButtonElement).disabled).toBe(false);
    expect(at("attach-error")).toBeNull();
    await draw(MANUT);
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(["a page"], "page.txt", { type: "text/plain" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
    await settle();
    expect(at("attach-error")).toBeNull();
    expect((at("send") as HTMLButtonElement).disabled).toBe(false);
    await draw(MAC);
    expect(at("attach-error")!.textContent).toBe("Kit can't take files here. Remove them to send.");
    expect((at("send") as HTMLButtonElement).disabled).toBe(true);
    // nor does a key send the words without the file
    await enter();
    await enter(true);
    await settle();
    expect(onSent).not.toHaveBeenCalled();
    expect(at("home-send-error")).toBeNull();
    expect(field().value).toBe("Make a page like this one");
    await draw(MANUT);
    expect(at("attach-error")).toBeNull();
    expect((at("send") as HTMLButtonElement).disabled).toBe(false);
  });

  /** Holds the making of a chat, as a slow computer does, until the test has it made, or not made with the reason the store gives. */
  const making = () => {
    const make = store().actions.newThread;
    let answer!: (why: string | null) => void;
    const answered = new Promise<string | null>((yes) => (answer = yes));
    store().actions.newThread = async (...a: Parameters<typeof make>) => {
      const why = await answered;
      if (why === null) return make(...a);
      store().dispatch({ type: "error", message: why });
      return null;
    };
    return async (why: string | null) => {
      await act(async () => answer(why));
      await settle();
    };
  };
  /** A runtime whose members each answer through a coding agent of their own, as Manut does on this computer: each chat has a box (`first`, as
   *  it is made), and picks set in it, unless the agent says no (`refuses`). Gives the picks set, each with its chat, in the order made. */
  const agents = ({ first = BOX, refuses }: { first?: AgentBox; refuses?: string } = {}) => {
    const ask = rt.request.bind(rt);
    const boxes = new Map<string, AgentBox>();
    const set: Array<BoxChange & { chat: string }> = [];
    vi.spyOn(rt, "request").mockImplementation(((op: Parameters<typeof ask>[0], p: Parameters<typeof ask>[1]) => {
      if (op !== "agent.box" && op !== "agent.set") return ask(op, p);
      const { bot, session, ...change } = p as { bot: string; session?: string } & BoxChange;
      const chat = session ? folderKey(bot, session) : bot;
      if (op === "agent.set") {
        if (refuses) return Promise.reject(new Error(refuses));
        set.push({ chat, ...change });
        boxes.set(chat, { ...(boxes.get(chat) ?? first), ...change });
      }
      return Promise.resolve({ box: boxes.get(chat) ?? first });
    }));
    return set;
  };
  /** The level the box shows, and one picked in it. */
  const level = () => at("box-approval")!.dataset.mode;
  const pickLevel = async (mode: string) => {
    await press(at("box-approval")!);
    await press(host.querySelector<HTMLElement>(`[data-testid="box-approval-opt"][data-mode="${mode}"]`)!);
    expect(level()).toBe(mode);
  };
  const pickOpus = async () => {
    await press(at("model-pill")!);
    await press(at("effort-title")!);
    await press([...host.querySelectorAll<HTMLElement>('[data-testid="model-opt"]')].find((e) => e.textContent.includes("Opus 5.5"))!);
    expect(at("model-label")!.textContent).toBe("Opus 5.5");
  };

  it("opens the menus in its row below it, as it stands high on the page", async () => {
    agents();
    await draw(NAM);
    await settle();
    // room above as well as below: at the very top, where a test's window has everything, a menu that opens upward turns round by itself
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ x: 200, y: 400, left: 200, right: 300, top: 400, bottom: 432, width: 100, height: 32, toJSON: () => ({}) });
    for (const [button, menu] of [["box-approval", "box-approval-menu"], ["model-pill", "model-pop"]]) {
      await press(at(button)!);
      expect(at(menu)!.closest(".ui-pop")!.classList.contains("ui-pop-bottom"), button).toBe(true);
      await press(at(button)!);
    }
  });

  it("says nothing of a send that failed once somebody else is picked, and keeps the words", async () => {
    const answer = making();
    await draw(NAM);
    await type("Tell Ploy her order is on its way");
    await enter();
    // it is on its way when Manut is picked instead: why it did not reach Nam is no news about Manut
    await draw(MANUT);
    await answer("Nam is paused");
    expect(at("home-send-error")).toBeNull();
    expect(field().value).toBe("Tell Ploy her order is on its way");
    expect((at("send") as HTMLButtonElement).disabled).toBe(false);
    expect(onSent).not.toHaveBeenCalled();
  });

  it("says why a send failed while it is still the same one who gets it, also when they were picked again meanwhile", async () => {
    const answer = making();
    await draw(NAM);
    await type("Tell Ploy her order is on its way");
    await enter();
    await draw(MANUT);
    await draw(NAM);
    await answer("Nam is paused");
    expect(at("home-send-error")!.textContent).toBe("Didn't send · Nam is paused");
    expect(field().value).toBe("Tell Ploy her order is on its way");
  });

  // Item 383c4b: each thing asked is a chat of its own, so an AI picked here is one for the chats to come, and a level a yes to the next one.
  it("keeps the AI picked here for the chats to come: it is set in the main chat, which a new one goes on from, and a send leaves it", async () => {
    const set = agents();
    await draw(MANUT_OWN);
    await settle();
    await pickOpus();
    expect(set).toEqual([{ chat: "buddy", model: "opus" }]);
    await type("What sold best this week?");
    await enter();
    await settle();
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(at("model-label")!.textContent).toBe("Opus 5.5");
    // nothing more was set: the runtime gives a new chat what was picked (runtime/mock/buddy.test.ts)
    expect(set).toHaveLength(1);
  });

  it("says why in the menu when the AI picked was not taken, and goes on saying the one there was", async () => {
    agents({ refuses: "not a model the agent offers" });
    await draw(MANUT_OWN);
    await settle();
    await press(at("model-pill")!);
    await press(at("effort-title")!);
    await press([...host.querySelectorAll<HTMLElement>('[data-testid="model-opt"]')].find((e) => e.textContent.includes("Opus 5.5"))!);
    expect(at("model-note")!.textContent).toContain("not a model the agent offers");
    expect(at("model-label")!.textContent).toBe("Any AI");
  });

  it("gives the level picked here to the next chat alone: it goes with that chat's first message, and the box asks first again", async () => {
    const set = agents();
    await draw(MANUT_OWN);
    await settle();
    expect(level()).toBe("default");
    await pickLevel("plan");
    // his main chat is not touched
    expect(set).toEqual([]);
    await type("What sold best this week?");
    await enter();
    await settle();
    expect(onSent).toHaveBeenCalledTimes(1);
    const { thread } = threads("buddy")[0];
    expect(set).toEqual([{ chat: folderKey("buddy", thread), approval: "plan" }]);
    expect(level()).toBe("default");
    // the next one is made with none
    await type("And last week?");
    await enter();
    await settle();
    expect(onSent).toHaveBeenCalledTimes(2);
    expect(set).toHaveLength(1);
  });

  it("keeps a level picked since a send for the chat after it", async () => {
    const set = agents();
    const answer = making();
    await draw(MANUT_OWN);
    await settle();
    await pickLevel("plan");
    await type("What sold best this week?");
    await enter();
    // that chat is on its way with it, and it is picked for the next one meanwhile
    await pickLevel("default");
    await pickLevel("plan");
    await answer(null);
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(set).toHaveLength(1);
    expect(level()).toBe("plan");
    await type("And last week?");
    await enter();
    await settle();
    expect(onSent).toHaveBeenCalledTimes(2);
    expect(set).toHaveLength(2);
    expect(level()).toBe("default");
  });

  it("keeps the level for the chat it was picked for when that one could not be made", async () => {
    const set = agents();
    const answer = making();
    await draw(MANUT_OWN);
    await settle();
    await pickLevel("plan");
    await type("What sold best this week?");
    await enter();
    await answer("This Mac is signed out");
    expect(at("home-send-error")!.textContent).toContain("This Mac is signed out");
    expect(set).toEqual([]);
    expect(level()).toBe("plan");
  });

  it("gives nobody the AI or the level picked for another", async () => {
    const set = agents();
    await draw(NAM);
    await settle();
    await pickOpus();
    await pickLevel("plan");
    await draw(TON);
    await settle();
    expect(at("model-label")!.textContent).toBe("Any AI");
    expect(level()).toBe("default");
    // and picked again, Nam has them still
    await draw(NAM);
    await settle();
    expect(at("model-label")!.textContent).toBe("Opus 5.5");
    expect(level()).toBe("plan");
    // Ton's own first pick does not bring Nam's along, nor does a send to Ton take it
    await draw(TON);
    await settle();
    await pickOpus();
    expect(set).toEqual([
      { chat: "nam", model: "opus" },
      { chat: "ton", model: "opus" },
    ]);
    expect(level()).toBe("default");
    await type("Send the invoice for the studio");
    await enter();
    await settle();
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(set).toHaveLength(2);
    await draw(NAM);
    await settle();
    expect(level()).toBe("plan");
  });

  it("gives another workspace's Manut no level picked in this one, keeps each workspace's pick apart, and lets go only of the one sent", async () => {
    const approvals = ["default", "plan", "auto"];
    agents({ first: { ...BOX, approvals } });
    await draw(MANUT_OWN);
    await settle();
    const own = store().getState().shops.current!;
    await pickLevel("plan");
    await act(async () => {
      await rt.request("shops.make", { name: "Second studio", ownerName: "Mali", template: null });
    });
    await settle();
    const second = store().getState().shops.current!;
    expect(second).toBe(`${MADE_SHOP}1`);
    expect(level()).toBe("default");
    // Picking a level in the second workspace must not overwrite the first workspace's pending pick.
    await pickLevel("auto");
    await act(async () => store().actions.switchShop(own));
    await settle();
    expect(level()).toBe("plan");
    // Sending in the first workspace uses only the first workspace's pick and leaves the second workspace's intact.
    await type("What sold best this week?");
    await enter();
    await settle();
    expect(level()).toBe("default");
    await act(async () => store().actions.switchShop(second));
    await settle();
    expect(level()).toBe("auto");
    // Two members in the same workspace keep separate pending picks, and sending to one leaves the other's pick intact.
    await draw(NAM);
    await settle();
    await pickLevel("plan");
    await draw(TON);
    await settle();
    expect(level()).toBe("default");
    await pickLevel("auto");
    await draw(NAM);
    await settle();
    expect(level()).toBe("plan");
    // Sending to Ton consumes Ton's pick without clearing Nam's or Manut's.
    await draw(TON);
    await settle();
    await type("Check today's sales");
    await enter();
    await settle();
    expect(level()).toBe("default");
    await draw(NAM);
    await settle();
    expect(level()).toBe("plan");
    await draw(MANUT_OWN);
    await settle();
    expect(level()).toBe("auto");
  });

  it("offers no Bypass for a chat not made yet, which is confirmed for one chat at a time", async () => {
    const approvals = ["default", "plan", "bypassPermissions"];
    agents({ first: { ...BOX, approvals } });
    const offered = async () => {
      await press(at("box-approval")!);
      const all = [...host.querySelectorAll<HTMLElement>('[data-testid="box-approval-opt"]')].map((e) => e.dataset.mode);
      await press(at("box-approval")!);
      return all;
    };
    await draw(MANUT);
    await settle();
    expect(await offered()).toEqual(approvals);
    await draw(MANUT_OWN);
    expect(await offered()).toEqual(["default", "plan"]);
  });
});
