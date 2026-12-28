// @vitest-environment jsdom
// DaemonQuitCard and StopEverythingCard leave fades, double-close guards, reopen races, and reduced motion (M1).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import { LEAVE_MS } from "../../ui/leave";
import type { DaemonQuitAsk } from "./daemon";
import { DaemonQuitCard, StopEverythingCard } from "./DaemonCards";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const hostEnv = vi.hoisted(() => ({
  listener: null as ((ask: DaemonQuitAsk) => void) | null,
  daemonQuit: vi.fn<(what: "keep" | "stop" | "cancel", always?: boolean) => Promise<void>>(),
}));

vi.mock("../host", () => ({
  getHost: () => ({
    onDaemonQuitAsk: (fn: (ask: DaemonQuitAsk) => void) => {
      hostEnv.listener = fn;
      return () => {
        if (hostEnv.listener === fn) hostEnv.listener = null;
      };
    },
    daemonQuit: hostEnv.daemonQuit,
  }),
}));

describe("DaemonCards leaving and single-answer guards", () => {
  let host: HTMLDivElement;
  let root: Root;
  let opener: HTMLButtonElement;

  const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  beforeEach(() => {
    vi.useFakeTimers();
    setLang("en");
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    hostEnv.listener = null;
    hostEnv.daemonQuit.mockReset().mockResolvedValue(undefined);
    host = document.createElement("div");
    opener = document.createElement("button");
    opener.type = "button";
    document.body.append(opener, host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    opener.remove();
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("DaemonQuitCard answers once on double click, fades inert for 150ms while returning focus immediately, and reopens cleanly while fading", async () => {
    opener.focus();
    act(() => root.render(<DaemonQuitCard />));
    expect(q("daemon-quit")).toBeNull();

    act(() => hostEnv.listener?.({ terminals: 2, agents: 1 }));
    expect(q("daemon-quit")).not.toBeNull();
    expect(document.activeElement).toBe(q("daemon-quit-keep"));

    // Double click Cancel in the same tick: only one daemonQuit("cancel") call, focus returns at once, card fades inert.
    act(() => {
      q("daemon-quit-cancel")!.click();
      q("daemon-quit-cancel")!.click();
    });
    expect(hostEnv.daemonQuit).toHaveBeenCalledTimes(1);
    expect(hostEnv.daemonQuit).toHaveBeenCalledWith("cancel");
    expect(document.activeElement).toBe(opener);
    expect(q("daemon-quit")).toBeNull();
    const veil = q("daemon-quit-veil-leaving")!;
    expect(veil).not.toBeNull();
    expect(veil.hasAttribute("inert")).toBe(true);
    expect(veil.getAttribute("aria-hidden")).toBe("true");
    expect(veil.style.pointerEvents).toBe("none");

    // Reopen while fading: fresh card opens cleanly and answers once.
    act(() => {
      vi.advanceTimersByTime(50);
    });
    act(() => hostEnv.listener?.({ terminals: 1, agents: 0 }));
    expect(q("daemon-quit")).not.toBeNull();
    expect(q("daemon-quit-leaving")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(LEAVE_MS * 2);
    });
    expect(q("daemon-quit")).not.toBeNull();

    await act(async () => {
      q("daemon-quit-keep")!.click();
      q("daemon-quit-keep")!.click();
    });
    expect(hostEnv.daemonQuit).toHaveBeenCalledTimes(2);
    expect(q("daemon-quit")).toBeNull();
    expect(q("daemon-quit-leaving")).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(LEAVE_MS);
    });
    expect(q("daemon-quit-leaving")).toBeNull();
  });

  it("DaemonQuitCard allows retry after a rejected daemonQuit and goes at once under reduced motion", async () => {
    hostEnv.daemonQuit.mockRejectedValueOnce(new Error("refused")).mockResolvedValueOnce(undefined);
    act(() => root.render(<DaemonQuitCard />));
    act(() => hostEnv.listener?.({ terminals: 1, agents: 0 }));

    await act(async () => {
      q("daemon-quit-stop")!.click();
    });
    expect(q("daemon-quit")).not.toBeNull();
    expect(q("daemon-quit")?.textContent).toContain("The helper could not be reached.");

    // Reduced motion removes immediately once the retry succeeds.
    vi.stubGlobal("matchMedia", (qStr: string) => ({ matches: qStr === "(prefers-reduced-motion: reduce)" }));
    await act(async () => {
      q("daemon-quit-stop")!.click();
    });
    expect(hostEnv.daemonQuit).toHaveBeenCalledTimes(2);
    expect(q("daemon-quit")).toBeNull();
    expect(q("daemon-quit-leaving")).toBeNull();
  });

  it("StopEverythingCard answers once per open, fades inert when closed, and resets on reopen", () => {
    const onStop = vi.fn();
    const onCancel = vi.fn();
    opener.focus();

    act(() => root.render(<StopEverythingCard open count={2} onStop={onStop} onCancel={onCancel} />));
    expect(q("daemon-stop-card")).not.toBeNull();
    expect(document.activeElement).toBe(q("daemon-stop-cancel"));

    // Two clicks on confirm in one tick only call onStop once.
    act(() => {
      q("daemon-stop-confirm")!.click();
      q("daemon-stop-confirm")!.click();
    });
    expect(onStop).toHaveBeenCalledTimes(1);

    // Closing fades inert and restores focus immediately.
    act(() => root.render(<StopEverythingCard open={false} count={2} onStop={onStop} onCancel={onCancel} />));
    expect(document.activeElement).toBe(opener);
    expect(q("daemon-stop-card")).toBeNull();
    expect(q("daemon-stop-card-leaving")).not.toBeNull();

    // Reopening while fading resets the single-answer guard cleanly.
    act(() => root.render(<StopEverythingCard open count={3} onStop={onStop} onCancel={onCancel} />));
    expect(q("daemon-stop-card")).not.toBeNull();
    act(() => {
      q("daemon-stop-cancel")!.click();
    });
    expect(onCancel).toHaveBeenCalledTimes(1);

    // Reduced motion closes immediately.
    vi.stubGlobal("matchMedia", (qStr: string) => ({ matches: qStr === "(prefers-reduced-motion: reduce)" }));
    act(() => root.render(<StopEverythingCard open={false} count={3} onStop={onStop} onCancel={onCancel} />));
    expect(q("daemon-stop-card")).toBeNull();
    expect(q("daemon-stop-card-leaving")).toBeNull();
  });
});
