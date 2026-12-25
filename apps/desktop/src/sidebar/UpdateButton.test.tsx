// @vitest-environment jsdom
// The sidebar's Update button (UpdateButton.tsx, item 326b): ready offer, Retry and Dismiss on a failed install,
// focus restoration after cancel or dismiss, and binding the restart confirm dialog to the offered version so a
// withdrawn or superseded release closes the dialog rather than letting it outlive its offer.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { CHANNEL_EVENT } from "./updateChannel";
import { resetUpdates } from "./updateState";
import type { PendingUpdate, UpdateHost } from "./updater";
import { UpdateButton } from "./UpdateButton";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const saveResumeNow = vi.hoisted(() => vi.fn());
vi.mock("../app/resumeBoot", () => ({ saveResumeNow }));
// The restart confirm names running sessions; none are needed to exercise the button's offer and dismiss states.
vi.mock("../sessions/sessions", () => ({ getSessions: () => ({ getState: () => ({ list: [], agents: {} }) }) }));

describe("UpdateButton", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = <T extends HTMLElement>(testId: string, within: ParentNode = document) => within.querySelector<T>(`[data-testid="${testId}"]`);
  const pending = (version: string, install: PendingUpdate["install"] = async () => {}): PendingUpdate => ({ version, install });
  const withHost = (over: Partial<UpdateHost> = {}) => {
    const stand: UpdateHost = { check: async () => null, relaunch: vi.fn(async () => {}), version: async () => "1.7.2", ...over };
    (window as unknown as { __manutUpdateHost?: UpdateHost }).__manutUpdateHost = stand;
    return stand;
  };
  const mount = () =>
    act(async () => {
      root.render(<UpdateButton />);
    });
  const click = (el: Element | null) =>
    act(async () => {
      (el as HTMLElement).click();
    });
  /** Dispatch a channel switch to trigger an immediate check in the watcher. */
  const recheck = () =>
    act(async () => {
      window.dispatchEvent(new Event(CHANNEL_EVENT));
    });

  beforeEach(() => {
    setLang("en");
    localStorage.clear();
    saveResumeNow.mockClear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (window as unknown as { __manutUpdateHost?: UpdateHost }).__manutUpdateHost;
    resetUpdates();
    act(() => root.unmount());
    host.remove();
  });

  it("renders nothing when no update is offered", async () => {
    withHost({ check: async () => null });
    await mount();
    expect(q("update-btn", host)).toBeNull();
    expect(q("update-error", host)).toBeNull();
    expect(q("update-dismiss", host)).toBeNull();
  });

  it("shows Retry and Dismiss on a failed install, and restores focus on cancel and dismiss", async () => {
    let tries = 0;
    const broken = pending("1.8.0", async () => {
      tries += 1;
      if (tries === 1) throw new Error("signature mismatch\nstack");
    });
    withHost({ check: async () => broken });
    await mount();

    await click(q("update-btn", host));
    await click(q("update-go"));

    // Failed state shows Retry update, exact first-line error text, and a compact Dismiss button beside the error.
    expect(q("update-btn", host)?.textContent).toBe("Retry update");
    expect(q("update-error", host)?.textContent).toBe("signature mismatch");
    const dismiss = q<HTMLButtonElement>("update-dismiss", host);
    expect(dismiss).not.toBeNull();
    expect(dismiss?.getAttribute("aria-label")).toBe("Dismiss");

    // Cancelling Retry returns focus to the button without trying again.
    await click(q("update-btn", host));
    expect(q("update-confirm")?.textContent).toContain("Update to 1.8.0?");
    await click(q("update-cancel"));
    expect(q("update-confirm")).toBeNull();
    expect(document.activeElement).toBe(q("update-btn", host));
    expect(tries).toBe(1);

    // Dismissing while the offer still stands returns to ready and restores focus to the Update button.
    dismiss!.focus();
    await click(dismiss);
    expect(q("update-error", host)).toBeNull();
    expect(q("update-dismiss", host)).toBeNull();
    expect(q("update-btn", host)?.textContent).toBe("Update to 1.8.0");
    expect(document.activeElement).toBe(q("update-btn", host));
  });

  it("hides the button completely when dismissing after a background check withdrew the offer", async () => {
    vi.useFakeTimers();
    const broken = pending("1.8.0", async () => {
      throw new Error("signature mismatch");
    });
    let next: PendingUpdate | null = broken;
    withHost({ check: async () => next });
    await mount();

    await click(q("update-btn", host));
    await click(q("update-go"));
    expect(q("update-error", host)?.textContent).toBe("signature mismatch");

    // Background check returns null; error stays visible until dismissed.
    next = null;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000);
    });
    expect(q("update-error", host)?.textContent).toBe("signature mismatch");

    await click(q("update-dismiss", host));
    expect(q("update-btn", host)).toBeNull();
    expect(q("update-error", host)).toBeNull();
    expect(q("update-dismiss", host)).toBeNull();
  });

  describe("the restart confirm belongs to the offered version (item 326b)", () => {
    it("closes when the offer withdraws, and does not reopen by itself when the same version returns later", async () => {
      const stand = withHost({ check: async () => pending("1.8.0") });
      await mount();
      await click(q("update-btn", host));
      expect(q("update-confirm")?.textContent).toContain("Update to 1.8.0?");

      stand.check = async () => null;
      await recheck();
      expect(q("update-confirm")).toBeNull();
      expect(q("update-btn", host)).toBeNull();

      // Re-offering 1.8.0 later must wait for an explicit press instead of reopening the stale confirm.
      stand.check = async () => pending("1.8.0");
      await recheck();
      expect(q("update-btn", host)?.textContent).toBe("Update to 1.8.0");
      expect(q("update-confirm")).toBeNull();
      expect(q("update-btn", host)?.getAttribute("aria-expanded")).toBe("false");
    });

    it("closes when a newer version replaces the offer and moves focus to the updated button", async () => {
      const stand = withHost({ check: async () => pending("1.8.0") });
      await mount();
      await click(q("update-btn", host));
      expect(q("update-confirm")?.textContent).toContain("Update to 1.8.0?");

      stand.check = async () => pending("1.9.0");
      await recheck();
      expect(q("update-confirm")).toBeNull();
      expect(q("update-btn", host)?.textContent).toBe("Update to 1.9.0");
      expect(q("update-btn", host)?.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(q("update-btn", host));
    });

    it("stays open when a check finds the same version again", async () => {
      withHost({ check: async () => pending("1.8.0") });
      await mount();
      await click(q("update-btn", host));
      expect(q("update-confirm")?.textContent).toContain("Update to 1.8.0?");

      await recheck();
      expect(q("update-confirm")?.textContent).toContain("Update to 1.8.0?");
      expect(q("update-btn", host)?.getAttribute("aria-expanded")).toBe("true");
    });

    it("closes a Retry confirm when a newer release supersedes the failed version", async () => {
      vi.useFakeTimers();
      const broken = pending("1.8.0", async () => {
        throw new Error("signature mismatch");
      });
      let next: PendingUpdate | null = broken;
      withHost({ check: async () => next });
      await mount();

      await click(q("update-btn", host));
      await click(q("update-go"));
      await click(q("update-btn", host));
      expect(q("update-confirm")?.textContent).toContain("Update to 1.8.0?");

      next = pending("1.9.0");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000);
      });
      expect(q("update-confirm")).toBeNull();
      expect(q("update-error", host)).toBeNull();
      expect(q("update-btn", host)?.textContent).toBe("Update to 1.9.0");
      expect(document.activeElement).toBe(q("update-btn", host));
    });
  });
});
