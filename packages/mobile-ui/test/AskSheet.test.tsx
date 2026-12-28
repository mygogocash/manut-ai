// The approval sheet by itself (src/frame/AskSheet.tsx, item 330; machines.md, "Approve on the phone"): what it says of the ask
// before its buttons, which buttons it offers and when, that closing it is never an answer, that nothing closes it while an
// answer is on its way, and where the focus goes. The frame's own tests (PhoneFrame.test.tsx) show it over the pretend Mac;
// these hold each of its states, which that Mac cannot all reach, over a Mac that is only a pair of spies.
import type { ApprovalAsk, AskState, MacRemote } from "@manut/machine-client";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AskSheet, keepTab } from "../src/frame/AskSheet";
import { phoneStrings, phoneWords } from "./words";

const m = phoneStrings().mac;
const f = phoneWords.frame;

const ask = (extra: Partial<ApprovalAsk> = {}): ApprovalAsk => ({
  kind: "approval",
  id: "a1",
  revision: 1,
  open: true,
  ts: 0,
  title: "Send a LINE broadcast",
  command: "line push --all",
  offers: ["once", "deny"],
  ...extra,
});
const idle: AskState = { busy: null, note: null, confirm: null };

interface Setup {
  ask?: ApprovalAsk;
  state?: AskState | null;
  live?: boolean;
  /** What the app's floor lets this phone do: Allow once, and No. */
  allow?: boolean;
  deny?: boolean;
}

function show(setup: Setup = {}) {
  const allowOnce = vi.fn(async () => undefined);
  const no = vi.fn(async () => undefined);
  const remote = {
    // The page asks `may("allow")` for Allow once and `may("reply", { no: true })` for No.
    may: (name: string) => (name === "allow" ? (setup.allow ?? true) : name === "reply" ? (setup.deny ?? true) : false),
    allowOnce,
    no,
  } as unknown as MacRemote;
  const close = vi.fn();
  const view = render(<AskSheet m={m} words={f} ask={setup.ask ?? ask()} state={setup.state === undefined ? idle : setup.state} remote={remote} live={setup.live ?? true} close={close} />);
  return { allowOnce, no, close, view, remote };
}

const sheet = () => screen.getByTestId("phone-sheet");
const buttons = () => within(sheet()).getAllByRole("button");
const named = () => buttons().map((button) => button.getAttribute("data-testid"));
const swipeDown = (target: Element) => {
  fireEvent.pointerDown(target, { pointerId: 5, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
  fireEvent.pointerUp(window, { pointerId: 5, pointerType: "touch", clientX: 102, clientY: 200 });
};

describe("what the sheet says of the ask", () => {
  it("is a modal dialog named by the ask's title and described by the rest of it", () => {
    show({ ask: ask({ from: "Manut", cwd: "/shop" }) });
    const box = sheet();
    expect(box.getAttribute("role")).toBe("dialog");
    expect(box.getAttribute("aria-modal")).toBe("true");
    expect(screen.getByRole("dialog", { name: "Send a LINE broadcast" })).toBe(box);
    const detail = document.getElementById(box.getAttribute("aria-describedby") ?? "");
    expect(detail?.textContent).toContain(m.askedBy("Manut"));
    expect(detail?.textContent).toContain("line push --all");
    expect(detail?.textContent).toContain(m.inCwd("/shop"));
  });

  it("gives the whole ask, title first and then who asked, the command and the folder, before any button", () => {
    show({ ask: ask({ from: "Manut", cwd: "/shop" }) });
    const order = [screen.getByRole("heading", { name: "Send a LINE broadcast" }), screen.getByText(m.askedBy("Manut")), screen.getByTestId("phone-sheet-command"), screen.getByText(m.inCwd("/shop")), buttons()[0]!];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING, `part ${i} follows part ${i - 1}`).toBeTruthy();
    }
  });

  it("shows the command whole, as the Mac sent it", () => {
    show({ ask: ask({ command: "rm -rf ./build && echo 'done'" }) });
    expect(screen.getByTestId("phone-sheet-command").textContent).toBe("rm -rf ./build && echo 'done'");
  });

  it("asks 'start working on this plan?' with the plan, for a plan", () => {
    show({ ask: ask({ plan: "1. Read the prices\n2. Write the page", title: "Plan" }) });
    expect(screen.getByRole("heading", { name: m.startPlan })).toBeTruthy();
    expect(screen.queryByText("Plan")).toBeNull();
    expect(screen.getByText(/Read the prices/)).toBeTruthy();
  });

  it("says that approval is needed when the ask has no title", () => {
    show({ ask: ask({ title: "" }) });
    expect(screen.getByRole("heading", { name: m.approvalNeeded })).toBeTruthy();
  });

  it("leaves out what the ask does not have: no from line, no command box, no folder", () => {
    show({ ask: ask({ command: "" }) });
    expect(screen.queryByText(/./, { selector: ".pf-sheet-from" })).toBeNull();
    expect(screen.queryByTestId("phone-sheet-command")).toBeNull();
    expect(screen.queryByText(m.inCwd(""))).toBeNull();
  });

  it("says in words when the command is too long for a phone, may hold a key, or holds characters that do not show", () => {
    show({ ask: ask({ long: true, keyed: true, hidden: true }) });
    expect(screen.getByText(m.tooLongHere)).toBeTruthy();
    expect(screen.getByText(m.keyedHere)).toBeTruthy();
    expect(screen.getByText(m.hiddenHere)).toBeTruthy();
  });

  it("says none of those of an ordinary ask", () => {
    show();
    expect(screen.queryByText(m.tooLongHere)).toBeNull();
    expect(screen.queryByText(m.keyedHere)).toBeNull();
    expect(screen.queryByText(m.hiddenHere)).toBeNull();
  });
});

