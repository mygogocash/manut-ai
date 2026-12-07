// The mobile chat screen (item 338, Gate G7; src/frame/ChatPage.tsx, src/chat/): answers bubbled in the companion and full
// width in a task chat, the person's words in a bubble in both, the composer at 48 points where the person may send, the
// honest receipts (Sending, Queued, Didn't send with Try again, never Seen), the asks while the link is down, and the
// floating title. ChatPage.test.tsx holds everything the page did before item 338, unchanged; the Mac is a view and a few
// spies here too, so each state is put exactly.
import { FAMILY } from "@manut/faces";
import type { ApprovalAsk, MacRemote, MacView, MessageView, OpenChat } from "@manut/machine-client";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatTitle } from "../src/chat/ChatTitle";
import { ChatPage } from "../src/frame/ChatPage";
import { phoneStrings, phoneWords } from "./words";

const s = phoneStrings();
const m = s.mac;
const f = phoneWords.frame;
const NOW = Date.parse("2026-12-05T03:00:00Z");
const SEC = NOW / 1000;

const message = (id: string, role: "user" | "assistant", text: string, ts = SEC - 600): MessageView => ({ id, role, text, ts });
const approval = (id: string): ApprovalAsk => ({ kind: "approval", id, revision: 1, open: true, ts: SEC - 300, title: "Send a LINE broadcast", command: "line push --all", offers: ["once", "deny"] });

function openChat(chat: string, messages: MessageView[] = [], asks: ApprovalAsk[] = []): OpenChat {
  return {
    view: { chat, title: "Launch", state: "done", step: null, messages, asks },
    asks: new Map(),
    stopping: false,
    stopNote: null,
    loaded: true,
    current: true,
    asOf: NOW,
    slow: false,
  };
}

function viewOf(open: OpenChat | null, over: Record<string, unknown> = {}): MacView {
  return {
    phase: "paired",
    link: "live",
    down: null,
    confirmedAt: NOW,
    cleared: false,
    forgotten: false,
    chats: [],
    listed: true,
    open,
    chatGone: false,
    forgetting: false,
    notify: null,
    machine: null,
    projects: [],
    operation: { busy: false, note: null, confirm: null },
    ...over,
  } as unknown as MacView;
}

/** A remote whose `view` the test changes, as the shared client does, and whose send answers when the test says. */
function remoteOf(first: MacView, allowed: readonly string[] = ["allow", "reply", "stop", "send"]) {
  let answer: (value: Record<string, unknown> | null) => void = () => undefined;
  const holder = { view: first };
  const spies = {
    sendMessage: vi.fn(
      () =>
        new Promise<Record<string, unknown> | null>((resolve) => {
          answer = resolve;
        }),
    ),
    allowOnce: vi.fn(async () => undefined),
    no: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
  };
  const remote = {
    get view() {
      return holder.view;
    },
    may: (name: string) => allowed.includes(name),
    ...spies,
  } as unknown as MacRemote;
  return { remote, holder, spies, answer: (value: Record<string, unknown> | null) => answer(value) };
}

function show(view: MacView, chat: string, companion: boolean, allowed?: readonly string[]) {
  const made = remoteOf(view, allowed);
  const page = () => <ChatPage s={s} words={f} remote={made.remote} place={{ host: "mac", chat }} now={NOW} companion={companion} />;
  const rendered = render(page());
  return {
    ...made,
    ...rendered,
    /** The Mac's view changed: the page draws again, as the frame redraws on every change. */
    change: (next: MacView) => {
      made.holder.view = next;
      rendered.rerender(page());
    },
  };
}

