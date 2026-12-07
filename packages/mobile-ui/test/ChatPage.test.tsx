// One chat on the phone (src/frame/ChatPage.tsx, item 330; machines.md, "Chat on the phone"): the thread in its order, a long
// message folded, each state the flow names in the Mac's own words, the asks as the Mac's cards, the foot with its working
// line, Stop and the locked box, what a screen reader is told of a new reply, and where the thread scrolls. The Mac is only
// a view and a few spies here, so each state can be put exactly; PhoneFrame.test.tsx shows the page over the pretend Mac.
import type { ApprovalAsk, AskNote, AskState, AskView, ChatState, MacRemote, MacView, MessageView, OpenChat, QuestionAsk } from "@manut/machine-client";
import { SKELETON_SAY_MS } from "@manut/ui-kit";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { whenText } from "@manut/format";
import { ChatPage, LinkBanner, threadOf } from "../src/frame/ChatPage";
import { phoneStrings, phoneWords } from "./words";

const s = phoneStrings();
const m = s.mac;
const f = phoneWords.frame;

/** 10:00 in Bangkok on 5 December 2026, in milliseconds as the page's clock gives them and in seconds as chats stamp theirs. */
const NOW = Date.parse("2026-12-05T03:00:00Z");
const SEC = NOW / 1000;
const whenOf = (seconds: number) => whenText(s, new Date(seconds * 1000).toISOString(), NOW);

const message = (id: string, role: "user" | "assistant", text: string, ts = SEC - 600, extra: Partial<MessageView> = {}): MessageView => ({ id, role, text, ts, ...extra });
const approval = (id: string, extra: Partial<ApprovalAsk> = {}): ApprovalAsk => ({
  kind: "approval",
  id,
  revision: 1,
  open: true,
  ts: SEC - 300,
  title: "Send a LINE broadcast",
  command: "line push --all",
  offers: ["once", "deny"],
  ...extra,
});
const question = (id: string, extra: Partial<QuestionAsk> = {}): QuestionAsk => ({ kind: "question", id, revision: 1, open: true, ts: SEC - 300, question: "Which day should it go out?", choices: ["Monday", "Friday"], ...extra });

interface ChatSetup {
  chat?: string;
  title?: string;
  state?: ChatState;
  step?: string | null;
  messages?: MessageView[];
  asks?: AskView[];
  loaded?: boolean;
  current?: boolean;
  asOf?: number | null;
  slow?: boolean;
  stopping?: boolean;
  stopNote?: AskNote | null;
  states?: Record<string, AskState>;
}

function openChat(setup: ChatSetup = {}): OpenChat {
  const o = { chat: "buddy", title: "Manut", state: "done" as ChatState, step: null, messages: [], asks: [], loaded: true, current: true, asOf: NOW, slow: false, stopping: false, stopNote: null, states: {}, ...setup };
  return {
    view: { chat: o.chat, title: o.title, state: o.state, step: o.step, messages: o.messages, asks: o.asks },
    asks: new Map(Object.entries(o.states)),
    stopping: o.stopping,
    stopNote: o.stopNote,
    loaded: o.loaded,
    current: o.current,
    asOf: o.asOf,
    slow: o.slow,
  };
}

function viewOf(over: Record<string, unknown> = {}): MacView {
  return {
    phase: "paired",
    link: "live",
    down: null,
    confirmedAt: NOW,
    cleared: false,
    forgotten: false,
    chats: [],
    listed: true,
    open: openChat(),
    chatGone: false,
    forgetting: false,
    notify: null,
    machine: null,
    projects: [],
    operation: { busy: false, note: null, confirm: null },
    ...over,
  } as unknown as MacView;
}

/** What the phone may do for this Mac: nothing but what is named. The app's floor gives Allow once, No, an answer and Stop. */
function remoteOf(view: MacView, allowed: readonly string[] = ["allow", "reply", "stop"]) {
  const spies = { stop: vi.fn(async () => undefined), allowOnce: vi.fn(async () => undefined), no: vi.fn(async () => undefined), answer: vi.fn(async () => undefined) };
  const remote = { view, may: (name: string) => allowed.includes(name), ...spies } as unknown as MacRemote;
  return { remote, ...spies };
}