describe("the buttons", () => {
  it("blocks duplicate taps before state.busy updates and shows already-answered state when ask.open is false (#1127)", () => {
    const first = show();
    const allowBtn = within(sheet()).getByTestId("phone-sheet-allow");
    fireEvent.click(allowBtn);
    fireEvent.click(allowBtn);
    expect(first.allowOnce).toHaveBeenCalledTimes(1);
    first.view.unmount();

    // Closed ask offers no approve/decline buttons and tells the user it was already answered.
    show({ ask: ask({ open: false }), state: idle });
    expect(within(sheet()).queryByTestId("phone-sheet-allow")).toBeNull();
    expect(within(sheet()).queryByTestId("phone-sheet-no")).toBeNull();
    expect(within(sheet()).getByText(m.notes.closed)).toBeTruthy();
  });

  it("are Allow once, No, then Answer later, the action first", () => {
    show();
    expect(named()).toEqual(["phone-sheet-allow", "phone-sheet-no", "phone-sheet-later"]);
    expect(screen.getByRole("button", { name: m.allowOnce })).toBe(screen.getByTestId("phone-sheet-allow"));
    expect(screen.getByRole("button", { name: m.no })).toBe(screen.getByTestId("phone-sheet-no"));
    expect(screen.getByRole("button", { name: f["phone.answerLater"] })).toBe(screen.getByTestId("phone-sheet-later"));
  });

  it("give the card's own answers, once each press, and leave the sheet for the frame to close", () => {
    const { allowOnce, no, close } = show();
    fireEvent.click(screen.getByTestId("phone-sheet-allow"));
    expect(allowOnce).toHaveBeenCalledTimes(1);
    expect(allowOnce).toHaveBeenCalledWith("a1");
    expect(no).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("phone-sheet-no"));
    expect(no).toHaveBeenCalledTimes(1);
    expect(no).toHaveBeenCalledWith("a1");
    // the sheet goes when the answer settles (PhoneFrame), never because a button was pressed
    expect(close).not.toHaveBeenCalled();
  });

  it("offer only what the Mac offers for this ask", () => {
    show({ ask: ask({ offers: ["deny"] }) });
    expect(named()).toEqual(["phone-sheet-no", "phone-sheet-later"]);
  });

  it("offer only what the app's floor lets this phone do", () => {
    const first = show({ allow: false });
    expect(named()).toEqual(["phone-sheet-no", "phone-sheet-later"]);
    first.view.unmount();
    show({ deny: false });
    expect(named()).toEqual(["phone-sheet-allow", "phone-sheet-later"]);
  });

  it("are Answer later alone, with the reason in words, when only the Mac can answer: no offers, a command too long, an ask to update", () => {
    for (const extra of [{ offers: [] }, { offers: [], long: true as const }, { needsUpdate: true as const }]) {
      const { view } = show({ ask: ask(extra) });
      expect(named()).toEqual(["phone-sheet-later"]);
      expect(screen.getByText(m.onlyOnMac)).toBeTruthy();
      view.unmount();
    }
  });

  it("are Answer later alone, saying the answer can be given when the Mac is back, while the link is not live", () => {
    const { allowOnce, no } = show({ live: false });
    expect(named()).toEqual(["phone-sheet-later"]);
    expect(screen.getByText(m.answerWhenBack)).toBeTruthy();
    expect(screen.queryByText(m.onlyOnMac)).toBeNull();
    expect(allowOnce).not.toHaveBeenCalled();
    expect(no).not.toHaveBeenCalled();
  });

  it("are all that were pressed, no more, once the answer has gone through: Answer later alone and no hint of waiting", () => {
    show({ state: { busy: null, note: "allowed", confirm: null } });
    expect(named()).toEqual(["phone-sheet-later"]);
    expect(screen.queryByText(m.onlyOnMac)).toBeNull();
    expect(screen.queryByText(m.answerWhenBack)).toBeNull();
    expect(screen.getByText(m.notes.allowed)).toBeTruthy();
  });

  it("are Confirm, with Answer later, when the passkey prompt was closed: pressed in a tap, as iOS requires", () => {
    const confirm = vi.fn();
    show({ state: { busy: null, note: "confirm", confirm } });
    expect(named()).toEqual(["phone-sheet-confirm", "phone-sheet-later"]);
    expect(screen.getByRole("button", { name: m.confirm })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(m.notes.confirm);
    // asked for nothing else, and no "only on the Mac" said over a Mac that is asking
    expect(screen.queryByText(m.onlyOnMac)).toBeNull();
    fireEvent.click(screen.getByTestId("phone-sheet-confirm"));
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("have no Confirm while the link is down, whatever the prompt says", () => {
    show({ live: false, state: { busy: null, note: "confirm", confirm: vi.fn() } });
    expect(named()).toEqual(["phone-sheet-later"]);
  });

  it("show a failed answer's words above them, and keep the answers to try again", () => {
    show({ state: { busy: null, note: "passkey_failed", confirm: null } });
    expect(screen.getByRole("alert").textContent).toContain(m.notes.passkey_failed);
    expect(named()).toEqual(["phone-sheet-allow", "phone-sheet-no", "phone-sheet-later"]);
  });
});

describe("while an answer is on its way", () => {
  const sending = (busy: "allow" | "no"): Setup => ({ state: { busy, note: null, confirm: null } });

  it("says so on the pressed button, holds the others, and gives the sheet to a screen reader as busy", () => {
    show(sending("allow"));
    expect(screen.getByTestId("phone-sheet-allow").getAttribute("aria-busy")).toBe("true");
    expect(screen.getByTestId<HTMLButtonElement>("phone-sheet-no").disabled).toBe(true);
    expect(screen.getByTestId<HTMLButtonElement>("phone-sheet-later").disabled).toBe(true);
    expect(sheet().getAttribute("aria-busy")).toBe("true");
  });

  it("holds Allow once and Answer later while No is on its way", () => {
    show(sending("no"));
    expect(screen.getByTestId("phone-sheet-no").getAttribute("aria-busy")).toBe("true");
    expect(screen.getByTestId<HTMLButtonElement>("phone-sheet-allow").disabled).toBe(true);
    expect(screen.getByTestId<HTMLButtonElement>("phone-sheet-later").disabled).toBe(true);
  });

  it("answers nothing again when the pressed button is pressed again", () => {
    const { allowOnce, no } = show(sending("allow"));
    fireEvent.click(screen.getByTestId("phone-sheet-allow"));
    fireEvent.click(screen.getByTestId("phone-sheet-no"));
    expect(allowOnce).not.toHaveBeenCalled();
    expect(no).not.toHaveBeenCalled();
  });

  it("is not closed by a swipe down, a tap outside, Escape or Answer later: the sheet cannot be swiped away for that second", () => {
    const { close } = show(sending("allow"));
    swipeDown(screen.getByTestId("phone-sheet-grab"));
    fireEvent.click(screen.getByTestId("phone-sheet-scrim"));
    fireEvent.keyDown(sheet(), { key: "Escape" });
    fireEvent.click(screen.getByTestId("phone-sheet-later"));
    expect(close).not.toHaveBeenCalled();
  });

  it("is not closed by a drag on the handle that began before the answer did: the guard is read at the lift, not at the touch", () => {
    const { close, remote, view } = show();
    fireEvent.pointerDown(screen.getByTestId("phone-sheet-grab"), { pointerId: 5, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
    // Another input pressed Allow once while the finger held the handle, so the sheet drew again, busy.
    view.rerender(<AskSheet m={m} words={f} ask={ask()} state={{ busy: "allow", note: null, confirm: null }} remote={remote} live close={close} />);
    fireEvent.pointerUp(window, { pointerId: 5, pointerType: "touch", clientX: 102, clientY: 200 });
    expect(close).not.toHaveBeenCalled();
  });

  it("is not busy when nothing is on its way", () => {
    show();
    expect(sheet().getAttribute("aria-busy")).toBeNull();
  });
});

describe("closing it", () => {
  it("is done by a swipe down on its grab handle, and answers nothing", () => {
    const { close, allowOnce, no } = show();
    swipeDown(screen.getByTestId("phone-sheet-grab"));
    expect(close).toHaveBeenCalledTimes(1);
    expect(allowOnce).not.toHaveBeenCalled();
    expect(no).not.toHaveBeenCalled();
  });

  it("is done by a tap outside it, and answers nothing", () => {
    const { close, allowOnce, no } = show();
    fireEvent.click(screen.getByTestId("phone-sheet-scrim"));
    expect(close).toHaveBeenCalledTimes(1);
    expect(allowOnce).not.toHaveBeenCalled();
    expect(no).not.toHaveBeenCalled();
  });

  it("is done by Escape, which goes no further up the page, and answers nothing", () => {
    const heard = vi.fn();
    const allowOnce = vi.fn(async () => undefined);
    const remote = { may: () => true, allowOnce, no: vi.fn(async () => undefined) } as unknown as MacRemote;
    const close = vi.fn();
    render(
      <div onKeyDown={heard}>
        <AskSheet m={m} words={f} ask={ask()} state={idle} remote={remote} live close={close} />
      </div>,
    );
    fireEvent.keyDown(sheet(), { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(1);
    expect(heard).not.toHaveBeenCalled();
    expect(allowOnce).not.toHaveBeenCalled();
  });

  it("is done by Answer later, and answers nothing", () => {
    const { close, allowOnce, no } = show();
    fireEvent.click(screen.getByTestId("phone-sheet-later"));
    expect(close).toHaveBeenCalledTimes(1);
    expect(allowOnce).not.toHaveBeenCalled();
    expect(no).not.toHaveBeenCalled();
  });

  it("is not done by a swipe anywhere but its grab handle, so the ask can be read and scrolled", () => {
    const { close } = show();
    swipeDown(screen.getByRole("heading", { name: "Send a LINE broadcast" }));
    swipeDown(screen.getByTestId("phone-sheet-command"));
    expect(close).not.toHaveBeenCalled();
  });

  it("is not done by a short drag, a sideways one or one upward on the grab handle", () => {
    const { close } = show();
    const grab = screen.getByTestId("phone-sheet-grab");
    fireEvent.pointerDown(grab, { pointerId: 5, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 5, pointerType: "touch", clientX: 100, clientY: 120 });
    fireEvent.pointerDown(grab, { pointerId: 5, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 5, pointerType: "touch", clientX: 220, clientY: 110 });
    fireEvent.pointerDown(grab, { pointerId: 5, pointerType: "touch", clientX: 100, clientY: 200, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 5, pointerType: "touch", clientX: 100, clientY: 100 });
    expect(close).not.toHaveBeenCalled();
  });

  it("hides the scrim and the grab handle from a screen reader, which has the buttons to close it", () => {
    show();
    expect(screen.getByTestId("phone-sheet-scrim").getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByTestId("phone-sheet-grab").getAttribute("aria-hidden")).toBe("true");
  });
});

describe("how it arrives", () => {
  it("fades in where it stands, scrim and sheet alike, so an approval is never a moving target (docs/motion.md)", () => {
    show();
    expect(sheet().classList.contains("mo-fade")).toBe(true);
    expect(screen.getByTestId("phone-sheet-scrim").classList.contains("mo-fade")).toBe(true);
    expect(sheet().classList.contains("pf-drag-sheet")).toBe(false);
    expect(sheet().classList.contains("pf-modal-sheet")).toBe(false);
  });
});

describe("approval safety: stationary under swipe, drag, and fling (M3)", () => {
  it("stays stationary during pointer drag/move/fling and never treats any gesture as approval or decline", () => {
    const { allowOnce, no, close } = show();
    const box = sheet();
    const scrim = screen.getByTestId("phone-sheet-scrim");
    const allowBtn = screen.getByTestId("phone-sheet-allow");
    const noBtn = screen.getByTestId("phone-sheet-no");
    const command = screen.getByTestId("phone-sheet-command");

    // Drag and fling across sheet body, command box, Allow once button, and No button: ignored completely.
    for (const target of [box, command, allowBtn, noBtn]) {
      fireEvent.pointerDown(target, { pointerId: 10, pointerType: "touch", clientX: 120, clientY: 120, button: 0 });
      fireEvent.pointerMove(window, { pointerId: 10, pointerType: "touch", clientX: 120, clientY: 360 });
      expect(box.style.transform).toBe("");
      expect(box.getAttribute("data-motion")).toBeNull();
      expect(scrim.style.opacity).toBe("");
      expect(scrim.getAttribute("data-motion")).toBeNull();
      fireEvent.pointerUp(window, { pointerId: 10, pointerType: "touch", clientX: 120, clientY: 420 });
    }
    expect(allowOnce).not.toHaveBeenCalled();
    expect(no).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();

    // Dragging on the grab handle keeps the sheet stationary while moving; lifting only closes and never approves or declines.
    const grab = screen.getByTestId("phone-sheet-grab");
    fireEvent.pointerDown(grab, { pointerId: 11, pointerType: "touch", clientX: 120, clientY: 100, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 11, pointerType: "touch", clientX: 120, clientY: 280 });
    expect(box.style.transform).toBe("");
    expect(box.getAttribute("data-motion")).toBeNull();
    expect(scrim.style.opacity).toBe("");
    expect(allowOnce).not.toHaveBeenCalled();
    expect(no).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, { pointerId: 11, pointerType: "touch", clientX: 120, clientY: 360 });
    expect(box.style.transform).toBe("");
    expect(allowOnce).not.toHaveBeenCalled();
    expect(no).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("never bypasses the busy lock or approves on pointercancel, multi-touch, or high-velocity fling", () => {
    const { allowOnce, no, close } = show({ state: { busy: "allow", note: null, confirm: null } });
    const box = sheet();
    const grab = screen.getByTestId("phone-sheet-grab");

    fireEvent.pointerDown(grab, { pointerId: 20, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 20, pointerType: "touch", clientX: 100, clientY: 420 });
    expect(box.style.transform).toBe("");
    expect(box.getAttribute("data-motion")).toBeNull();
    fireEvent.pointerUp(window, { pointerId: 20, pointerType: "touch", clientX: 100, clientY: 450 });
    expect(close).not.toHaveBeenCalled();
    expect(allowOnce).not.toHaveBeenCalled();
    expect(no).not.toHaveBeenCalled();

    // pointercancel and second finger on an idle AskSheet also never close or answer.
    const idleView = show();
    const idleGrab = screen.getAllByTestId("phone-sheet-grab")[1]!;
    fireEvent.pointerDown(idleGrab, { pointerId: 30, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 30, pointerType: "touch", clientX: 100, clientY: 340 });
    fireEvent.pointerUp(window, { pointerId: 31, pointerType: "touch", clientX: 100, clientY: 340 });
    fireEvent.pointerCancel(window, { pointerId: 30, pointerType: "touch" });
    fireEvent.pointerUp(window, { pointerId: 30, pointerType: "touch", clientX: 100, clientY: 340 });
    expect(idleView.close).not.toHaveBeenCalled();
    expect(idleView.allowOnce).not.toHaveBeenCalled();
    expect(idleView.no).not.toHaveBeenCalled();
  });
});

describe("the focus", () => {
  it("goes to the sheet as it opens, so the ask is read whole before the buttons, and comes back to what had it", () => {
    const before = document.createElement("button");
    before.textContent = "Allow";
    document.body.append(before);
    before.focus();
    try {
      const { view } = show();
      expect(document.activeElement).toBe(sheet());
      view.unmount();
      expect(document.activeElement).toBe(before);
    } finally {
      before.remove();
    }
  });

  it("is not given back to something that has left the page", () => {
    const before = document.createElement("button");
    document.body.append(before);
    before.focus();
    const { view } = show();
    before.remove();
    expect(() => view.unmount()).not.toThrow();
    expect(document.activeElement).not.toBe(before);
  });

  it("stays inside the sheet: Tab from its last control goes to its first, and Shift+Tab from its first to its last", () => {
    show();
    const first = screen.getByTestId("phone-sheet-command");
    const last = screen.getByTestId("phone-sheet-later");
    last.focus();
    expect(fireEvent.keyDown(last, { key: "Tab" })).toBe(false);
    expect(document.activeElement).toBe(first);
    expect(fireEvent.keyDown(first, { key: "Tab", shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(last);
  });

  it("is sent from the sheet itself, which has the focus first, to its last control by Shift+Tab", () => {
    show();
    sheet().focus();
    expect(fireEvent.keyDown(sheet(), { key: "Tab", shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(screen.getByTestId("phone-sheet-later"));
  });

  it("is left to the page between the first control and the last, and for keys that are not Tab", () => {
    show();
    const allow = screen.getByTestId("phone-sheet-allow");
    allow.focus();
    expect(fireEvent.keyDown(allow, { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(allow, { key: "Tab", shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(allow, { key: "ArrowDown" })).toBe(true);
    expect(document.activeElement).toBe(allow);
  });
});

describe("keepTab", () => {
  const key = (init: KeyboardEventInit) => ({ ...init, preventDefault: vi.fn() }) as unknown as Parameters<typeof keepTab>[0];

  it("does nothing without a box, for a box with nothing to focus, or for a key that is not Tab", () => {
    const loose = key({ key: "Tab" });
    keepTab(loose, null);
    const empty = document.createElement("div");
    keepTab(loose, empty);
    keepTab(key({ key: "Enter" }), empty);
    expect(loose.preventDefault).not.toHaveBeenCalled();
  });

  it("skips what cannot be focused: a disabled button, a disabled input and anything taken out of the order", () => {
    const box = document.createElement("div");
    const first = document.createElement("button");
    const heldButton = document.createElement("button");
    heldButton.disabled = true;
    const heldInput = document.createElement("input");
    heldInput.disabled = true;
    const outOfOrder = document.createElement("span");
    outOfOrder.tabIndex = -1;
    const last = document.createElement("button");
    box.append(first, heldButton, heldInput, outOfOrder, last);
    document.body.append(box);
    try {
      last.focus();
      const event = key({ key: "Tab" });
      keepTab(event, box);
      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(first);
    } finally {
      box.remove();
    }
  });
});