const reply = () => document.querySelector<HTMLElement>("article.pf-reply")!;
const typeAndSend = (text: string) => {
  fireEvent.change(screen.getByRole("textbox", { name: m.messageLabel }), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: m.sendMessage }));
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("answers (Gate G7)", () => {
  const thread = [message("m1", "user", "How did the launch go?", SEC - 900), message("m2", "assistant", "Forty orders on the first day.")];

  it("are bubbles in the companion, named Manut with the time for a screen reader", () => {
    show(viewOf(openChat("buddy", thread)), "buddy", true);
    expect(reply().getAttribute("data-style")).toBe("bubble");
    expect(reply().querySelector(".pc-bubble")?.textContent).toBe("Forty orders on the first day.");
    expect(reply().getAttribute("aria-label")).toMatch(new RegExp(`^${f["phone.manut"]}, `));
    expect(screen.getByTestId("phone-thread").getAttribute("data-style")).toBe("bubble");
  });

  it("are full width with no bubble in a task or code chat, under the member's face and name", () => {
    show(viewOf(openChat("agent:7", thread)), "agent:7", false);
    expect(reply().getAttribute("data-style")).toBe("flat");
    expect(reply().querySelector(".pc-bubble")).toBeNull();
    expect(reply().querySelector("[data-face='kit']")).not.toBeNull();
    expect(reply().querySelector(".pf-who")?.textContent).toMatch(new RegExp(`^${m.reply}, `));
  });

  it("leave the person's own words in a bubble on their side in both", () => {
    for (const [chat, companion] of [["buddy", true], ["agent:7", false]] as const) {
      const shown = show(viewOf(openChat(chat, thread)), chat, companion);
      expect(document.querySelector("article.pf-you")?.textContent).toBe("How did the launch go?");
      shown.unmount();
    }
  });

  it("fold past twelve lines in a bubble too, with Show all", () => {
    const long = Array.from({ length: 14 }, (_, i) => `line ${i + 1}`).join("\n");
    show(viewOf(openChat("buddy", [message("m1", "assistant", long)])), "buddy", true);
    expect(reply().querySelector("p.pf-text")?.classList.contains("pf-fold")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: f["phone.showAll"] }));
    expect(reply().querySelector("p.pf-text")?.classList.contains("pf-fold")).toBe(false);
  });

  it("keep a Mac's links as plain words, never a link that opens", () => {
    show(viewOf(openChat("buddy", [message("m1", "assistant", "See https://example.com/menu")])), "buddy", true);
    expect(screen.getByTestId("phone-thread").querySelector("a")).toBeNull();
    expect(screen.getByText(m.linksNote)).toBeTruthy();
  });
});