function chatPage(remote: MacRemote, chat = "buddy", now = NOW) {
  return <ChatPage s={s} words={f} remote={remote} place={{ host: "mac", chat }} now={now} />;
}

function show(view: MacView, options: { chat?: string; allowed?: readonly string[] } = {}) {
  const made = remoteOf(view, options.allowed);
  const rendered = render(chatPage(made.remote, options.chat ?? "buddy"));
  return { ...made, ...rendered, again: (next: MacView, chat = options.chat ?? "buddy") => rendered.rerender(chatPage(remoteOf(next, options.allowed).remote, chat)) };
}

const thread = () => screen.getByTestId("phone-thread");
const ids = () => [...thread().querySelectorAll<HTMLElement>("[data-message], [data-ask]")].map((el) => el.getAttribute("data-message") ?? `ask:${el.getAttribute("data-ask")}`);
const said = () => document.querySelector(".k-vh[aria-live='polite']")?.textContent ?? "";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the thread's order", () => {
  it("is oldest first, a message before an ask of the same second, whatever order they were held in", () => {
    const early = message("m1", "user", "Hello", 10);
    const late = message("m2", "assistant", "Hi", 20);
    expect(threadOf([late, early], [approval("a1", { ts: 20 })]).map((item) => ("message" in item ? item.message.id : item.ask.id))).toEqual(["m1", "m2", "a1"]);
    expect(threadOf([late, early], [approval("a1", { ts: 5 })]).map((item) => ("message" in item ? item.message.id : item.ask.id))).toEqual(["a1", "m1", "m2"]);
    expect(threadOf([], [])).toEqual([]);
  });

  it("puts each ask where it was asked among the messages, as the page draws them", () => {
    show(
      viewOf({
        open: openChat({
          messages: [message("m2", "assistant", "Two", SEC - 400), message("m1", "user", "One", SEC - 500), message("m3", "assistant", "Three", SEC - 100)],
          asks: [approval("a1", { ts: SEC - 300 })],
        }),
      }),
    );
    expect(ids()).toEqual(["m1", "m2", "ask:a1", "m3"]);
  });
});

