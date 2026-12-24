// @vitest-environment jsdom
// How the app's own update is going, in the one place the side menu's button and Settings › Updates both read (updateState.ts, item 326):
// what a first run, an update and a failed check each leave, and the steps of an install.
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHANNEL_EVENT } from "./updateChannel";
import { dismissFailedUpdate, installUpdate, noteVersion, resetUpdates, UPDATED_FOR_MS, useUpdates, type UpdateView } from "./updateState";
import type { PendingUpdate, UpdateHost } from "./updater";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const saveResumeNow = vi.hoisted(() => vi.fn());
vi.mock("../app/resumeBoot", () => ({ saveResumeNow }));

const NOTE = "manut.update.seen";

/** a storage of one note, to read what was written */
function noteStore(raw?: string) {
  const kept = new Map<string, string>();
  if (raw) kept.set(NOTE, raw);
  return {
    kept,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
  };
}

describe("noteVersion", () => {
  const now = 1_700_000_000_000;

  it("says a first run was not an update, and remembers the version it saw", () => {
    const s = noteStore();
    expect(noteVersion("1.7.2", now, s)).toBeNull();
    expect(JSON.parse(s.kept.get(NOTE)!)).toEqual({ version: "1.7.2", since: now, updated: false });
  });

  it("says an update happened when the version is not the one seen before, and when it was first seen", () => {
    const s = noteStore(JSON.stringify({ version: "1.7.2", since: now - 5 * UPDATED_FOR_MS, updated: false }));
    expect(noteVersion("1.8.0", now, s)).toBe(now);
    expect(JSON.parse(s.kept.get(NOTE)!)).toEqual({ version: "1.8.0", since: now, updated: true });
  });

  it("keeps saying so from the same moment while that version stays, so the page can stop after a day", () => {
    const s = noteStore(JSON.stringify({ version: "1.8.0", since: now - 1000, updated: true }));
    expect(noteVersion("1.8.0", now, s)).toBe(now - 1000);
    // nothing was written: it is the same note
    expect(JSON.parse(s.kept.get(NOTE)!).since).toBe(now - 1000);
  });

  it("says nothing for a version that stayed since a first run", () => {
    const s = noteStore(JSON.stringify({ version: "1.7.2", since: now - 1000, updated: false }));
    expect(noteVersion("1.7.2", now, s)).toBeNull();
  });

  it("reads a note it cannot read, or no storage at all, as no note: a first run", () => {
    expect(noteVersion("1.7.2", now, noteStore("{not json"))).toBeNull();
    expect(noteVersion("1.7.2", now, noteStore(JSON.stringify({ version: 4 })))).toBeNull();
    expect(noteVersion("1.7.2", now, null)).toBeNull();
  });

  // `null` is valid JSON, so it parses where text that is not JSON does not, and it has no fields to read (CodeRabbit on #478): a note that
  // is not an object is no note, as one that cannot be read is none.
  it("reads a note that parses to a value that is not an object, the JSON text null among them, as no note: a first run", () => {
    for (const raw of ["null", "7", '"1.7.2"', "true", "[]"]) {
      const s = noteStore(raw);
      expect(noteVersion("1.7.2", now, s), raw).toBeNull();
      // it was a first run, so the version is remembered for the next start
      expect(JSON.parse(s.kept.get(NOTE)!), raw).toEqual({ version: "1.7.2", since: now, updated: false });
    }
  });

  it("does not fail when the note cannot be written, and still says whether it was an update", () => {
    const full = {
      getItem: () => JSON.stringify({ version: "1.7.2", since: now - 1, updated: false }),
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(noteVersion("1.8.0", now, full)).toBe(now);
  });
});

describe("the shared state", () => {
  let host: HTMLDivElement;
  let root: Root;
  let view: UpdateView;
  const Probe = () => {
    view = useUpdates();
    return null;
  };
  const pending = (version: string, install: PendingUpdate["install"] = async () => {}): PendingUpdate => ({ version, install });
  const withHost = (over: Partial<UpdateHost> = {}) => {
    const stand: UpdateHost = { check: async () => null, relaunch: vi.fn(async () => {}), version: async () => "1.7.2", ...over };
    (window as unknown as { __manutUpdateHost?: UpdateHost }).__manutUpdateHost = stand;
    return stand;
  };
  const mount = () =>
    act(async () => {
      root.render(h(Probe));
    });

  beforeEach(() => {
    localStorage.clear();
    saveResumeNow.mockClear();
    host = document.createElement("div");
    root = createRoot(host);
  });
  afterEach(() => {
    delete (window as unknown as { __manutUpdateHost?: UpdateHost }).__manutUpdateHost;
    resetUpdates();
    act(() => root.unmount());
  });

  it("is not watching in a build with no updater, so the page has no update to speak of", async () => {
    await mount();
    expect(view).toMatchObject({ watching: false, checked: false, checkFailed: false, version: null, state: { kind: "none" } });
  });

  it("is watching and not yet checked until a check comes back; then nothing is to install and it was checked", async () => {
    let answer!: (u: PendingUpdate | null) => void;
    withHost({ check: () => new Promise((r) => (answer = r)) });
    await mount();
    expect(view).toMatchObject({ watching: true, checked: false, checkFailed: false, version: "1.7.2" });
    await act(async () => answer(null));
    expect(view).toMatchObject({ checked: true, checkFailed: false, state: { kind: "none" } });
  });

  it("offers the update a check finds", async () => {
    withHost({ check: async () => pending("1.8.0") });
    await mount();
    expect(view.state).toMatchObject({ kind: "ready", update: { version: "1.8.0" } });
  });

  it("says a check could not be made, and does not say it was checked", async () => {
    withHost({
      check: async () => {
        throw new Error("offline");
      },
    });
    await mount();
    expect(view).toMatchObject({ watching: true, checked: false, checkFailed: true, state: { kind: "none" } });
  });

  // A channel is a feed of its own, so "up to date" and "could not check" were said of the old one (CodeRabbit on #478): from the change until
  // the new feed has answered, the view is as it was before any check, and an offer that was found is still the person's to take.
  describe("when the channel changes", () => {
    const change = () => act(async () => void window.dispatchEvent(new Event(CHANNEL_EVENT)));
    /** A host whose checks answer when told to, in the order they were asked. */
    const held = () => {
      const answers: { ok: (u: PendingUpdate | null) => void; no: (e: Error) => void }[] = [];
      withHost({ check: () => new Promise((ok, no) => answers.push({ ok, no })) });
      return answers;
    };

    it("is not checked again until the new channel's check has come back, and is checked when it has", async () => {
      const answers = held();
      await mount();
      await act(async () => answers[0].ok(null));
      expect(view).toMatchObject({ checked: true, checkFailed: false, state: { kind: "none" } });
      await change();
      expect(view).toMatchObject({ checked: false, checkFailed: false, state: { kind: "none" } });
      expect(answers).toHaveLength(2);
      await act(async () => answers[1].ok(null));
      expect(view).toMatchObject({ checked: true, checkFailed: false, state: { kind: "none" } });
    });

    it("forgets that the last check could not be made, which was said of the old channel", async () => {
      const answers = held();
      await mount();
      await act(async () => answers[0].no(new Error("offline")));
      expect(view).toMatchObject({ checked: false, checkFailed: true });
      await change();
      expect(view).toMatchObject({ checked: false, checkFailed: false });
      // and says it for the new channel's own failure
      await act(async () => answers[1].no(new Error("offline")));
      expect(view).toMatchObject({ checked: false, checkFailed: true });
    });

    it("says nothing of a check that was on its way for the old channel: its answer, found or failed, is not the new channel's", async () => {
      const answers = held();
      await mount();
      await change();
      // the old channel's check lands after the change
      await act(async () => answers[0].ok(null));
      expect(view).toMatchObject({ checked: false, checkFailed: false });
      expect(answers).toHaveLength(2);
      await act(async () => answers[1].ok(null));
      expect(view).toMatchObject({ checked: true });
      // and a check that fails after a further change says nothing either: the first change asks the feed at once, the second finds it in flight
      await change();
      await change();
      await act(async () => answers[2].no(new Error("offline")));
      expect(view).toMatchObject({ checked: false, checkFailed: false });
      expect(answers).toHaveLength(4);
    });

    it("leaves an offer that was found as it was until the new channel's answer replaces it", async () => {
      const answers = held();
      await mount();
      await act(async () => answers[0].ok(pending("1.8.0")));
      expect(view.state).toMatchObject({ kind: "ready", update: { version: "1.8.0" } });
      await change();
      expect(view).toMatchObject({ checked: false, state: { kind: "ready", update: { version: "1.8.0" } } });
      await act(async () => answers[1].ok(null));
      expect(view).toMatchObject({ checked: true, state: { kind: "none" } });
    });

    it("clears a failed install error on channel switch so the old channel's error does not stay on the new feed", async () => {
      const answers = held();
      await mount();
      const broken = pending("1.8.0", async () => {
        throw new Error("signature mismatch");
      });
      await act(async () => answers[0].ok(broken));
      await act(async () => installUpdate(broken));
      expect(view.state).toMatchObject({ kind: "failed", update: { version: "1.8.0" }, error: "signature mismatch" });
      await change();
      expect(view).toMatchObject({ checked: false, checkFailed: false, state: { kind: "none" } });
      // When the new channel answers with no update, state stays none and checked becomes true.
      await act(async () => answers[1].ok(null));
      expect(view).toMatchObject({ checked: true, checkFailed: false, state: { kind: "none" } });
    });
  });

  // Item 326b: a failed install or relaunch error stays visible until the person retries, dismisses it, switches channels,
  // or a newer release arrives to supersede the failed version.
  describe("sticky failed update state (item 326b)", () => {
    const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
    const backgroundCheck = () =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
      });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("keeps a failed install visible across background checks returning the same version or null, and still marks checked", async () => {
      vi.useFakeTimers();
      const broken = pending("1.8.0", async () => {
        throw new Error("signature mismatch");
      });
      let next: PendingUpdate | null = broken;
      withHost({ check: async () => next });
      await mount();
      await act(async () => installUpdate(broken));
      expect(view.state).toMatchObject({ kind: "failed", update: { version: "1.8.0" }, error: "signature mismatch" });

      // A periodic background check finding the same version leaves the error visible.
      next = pending("1.8.0");
      await backgroundCheck();
      expect(view).toMatchObject({ checked: true, checkFailed: false, state: { kind: "failed", update: { version: "1.8.0" }, error: "signature mismatch" } });

      // A periodic background check returning null (withdrawn offer) also leaves the error visible until dismissed.
      next = null;
      await backgroundCheck();
      expect(view).toMatchObject({ checked: true, checkFailed: false, state: { kind: "failed", update: { version: "1.8.0" }, error: "signature mismatch" } });
    });

    it("replaces a failed state with ready when a background check finds a newer version", async () => {
      vi.useFakeTimers();
      const broken = pending("1.8.0", async () => {
        throw new Error("signature mismatch");
      });
      let next: PendingUpdate | null = broken;
      withHost({ check: async () => next });
      await mount();
      await act(async () => installUpdate(broken));
      expect(view.state).toMatchObject({ kind: "failed", update: { version: "1.8.0" } });

      next = pending("1.9.0");
      await backgroundCheck();
      expect(view).toMatchObject({ checked: true, checkFailed: false, state: { kind: "ready", update: { version: "1.9.0" } } });
    });

    it("keeps a failed relaunch error sticky across background checks until dismissed", async () => {
      vi.useFakeTimers();
      const offer = pending("1.8.0", async () => {});
      withHost({
        check: async () => offer,
        relaunch: vi.fn(async () => {
          throw new Error("relaunch blocked");
        }),
      });
      await mount();
      await act(async () => installUpdate(offer));
      expect(view.state).toMatchObject({ kind: "failed", update: { version: "1.8.0" }, error: "relaunch blocked" });

      await backgroundCheck();
      expect(view.state).toMatchObject({ kind: "failed", update: { version: "1.8.0" }, error: "relaunch blocked" });

      act(() => dismissFailedUpdate());
      expect(view.state).toMatchObject({ kind: "ready", update: { version: "1.8.0" } });
    });

    it("dismissFailedUpdate() returns to ready when an offer still stands, or to none when the latest check returned null", async () => {
      vi.useFakeTimers();
      const broken = pending("1.8.0", async () => {
        throw new Error("download failed");
      });
      let next: PendingUpdate | null = broken;
      withHost({ check: async () => next });
      await mount();
      await act(async () => installUpdate(broken));
      expect(view.state.kind).toBe("failed");

      // Dismissing while 1.8.0 is still offered returns to ready with that offer.
      act(() => dismissFailedUpdate());
      expect(view.state).toMatchObject({ kind: "ready", update: { version: "1.8.0" } });

      // Calling dismiss when not failed is a no-op.
      act(() => dismissFailedUpdate());
      expect(view.state).toMatchObject({ kind: "ready", update: { version: "1.8.0" } });

      // Fail again, let a background check withdraw the offer (null), then dismiss into none.
      await act(async () => installUpdate(broken));
      next = null;
      await backgroundCheck();
      expect(view.state.kind).toBe("failed");
      act(() => dismissFailedUpdate());
      expect(view.state).toEqual({ kind: "none" });
    });
  });

  it("reads the version running and whether it is new: a version that differs from the one seen last is an update", async () => {
    localStorage.setItem(NOTE, JSON.stringify({ version: "1.7.0", since: 1, updated: false }));
    withHost({ version: async () => "1.7.2" });
    const before = Date.now();
    await mount();
    expect(view.version).toBe("1.7.2");
    expect(view.updatedAt).toBeGreaterThanOrEqual(before);
  });

  it("still reads the version running when the note kept on this computer is the JSON text null, which is no note", async () => {
    localStorage.setItem(NOTE, "null");
    withHost({ version: async () => "1.7.2" });
    await mount();
    // the callback that reads the version threw before it recorded it, so the page lost the version and said nothing of why
    expect(view.version).toBe("1.7.2");
    expect(view.updatedAt).toBeNull();
    expect(JSON.parse(localStorage.getItem(NOTE)!)).toMatchObject({ version: "1.7.2", updated: false });
  });

  it("leaves the version out when the shell cannot say it", async () => {
    withHost({
      version: async () => {
        throw new Error("no shell");
      },
    });
    await mount();
    expect(view).toMatchObject({ watching: true, version: null, updatedAt: null });
  });

  it("installs with progress, saves what is open, and restarts", async () => {
    const stand = withHost({ check: async () => pending("1.8.0") });
    await mount();
    let progress!: (done: number) => void;
    let finish!: () => void;
    const update = pending("1.8.0", (onProgress) => {
      progress = (done) => onProgress({ done, total: 100 });
      return new Promise<void>((r) => (finish = r));
    });
    // each step apart, so each state is drawn: the size is not known until the first chunk, then the percent grows
    await act(async () => void installUpdate(update));
    expect(view.state).toMatchObject({ kind: "installing", pct: null });
    await act(async () => progress(30));
    expect(view.state).toMatchObject({ kind: "installing", pct: 30 });
    await act(async () => progress(100));
    expect(view.state).toMatchObject({ kind: "installing", pct: 100 });
    expect(saveResumeNow).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(view.state.kind).toBe("restarting");
    expect(saveResumeNow).toHaveBeenCalledTimes(1);
    expect(stand.relaunch).toHaveBeenCalledTimes(1);
  });

  it("says why a failed install failed in one line, restarts nothing, and can be tried again", async () => {
    const stand = withHost({ check: async () => pending("1.8.0") });
    await mount();
    let tries = 0;
    const update = pending("1.8.0", async () => {
      tries += 1;
      if (tries === 1) throw new Error("signature mismatch\nmore detail");
    });
    await act(async () => installUpdate(update));
    expect(view.state).toMatchObject({ kind: "failed", error: "signature mismatch" });
    expect(stand.relaunch).not.toHaveBeenCalled();
    expect(saveResumeNow).not.toHaveBeenCalled();
    await act(async () => installUpdate(update));
    expect(tries).toBe(2);
    expect(view.state.kind).toBe("restarting");
  });

  it("starts one install at a time: a second press while one runs does nothing", async () => {
    withHost({ check: async () => pending("1.8.0") });
    await mount();
    let release!: () => void;
    const install = vi.fn(() => new Promise<void>((r) => (release = r)));
    const update = pending("1.8.0", install);
    await act(async () => void installUpdate(update));
    await act(async () => void installUpdate(update));
    expect(install).toHaveBeenCalledTimes(1);
    await act(async () => release());
  });
});
