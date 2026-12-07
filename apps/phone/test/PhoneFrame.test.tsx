// The phone's frame as a person meets it (packages/mobile-ui/src/frame/PhoneFrame.tsx, inside this app's host in
// src/host.tsx; item 330; machines.md, "Chat on the phone" and "Approve on the phone"), over the pretend Mac and under the
// app's Watch and Answer floor: it opens on the chat that needs them, the
// approval is a sheet, closing it is never an answer, answering goes the card's one way, the drawer holds everything else.
// Every request the page sends is recorded, so "answers nothing" and "answers once" are read from what left the phone.
//
// The clock is fixed at 10:00 in Bangkok on 5 December 2026, so the pretend Mac's chats ("14 minutes ago") are all of one
// day and the greeting is the morning's, whenever the test runs.
import type { MacBackend, MacLink, Message } from "@manut/machine-client";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { practiceBackend, type PracticeBackend } from "../../web/src/app/mac/practice";
import { grantFloor } from "../src/grantFloor";
import { haptics as makeHaptics, type PluginCall } from "../src/haptics";
import { PhoneFrame, SETTLE_MS, type PhoneDevice } from "../src/host";
import { pairingScanner } from "../src/scanner";
import { fill, phoneStrings, phoneWords } from "../src/strings";
import { openDrawer } from "../src/tour";

const s = phoneStrings();
// The pretend Mac's own waits (a connect 300 ms, a request 200 ms, its journal 150 ms) made immediate. They are its pace, not what
// this file proves. Only the Mac gets them: the phone keeps its own delays (an open request is slow after 3 s, the list is read every
// 5 s), so the phone is in the same states it is on a device. A macrotask does not keep its order against what a test does next, so
// a test that depends on that order waits for what it needs.
const quick = { set: (run: () => void) => setTimeout(run, 0), clear: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>) };
// What the phone's link reads as its clocks: the real ones, whatever the pretend Mac was given.
const normal = { set: (run: () => void, ms: number) => setTimeout(run, ms), clear: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>) };
const m = s.mac;
const f = phoneWords.frame;

/** What the page asked of the Mac, in order, whole: a wrapper over the session under the app's floor. A request `hold.when` names
 *  is recorded and then waits for `hold.until` before the Mac answers it: the link is up, the request was made, no answer yet. */
function recording(backend: MacBackend, sent: Message[], hold?: { when: (message: Message) => boolean; until: Promise<void> }): MacBackend {
  return {
    ...backend,
    connect: async (mac) => {
      const opened = await backend.connect(mac);
      if (!opened.ok) return opened;
      const link = opened.link;
      const spy: MacLink = {
        get road() {
          return link.road ?? null;
        },
        request: async (message, ms) => {
          sent.push(message);
          if (hold?.when(message)) await hold.until;
          return link.request(message, ms);
        },
        close: () => link.close(),
        onEvent: null,
        onEnd: null,
        onRoad: null,
      };
      link.onEvent = (message) => spy.onEvent?.(message);
      link.onEnd = (end) => spy.onEnd?.(end);
      link.onRoad = (road) => spy.onRoad?.(road);
      return { ok: true, link: spy };
    },
  };
}

/** A Mac that refuses every No with `reason` (when one is given), as a Mac does for an ask that changed or is late. */
function refusing(backend: MacBackend, reason: string | undefined): MacBackend {
  if (!reason) return backend;
  return {
    ...backend,
    connect: async (mac) => {
      const opened = await backend.connect(mac);
      if (!opened.ok) return opened;
      const link = opened.link;
      return { ok: true, link: Object.assign(Object.create(link) as MacLink, { request: async (message: Message, ms?: number) => (message.t === "reply" ? ({ t: "refused", reason } as Message) : link.request(message, ms)) }) };
    },
  };
}

/** The requests that answer something or stop a member: the ones closing a sheet must never send. */
const ANSWERING = new Set(["allow", "reply", "stop", "start", "send"]);
const answers = (sent: readonly Message[]) => sent.filter((message) => ANSWERING.has(String(message.t)));

function show(options: { machines?: number; relay?: "on" | "off"; unreachable?: boolean; device?: PhoneDevice; refuse?: string; hold?: { when: (message: Message) => boolean; until: Promise<void> } } = {}) {
  // Only the date is faked: the pretend Mac's timers and the page's waits are real.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse("2026-12-05T03:00:00Z"));
  const pretend: PracticeBackend = practiceBackend({ paired: true, timers: quick, machines: options.machines ?? 1, ...(options.relay ? { relay: options.relay } : {}) });
  const sent: Message[] = [];
  const reached = recording(refusing(grantFloor(pretend), options.refuse), sent, options.hold);
  // A phone that is online while its Mac does not answer: the connect itself ends "lost".
  const backend: MacBackend = options.unreachable ? { ...reached, connect: async () => ({ ok: false, end: { why: "lost" } }) } : reached;
  const view = render(<PhoneFrame s={s} words={phoneWords} backend={{ ...backend, timers: normal }} practice={pretend} {...(options.device ? { device: options.device } : {})} />);
  return { sent, pretend, view };
}