describe("a message", () => {
  /** The chat the Mac has open must be the one on screen, or the page shows a chat that is not here yet. */
  const viewFor = (chat: string) => viewOf({ open: openChat({ chat, messages: [message("m1", "user", "Please send the news", SEC - 900), message("m2", "assistant", "Sent it", SEC - 600)] }) });
  const view = viewFor("buddy");

  it("is the person's on their own side, named 'you' with the time for a screen reader", () => {
    show(view);
    const mine = document.querySelector<HTMLElement>("article.pf-you");
    expect(mine?.getAttribute("aria-label")).toBe(`${m.you}, ${whenOf(SEC - 900)}`);
    expect(mine?.textContent).toBe("Please send the news");
  });

  it("is a reply under Manut's face and name in Manut's own chat, with the time", () => {
    show(view);
    const reply = document.querySelector<HTMLElement>("article.pf-reply")!;
    expect(within(reply).getByText(f["phone.manut"], { exact: false }).textContent).toBe(`${f["phone.manut"]}, ${whenOf(SEC - 600)}`);
    expect(reply.querySelector("svg, canvas, [data-face]")).not.toBeNull();
    expect(reply.querySelector(".pf-face-gap")).toBeNull();
  });

  it("is a reply under the word Reply, with a gap where a face would be, in a chat that names nobody", () => {
    show(viewFor("c1"), { chat: "c1" });
    const reply = document.querySelector<HTMLElement>("article.pf-reply")!;
    expect(reply.querySelector(".pf-who")?.textContent).toBe(`${m.reply}, ${whenOf(SEC - 600)}`);
    expect(reply.querySelector(".pf-face-gap")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("is a reply under Kit's face but the word Reply, in a coding lane", () => {
    show(viewFor("agent:7"), { chat: "agent:7" });
    const reply = document.querySelector<HTMLElement>("article.pf-reply")!;
    expect(reply.querySelector(".pf-who")?.textContent).toBe(`${m.reply}, ${whenOf(SEC - 600)}`);
    expect(reply.querySelector(".pf-face-gap")).toBeNull();
  });
});

describe("a long message", () => {
  const lines = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`).join("\n");
  const body = () => document.querySelector<HTMLElement>("p.pf-text")!;

  it("starts folded with Show all, which unfolds it, says so, and folds it again as Show less", () => {
    show(viewOf({ open: openChat({ messages: [message("m1", "assistant", lines(13))] }) }));
    const toggle = screen.getByRole("button", { name: f["phone.showAll"] });
    expect(body().classList.contains("pf-fold")).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    // folded, its words stay in the page for a screen reader and for find
    expect(body().textContent).toBe(lines(13));
    fireEvent.click(toggle);
    expect(body().classList.contains("pf-fold")).toBe(false);
    expect(screen.getByRole("button", { name: f["phone.showLess"] }).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: f["phone.showLess"] }));
    expect(body().classList.contains("pf-fold")).toBe(true);
  });

  it("is shown whole, with no button, up to twelve lines", () => {
    show(viewOf({ open: openChat({ messages: [message("m1", "assistant", lines(12))] }) }));
    expect(screen.queryByRole("button", { name: f["phone.showAll"] })).toBeNull();
    expect(body().classList.contains("pf-fold")).toBe(false);
  });

  it("is folded for a person's own message the same way", () => {
    show(viewOf({ open: openChat({ messages: [message("m1", "user", lines(20))] }) }));
    expect(screen.getByRole("button", { name: f["phone.showAll"] })).toBeTruthy();
  });
});

describe("the chat before it is here", () => {
  it("is a skeleton answer that says it is loading, while the Mac has sent nothing of it", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      show(viewOf({ open: null }));
      expect(screen.getByTestId("phone-chat-loading")).toBeTruthy();
      // the kit lets a fast load show nothing, and tells a screen reader what is loading once it has taken a second
      expect(screen.queryByText(m.chatLoading)).toBeNull();
      act(() => {
        vi.advanceTimersByTime(SKELETON_SAY_MS);
      });
      expect(screen.getByText(m.chatLoading)).toBeTruthy();
      expect(ids()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is a skeleton too, not an empty chat, for a chat the Mac has not sent while the link is up", () => {
    show(viewOf({ open: openChat({ loaded: false }) }));
    expect(screen.getByTestId("phone-chat-loading")).toBeTruthy();
    expect(screen.queryByText(m.chatNotLoaded)).toBeNull();
  });

  it("says the chat is not loaded, with no skeleton, while the link is down", () => {
    show(viewOf({ open: openChat({ loaded: false }), link: "down", down: "lost" }));
    expect(screen.getByText(m.chatNotLoaded)).toBeTruthy();
    expect(screen.queryByTestId("phone-chat-loading")).toBeNull();
  });

  it("says it is still loading when the Mac is slow, and stops saying so when the link goes", () => {
    const first = show(viewOf({ open: openChat({ loaded: false, slow: true }) }));
    expect(screen.getByText(m.stillLoading)).toBeTruthy();
    first.unmount();
    show(viewOf({ open: openChat({ loaded: false, slow: true }), link: "down", down: "lost" }));
    expect(screen.queryByText(m.stillLoading)).toBeNull();
  });

  it("says the chat is gone, in the Mac's words, when the Mac no longer has it", () => {
    show(viewOf({ open: null, chatGone: true }));
    expect(screen.getByTestId("phone-chat-gone").textContent).toContain(m.chatGone);
    expect(screen.queryByTestId("phone-chat-loading")).toBeNull();
  });

  it("is another chat's, never shown for this one: a view open on a different chat is a chat not yet here", () => {
    show(viewOf({ open: openChat({ chat: "other", messages: [message("m1", "assistant", "Not this chat's")] }) }));
    expect(screen.queryByText("Not this chat's")).toBeNull();
    expect(screen.getByTestId("phone-chat-loading")).toBeTruthy();
  });
});

describe("the link", () => {
  it("says nothing while connected", () => {
    show(viewOf());
    expect(screen.queryByTestId("phone-down")).toBeNull();
    expect(screen.queryByText(m.reaching)).toBeNull();
    expect(thread().getAttribute("data-greyed")).toBeNull();
  });

  it("says it is reaching the Mac, as a status, before the Mac has been lost", () => {
    show(viewOf({ link: "connecting", down: null }));
    expect(screen.getByRole("status").textContent).toContain(m.reaching);
    expect(screen.queryByTestId("phone-down")).toBeNull();
  });

  it("says the Mac is away in the Mac's words, with when what is shown was current, and greys the thread", () => {
    const asOf = NOW - 7 * 60_000;
    show(viewOf({ link: "down", down: "lost", open: openChat({ asOf, messages: [message("m1", "assistant", "Sent it")] }) }));
    const banner = screen.getByTestId("phone-down");
    expect(banner.textContent).toContain(m.down("lost", null));
    expect(banner.textContent).toContain(m.greyed(whenText(s, new Date(asOf).toISOString(), NOW)));
    expect(thread().getAttribute("data-greyed")).toBe("true");
    expect(screen.getByText("Sent it")).toBeTruthy();
  });

  it("gives each reason the Mac gave in that reason's own words", () => {
    for (const why of ["lost", "offline"] as const) {
      const { unmount } = show(viewOf({ link: "down", down: why }));
      expect(screen.getByTestId("phone-down").textContent).toContain(m.down(why, null));
      unmount();
    }
  });

  it("says when the list was current for a Mac that was only listing, when no chat was open", () => {
    const view = viewOf({ link: "down", down: "lost", open: null, chats: [], confirmedAt: NOW - 3 * 60_000 }) as Extract<MacView, { phase: "paired" }>;
    render(<LinkBanner s={s} view={view} now={NOW} />);
    expect(screen.getByTestId("phone-down").textContent).toContain(m.greyed(whenText(s, new Date(NOW - 3 * 60_000).toISOString(), NOW)));
  });

  it("does not claim to show anything it has nothing of: no 'as of' with no chat and no list", () => {
    const at = NOW - 3 * 60_000;
    const view = viewOf({ link: "down", down: "lost", open: null, chats: null, confirmedAt: at }) as Extract<MacView, { phase: "paired" }>;
    render(<LinkBanner s={s} view={view} now={NOW} />);
    expect(screen.getByTestId("phone-down").textContent).toContain(m.down("lost", null));
    expect(screen.getByTestId("phone-down").textContent).not.toContain(m.greyed(whenText(s, new Date(at).toISOString(), NOW)));
  });

  it("is nothing for a Mac that has forgotten this phone: its own page says so", () => {
    const view = viewOf({ link: "down", down: "lost", forgotten: true }) as Extract<MacView, { phase: "paired" }>;
    const { container } = render(<LinkBanner s={s} view={view} now={NOW} />);
    expect(container.firstChild).toBeNull();
  });
});

describe("what the Mac no longer holds", () => {
  it("is a note that the view was cleared after fifteen minutes, with nothing of the chat and no greying", () => {
    show(viewOf({ link: "down", down: "lost", cleared: true, open: openChat({ messages: [message("m1", "assistant", "Sent it")] }) }));
    expect(screen.getByText(m.clearedTitle)).toBeTruthy();
    expect(screen.getByText(m.clearedBody)).toBeTruthy();
    expect(screen.queryByText("Sent it")).toBeNull();
    expect(screen.getByTestId("phone-down").textContent).not.toContain(m.greyed(whenOf(SEC)));
    expect(thread().getAttribute("data-greyed")).toBeNull();
  });

  it("is a page that tells the person this phone is forgotten, with no thread and no foot", () => {
    const { container } = show(viewOf({ forgotten: true, link: "down", down: "lost" }));
    expect(screen.getByText(m.forgottenTitle)).toBeTruthy();
    expect(screen.getByText(m.forgottenBody)).toBeTruthy();
    expect(screen.queryByTestId("phone-thread")).toBeNull();
    expect(container.querySelector("footer")).toBeNull();
  });

  it("is an empty page for a Mac that is not paired, with no foot", () => {
    const { container } = show({ phase: "checking" } as MacView);
    expect(container.querySelector(".pf-scroll")).not.toBeNull();
    expect(container.querySelector("footer")).toBeNull();
    expect(container.textContent).toBe("");
  });
});

describe("a chat kept from before", () => {
  it("is shown at once, says when it was current, and its asks wait instead of offering buttons", () => {
    const asOf = NOW - 12 * 60_000;
    show(viewOf({ open: openChat({ current: false, asOf, messages: [message("m1", "assistant", "Sent it")], asks: [approval("a1")] }) }));
    expect(screen.getByTestId("phone-catching-up").textContent).toContain(m.catchingUp(whenText(s, new Date(asOf).toISOString(), NOW)));
    expect(screen.getByText("Sent it")).toBeTruthy();
    const card = document.querySelector<HTMLElement>("article[data-ask='a1']")!;
    expect(within(card).getByText(m.askWaiting)).toBeTruthy();
    expect(within(card).queryByRole("button")).toBeNull();
  });

  it("is up to date once the Mac has answered for it: no catching up, and the buttons are back", () => {
    show(viewOf({ open: openChat({ current: true, asks: [approval("a1")] }) }));
    expect(screen.queryByTestId("phone-catching-up")).toBeNull();
    expect(screen.getByRole("button", { name: m.allowOnce })).toBeTruthy();
  });
});

describe("the asks in the thread", () => {
  it("are the Mac's own cards, with their own buttons, answering through the one road", () => {
    const { allowOnce, no } = show(viewOf({ open: openChat({ asks: [approval("a1", { from: "Manut" })] }) }));
    const card = document.querySelector<HTMLElement>("article[data-ask='a1']")!;
    expect(card.closest(".pf-ask")).not.toBeNull();
    expect(within(card).getByText("Send a LINE broadcast")).toBeTruthy();
    expect(within(card).getByTestId("mac-command").textContent).toBe("line push --all");
    fireEvent.click(within(card).getByRole("button", { name: m.allowOnce }));
    expect(allowOnce).toHaveBeenCalledWith("a1");
    fireEvent.click(within(card).getByRole("button", { name: m.no }));
    expect(no).toHaveBeenCalledWith("a1");
  });

  it("are questions with their choices, answered through the same road", () => {
    const { answer } = show(viewOf({ open: openChat({ asks: [question("q1")] }) }));
    const card = document.querySelector<HTMLElement>("article[data-ask='q1']")!;
    expect(within(card).getAllByText("Which day should it go out?").length).toBeGreaterThan(0);
    fireEvent.click(within(card).getByRole("button", { name: /Friday/ }));
    expect(within(card).getByRole("button", { name: /Friday/ }).getAttribute("aria-pressed")).toBe("true");
    expect(answer).not.toHaveBeenCalled();
  });

  it("offer no buttons at all to a phone that may not answer", () => {
    show(viewOf({ open: openChat({ asks: [approval("a1")] }) }), { allowed: [] });
    const card = document.querySelector<HTMLElement>("article[data-ask='a1']")!;
    expect(within(card).queryByRole("button")).toBeNull();
    expect(within(card).getByText(m.onlyOnMac)).toBeTruthy();
  });

  it("are no cards once settled, but a line saying how they ended, in order", () => {
    show(viewOf({ open: openChat({ messages: [message("m1", "assistant", "Asking")], asks: [approval("a1", { open: false, outcome: "allowed" })] }) }));
    expect(document.querySelector("article[data-ask]")).toBeNull();
    const line = document.querySelector<HTMLElement>("ul.pf-settled > li[data-ask='a1']")!;
    expect(line.textContent).toContain(m.outcomes.allowed);
    expect(line.textContent).toContain("Send a LINE broadcast");
    expect(ids()).toEqual(["m1", "ask:a1"]);
  });

  it("show the words of an answer that did not go, on their own card", () => {
    show(viewOf({ open: openChat({ asks: [approval("a1")], states: { a1: { busy: null, note: "passkey_failed", confirm: null } } }) }));
    expect(screen.getByRole("alert").textContent).toContain(m.notes.passkey_failed);
  });
});

describe("links in a reply", () => {
  it("are said not to open from here, once, when any message holds one", () => {
    show(viewOf({ open: openChat({ messages: [message("m1", "assistant", "See https://example.com/page"), message("m2", "assistant", "and http://example.org")] }) }));
    expect(screen.getAllByText(m.linksNote)).toHaveLength(1);
  });

  it("are not mentioned for a chat with none", () => {
    show(viewOf({ open: openChat({ messages: [message("m1", "assistant", "No links here")] }) }));
    expect(screen.queryByText(m.linksNote)).toBeNull();
  });
});

describe("the working line", () => {
  it("names the step the member is on", () => {
    show(viewOf({ open: openChat({ state: "working", step: "Comparing the suppliers' prices" }) }));
    expect(screen.getByTestId("phone-working").textContent).toContain(m.stepNow("Comparing the suppliers' prices"));
  });

  it("says that it is working when it has no step to name", () => {
    show(viewOf({ open: openChat({ state: "working", step: null }) }));
    expect(screen.getByTestId("phone-working").textContent).toContain(m.states.working);
  });

  it("is not there for a chat that is done or waiting for the person", () => {
    for (const state of ["done", "needs_you"] as const) {
      const { unmount } = show(viewOf({ open: openChat({ state, step: "Comparing" }) }));
      expect(screen.queryByTestId("phone-working")).toBeNull();
      unmount();
    }
  });
});

// A coding lane this phone may stop but not send to: the composer is locked and Stop still shows (a Watch-level phone, whose
// only way to halt a running agent is Stop).
const LANE = { chat: "agent:7", allowed: ["allow", "reply", "stop"] };

describe("Stop", () => {
  it("is not drawn in Manut's own chat even while it works, where there is no agent turn to stop beside the locked box", () => {
    show(viewOf({ open: openChat({ state: "working" }) }), { allowed: ["allow", "reply", "stop", "send"] });
    expect(screen.queryByTestId("phone-stop")).toBeNull();
    expect(screen.getByTestId("phone-box-locked")).toBeTruthy();
  });

  it("is offered while the chat is not done, to a phone that may stop, and stops the one chat once", () => {
    const { stop } = show(viewOf({ chat: "agent:7", open: openChat({ chat: "agent:7", state: "working" }) }), LANE);
    const button = screen.getByRole("button", { name: m.stop });
    expect(button).toBe(screen.getByTestId("phone-stop"));
    fireEvent.click(button);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("is not offered to a chat that is waiting for the person: nothing is streaming", () => {
    show(viewOf({ chat: "agent:7", open: openChat({ chat: "agent:7", state: "needs_you" }) }), LANE);
    expect(screen.queryByTestId("phone-stop")).toBeNull();
  });

  it("hands the focus to the composer when the chat starts waiting while Stop holds it", () => {
    const opts = { chat: "agent:7", allowed: ["allow", "reply", "stop", "send"] };
    const { again } = show(viewOf({ chat: "agent:7", open: openChat({ chat: "agent:7", state: "working" }) }), opts);
    screen.getByTestId("phone-stop").focus();
    expect(document.activeElement).toBe(screen.getByTestId("phone-stop"));
    again(viewOf({ chat: "agent:7", open: openChat({ chat: "agent:7", state: "needs_you" }) }), "agent:7");
    expect(screen.queryByTestId("phone-stop")).toBeNull();
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
  });

  it("hands the focus to the thread when there is no composer to take it", () => {
    const { again } = show(viewOf({ chat: "agent:7", open: openChat({ chat: "agent:7", state: "working" }) }), LANE);
    screen.getByTestId("phone-stop").focus();
    again(viewOf({ chat: "agent:7", open: openChat({ chat: "agent:7", state: "needs_you" }) }), "agent:7");
    expect(document.activeElement?.className).toContain("pc-scroll");
  });

  it("does not move the focus when Stop leaves while it is elsewhere", () => {
    const { again } = show(viewOf({ chat: "agent:7", open: openChat({ chat: "agent:7", state: "working" }) }), LANE);
    again(viewOf({ chat: "agent:7", open: openChat({ chat: "agent:7", state: "needs_you" }) }), "agent:7");
    expect(document.activeElement).toBe(document.body);
  });

  it("says it is stopping, and is busy, while the stop is on its way", () => {
    show(viewOf({ chat: "agent:7", open: openChat({ chat: "agent:7", state: "working", stopping: true }) }), LANE);
    const button = screen.getByRole("button", { name: m.stopping });
    expect(button.getAttribute("aria-busy")).toBe("true");
  });

  it("is not offered for a chat that is done, with the link down, or to a phone that may not stop", () => {
    const done = show(viewOf({ open: openChat({ state: "done" }) }));
    expect(screen.queryByTestId("phone-stop")).toBeNull();
    done.unmount();
    const down = show(viewOf({ link: "down", down: "lost", open: openChat({ state: "working" }) }));
    expect(screen.queryByTestId("phone-stop")).toBeNull();
    down.unmount();
    show(viewOf({ open: openChat({ state: "working" }) }), { allowed: ["allow", "reply"] });
    expect(screen.queryByTestId("phone-stop")).toBeNull();
  });

  it("shows why a stop did not go, in the Mac's words, above the box", () => {
    show(viewOf({ open: openChat({ state: "working", stopNote: "late" }) }));
    expect(screen.getByText(m.notes.late)).toBeTruthy();
  });
});

describe("the box", () => {
  it("says that messages are sent from the Mac, with a lock, where the app only watches and answers", () => {
    show(viewOf({ open: openChat() }));
    expect(screen.getByTestId("phone-box-locked").textContent).toContain(f["phone.boxLocked"]);
    expect(document.querySelector(".pf-send")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("is locked until the chat is loaded, so a send never has an empty baseline", () => {
    show(viewOf({ chat: "agent:7", open: openChat({ chat: "agent:7", loaded: false }) }), { chat: "agent:7", allowed: ["allow", "reply", "stop", "send"] });
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "hello" } });
    expect((screen.getByTestId("chat-send") as HTMLButtonElement).disabled).toBe(true);
  });

  it("is the web app's own message box, in a coding lane where the Mac lets this phone send", () => {
    show(viewOf({ chat: "agent:7", open: openChat({ chat: "agent:7" }) }), { chat: "agent:7", allowed: ["allow", "reply", "stop", "send"] });
    expect(document.querySelector(".pf-send")).not.toBeNull();
    expect(screen.getByRole("textbox")).toBeTruthy();
    expect(screen.queryByTestId("phone-box-locked")).toBeNull();
  });

  it("stays locked in a chat that is not a coding lane, or in a lane the phone may not send to", () => {
    const buddy = show(viewOf({ open: openChat() }), { allowed: ["allow", "reply", "stop", "send"] });
    expect(screen.getByTestId("phone-box-locked")).toBeTruthy();
    buddy.unmount();
    show(viewOf({ open: openChat({ chat: "agent:7" }) }), { chat: "agent:7" });
    expect(screen.getByTestId("phone-box-locked")).toBeTruthy();
  });

  it("is locked while the chat is not here yet", () => {
    show(viewOf({ open: null }), { chat: "agent:7", allowed: ["send"] });
    expect(screen.getByTestId("phone-box-locked")).toBeTruthy();
  });
});

describe("what a screen reader is told", () => {
  const old = [message("m1", "user", "Please send the news", SEC - 900), message("m2", "assistant", "Sent it", SEC - 600)];
  const region = () => document.querySelector<HTMLElement>(".k-vh[aria-live='polite']")!;

  it("is a polite live region at the foot, empty while the chat only holds what it opened with", () => {
    show(viewOf({ open: openChat({ messages: old }) }));
    expect(region().getAttribute("aria-live")).toBe("polite");
    expect(region().closest("footer")).not.toBeNull();
    expect(said()).toBe("");
  });

  it("is the new reply, whole, under Manut's name, once it has arrived", () => {
    const view = show(viewOf({ open: openChat({ messages: old }) }));
    view.again(viewOf({ open: openChat({ messages: [...old, message("m3", "assistant", "Anything else?", SEC)] }) }));
    expect(said()).toBe(`${f["phone.manut"]}: Anything else?`);
  });

  it("is the word Reply for a chat that names nobody", () => {
    const view = show(viewOf({ open: openChat({ chat: "c1", messages: old }) }), { chat: "c1" });
    view.again(viewOf({ open: openChat({ chat: "c1", messages: [...old, message("m3", "assistant", "Anything else?", SEC)] }) }), "c1");
    expect(said()).toBe(`${m.reply}: Anything else?`);
  });

  it("is only the newest, when several replies arrive together", () => {
    const view = show(viewOf({ open: openChat({ messages: old }) }));
    view.again(viewOf({ open: openChat({ messages: [...old, message("m3", "assistant", "First", SEC - 5), message("m4", "assistant", "Second", SEC)] }) }));
    expect(said()).toBe(`${f["phone.manut"]}: Second`);
  });

  it("is nothing for the person's own message", () => {
    const view = show(viewOf({ open: openChat({ messages: old }) }));
    view.again(viewOf({ open: openChat({ messages: [...old, message("m3", "user", "Thanks", SEC)] }) }));
    expect(said()).toBe("");
  });

  it("is the same once more when the page is drawn again with nothing new", () => {
    const view = show(viewOf({ open: openChat({ messages: old }) }));
    const next = viewOf({ open: openChat({ messages: [...old, message("m3", "assistant", "Anything else?", SEC)] }) });
    view.again(next);
    view.again(next);
    expect(said()).toBe(`${f["phone.manut"]}: Anything else?`);
  });

  it("is nothing of another chat's messages on opening it: only what arrives while it is on screen", () => {
    const view = show(viewOf({ open: openChat({ messages: old }) }));
    view.again(viewOf({ open: openChat({ chat: "c2", messages: [message("n1", "assistant", "Another chat's reply")] }) }), "c2");
    expect(said()).toBe("");
  });

  it("is nothing while the chat is loading, however the thread fills in", () => {
    const view = show(viewOf({ open: openChat({ loaded: false }) }));
    view.again(viewOf({ open: openChat({ loaded: true, messages: old }) }));
    expect(said()).toBe("");
  });
});

describe("where the thread scrolls", () => {
  /** jsdom has no layout: give every element a height, so that "the end" is a place the page can be at. */
  function layout(height: { value: number }, visible = 400) {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => height.value);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => visible);
  }
  const scroller = () => thread().parentElement as HTMLElement;
  const old = [message("m1", "user", "One"), message("m2", "assistant", "Two")];

  it("opens at its newest end", () => {
    layout({ value: 1000 });
    show(viewOf({ open: openChat({ messages: old }) }));
    expect(scroller().scrollTop).toBe(1000);
  });

  it("follows what arrives while the person is at the end", () => {
    const height = { value: 1000 };
    layout(height);
    const view = show(viewOf({ open: openChat({ messages: old }) }));
    height.value = 1400;
    view.again(viewOf({ open: openChat({ messages: [...old, message("m3", "assistant", "Three", SEC)] }) }));
    expect(scroller().scrollTop).toBe(1400);
  });

  it("counts a place within eighty pixels of the end as the end", () => {
    const height = { value: 1000 };
    layout(height);
    const view = show(viewOf({ open: openChat({ messages: old }) }));
    scroller().scrollTop = 520;
    fireEvent.scroll(scroller());
    height.value = 1400;
    view.again(viewOf({ open: openChat({ messages: [...old, message("m3", "assistant", "Three", SEC)] }) }));
    expect(scroller().scrollTop).toBe(1400);
  });

  it("leaves a person who scrolled back to read where they are", () => {
    const height = { value: 1000 };
    layout(height);
    const view = show(viewOf({ open: openChat({ messages: old }) }));
    scroller().scrollTop = 100;
    fireEvent.scroll(scroller());
    height.value = 1400;
    view.again(viewOf({ open: openChat({ messages: [...old, message("m3", "assistant", "Three", SEC)] }) }));
    expect(scroller().scrollTop).toBe(100);
  });

  it("opens another chat at its end, wherever the last was left", () => {
    const height = { value: 1000 };
    layout(height);
    const view = show(viewOf({ open: openChat({ messages: old }) }));
    scroller().scrollTop = 100;
    fireEvent.scroll(scroller());
    height.value = 900;
    view.again(viewOf({ open: openChat({ chat: "c2", messages: [message("n1", "assistant", "Another")] }) }), "c2");
    expect(scroller().scrollTop).toBe(900);
  });

  it("goes to the end when the chat's messages have come, though it opened empty", () => {
    const height = { value: 300 };
    layout(height);
    const view = show(viewOf({ open: openChat({ loaded: false }) }));
    height.value = 1200;
    view.again(viewOf({ open: openChat({ loaded: true, messages: old }) }));
    expect(scroller().scrollTop).toBe(1200);
  });
});
