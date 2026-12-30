// @vitest-environment jsdom
// Settings › Updates (UpdatesPage.tsx, item 326): every state of the flow's "Updates", in its words: checking, up to date, "You're on
// 1.8." for a day after an update, a version ready with Restart to update or Later, a download with its bar, a download that failed,
// no connection, a check that could not be made; and the Mac App Store edition, which updates through the store.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { CHANNEL_EVENT } from "../sidebar/updateChannel";
import { resetUpdates } from "../sidebar/updateState";
import type { PendingUpdate, UpdateHost } from "../sidebar/updater";
import { UpdatesPage } from "./UpdatesPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const saveResumeNow = vi.hoisted(() => vi.fn());
vi.mock("../app/resumeBoot", () => ({ saveResumeNow }));
// the restart confirm names the sessions that are running; none are, and the sessions store is not what this page is about
vi.mock("../sessions/sessions", () => ({ getSessions: () => ({ getState: () => ({ list: [], agents: {} }) }) }));

describe("Settings › Updates", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = <T extends HTMLElement>(testId: string, within: ParentNode = document) => within.querySelector<T>(`[data-testid="${testId}"]`);
  const text = () => host.textContent ?? "";
  const pending = (version: string, install: PendingUpdate["install"] = async () => {}): PendingUpdate => ({ version, install });
  const withHost = (over: Partial<UpdateHost> = {}) => {
    const stand: UpdateHost = { check: async () => null, relaunch: vi.fn(async () => {}), version: async () => "1.7.2", ...over };
    (window as unknown as { __manutUpdateHost?: UpdateHost }).__manutUpdateHost = stand;
    return stand;
  };
  const open = () =>
    act(async () => {
      root.render(<UpdatesPage />);
    });
  const click = (el: Element | null) =>
    act(async () => {
      (el as HTMLElement).click();
    });
  const setOnline = (on: boolean) => {
    Object.defineProperty(navigator, "onLine", { value: on, configurable: true });
    act(() => {
      window.dispatchEvent(new Event(on ? "online" : "offline"));
    });
  };

  beforeEach(() => {
    setLang("en");
    localStorage.clear();
    saveResumeNow.mockClear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    delete (window as unknown as { __manutUpdateHost?: UpdateHost }).__manutUpdateHost;
    delete (globalThis as { __manutAppStore?: unknown }).__manutAppStore;
    setOnline(true);
    resetUpdates();
    act(() => root.unmount());
    host.remove();
  });

  it("says it is checking until the first check comes back", async () => {
    withHost({ check: () => new Promise(() => {}) });
    await open();
    expect(q("update-status", host)?.dataset.state).toBe("checking");
    expect(text()).toContain("Checking for updates");
  });

  it("says one line when nothing is newer, with the version running", async () => {
    withHost();
    await open();
    expect(q("update-status", host)?.dataset.state).toBe("current");
    expect(text()).toContain("You’re up to date.");
    expect(text()).toContain("1.7.2");
  });

  it("says You're on 1.8. for a day after an update, then one line again", async () => {
    localStorage.setItem("manut.update.seen", JSON.stringify({ version: "1.7.2", since: 1, updated: false }));
    withHost({ version: async () => "1.8.0" });
    await open();
    expect(text()).toContain("You’re on 1.8.0.");
    expect(text()).not.toContain("You’re up to date.");
    // two days on, the same note says it was an update long ago: just the version
    resetUpdates();
    act(() => root.unmount());
    root = createRoot(host);
    localStorage.setItem("manut.update.seen", JSON.stringify({ version: "1.8.0", since: Date.now() - 2 * 24 * 60 * 60 * 1000, updated: true }));
    withHost({ version: async () => "1.8.0" });
    await open();
    expect(text()).toContain("You’re up to date.");
    expect(text()).toContain("1.8.0");
  });

  it("offers Restart to update and Later when a version is ready, and Later leaves the restart for when the person likes", async () => {
    withHost({ check: async () => pending("1.8.0") });
    await open();
    expect(q("update-status", host)?.dataset.state).toBe("ready");
    expect(text()).toContain("Version 1.8.0 is ready");
    expect(text()).toContain("Restart to update. Your chats, panels and sessions pick up where you left off.");
    await click(q("update-later", host));
    expect(q("update-later", host)).toBeNull();
    expect(q("update-restart", host)).not.toBeNull();
    expect(text()).toContain("Restart whenever you like.");
  });

  it("asks before it restarts, and gives the keyboard back to the button when the person cancels", async () => {
    const stand = withHost({ check: async () => pending("1.8.0") });
    await open();
    await click(q("update-restart", host));
    const confirm = q("update-confirm");
    expect(confirm).not.toBeNull();
    expect(confirm?.textContent).toContain("Update to 1.8.0?");
    await click(q("update-cancel"));
    expect(q("update-confirm")).toBeNull();
    expect(document.activeElement).toBe(q("update-restart", host));
    expect(stand.relaunch).not.toHaveBeenCalled();
  });

  it("shows a download with its bar and its number, and restarts when it is done", async () => {
    let step!: (done: number) => void;
    let finish!: () => void;
    const stand = withHost({
      check: async () =>
        pending("1.8.0", (onProgress) => {
          step = (done) => onProgress({ done, total: 100 });
          return new Promise<void>((r) => (finish = r));
        }),
    });
    await open();
    await click(q("update-restart", host));
    await click(q("update-go"));
    // the size is not known until the first chunk: a ring, no number
    expect(q("update-status", host)?.dataset.state).toBe("installing");
    expect(text()).toContain("Downloading 1.8.0…");
    expect(q("update-status", host)?.getAttribute("role")).toBeNull();
    await act(async () => step(60));
    expect(text()).toContain("Downloading 1.8.0… 60%");
    const bar = q("update-bar", host);
    expect(bar?.getAttribute("role")).toBe("progressbar");
    expect(bar?.getAttribute("aria-valuenow")).toBe("60");
    expect(bar?.querySelector("i")?.getAttribute("style")).toContain("width: 60%");
    await act(async () => finish());
    expect(q("update-status", host)?.dataset.state).toBe("restarting");
    expect(text()).toContain("Restarting…");
    expect(saveResumeNow).toHaveBeenCalledTimes(1);
    expect(stand.relaunch).toHaveBeenCalledTimes(1);
  });

  /** A version whose first install fails with a reason and whose next one works, confirmed once and shown on the page as the failed state. */
  const failedOnce = async () => {
    const tries = { n: 0 };
    const stand = withHost({
      check: async () =>
        pending("1.8.0", async () => {
          tries.n += 1;
          if (tries.n === 1) throw new Error("The signature did not match");
        }),
    });
    await open();
    await click(q("update-restart", host));
    await click(q("update-go"));
    return { tries, stand };
  };

  it("says a download that failed in the flow's words, as an alert, with the reason", async () => {
    await failedOnce();
    const status = q("update-status", host);
    expect(status?.dataset.state).toBe("failed");
    expect(status?.getAttribute("role")).toBe("alert");
    expect(text()).toContain("Couldn’t download the update. Will try again later.");
    expect(text()).toContain("The signature did not match");
  });

  describe("Retry update asks first, as the side menu's Update button does, since a try is a restart of the app (CodeRabbit on #478)", () => {
    it("asks, and tries again only on the confirm's yes", async () => {
      const { tries } = await failedOnce();
      const retry = q("update-retry", host)!;
      expect(retry.getAttribute("aria-haspopup")).toBe("dialog");
      expect(retry.getAttribute("aria-expanded")).toBe("false");
      await click(retry);
      // asked, not tried: the installer has run once, and the page is still on the failed state
      expect(q("update-confirm")?.textContent).toContain("Update to 1.8.0?");
      expect(retry.getAttribute("aria-expanded")).toBe("true");
      expect(tries.n).toBe(1);
      expect(q("update-status", host)?.dataset.state).toBe("failed");
      await click(q("update-go"));
      expect(q("update-confirm")).toBeNull();
      expect(tries.n).toBe(2);
      expect(q("update-status", host)?.dataset.state).toBe("restarting");
    });

    it.each([
      ["Cancel", () => click(q("update-cancel"))],
      [
        "Esc",
        () =>
          act(async () => {
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
          }),
      ],
    ])("%s leaves the failed state as it was, with nothing tried and the keyboard back on Retry", async (_how, cancel) => {
      const { tries, stand } = await failedOnce();
      await click(q("update-retry", host));
      expect(q("update-confirm")).not.toBeNull();
      await cancel();
      expect(q("update-confirm")).toBeNull();
      expect(tries.n).toBe(1);
      expect(q("update-status", host)?.dataset.state).toBe("failed");
      expect(q("update-retry", host)?.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(q("update-retry", host));
      expect(stand.relaunch).not.toHaveBeenCalled();
      expect(saveResumeNow).not.toHaveBeenCalled();
      // and asking again still works after a no
      await click(q("update-retry", host));
      await click(q("update-go"));
      expect(tries.n).toBe(2);
    });
  });

  // Item 326b: Dismiss beside Retry clears the sticky failure into ready (when still offered) or current (when withdrawn),
  // and keeps keyboard focus inside the page or Settings dialog instead of dropping it on document.body.
  describe("Dismiss on failed update (item 326b)", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("renders Dismiss beside Retry and returns to ready with focus on Restart when the offer still stands", async () => {
      await failedOnce();
      const dismiss = q<HTMLButtonElement>("update-dismiss", host);
      expect(dismiss).not.toBeNull();
      expect(dismiss?.textContent).toBe("Dismiss");
      expect(dismiss?.closest(".st-pair")?.querySelector('[data-testid="update-retry"]')).not.toBeNull();
      dismiss!.focus();
      await click(dismiss);
      expect(q("update-status", host)?.dataset.state).toBe("ready");
      expect(q("update-dismiss", host)).toBeNull();
      expect(text()).toContain("Version 1.8.0 is ready");
      expect(document.activeElement).toBe(q("update-restart", host));
    });

    it("returns to up to date and hands focus back to the Settings dialog when the offer was withdrawn before dismissing", async () => {
      vi.useFakeTimers();
      const broken = pending("1.8.0", async () => {
        throw new Error("The signature did not match");
      });
      let next: PendingUpdate | null = broken;
      withHost({ check: async () => next });
      await act(async () => {
        root.render(
          <div role="dialog" tabIndex={-1} data-testid="settings-dialog-shell">
            <UpdatesPage />
          </div>,
        );
      });
      await click(q("update-restart", host));
      await click(q("update-go"));
      expect(q("update-status", host)?.dataset.state).toBe("failed");

      // A background check returns null; the failure stays visible until the person dismisses it.
      next = null;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000);
      });
      expect(q("update-status", host)?.dataset.state).toBe("failed");

      const dismiss = q<HTMLButtonElement>("update-dismiss", host)!;
      dismiss.focus();
      await click(dismiss);
      expect(q("update-status", host)?.dataset.state).toBe("current");
      expect(text()).toContain("You’re up to date.");
      expect(document.activeElement).toBe(q("settings-dialog-shell", host));
    });

    it("supersedes a failed state when a newer version arrives, closing an open Retry confirm and focusing Restart", async () => {
      vi.useFakeTimers();
      const broken = pending("1.8.0", async () => {
        throw new Error("The signature did not match");
      });
      let next: PendingUpdate | null = broken;
      withHost({ check: async () => next });
      await open();
      await click(q("update-restart", host));
      await click(q("update-go"));
      await click(q("update-retry", host));
      expect(q("update-confirm")?.textContent).toContain("Update to 1.8.0?");

      next = pending("1.9.0");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000);
      });
      expect(q("update-confirm")).toBeNull();
      expect(q("update-status", host)?.dataset.state).toBe("ready");
      expect(text()).toContain("Version 1.9.0 is ready");
      expect(document.activeElement).toBe(q("update-restart", host));
    });
  });

  describe("the question to restart belongs to the offer it was asked about, and goes with it (CodeRabbit on #478)", () => {
    /** The watcher asks again at once when the channel changes: the way to make a check in a test. */
    const recheck = () =>
      act(async () => {
        window.dispatchEvent(new Event(CHANNEL_EVENT));
      });

    it("closes when a check withdraws the release, and a later offer waits for its own press", async () => {
      const stand = withHost({ check: async () => pending("1.8.0") });
      await open();
      await click(q("update-restart", host));
      expect(q("update-confirm")).not.toBeNull();
      stand.check = async () => null;
      await recheck();
      expect(q("update-status", host)?.dataset.state).toBe("current");
      expect(q("update-confirm")).toBeNull();
      // the same release is offered again: nobody has asked about it this time, so no dialog opens by itself
      stand.check = async () => pending("1.8.0");
      await recheck();
      expect(q("update-status", host)?.dataset.state).toBe("ready");
      expect(q("update-confirm")).toBeNull();
      expect(q("update-restart", host)?.getAttribute("aria-expanded")).toBe("false");
      // its own press asks
      await click(q("update-restart", host));
      expect(q("update-confirm")?.textContent).toContain("Update to 1.8.0?");
    });

    it("closes when a check finds another release, and the keyboard goes to the button for it", async () => {
      const stand = withHost({ check: async () => pending("1.8.0") });
      await open();
      await click(q("update-restart", host));
      expect(q("update-confirm")?.textContent).toContain("Update to 1.8.0?");
      stand.check = async () => pending("1.9.0");
      await recheck();
      expect(q("update-confirm")).toBeNull();
      expect(text()).toContain("Version 1.9.0 is ready");
      expect(q("update-restart", host)?.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(q("update-restart", host));
    });

    it("stays open when a check finds the release it is about again", async () => {
      // each check builds a new object for the same version, as the updater does
      withHost({ check: async () => pending("1.8.0") });
      await open();
      await click(q("update-restart", host));
      await recheck();
      expect(q("update-confirm")?.textContent).toContain("Update to 1.8.0?");
      expect(q("update-restart", host)?.getAttribute("aria-expanded")).toBe("true");
    });

    it("is the same for Retry: it closes with its offer, and a later offer does not open it", async () => {
      const { tries, stand } = await failedOnce();
      await click(q("update-retry", host));
      expect(q("update-confirm")).not.toBeNull();
      stand.check = async () => null;
      await recheck();
      expect(q("update-confirm")).toBeNull();
      stand.check = async () => pending("1.8.0");
      await recheck();
      expect(q("update-status", host)?.dataset.state).toBe("ready");
      expect(q("update-confirm")).toBeNull();
      expect(tries.n).toBe(1);
    });
  });

  it("says Updates need a connection, with the version running, while there is none", async () => {
    withHost();
    await open();
    setOnline(false);
    expect(q("update-status", host)?.dataset.state).toBe("offline");
    expect(text()).toContain("You’re on 1.7.2. Updates need a connection.");
    setOnline(true);
    expect(q("update-status", host)?.dataset.state).toBe("current");
  });

  it("says it could not check, not that it is up to date, when a check could not be made", async () => {
    withHost({
      check: async () => {
        throw new Error("down");
      },
    });
    await open();
    expect(q("update-status", host)?.dataset.state).toBe("check-failed");
    expect(text()).toContain("Couldn’t check for updates. Will try again later.");
    expect(text()).not.toContain("You’re up to date.");
  });

  it("has the channel under the status, with the same test ids as when it was a row of General", async () => {
    withHost();
    await open();
    expect(q("update-channel-seg", host)).not.toBeNull();
    expect(text()).toContain("Channel");
  });

  it("is only the channel in a build with no updater (a browser): there is no update to speak of", async () => {
    await open();
    expect(q("update-status", host)).toBeNull();
    expect(q("update-channel-seg", host)).not.toBeNull();
  });

  describe("the channel saves like every other row of Settings", () => {
    const KEY = "manut.update.channel";
    const ALPHA = "Alpha (early builds)";
    const radio = (label: string) => [...host.querySelectorAll<HTMLElement>('[data-testid="update-channel-seg"] [role="radio"]')].find((r) => r.textContent === label)!;
    /** What the channel's own row says about its saving. */
    const mark = () => q("update-channel-seg", host)!.closest(".st-row")!.querySelector<HTMLElement>('[data-testid="row-save"]')!;
    beforeEach(() => {
      // a build holding the alpha key offers both channels
      vi.stubGlobal("__manutAlphaKey", true);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("says Saved by its row when Stable is chosen again after Alpha, and the choice is kept", async () => {
      localStorage.setItem(KEY, "nightly");
      await open();
      expect(radio(ALPHA).getAttribute("aria-checked")).toBe("true");
      await click(radio("Stable"));
      expect(radio("Stable").getAttribute("aria-checked")).toBe("true");
      expect(localStorage.getItem(KEY)).toBeNull();
      expect(mark().textContent).toBe("Saved");
    });

    it("only asks when Alpha is chosen: nothing is kept and the row says nothing until the person says yes", async () => {
      await open();
      await click(radio(ALPHA));
      expect(q("alpha-ask")).not.toBeNull();
      expect(localStorage.getItem(KEY)).toBeNull();
      expect(mark().dataset.phase).toBe("idle");
      expect(mark().textContent).toBe("");
      // no keeps Stable, and the row is as quiet as it was
      await click(q("alpha-ask-no"));
      expect(q("alpha-ask")).toBeNull();
      expect(localStorage.getItem(KEY)).toBeNull();
      expect(radio("Stable").getAttribute("aria-checked")).toBe("true");
      expect(mark().textContent).toBe("");
      // yes is the change: kept, shown as chosen, and Saved by the row
      await click(radio(ALPHA));
      await click(q("alpha-ask-yes"));
      expect(q("alpha-ask")).toBeNull();
      expect(localStorage.getItem(KEY)).toBe("nightly");
      expect(radio(ALPHA).getAttribute("aria-checked")).toBe("true");
      expect(mark().textContent).toBe("Saved");
    });

    // The channel is a feed of its own: a check that found nothing was about the one that was followed (CodeRabbit on #478), so the page does
    // not go on saying "You're up to date" for the new one while its first check is still on its way. The side menu said nothing of the kind.
    it("says it is checking, and not that it is up to date, once the channel is changed, until the new channel's check has come back", async () => {
      localStorage.setItem(KEY, "nightly");
      let answer!: (u: PendingUpdate | null) => void;
      let asked = 0;
      withHost({ check: () => (asked++ === 0 ? Promise.resolve(null) : new Promise<PendingUpdate | null>((r) => (answer = r))) });
      await open();
      expect(q("update-status", host)?.dataset.state).toBe("current");
      expect(text()).toContain("You’re up to date.");
      await click(radio("Stable"));
      expect(asked).toBe(2);
      expect(q("update-status", host)?.dataset.state).toBe("checking");
      expect(text()).not.toContain("You’re up to date.");
      expect(mark().textContent).toBe("Saved");
      await act(async () => answer(null));
      expect(q("update-status", host)?.dataset.state).toBe("current");
      expect(text()).toContain("You’re up to date.");
    });

    it("does not go on saying that it could not check for a channel that has not been asked, and says it for the new one's own failure", async () => {
      localStorage.setItem(KEY, "nightly");
      let answer!: { ok: (u: PendingUpdate | null) => void; no: (e: Error) => void };
      let asked = 0;
      withHost({
        check: () => (asked++ === 0 ? Promise.reject(new Error("offline")) : new Promise<PendingUpdate | null>((ok, no) => (answer = { ok, no }))),
      });
      await open();
      expect(q("update-status", host)?.dataset.state).toBe("check-failed");
      await click(radio("Stable"));
      expect(q("update-status", host)?.dataset.state).toBe("checking");
      await act(async () => answer.no(new Error("offline")));
      expect(q("update-status", host)?.dataset.state).toBe("check-failed");
    });

    it("says nothing, and asks nothing, when the channel already chosen is chosen again", async () => {
      await open();
      await click(radio("Stable"));
      expect(q("alpha-ask")).toBeNull();
      expect(mark().dataset.phase).toBe("idle");
    });

    it("says it could not save, and stays on the channel that is kept, when the storage will not take the choice", async () => {
      await open();
      // the writer drops what the storage refuses (sidebar/updateChannel.ts), so only reading the choice back can tell
      const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("storage is full");
      });
      try {
        await click(radio(ALPHA));
        await click(q("alpha-ask-yes"));
        expect(refuse).toHaveBeenCalled();
        expect(q("alpha-ask")).toBeNull();
        expect(radio("Stable").getAttribute("aria-checked")).toBe("true");
        expect(radio(ALPHA).getAttribute("aria-checked")).toBe("false");
        expect(localStorage.getItem(KEY)).toBeNull();
        // not "Saved": the row's own line says why, as it does for a change the server refused
        expect(mark().dataset.phase).toBe("failed");
        expect(mark().textContent).toBe("");
        expect(q("row-why", host)?.textContent).toBe("Couldn’t save. This computer would not keep it. Try again.");
      } finally {
        refuse.mockRestore();
      }
      // the next try is a new one: with the storage working again the choice is kept and the old reason goes
      await click(radio(ALPHA));
      await click(q("alpha-ask-yes"));
      expect(localStorage.getItem(KEY)).toBe("nightly");
      expect(radio(ALPHA).getAttribute("aria-checked")).toBe("true");
      expect(mark().textContent).toBe("Saved");
      expect(q("row-why", host)).toBeNull();
    });

    it("fades the Alpha confirm inert for 150ms on close, answers once on double click, reopens cleanly, and skips fade under reduced motion", async () => {
      vi.useFakeTimers();
      vi.stubGlobal("matchMedia", () => ({ matches: false }));
      try {
        await open();
        const alphaBtn = radio(ALPHA);
        alphaBtn.focus();
        await click(alphaBtn);
        expect(q("alpha-ask")).not.toBeNull();

        // Cancel fades inert while returning focus to Alpha immediately.
        await click(q("alpha-ask-no"));
        expect(q("alpha-ask")).toBeNull();
        expect(document.activeElement).toBe(alphaBtn);
        const veil = q("alpha-ask-veil-leaving")!;
        expect(veil).not.toBeNull();
        expect(veil.hasAttribute("inert")).toBe(true);
        expect(veil.style.pointerEvents).toBe("none");

        // Reopen mid-fade and double-click Yes in one tick: saves once cleanly.
        await act(async () => {
          vi.advanceTimersByTime(60);
        });
        await click(alphaBtn);
        expect(q("alpha-ask")).not.toBeNull();
        expect(q("alpha-ask-leaving")).toBeNull();
        const setSpy = vi.spyOn(Storage.prototype, "setItem");
        try {
          await act(async () => {
            const yes = q("alpha-ask-yes")!;
            yes.click();
            yes.click();
          });
          expect(setSpy.mock.calls.filter(([k]) => k === KEY)).toHaveLength(1);
        } finally {
          setSpy.mockRestore();
        }
        expect(q("alpha-ask")).toBeNull();
        expect(q("alpha-ask-leaving")).not.toBeNull();
        await act(async () => {
          vi.advanceTimersByTime(150);
        });
        expect(q("alpha-ask-leaving")).toBeNull();

        // Back to Stable, then with reduced motion Alpha cancel unmounts immediately with no leaving element.
        await click(radio("Stable"));
        vi.stubGlobal("matchMedia", (qStr: string) => ({ matches: qStr === "(prefers-reduced-motion: reduce)" }));
        await click(alphaBtn);
        expect(q("alpha-ask")).not.toBeNull();
        await click(q("alpha-ask-no"));
        expect(q("alpha-ask")).toBeNull();
        expect(q("alpha-ask-leaving")).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("says the Mac App Store updates this edition, and offers nothing else: no status, no channel", async () => {
    (globalThis as { __manutAppStore?: unknown }).__manutAppStore = true;
    withHost({ check: async () => pending("1.8.0") });
    await open();
    expect(text()).toContain("This edition comes from the Mac App Store, which keeps it up to date.");
    expect(text()).toContain("Mac App Store");
    expect(q("update-status", host)).toBeNull();
    expect(q("update-channel-seg", host)).toBeNull();
  });

  it("has every word of the page in all four dictionaries", async () => {
    const { DICT, LANGS } = await import("../i18n");
    const keys = Object.keys(DICT.en).filter((k) => k.startsWith("upd."));
    expect(keys.length).toBeGreaterThanOrEqual(20);
    for (const lang of LANGS) {
      for (const key of keys) {
        const words = (DICT[lang] as Record<string, string>)[key];
        expect(words, `${lang} ${key}`).toBeTruthy();
        // the version and the number are said in every language
        for (const slot of (DICT.en as Record<string, string>)[key].match(/\{[a-z]+\}/g) ?? []) expect(words, `${lang} ${key}`).toContain(slot);
      }
    }
  });
});