const sheetOf = () => screen.findByTestId("phone-sheet");
const thread = () => screen.getByTestId("phone-thread");
const drawer = () => screen.getByTestId("phone-drawer");
const drawerOpen = () => drawer().getAttribute("data-open") === "true";

/** The first sheet shown and closed, as a person leaves it: the page is then theirs to move about. */
async function dismissSheet() {
  await sheetOf();
  fireEvent.click(screen.getByTestId("phone-sheet-later"));
  await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
}

/** One finger down on `target` and lifted on the window, as the app hears a swipe (hooks.ts `useSwipe`). */
function swipe(target: Element, from: readonly [number, number], to: readonly [number, number]) {
  fireEvent.pointerDown(target, { pointerId: 7, pointerType: "touch", clientX: from[0], clientY: from[1], button: 0 });
  fireEvent.pointerUp(window, { pointerId: 7, pointerType: "touch", clientX: to[0], clientY: to[1] });
}

/** A screen as wide as a tablet's, for the sidebar. */
function tabletScreen() {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("600px"), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
}

/** A screen that is a phone's until it is turned into a tablet's, as an iPad is turned or its window made wider: the app is told
 *  by the media query's own change event, as it is on a device. The function it returns sets the width. */
function turningScreen(): (wide: boolean) => void {
  let wide = false;
  const told = new Set<() => void>();
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return wide && query.includes("600px");
    },
    media: query,
    addEventListener: (_type: string, listener: () => void) => told.add(listener),
    removeEventListener: (_type: string, listener: () => void) => told.delete(listener),
  }));
  return (now) => {
    wide = now;
    act(() => {
      for (const listener of [...told]) listener();
    });
  };
}

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ relay: "on" }), { status: 200, headers: { "content-type": "application/json" } }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("opening", () => {
  it("opens on the chat that needs the person, its messages oldest to newest, its approval up as a sheet", async () => {
    show();
    const sheet = await sheetOf();
    expect(screen.getByTestId("phone-title").textContent).toBe("December client update");
    const ids = [...thread().querySelectorAll("[data-message]")].map((el) => el.getAttribute("data-message"));
    expect(ids).toEqual(["l1", "l2"]);
    // the asks come after the messages that led to them, each in its own card
    const asks = [...thread().querySelectorAll(".pf-ask")];
    expect(asks).toHaveLength(2);
    expect(thread().querySelector("[data-message=l2]")!.compareDocumentPosition(asks[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(sheet).getByRole("heading", { name: "Send an email to all clients" })).toBeTruthy();
    expect(within(sheet).getByTestId("phone-sheet-command").textContent).toContain("The studio closes on 22 December");
  });

  it("says in the bar that this is practice, and offers no New chat where the Mac gives this phone Answer", async () => {
    show();
    await sheetOf();
    expect(screen.getByTestId("phone-practice-tag").textContent).toBe(f["phone.practice"]);
    expect(screen.queryByTestId("phone-new")).toBeNull();
    expect(screen.queryByTestId("phone-row-new")).toBeNull();
  });

  it("puts the box at the foot with the words of a phone its Mac lets answer only, and nothing to type in", async () => {
    show();
    await sheetOf();
    const foot = document.querySelector("footer.pf-foot")!;
    expect(within(foot as HTMLElement).getByTestId("phone-box-locked").textContent).toContain(f["phone.boxLocked"]);
    expect(foot.querySelector("textarea, input")).toBeNull();
  });

  it("shows a skeleton under the brand's name while it loads, never an empty chat", () => {
    show();
    expect(screen.getByTestId("phone-frame")).toBeTruthy();
    expect(screen.queryByTestId("phone-sheet")).toBeNull();
    expect(screen.queryByTestId("phone-thread")).toBeNull();
    expect(document.querySelector(".pf-title")?.textContent).toBe("Manut AI");
  });
});

describe("the approval's sheet", () => {
  it("reads the whole ask before its buttons, which come in the order Allow once, No, Answer later", async () => {
    show();
    const sheet = await sheetOf();
    expect(sheet.getAttribute("role")).toBe("dialog");
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    const title = document.getElementById(sheet.getAttribute("aria-labelledby") ?? "");
    const detail = document.getElementById(sheet.getAttribute("aria-describedby") ?? "");
    expect(title?.textContent).toBe("Send an email to all clients");
    expect(detail?.textContent).toContain("mail send --to all-clients");
    expect(detail?.textContent).toContain(m.inCwd("/Users/fon/studio"));
    const buttons = [m.allowOnce, m.no, f["phone.answerLater"]].map((name) => within(sheet).getByRole("button", { name }));
    expect(within(sheet).getAllByRole("button")).toEqual(buttons);
    // the ask comes first in the sheet, the buttons last
    expect(title!.compareDocumentPosition(buttons[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // the sheet takes the focus, so a screen reader starts at the ask
    await waitFor(() => expect(document.activeElement).toBe(sheet));
  });

  it("holds what is behind it still while it is up, so nothing there can be pressed", async () => {
    show();
    await sheetOf();
    expect(document.querySelector("main.pf-main")?.hasAttribute("inert")).toBe(true);
  });

  it.each([
    ["a swipe down on its top", () => swipe(screen.getByTestId("phone-sheet-grab"), [200, 500], [204, 580])],
    ["a tap outside it", () => fireEvent.click(screen.getByTestId("phone-sheet-scrim"))],
    ["Escape", () => fireEvent.keyDown(screen.getByTestId("phone-sheet"), { key: "Escape" })],
    ["Answer later", () => fireEvent.click(screen.getByTestId("phone-sheet-later"))],
  ])("closing it by %s is never an answer: the card keeps waiting in the chat, and the sheet does not come back", async (_how, close) => {
    const { sent } = show();
    await sheetOf();
    const before = sent.length;
    act(() => close());
    await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
    // the card in the chat still has its own buttons, and nothing was sent to answer anything
    expect(within(thread()).getAllByRole("button", { name: m.allowOnce })).toHaveLength(1);
    expect(within(thread()).getAllByRole("button", { name: m.no })).toHaveLength(1);
    expect(answers(sent)).toEqual([]);
    // the page is no longer held still
    expect(document.querySelector("main.pf-main")?.hasAttribute("inert")).toBe(false);
    // opening the drawer and closing it again does not bring the sheet back for an ask it already showed
    fireEvent.click(screen.getByTestId("phone-menu"));
    fireEvent.click(screen.getByTestId("phone-drawer-close"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    expect(screen.queryByTestId("phone-sheet")).toBeNull();
    expect(answers(sent.slice(before))).toEqual([]);
  });

  it("closes only by a swipe that is down, long enough and on its top: not up, not short, not on its buttons", async () => {
    show();
    const sheet = await sheetOf();
    const grab = screen.getByTestId("phone-sheet-grab");
    swipe(grab, [200, 500], [200, 440]);
    swipe(grab, [200, 500], [210, 530]);
    swipe(within(sheet).getByTestId("phone-sheet-later"), [200, 500], [200, 600]);
    expect(screen.getByTestId("phone-sheet")).toBe(sheet);
  });

  it("keeps Tab inside it: from the last button to the first, and back", async () => {
    show();
    const sheet = await sheetOf();
    // the stops in the sheet: the command (a box that scrolls, so the keyboard can read all of it), then the three buttons
    const stops = [within(sheet).getByTestId("phone-sheet-command"), ...within(sheet).getAllByRole("button")];
    expect(stops).toHaveLength(4);
    stops.at(-1)?.focus();
    fireEvent.keyDown(stops.at(-1)!, { key: "Tab" });
    expect(document.activeElement).toBe(stops[0]);
    fireEvent.keyDown(stops[0]!, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(stops.at(-1));
    // Tab from a stop in the middle is the browser's own
    stops[1]!.focus();
    expect(fireEvent.keyDown(stops[1]!, { key: "Tab" })).toBe(true);
  });

  it("answers Allow once through the card's own request and passkey, once, and goes when the Mac settles it", async () => {
    const { sent } = show();
    const sheet = await sheetOf();
    fireEvent.click(within(sheet).getByTestId("phone-sheet-allow"));
    await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
    const allows = sent.filter((message) => message.t === "allow" && message.ask === "broadcast");
    // the Mac's challenge first, then the one signed answer: a single settlement
    expect(allows.filter((message) => message.answer === undefined)).toHaveLength(1);
    expect(allows.filter((message) => message.answer !== undefined)).toHaveLength(1);
    expect(sent.filter((message) => message.t === "reply")).toEqual([]);
    // the ask is settled in the thread, and the sheet is not offered for it again
    expect(within(thread()).queryByRole("button", { name: m.allowOnce })).toBeNull();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    expect(screen.queryByTestId("phone-sheet")).toBeNull();
  });

  it("answers No the same one way, and the ask is settled", async () => {
    const { sent } = show();
    const sheet = await sheetOf();
    fireEvent.click(within(sheet).getByTestId("phone-sheet-no"));
    await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
    expect(sent.filter((message) => message.t === "reply" && message.ask === "broadcast")).toHaveLength(1);
    expect(sent.filter((message) => message.t === "allow")).toEqual([]);
  });

  it("is only for an approval: a question stays a card in the chat, answered there", async () => {
    show();
    const sheet = await sheetOf();
    expect(within(thread()).getAllByText("Which day should the update go out?").length).toBeGreaterThan(0);
    expect(within(sheet).queryByText("Which day should the update go out?")).toBeNull();
  });
});

describe("the drawer", () => {
  it("is out of the way and out of reach until it is opened", async () => {
    show();
    await dismissSheet();
    expect(drawerOpen()).toBe(false);
    expect(drawer().hasAttribute("inert")).toBe(true);
    expect(drawer().getAttribute("aria-hidden")).toBe("true");
    const menu = screen.getByTestId("phone-menu");
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(menu.getAttribute("aria-controls")).toBe(drawer().id);
    expect(menu.getAttribute("aria-label")).toBe(f["phone.menu"]);
  });

  it("opens from the menu button on its first row, and lists Home, Manut, Needs you with its count and More, then the chats by day", async () => {
    show();
    await dismissSheet();
    fireEvent.click(screen.getByTestId("phone-menu"));
    expect(drawerOpen()).toBe(true);
    expect(drawer().hasAttribute("inert")).toBe(false);
    expect(drawer().getAttribute("aria-modal")).toBe("true");
    await waitFor(() => expect(document.activeElement?.closest("[data-testid=phone-drawer]")).toBe(drawer()));
    const rows = [...drawer().querySelectorAll("[data-testid^=phone-row-]")].map((el) => el.getAttribute("data-testid"));
    // this phone neither starts a chat nor searches nor has a team page, so those rows are left out, not greyed
    expect(rows).toEqual(["phone-row-home", "phone-row-manut", "phone-row-needs", "phone-row-more"]);
    expect(drawer().textContent).not.toMatch(/Search|My team/);
    const needs = screen.getByTestId("phone-row-needs");
    expect(needs.getAttribute("aria-label")).toBe(fill(f["phone.needsYouCount"], { count: 1 }));
    expect(within(needs).getByText("1")).toBeTruthy();
    // the chats come under their day, newest first, the one on screen marked as the page
    expect(within(drawer()).getByRole("heading", { name: f["phone.today"] })).toBeTruthy();
    const chats = [...drawer().querySelectorAll(".pf-chat")];
    expect(chats.map((row) => row.getAttribute("data-chat"))).toEqual(["launch", "prices", "site"]);
    expect(chats[0]!.getAttribute("aria-current")).toBe("page");
    expect(chats[1]!.hasAttribute("aria-current")).toBe(false);
    // the chat that needs the person says so with a dot that has a name
    expect(within(chats[0] as HTMLElement).getByRole("img", { name: m.states.needs_you })).toBeTruthy();
    // More is in the first group, before every chat (item 339)
    expect(screen.getByTestId("phone-row-more").compareDocumentPosition(chats[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("closes by its Close button, Escape, a tap outside and a swipe to the left, and the focus returns to the menu button", async () => {
    show();
    await dismissSheet();
    const open = () => fireEvent.click(screen.getByTestId("phone-menu"));

    open();
    fireEvent.click(screen.getByTestId("phone-drawer-close"));
    expect(drawerOpen()).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("phone-menu")));

    open();
    fireEvent.keyDown(drawer(), { key: "Escape" });
    expect(drawerOpen()).toBe(false);

    open();
    fireEvent.click(screen.getByTestId("phone-drawer-scrim"));
    expect(drawerOpen()).toBe(false);

    open();
    swipe(drawer(), [250, 400], [120, 404]);
    expect(drawerOpen()).toBe(false);
  });

  it("opens by a swipe right from the screen's edge only, not from the middle of the page, and not on a short one", async () => {
    show();
    await dismissSheet();
    const frame = screen.getByTestId("phone-frame");
    swipe(frame, [120, 400], [260, 404]);
    expect(drawerOpen()).toBe(false);
    swipe(frame, [8, 400], [20, 404]);
    expect(drawerOpen()).toBe(false);
    swipe(frame, [8, 400], [140, 404]);
    expect(drawerOpen()).toBe(true);
  });

  it("goes to a chat from its row: the drawer closes, the title is that chat's and takes the focus, the chat is asked for", async () => {
    const { sent } = show();
    await dismissSheet();
    fireEvent.click(screen.getByTestId("phone-menu"));
    fireEvent.click(within(drawer()).getByText("Rates for next year").closest("button")!);
    expect(drawerOpen()).toBe(false);
    await waitFor(() => expect(screen.getByTestId("phone-title").textContent).toBe("Rates for next year"));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("phone-title")));
    await waitFor(() => expect(sent.some((message) => message.t === "open" && message.chat === "prices")).toBe(true));
    // a chat that is working has no sheet, and says what it is doing above its box
    expect(screen.queryByTestId("phone-sheet")).toBeNull();
    await waitFor(() => expect(screen.getByTestId("phone-working").textContent).toContain("Comparing last year's rates"));
  });

  it("answers nothing when another chat is chosen over a sheet that was closed", async () => {
    const { sent } = show();
    await dismissSheet();
    fireEvent.click(screen.getByTestId("phone-menu"));
    fireEvent.click(within(drawer()).getByText("Tidy the studio's website").closest("button")!);
    await waitFor(() => expect(screen.getByTestId("phone-title").textContent).toBe("Tidy the studio's website"));
    expect(answers(sent)).toEqual([]);
  });

  it("stays open beside the page on a tablet, with no menu button, and with the same rows", async () => {
    tabletScreen();
    show();
    await sheetOf();
    expect(screen.getByTestId("phone-frame").hasAttribute("data-wide")).toBe(true);
    expect(screen.queryByTestId("phone-menu")).toBeNull();
    expect(drawer().classList.contains("side")).toBe(true);
    expect(within(drawer()).getByTestId("phone-row-manut")).toBeTruthy();
    expect(within(drawer()).getByTestId("phone-row-more")).toBeTruthy();
    expect(within(drawer()).queryByTestId("phone-drawer-close")).toBeNull();
    expect(screen.queryByTestId("phone-drawer-scrim")).toBeNull();
  });

  it("is as out of reach as the page while an approval sheet is open, and in reach again once it is closed", async () => {
    tabletScreen();
    show();
    await sheetOf();
    // outside the page's own `main`, so it is made inert on its own: a row of it must not be pressed, tabbed to or read from behind
    // a modal, least of all to leave the sheet while an answer is on its way
    expect(drawer().hasAttribute("inert")).toBe(true);
    expect(document.querySelector("main.pf-main")?.hasAttribute("inert")).toBe(true);
    fireEvent.click(screen.getByTestId("phone-sheet-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
    expect(drawer().hasAttribute("inert")).toBe(false);
    expect(document.querySelector("main.pf-main")?.hasAttribute("inert")).toBe(false);
  });
});

describe("the swipe in from the edge", () => {
  it("does not open the drawer over a sheet that came up while the finger was on its way in", async () => {
    show();
    await dismissSheet();
    fireEvent.click(screen.getByTestId("phone-menu"));
    fireEvent.click(screen.getByTestId("phone-row-manut"));
    expect(drawerOpen()).toBe(false);
    const frame = screen.getByTestId("phone-frame");
    fireEvent.pointerDown(frame, { pointerId: 7, pointerType: "touch", clientX: 5, clientY: 300, button: 0 });
    // While the finger is down, the chat's approval is put up again from its card on Manut's page, a sheet over everything.
    fireEvent.click(within(screen.getByRole("main")).getByText("December client update").closest("button")!);
    await sheetOf();
    fireEvent.pointerUp(window, { pointerId: 7, pointerType: "touch", clientX: 120, clientY: 304 });
    expect(drawerOpen()).toBe(false);
    expect(screen.getByTestId("phone-sheet")).toBeTruthy();
  });

  it("hands the focus to Back when the drawer closes over a page that has Back and no menu button", async () => {
    show();
    await dismissSheet();
    fireEvent.click(screen.getByTestId("shell-tab-home"));
    fireEvent.click(await screen.findByTestId("phone-home-needs"));
    const back = await screen.findByTestId("shell-back");
    // Opening the card puts its approval up again, as it does on a device. With the Mac answering at once, that sheet can be up before the
    // swipe and holds the focus, so the test closes it first, and the focus then goes where it was before the drawer.
    await dismissSheet();
    expect(screen.queryByTestId("phone-menu")).toBeNull();
    swipe(screen.getByTestId("phone-frame"), [5, 300], [120, 304]);
    await waitFor(() => expect(drawerOpen()).toBe(true));
    fireEvent.keyDown(drawer(), { key: "Escape" });
    expect(drawerOpen()).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(back));
  });

  it("still opens it from the edge when nothing is in the way", async () => {
    show();
    await dismissSheet();
    swipe(screen.getByTestId("phone-frame"), [5, 300], [120, 304]);
    expect(drawerOpen()).toBe(true);
  });
});

// An approval waits while the drawer is over the page, since a sheet must not open under a cover. A drawer beside the page covers
// nothing, so a menu left open when the screen widened must not hold the sheet back for ever, nor come back over it when the
// screen narrows again.
describe("a sheet that waits behind the drawer", () => {
  /** A phone with its drawer open over a chat whose approval therefore waits, then the screen widened: returns what turns the
   *  screen, with the sheet up beside the sidebar. */
  async function widenedOverTheDrawer() {
    const turn = turningScreen();
    let release!: () => void;
    const until = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { sent } = show({ hold: { when: (message) => message.t === "open", until } });
    // the app opens on its chat, which the Mac has not yet answered for, and the person opens the drawer
    await waitFor(() => expect(sent.some((message) => message.t === "open")).toBe(true));
    fireEvent.click(screen.getByTestId("phone-menu"));
    expect(drawerOpen()).toBe(true);
    // the chat comes while the drawer is over the page: its approval waits behind the drawer
    release();
    await waitFor(() => expect(thread().querySelectorAll("[data-message]").length).toBeGreaterThan(0));
    expect(screen.queryByTestId("phone-sheet")).toBeNull();
    // the screen widens: the drawer is beside the page now, with no menu button to close it by
    turn(true);
    expect(screen.queryByTestId("phone-menu")).toBeNull();
    return { turn, sheet: await sheetOf() };
  }

  it("is put up once the screen widens and the drawer is a sidebar beside the page, not a cover over it", async () => {
    const { sheet } = await widenedOverTheDrawer();
    expect(within(sheet).getByRole("heading", { name: "Send an email to all clients" })).toBeTruthy();
  });

  it("is not covered by the drawer again when the screen narrows with the sheet still up", async () => {
    const { turn, sheet } = await widenedOverTheDrawer();
    turn(false);
    // nobody opened the phone's drawer since it was left, so it stays shut, and the sheet is still the one thing in front
    expect(screen.getByTestId("phone-menu")).toBeTruthy();
    expect(drawerOpen()).toBe(false);
    expect(screen.getByTestId("phone-sheet")).toBe(sheet);
    expect(sheet.contains(document.activeElement)).toBe(true);
  });
});

describe("the pages the drawer opens", () => {
  async function toDrawer() {
    const shown = show();
    await dismissSheet();
    fireEvent.click(screen.getByTestId("phone-menu"));
    return shown;
  }

  it("Manut's page greets by the shop's clock, says how many wait, and lists the latest chats, the waiting one first", async () => {
    await toDrawer();
    fireEvent.click(screen.getByTestId("phone-row-manut"));
    expect(screen.getByTestId("phone-title").textContent).toBe(f["phone.manut"]);
    expect(screen.getByRole("heading", { name: f["phone.morning"] })).toBeTruthy();
    expect(screen.getByText(f["phone.waitingOne"])).toBeTruthy();
    const recent = screen.getByRole("heading", { name: f["phone.recent"] }).closest("section")!;
    const titles = [...recent.querySelectorAll(".pf-card-title")].map((el) => el.textContent);
    expect(titles).toEqual(["December client update", "Rates for next year", "Tidy the studio's website"]);
    // a card says its state in the kit's own words, and when it last changed
    expect(within(recent).getByText(m.states.needs_you)).toBeTruthy();
    expect(within(recent).getAllByText(/^Updated /)).toHaveLength(3);
  });

  it("Needs you lists what waits, and opening a card puts its approval up again, even one closed before", async () => {
    await toDrawer();
    fireEvent.click(screen.getByTestId("phone-row-needs"));
    expect(screen.getByTestId("phone-title").textContent).toBe(f["phone.needsYou"]);
    const list = screen.getByTestId("phone-needs-list");
    expect(within(list).getAllByRole("button")).toHaveLength(1);
    fireEvent.click(within(list).getByText("December client update").closest("button")!);
    const sheet = await sheetOf();
    expect(within(sheet).getByRole("heading", { name: "Send an email to all clients" })).toBeTruthy();
    expect(screen.getByTestId("phone-title").textContent).toBe("December client update");
  });

  it("More is a grid of tiles, and its Your Mac tile opens the Your Mac page as it was, with no list of chats of its own", async () => {
    await toDrawer();
    fireEvent.click(screen.getByTestId("phone-row-more"));
    expect(screen.getByTestId("phone-title").textContent).toBe(f["phone.more"]);
    expect(screen.getByTestId("more-grid")).toBeTruthy();
    fireEvent.click(screen.getByTestId("more-tile-machines"));
    expect(screen.getByTestId("phone-title").textContent).toBe(f["phone.yourMac"]);
    const page = document.querySelector(".pf-more")!;
    // the page's one first-level heading is the bar's; the Your Mac page's own is hidden by frame.css (test/shellCss.test.ts)
    expect(screen.getByTestId("phone-title").tagName).toBe("H1");
    expect(page.querySelector(":scope > h1")).toBeTruthy();
    expect(page.querySelector(".machines-layout")).toBeTruthy();
    expect(page.querySelector("[data-chat]")).toBeNull();
    expect(page.textContent).not.toContain("December client update");
  });
});

describe("two Macs", () => {
  it("says which Mac a chat is on, in the drawer and on a card, and keeps their chats of the same name apart", async () => {
    show({ machines: 2 });
    await dismissSheet();
    // the second Mac's chats arrive a moment after the first's
    await waitFor(() => expect(document.querySelectorAll(".pf-chat")).toHaveLength(6));
    fireEvent.click(screen.getByTestId("phone-menu"));
    const subs = [...drawer().querySelectorAll(".pf-row-sub")].map((el) => el.textContent);
    expect(subs.filter((text) => text === fill(f["phone.onMachine"], { machine: "Practice Mac" }))).toHaveLength(3);
    expect(subs.filter((text) => text === fill(f["phone.onMachine"], { machine: "Practice Mac mini" }))).toHaveLength(3);
    // each Mac's `launch` is its own chat that waits: Needs you lists both
    fireEvent.click(screen.getByTestId("phone-row-needs"));
    expect(within(screen.getByTestId("phone-needs-list")).getAllByRole("button")).toHaveLength(2);
  });
});

describe("when the Mac cannot be reached", () => {
  it("opens on Manut's page with the Mac's own words for why, and does not say that nothing needs the person", async () => {
    show({ unreachable: true });
    expect(await screen.findByTestId("phone-note-down")).toBeTruthy();
    expect(screen.getByTestId("phone-title").textContent).toBe(f["phone.manut"]);
    expect(screen.getByTestId("phone-note-down").textContent).toContain(m.down("lost", null));
    expect(screen.queryByText(f["phone.allClear"])).toBeNull();
    expect(screen.queryByText(m.noChatsBody)).toBeNull();
    // nothing waits to be sent: an answer needs the Mac's own fresh challenge, so there is none to queue
    expect(screen.queryByTestId("phone-sheet")).toBeNull();
  });

  it("a phone that opens offline says so at once, without trying the Mac, and still never says that nothing needs the person", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    show();
    expect(await screen.findByTestId("phone-note-down")).toBeTruthy();
    expect(screen.getByTestId("phone-title").textContent).toBe(f["phone.manut"]);
    expect(screen.getByTestId("phone-note-down").textContent).toContain(m.down("offline", null));
    expect(screen.queryByText(f["phone.allClear"])).toBeNull();
    expect(screen.queryByText(m.noChatsBody)).toBeNull();
    expect(screen.queryByTestId("phone-sheet")).toBeNull();
  });

  it("opens on Manut's page with the app's words when the way to reach a Mac is switched off, never a bare greeting", async () => {
    show({ relay: "off" });
    const note = await screen.findByTestId("phone-note-unavailable");
    expect(note.textContent).toContain(m.unavailableTitle);
    expect(note.textContent).toContain(m.unavailableBody);
    expect(screen.getByTestId("phone-title").textContent).toBe(f["phone.manut"]);
    expect(screen.queryByText(f["phone.allClear"])).toBeNull();
    expect(screen.queryByText(m.noChatsBody)).toBeNull();
    expect(screen.queryByTestId("phone-sheet")).toBeNull();
    // Needs you says the same, and not that nothing needs the person
    fireEvent.click(screen.getByTestId("phone-menu"));
    fireEvent.click(screen.getByTestId("phone-row-needs"));
    expect(screen.getByTestId("phone-note-unavailable")).toBeTruthy();
    expect(screen.queryByTestId("phone-needs-empty")).toBeNull();
  });
});

// The Simulator tour (src/tour.ts) drives this markup by test ids, so it is held to it here: the frame it taps is the real
// one, at both widths, and a drawer it cannot find fails the tour on a device nobody is watching.
describe("the tour's way to the drawer", () => {
  it("presses the menu button on a phone and waits for the drawer to slide over the page", async () => {
    show();
    await dismissSheet();
    expect(drawerOpen()).toBe(false);
    await act(async () => {
      await openDrawer(document.body);
    });
    expect(drawerOpen()).toBe(true);
    expect(screen.getByTestId("phone-menu").getAttribute("aria-expanded")).toBe("true");
  });

  it("presses nothing on a tablet, where the drawer is beside the page already and there is no menu button to wait for", async () => {
    tabletScreen();
    show();
    await sheetOf();
    expect(screen.queryByTestId("phone-menu")).toBeNull();
    await act(async () => {
      await openDrawer(document.body);
    });
    // the sidebar's rows are the ones the tour taps next
    expect(within(drawer()).getByTestId("phone-row-needs")).toBeTruthy();
    expect(within(drawer()).getByTestId("phone-row-more")).toBeTruthy();
    expect(drawer().hasAttribute("data-open")).toBe(false);
  });
});

// The wait for the first page ends after SETTLE_MS (`patient`), and stays ended. The pages' loading lines are not that wait's:
// they say that a Mac that is connected has not yet given its chat list, for as long as that is so, on the first read and on any
// later one.
describe("the loading lines and the opening wait", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("go on showing while a connected Mac has not given its list, after the wait for the first page is over", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(Date.parse("2026-12-05T03:00:00Z"));
    const pretend = practiceBackend({ paired: true });
    const base = grantFloor(pretend);
    // The Mac answers everything but its list, which does not come: the link is up, and nothing is listed.
    const backend: MacBackend = {
      ...base,
      connect: async (mac) => {
        const opened = await base.connect(mac);
        if (!opened.ok) return opened;
        const link = opened.link;
        const quiet: MacLink = {
          get road() {
            return link.road ?? null;
          },
          request: (message, ms) => (message.t === "list" ? new Promise(() => undefined) : link.request(message, ms)),
          close: () => link.close(),
          onEvent: null,
          onEnd: null,
          onRoad: null,
        };
        link.onEvent = (message) => quiet.onEvent?.(message);
        link.onEnd = (end) => quiet.onEnd?.(end);
        link.onRoad = (road) => quiet.onRoad?.(road);
        return { ok: true, link: quiet };
      },
    };
    render(<PhoneFrame s={s} words={phoneWords} backend={backend} practice={pretend} />);
    // In steps, each its own act, so the page draws between them and the wait's timer is set once it has something to wait for.
    for (let second = 0; second < SETTLE_MS / 1_000 + 4; second += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
    }
    // the wait is over, so the app has opened on Manut's page (only that page draws its greeting; the title alone reads the
    // same over the first skeleton); the Mac's list is still not here, and the page says so
    expect(document.querySelector(".pf-hello")).not.toBeNull();
    expect(screen.getByTestId("phone-title").textContent).toBe(f["phone.manut"]);
    expect(document.querySelector(".k-skels")).not.toBeNull();
    expect(screen.queryByText(f["phone.allClear"])).toBeNull();
    expect(screen.queryByText(m.noChatsBody)).toBeNull();
    // Needs you says the same, and not that nothing needs the person
    fireEvent.click(screen.getByTestId("phone-menu"));
    fireEvent.click(screen.getByTestId("phone-row-needs"));
    expect(document.querySelector(".pf-hello")).toBeNull();
    expect(screen.queryByTestId("phone-needs-empty")).toBeNull();
    expect(document.querySelector(".k-skels")).not.toBeNull();
  });
});


/** A phone whose haptics reach `played` through the real `haptics()` (so its quiet under reduced motion is the one under test). */
function buzzing(played: string[], reduced?: () => boolean): PhoneDevice {
  const call: PluginCall = async (command, args) => {
    played.push(`${command.split("|")[1]}${args ? ":" + Object.values(args).join(",") : ""}`);
  };
  return { scanner: pairingScanner({ available: false, scan: async () => ({ cancelled: true }) }), haptics: makeHaptics(call, reduced ?? (() => false)) };
}

describe("haptics", () => {
  it("taps success only after the Mac settles an answered ask, never on the press", async () => {
    const played: string[] = [];
    // The Mac's reply is held until this test lets it go, not for a fixed time, so the silence below is checked while the
    // reply is certainly still pending whatever the request's latency.
    let release!: () => void;
    const until = new Promise<void>((resolve) => (release = resolve));
    const { sent } = show({ device: buzzing(played), hold: { when: (message) => message.t === "allow" && message.answer !== undefined, until } });
    const sheet = await sheetOf();
    fireEvent.click(within(sheet).getByTestId("phone-sheet-allow"));
    // The answer has left and the Mac has not replied: the press made no sound.
    await waitFor(() => expect(sent.some((message) => message.t === "allow" && message.answer !== undefined)).toBe(true));
    expect(played).toEqual([]);
    release();
    await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
    await waitFor(() => expect(played).toEqual(["notification:success"]));
    // and once only
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    expect(played).toEqual(["notification:success"]);
  });

  it("taps a warning when the Mac refuses the answer, and no success", async () => {
    const played: string[] = [];
    show({ device: buzzing(played), refuse: "changed" });
    fireEvent.click(within(await sheetOf()).getByTestId("phone-sheet-no"));
    await waitFor(() => expect(played).toEqual(["notification:warning"]));
  });

  it("ticks once on a change of page, and not on the same page pressed again", async () => {
    const played: string[] = [];
    show({ device: buzzing(played) });
    await dismissSheet();
    expect(played).toEqual([]);
    fireEvent.click(screen.getByTestId("phone-menu"));
    fireEvent.click(within(drawer()).getByText("Rates for next year").closest("button")!);
    await waitFor(() => expect(screen.getByTestId("phone-title").textContent).toBe("Rates for next year"));
    expect(played).toEqual(["selection"]);
    fireEvent.click(screen.getByTestId("phone-menu"));
    fireEvent.click(within(drawer()).getByText("Rates for next year").closest("button")!);
    expect(played).toEqual(["selection"]);
  });

  it("plays nothing under reduced motion", async () => {
    const played: string[] = [];
    const { sent } = show({ device: buzzing(played, () => true) });
    fireEvent.click(within(await sheetOf()).getByTestId("phone-sheet-no"));
    await waitFor(() => expect(sent.some((message) => message.t === "reply")).toBe(true));
    await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
    fireEvent.click(screen.getByTestId("phone-menu"));
    fireEvent.click(within(drawer()).getByText("Rates for next year").closest("button")!);
    await waitFor(() => expect(screen.getByTestId("phone-title").textContent).toBe("Rates for next year"));
    expect(played).toEqual([]);
  });

  it("plays nothing on the web's host, which gives none", async () => {
    const { sent } = show({ device: { scanner: pairingScanner({ available: false, scan: async () => ({ cancelled: true }) }), haptics: undefined } });
    fireEvent.click(within(await sheetOf()).getByTestId("phone-sheet-no"));
    await waitFor(() => expect(sent.some((message) => message.t === "reply")).toBe(true));
    await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
  });
});