describe("the composer", () => {
  it("is the pill with a named box and a 48-point send button, offered only where the person may send", () => {
    show(viewOf(openChat("agent:7")), "agent:7", false);
    const composer = screen.getByTestId("chat-composer");
    expect(within(composer).getByRole("textbox", { name: m.messageLabel })).toBeTruthy();
    const send = within(composer).getByRole("button", { name: m.sendMessage });
    expect(send.classList.contains("pc-send")).toBe(true);
    // No inline height holds it at 44 (item 335d's finding): its size is the stylesheet's 48 alone.
    expect(send.getAttribute("style")).toBeNull();
    // A Mac chat takes no attachment (item 343): no request a phone may send a Mac carries one.
    expect(screen.queryByTestId("chat-attach")).toBeNull();
  });

  it("is not there, and the box says so, where the person may not send now", () => {
    show(viewOf(openChat("agent:7")), "agent:7", false, ["allow", "reply", "stop"]);
    expect(screen.queryByTestId("chat-composer")).toBeNull();
    expect(screen.getByTestId("phone-box-locked")).toBeTruthy();
  });

  it("sends nothing empty: Send waits for words", () => {
    const { spies } = show(viewOf(openChat("agent:7")), "agent:7", false);
    const send = screen.getByRole("button", { name: m.sendMessage }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "   " } });
    expect(send.disabled).toBe(true);
    fireEvent.click(send);
    expect(spies.sendMessage).not.toHaveBeenCalled();
  });

  it("keeps Return for a new line, and sends with Command or Control and Return", () => {
    const { spies } = show(viewOf(openChat("agent:7")), "agent:7", false);
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "Add the menu" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(spies.sendMessage).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    expect(spies.sendMessage).toHaveBeenCalledWith("Add the menu");
  });

  it("waits, keeping its words, while something else is on its way to the Mac", () => {
    const { spies } = show(viewOf(openChat("agent:7"), { operation: { busy: true, note: null, confirm: null } }), "agent:7", false);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Add the menu" } });
    expect((screen.getByRole("button", { name: m.sendMessage }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Add the menu");
    expect(spies.sendMessage).not.toHaveBeenCalled();
  });
});

describe("a Mac the phone cannot reach", () => {
  it("says so in its chat, where a deep link opened it, instead of an empty page", () => {
    show({ phase: "unavailable" } as unknown as MacView, "agent:7", false);
    expect(screen.getByText(m.unavailableTitle)).toBeTruthy();
  });
});

describe("a receipt", () => {
  it("is Sending, then Queued once the Mac took it, and goes once the chat holds the message", async () => {
    const shown = show(viewOf(openChat("agent:7", [message("m1", "assistant", "Ready.")])), "agent:7", false);
    typeAndSend("Add the menu");
    expect(shown.spies.sendMessage).toHaveBeenCalledWith("Add the menu");
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
    expect(screen.getByTestId("chat-receipt").textContent).toBe(f["phone.sending"]);
    expect(screen.getByTestId("chat-outgoing").textContent).toContain("Add the menu");
    await act(async () => shown.answer({ t: "done" }));
    expect(screen.getByTestId("chat-receipt").textContent).toBe(f["phone.queued"]);
    expect(screen.getByTestId("chat-receipt").getAttribute("role")).toBe("status");
    shown.change(viewOf(openChat("agent:7", [message("m1", "assistant", "Ready."), message("m2", "user", "Add the menu", SEC)])));
    expect(screen.queryByTestId("chat-outgoing")).toBeNull();
    expect(document.querySelectorAll("article.pf-you")).toHaveLength(1);
  });

  it("does not come back once the message has left the newest ones the client keeps", async () => {
    const shown = show(viewOf(openChat("agent:7", [message("m1", "assistant", "Ready.")])), "agent:7", false);
    typeAndSend("Add the menu");
    await act(async () => shown.answer({ t: "done" }));
    shown.change(viewOf(openChat("agent:7", [message("m1", "assistant", "Ready."), message("m2", "user", "Add the menu", SEC)])));
    expect(screen.queryByTestId("chat-outgoing")).toBeNull();
    // 100 newer messages later the client no longer holds m2: the send was reconciled, so its receipt stays gone.
    shown.change(viewOf(openChat("agent:7", [message("m1", "assistant", "Ready.")])));
    expect(screen.queryByTestId("chat-outgoing")).toBeNull();
  });

  it("is Didn't send, with why and Try again, when the Mac did not answer; Try again sends the same words again", async () => {
    const shown = show(viewOf(openChat("agent:7")), "agent:7", false);
    typeAndSend("Add the menu");
    await act(async () => shown.answer(null));
    const receipt = screen.getByTestId("chat-receipt");
    expect(receipt.textContent).toBe(`${f["phone.notSent"]}. ${m.actionUnknown}`);
    expect(receipt.getAttribute("role")).toBe("alert");
    fireEvent.click(screen.getByRole("button", { name: f["phone.tryAgain"] }));
    expect(shown.spies.sendMessage).toHaveBeenCalledTimes(2);
    expect(shown.spies.sendMessage).toHaveBeenLastCalledWith("Add the menu");
    expect(screen.getByTestId("chat-receipt").textContent).toBe(f["phone.sending"]);
    expect(screen.getAllByTestId("chat-outgoing")).toHaveLength(1);
  });

  it("says why in the Mac's words when the Mac refused it", async () => {
    const shown = show(viewOf(openChat("agent:7")), "agent:7", false);
    typeAndSend("Add the menu");
    shown.holder.view = viewOf(openChat("agent:7"), { operation: { busy: false, note: "level", confirm: null } });
    await act(async () => shown.answer({ t: "refused", reason: "level" }));
    expect(screen.getByTestId("chat-receipt").textContent).toBe(`${f["phone.notSent"]}. ${m.notes.level}`);
  });

  // Item 342: the phone may send where its Mac gives Work, and the Mac stays the authority. A refusal that sending again
  // cannot change is the Mac's one plain line, with no Try again, and the words are sent exactly once.
  for (const [note, reason] of [["level", "level"], ["passkey_failed", null], ["passkey_refused", "no_verification"], ["forgotten", "unknown_device"]] as const) {
    it(`shows the Mac's ${note} refusal in one line with no Try again, and sends the words once`, async () => {
      const shown = show(viewOf(openChat("agent:7")), "agent:7", false);
      typeAndSend("Add the menu");
      shown.holder.view = viewOf(openChat("agent:7"), { operation: { busy: false, note, confirm: null } });
      await act(async () => shown.answer(reason === null ? null : { t: "refused", reason }));
      const receipt = screen.getByTestId("chat-receipt");
      expect(receipt.textContent).toBe(`${f["phone.notSent"]}. ${m.notes[note]}`);
      expect(screen.queryByTestId("chat-again")).toBeNull();
      expect(screen.queryByRole("button", { name: f["phone.tryAgain"] })).toBeNull();
      expect(shown.spies.sendMessage).toHaveBeenCalledTimes(1);
    });
  }

  it("does not give a send that never started another send's final refusal, so its Try again stays", async () => {
    const shown = show(viewOf(openChat("agent:7")), "agent:7", false);
    typeAndSend("first");
    await act(async () => shown.answer(null));
    // A second send is refused for good by the Mac, which leaves its note in the operation.
    typeAndSend("second");
    shown.holder.view = viewOf(openChat("agent:7"), { operation: { busy: false, note: "passkey_failed", confirm: null } });
    await act(async () => shown.answer(null));
    expect(screen.getAllByRole("button", { name: f["phone.tryAgain"] })).toHaveLength(1);
    // Trying the first again returns at once, as the client does when it may not send: no operation, so no new note.
    fireEvent.click(screen.getByRole("button", { name: f["phone.tryAgain"] }));
    await act(async () => shown.answer(null));
    const receipts = screen.getAllByTestId("chat-receipt").map((el) => el.textContent);
    expect(receipts).toEqual([`${f["phone.notSent"]}. ${m.actionUnknown}`, `${f["phone.notSent"]}. ${m.notes.passkey_failed}`]);
    expect(screen.getAllByRole("button", { name: f["phone.tryAgain"] })).toHaveLength(1);
  });

  it("offers Confirm while the passkey prompt waits for a tap, and nothing else answers it", () => {
    const confirm = vi.fn();
    const shown = show(viewOf(openChat("agent:7")), "agent:7", false);
    typeAndSend("Add the menu");
    shown.change(viewOf(openChat("agent:7"), { operation: { busy: false, note: "confirm", confirm } }));
    fireEvent.click(screen.getByTestId("chat-confirm"));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(shown.spies.allowOnce).not.toHaveBeenCalled();
    expect(shown.spies.no).not.toHaveBeenCalled();
  });

  it("never says Seen or Read, in any state", async () => {
    const shown = show(viewOf(openChat("agent:7")), "agent:7", false);
    const words = () => document.body.textContent ?? "";
    typeAndSend("one");
    expect(words()).not.toMatch(/\b(Seen|Read)\b/);
    await act(async () => shown.answer({ t: "done" }));
    expect(words()).not.toMatch(/\b(Seen|Read)\b/);
    for (const key of ["phone.sending", "phone.queued", "phone.notSent", "phone.tryAgain"] as const) expect(f[key]).not.toMatch(/seen|read/i);
  });
});

describe("asks and the link", () => {
  it("are the settle-once cards inline, answered only by their own buttons", () => {
    const { spies } = show(viewOf(openChat("buddy", [], [approval("a1")])), "buddy", true);
    const card = document.querySelector<HTMLElement>("[data-ask='a1']")!.closest(".pf-ask") as HTMLElement;
    // A scroll, a swipe or a press anywhere else in the thread answers nothing.
    fireEvent.scroll(document.querySelector(".pf-scroll")!);
    fireEvent.touchStart(card, { touches: [{ clientX: 10, clientY: 10 }] });
    fireEvent.touchEnd(card, { changedTouches: [{ clientX: 200, clientY: 10 }] });
    fireEvent.click(screen.getByTestId("phone-thread"));
    expect(spies.allowOnce).not.toHaveBeenCalled();
    expect(spies.no).not.toHaveBeenCalled();
    fireEvent.click(within(card).getByRole("button", { name: m.allowOnce }));
    expect(spies.allowOnce).toHaveBeenCalledWith("a1");
  });

  it("cannot be answered while the link to the Mac is down, and the banner says it is down", () => {
    show(viewOf(openChat("buddy", [], [approval("a1")]), { link: "down", down: "lost" }), "buddy", true);
    expect(screen.getByTestId("phone-down")).toBeTruthy();
    const card = document.querySelector<HTMLElement>("[data-ask='a1']")!.closest(".pf-ask") as HTMLElement;
    expect(within(card).queryByRole("button", { name: m.allowOnce })).toBeNull();
    expect(within(card).queryByRole("button", { name: m.no })).toBeNull();
  });

  it("keeps the banner in the scroller, where it stays in view under the floating title", () => {
    show(viewOf(openChat("buddy"), { link: "down", down: "lost" }), "buddy", true);
    expect(screen.getByTestId("phone-down").closest(".pc-link")?.parentElement?.classList.contains("pf-scroll")).toBe(true);
  });

  it("offers Stop while the chat works", () => {
    const open = openChat("agent:7");
    const working = { ...open, view: { ...open.view, state: "working" as const } };
    const { spies } = show(viewOf(working), "agent:7", false);
    fireEvent.click(screen.getByTestId("phone-stop"));
    expect(spies.stop).toHaveBeenCalledTimes(1);
  });
});

describe("the floating title", () => {
  it("is Manut's face in a rounded square with a Manut pill, for the companion", () => {
    render(<ChatTitle companion name={f["phone.manut"]} title="Launch" />);
    const face = screen.getByTestId("chat-face");
    expect(face.querySelector("[data-face='manut']")?.getAttribute("aria-hidden")).toBe("true");
    expect(face.classList.contains("pc-head-face")).toBe(true);
    expect(document.querySelector(".pc-head")?.textContent).toBe(f["phone.manut"]);
    expect(Object.hasOwn(FAMILY, "manut")).toBe(true);
  });

  it("is the chat's own title, with no face, for a task chat", () => {
    render(<ChatTitle companion={false} name={f["phone.manut"]} title="Launch the new menu" />);
    expect(screen.queryByTestId("chat-face")).toBeNull();
    expect(document.querySelector(".pc-head")?.textContent).toBe("Launch the new menu");
  });
});

// Item 343b: a Mac's read acknowledgement, and a text file with a message to a coding chat.
describe("what the Mac says of a message once it is in the chat (item 343b)", () => {
  const mine = (extra: Partial<MessageView>): MessageView => ({ ...message("u1", "user", "Add the menu"), ...extra });

  it("is Seen only where the Mac sent its read acknowledgement, under the person's newest message alone", () => {
    show(viewOf(openChat("agent:7", [{ ...message("u0", "user", "Earlier"), seenAt: NOW - 90_000 }, mine({ seenAt: NOW - 1_000 }), message("a1", "assistant", "On it")])), "agent:7", false);
    const receipts = screen.getAllByTestId("chat-thread-receipt");
    expect(receipts.map((r) => r.textContent)).toEqual([f["phone.seen"]]);
    expect(receipts[0]!.previousElementSibling?.getAttribute("data-message")).toBe("u1");
    expect(document.querySelector("[data-message='u1']")?.getAttribute("aria-label")).toMatch(new RegExp(`, ${f["phone.seen"]}$`));
  });

  it("is Queued while the Mac says its agent still holds the message, and nothing at all from a Mac that says neither", () => {
    const shown = show(viewOf(openChat("agent:7", [mine({ queued: true })])), "agent:7", false);
    expect(screen.getByTestId("chat-thread-receipt").textContent).toBe(f["phone.queued"]);
    shown.change(viewOf(openChat("agent:7", [mine({})])));
    expect(screen.queryByTestId("chat-thread-receipt")).toBeNull();
    expect(document.body.textContent).not.toContain(f["phone.seen"]);
  });

  it("follows a message this phone sent from Queued to Seen as the Mac's catch-up says the agent took it, never on a timer", async () => {
    const shown = show(viewOf(openChat("agent:7")), "agent:7", false);
    typeAndSend("Add the menu");
    await act(async () => shown.answer({ t: "done" }));
    expect(screen.getByTestId("chat-receipt").textContent).toBe(f["phone.queued"]);
    shown.change(viewOf(openChat("agent:7", [mine({ queued: true })])));
    expect(screen.queryByTestId("chat-outgoing")).toBeNull();
    expect(screen.getByTestId("chat-thread-receipt").textContent).toBe(f["phone.queued"]);
    shown.change(viewOf(openChat("agent:7", [mine({ seenAt: NOW })])));
    expect(screen.getByTestId("chat-thread-receipt").textContent).toBe(f["phone.seen"]);
  });
});

describe("a text file with a message to a coding chat (item 343b)", () => {
  const attachPasted = (text: string, name = "") => {
    fireEvent.click(screen.getByTestId("chat-attach"));
    fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: text } });
    if (name) fireEvent.change(screen.getByTestId("chat-attach-name"), { target: { value: name } });
    fireEvent.click(screen.getByTestId("chat-attach-add"));
  };

  it("is offered by the + only where the Mac lists send_file", () => {
    const without = show(viewOf(openChat("agent:7")), "agent:7", false);
    expect(screen.queryByTestId("chat-attach")).toBeNull();
    without.unmount();
    show(viewOf(openChat("agent:7")), "agent:7", false, ["send", "send_file", "stop"]);
    expect(screen.getByTestId("chat-attach").getAttribute("aria-label")).toBe(m.attach.attach);
  });

  it("goes with the next message once, shows by name and length, and leaves the box", async () => {
    const shown = show(viewOf(openChat("agent:7")), "agent:7", false, ["send", "send_file", "stop"]);
    attachPasted("Prices for May", "prices.txt");
    expect(screen.getByTestId("chat-attached").textContent).toContain("prices.txt");
    typeAndSend("Use these");
    expect(shown.spies.sendMessage).toHaveBeenCalledWith("Use these", { name: "prices.txt", text: "Prices for May" });
    expect(screen.queryByTestId("chat-attached")).toBeNull();
    expect(screen.getByTestId("chat-outgoing-file").textContent).toBe(`prices.txt, ${m.attach.chars(14)}`);
    await act(async () => shown.answer({ t: "done" }));
    // The chat names the file once the Mac has it, and never its words.
    shown.change(viewOf(openChat("agent:7", [{ ...message("u1", "user", "Use these"), files: [{ name: "prices.txt" }], queued: true }])));
    expect(screen.queryByTestId("chat-outgoing")).toBeNull();
    expect(screen.getByTestId("chat-file").textContent).toBe("prices.txt");
    expect(document.body.textContent).not.toContain("Prices for May");
  });

  it("sends a file with no words (item 343c): Send waits for the file, then goes with empty words and no empty bubble", async () => {
    const shown = show(viewOf(openChat("agent:7")), "agent:7", false, ["send", "send_file", "stop"]);
    const send = screen.getByTestId("chat-send") as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    attachPasted("Prices for May", "prices.txt");
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    expect(shown.spies.sendMessage).toHaveBeenCalledTimes(1);
    expect(shown.spies.sendMessage).toHaveBeenCalledWith("", { name: "prices.txt", text: "Prices for May" });
    // The file's name and length are the message: no bubble of an empty line.
    expect(screen.getByTestId("chat-outgoing-file").textContent).toBe(`prices.txt, ${m.attach.chars(14)}`);
    expect(screen.getByTestId("chat-outgoing").querySelector(".pf-you")).toBeNull();
    expect(send.disabled).toBe(true);
    await act(async () => shown.answer({ t: "done" }));
    // The Mac holds a message with no words that names the file: it answers the send, and shows no empty bubble either.
    shown.change(viewOf(openChat("agent:7", [{ ...message("u1", "user", ""), files: [{ name: "prices.txt" }], queued: true }])));
    expect(screen.queryByTestId("chat-outgoing")).toBeNull();
    expect(screen.getByTestId("chat-file").textContent).toBe("prices.txt");
    expect(document.querySelector('[data-message="u1"]')).toBeNull();
  });

  it("takes the file away again and Send waits for words once more", () => {
    const shown = show(viewOf(openChat("agent:7")), "agent:7", false, ["send", "send_file", "stop"]);
    attachPasted("Prices", "prices.txt");
    fireEvent.click(within(screen.getByTestId("chat-attached")).getByRole("button"));
    expect((screen.getByTestId("chat-send") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("chat-send"));
    expect(shown.spies.sendMessage).not.toHaveBeenCalled();
  });

  it("refuses in the sheet a file the Mac would not take, and sends nothing", () => {
    const shown = show(viewOf(openChat("agent:7")), "agent:7", false, ["send", "send_file", "stop"]);
    attachPasted("x".repeat(20_001));
    expect(screen.getByTestId("chat-attach-refused").textContent).toBe(m.attach.why.too_long);
    expect(screen.queryByTestId("chat-attached")).toBeNull();
    expect(shown.spies.sendMessage).not.toHaveBeenCalled();
  });

  it("says the Mac's refusal of a file in its one line, with no Try again", async () => {
    const shown = show(viewOf(openChat("agent:7")), "agent:7", false, ["send", "send_file", "stop"]);
    attachPasted("Prices");
    typeAndSend("Use these");
    shown.holder.view = viewOf(openChat("agent:7"), { operation: { busy: false, note: "bad_file", confirm: null } });
    await act(async () => shown.answer({ t: "refused", reason: "bad_file" }));
    expect(screen.getByTestId("chat-receipt").textContent).toBe(`${f["phone.notSent"]}. ${m.notes.bad_file}`);
    expect(screen.queryByTestId("chat-again")).toBeNull();
  });
});
