// @vitest-environment jsdom
// Running bar, Stop button, focus restoration, monotonic hub seq guard and chat-scoped redirect hook (item 407).
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComputerRunBar } from "./ComputerRunBar";
import {
  onChatMessageForComputer,
  onJobPayload,
  readComputerJob,
  registerBuddyComputerChat,
  setComputerRunHost,
  type ComputerRunHost,
} from "./computerRun";
import { initialState } from "../state/prefs";
import { reduce } from "../state/reducer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let hostEl: HTMLDivElement;

beforeEach(() => {
  hostEl = document.createElement("div");
  document.body.append(hostEl);
});

afterEach(() => {
  setComputerRunHost(null);
  hostEl.remove();
});

describe("ComputerRunBar and computerRun (item 407)", () => {
  it("validates payloads, strips invisible format characters, and defaults seq to run when omitted", () => {
    expect(readComputerJob(null)).toBeNull();
    expect(readComputerJob({ state: "unknown", doing: "x", run: 1 })).toBeNull();
    expect(readComputerJob({ state: "running", doing: "x", run: -1 })).toBeNull();
    expect(readComputerJob({ state: "running", doing: "x", run: 1, seq: -2 })).toBeNull();
    expect(readComputerJob({ state: "running", doing: "Clicking\u{202E} Save", app: "Text\u{200B}Edit", run: 2, seq: 5 })).toEqual({
      state: "running",
      doing: "Clicking Save",
      app: "TextEdit",
      run: 2,
      seq: 5,
    });
  });

  it("shows what computer use is doing while running, stops cleanly, restores focus, and shows a new room's bar after an earlier stop", async () => {
    let push: ((raw: unknown) => void) | null = null;
    const stop = vi.fn(async () => {
      push?.({ state: "stopped", doing: "", run: 2, seq: 2 });
    });
    const fake: ComputerRunHost = {
      listen: async (cb) => {
        push = cb;
        return () => {
          push = null;
        };
      },
      stop,
      redirect: vi.fn(async () => {}),
    };
    setComputerRunHost(fake);

    const composer = document.createElement("textarea");
    composer.setAttribute("data-testid", "composer");
    hostEl.append(composer);

    const mount = document.createElement("div");
    hostEl.append(mount);
    const root = createRoot(mount);
    await act(async () => root.render(<ComputerRunBar />));

    expect(mount.querySelector('[data-testid="computer-run-bar"]')).toBeNull();

    await act(async () => push?.({ state: "running", doing: "Clicking button “Save” in TextEdit", app: "TextEdit", run: 1, seq: 1 }));
    const bar = mount.querySelector('[data-testid="computer-run-bar"]');
    expect(bar?.getAttribute("data-state")).toBe("running");
    expect(mount.querySelector('[data-testid="computer-run-doing"]')?.textContent).toBe("Clicking button “Save” in TextEdit");

    const stopBtn = mount.querySelector<HTMLButtonElement>('[data-testid="computer-run-stop"]')!;
    stopBtn.focus();
    expect(document.activeElement).toBe(stopBtn);

    await act(async () => stopBtn.click());
    expect(stop).toHaveBeenCalledTimes(1);
    expect(mount.querySelector('[data-testid="computer-run-bar"]')).toBeNull();
    expect(document.activeElement).toBe(composer);
    expect(mount.querySelector('[data-testid="computer-run-live"]')?.textContent).toBe("Computer use stopped.");

    // A late update from an older sequence (seq 1 < seq 2) must not reopen the bar (CodeRabbit rule 1).
    await act(async () => push?.({ state: "running", doing: "Late update", run: 1, seq: 1 }));
    expect(mount.querySelector('[data-testid="computer-run-bar"]')).toBeNull();

    // A brand-new chat's room starts at run 1 with a higher hub-wide seq (seq 3 > 2): its bar MUST appear.
    await act(async () => push?.({ state: "running", doing: "Looking at Notes", app: "Notes", run: 1, seq: 3 }));
    expect(mount.querySelector('[data-testid="computer-run-bar"]')).not.toBeNull();
    expect(mount.querySelector('[data-testid="computer-run-doing"]')?.textContent).toBe("Looking at Notes");

    act(() => root.unmount());
  });

  it("keeps the bar visible with a retryable error when Stop fails, and dismisses a paused bar cleanly", async () => {
    let push: ((raw: unknown) => void) | null = null;
    const stop = vi.fn().mockRejectedValueOnce(new Error("boom")).mockImplementationOnce(async () => {
      push?.({ state: "stopped", doing: "", run: 4, seq: 4 });
    });
    setComputerRunHost({
      listen: async (cb) => {
        push = cb;
        return () => {};
      },
      stop,
      redirect: vi.fn(async () => {}),
    });

    const mount = document.createElement("div");
    hostEl.append(mount);
    const root = createRoot(mount);
    await act(async () => root.render(<ComputerRunBar />));

    await act(async () => push?.({ state: "running", doing: "Typing in TextEdit", app: "TextEdit", run: 3, seq: 3 }));
    const stopBtn = mount.querySelector<HTMLButtonElement>('[data-testid="computer-run-stop"]')!;
    await act(async () => stopBtn.click());
    // Stop failed: bar stays open, button re-enabled, error hint shown (CodeRabbit rule 2).
    expect(mount.querySelector('[data-testid="computer-run-bar"]')).not.toBeNull();
    expect(stopBtn.disabled).toBe(false);
    expect(mount.querySelector('[data-testid="computer-run-hint"]')?.textContent).toContain("Could not stop");

    // Retry succeeds.
    await act(async () => stopBtn.click());
    expect(mount.querySelector('[data-testid="computer-run-bar"]')).toBeNull();

    // Paused notice (take over) shows and can be dismissed.
    await act(async () => push?.({ state: "paused", doing: "", app: "TextEdit", run: 5, seq: 5 }));
    expect(mount.querySelector('[data-testid="computer-run-paused"]')?.textContent).toContain("TextEdit");
    const dismiss = mount.querySelector<HTMLButtonElement>('[data-testid="computer-run-dismiss"]')!;
    await act(async () => dismiss.click());
    expect(mount.querySelector('[data-testid="computer-run-bar"]')).toBeNull();

    act(() => root.unmount());
  });

  it("scopes chat redirects to the busy chat that sent the message and never redirects unrelated chats", () => {
    const redirect = vi.fn(async (_scope: string) => {});
    setComputerRunHost({
      listen: async () => () => {},
      stop: vi.fn(async () => {}),
      redirect,
    });
    registerBuddyComputerChat("buddy", 7);

    const base = initialState();
    const busyBuddy = reduce(base, { type: "event", ev: { event: "turn.start", bot: "buddy" }, now: 1000 });
    onJobPayload({ state: "running", doing: "Looking at TextEdit", run: 1, seq: 1 });

    // Idle chat, even while another chat's computer job is running: must NOT redirect.
    onChatMessageForComputer({ type: "local.user", bot: "kami", id: "l1", text: "unrelated chat", now: 1001 }, busyBuddy);
    onChatMessageForComputer({ type: "local.user", bot: "buddy", id: "l1b", text: "idle buddy", now: 1001 }, base);
    expect(redirect).not.toHaveBeenCalled();

    // Unrelated bot with its own turn (not a registered Buddy/agent computer chat): must NOT redirect.
    const busyKami = reduce(base, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 1000 });
    onChatMessageForComputer({ type: "local.user", bot: "kami", id: "l1c", text: "hello kami", now: 1001, held: true }, busyKami);
    expect(redirect).not.toHaveBeenCalled();

    // Replayed or app-posted message during a turn: never redirects.
    onChatMessageForComputer({ type: "local.user", bot: "buddy", id: "l2", text: "old", now: 1001, replay: true }, busyBuddy);
    onChatMessageForComputer({ type: "local.user", bot: "buddy", id: "l3", text: "auto", now: 1002, posted: true }, busyBuddy);
    expect(redirect).not.toHaveBeenCalled();

    // Real user message in the busy Buddy chat redirects ONLY "buddy:7".
    onChatMessageForComputer({ type: "local.user", bot: "buddy", id: "l4", text: "wait, use Notes instead", now: 1003, held: true }, busyBuddy);
    expect(redirect).toHaveBeenCalledWith("buddy:7");

    // Real user message in a busy coding lane redirects ONLY that lane's scope.
    const busyLane = reduce(base, { type: "event", ev: { event: "turn.start", bot: "agent:s42" }, now: 1000 });
    onChatMessageForComputer({ type: "local.user", bot: "agent:s42", id: "l5", text: "change target", now: 1004, held: true }, busyLane);
    expect(redirect).toHaveBeenCalledWith("agent:s42");
    expect(redirect).toHaveBeenCalledTimes(2);
  });

  it("normalizes thread keys between MockHost and store while preserving cross-thread isolation", () => {
    const redirect = vi.fn(async (_scope: string) => {});
    setComputerRunHost({
      listen: async () => () => {},
      stop: vi.fn(async () => {}),
      redirect,
    });
    // MockHost registers thread turns under "<bot>\u0000<thread>", while store actions use "fold:<bot>:<thread>".
    registerBuddyComputerChat("buddy\u0000t1", 11);

    const base = initialState();
    const busyT1 = reduce(base, { type: "event", ev: { event: "turn.start", bot: "buddy", session: "t1" }, now: 1000 });
    const busyT2 = reduce(base, { type: "event", ev: { event: "turn.start", bot: "buddy", session: "t2" }, now: 1000 });
    const busyMain = reduce(base, { type: "event", ev: { event: "turn.start", bot: "buddy" }, now: 1000 });
    onJobPayload({ state: "running", doing: "Clicking Save in TextEdit", run: 1, seq: 1 });

    // A different thread or the main chat must NOT redirect thread t1's computer use job.
    onChatMessageForComputer({ type: "local.user", bot: "fold:buddy:t2", id: "lt2", text: "other thread", now: 1001, held: true }, busyT2);
    onChatMessageForComputer({ type: "local.user", bot: "buddy", id: "lmain", text: "main chat", now: 1001, held: true }, busyMain);
    expect(redirect).not.toHaveBeenCalled();

    // A mid-turn message in thread t1 redirects ONLY "buddy:11".
    onChatMessageForComputer({ type: "local.user", bot: "fold:buddy:t1", id: "lt1", text: "change target", now: 1002, held: true }, busyT1);
    expect(redirect).toHaveBeenCalledWith("buddy:11");
    expect(redirect).toHaveBeenCalledTimes(1);

    // Thread ids containing colons normalize consistently, and clearing t1 leaves other threads intact.
    registerBuddyComputerChat("buddy\u0000ns:t3", 13);
    registerBuddyComputerChat("fold:buddy:t1", null);
    const busyT3 = reduce(base, { type: "event", ev: { event: "turn.start", bot: "buddy", session: "ns:t3" }, now: 1000 });
    onChatMessageForComputer({ type: "local.user", bot: "fold:buddy:t1", id: "lt1b", text: "after clear", now: 1003, held: true }, busyT1);
    onChatMessageForComputer({ type: "local.user", bot: "fold:buddy:ns:t3", id: "lt3", text: "colon thread", now: 1004, held: true }, busyT3);
    expect(redirect).toHaveBeenCalledWith("buddy:13");
    expect(redirect).toHaveBeenCalledTimes(2);
  });
});
