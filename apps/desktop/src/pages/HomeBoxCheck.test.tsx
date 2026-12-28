// @vitest-environment jsdom
// A Home box left while its files were being checked (CodeRabbit on #506): when the check ends, the old box stashes the shared Home draft
// only if no new box has taken it over, or it would move the new box's words to Drafts.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts, getDraft, setDraft } from "../app/drafts";
import { MockHost, MockRuntime } from "../runtime/mock";
import { createStore } from "../state/store";
import { HOME_BOX, type Recipient } from "./home";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const stash = vi.hoisted(() => ({ stashDraft: vi.fn(async () => undefined) }));
vi.mock("../app/stash", async (orig) => ({ ...(await orig<typeof import("../app/stash")>()), stashDraft: stash.stashDraft }));
// the Composer is not under test: it hands its file-check callback to the test, which drives it as a send with files would
const composer = vi.hoisted(() => ({ props: null as null | { onSendingFiles: (on: boolean) => void } }));
vi.mock("../chat/parts/Composer", () => ({
  Composer: (p: { onSendingFiles: (on: boolean) => void }) => {
    composer.props = p;
    return null;
  },
}));

const { HomeBox } = await import("./HomeBox");

describe("a Home box left during a file check", () => {
  let host: HTMLDivElement;
  let root: Root;
  const manut: Recipient = { key: "manut", name: "Manut", line: "Ask anything", face: { bot: "buddy" }, route: { to: "main", bot: "buddy" } };
  const draw = () => createElement(HomeBox, { to: manut, recipients: [manut], onTo: () => {}, after: "open", onSent: () => {} });
  beforeEach(async () => {
    const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    stash.stashDraft.mockClear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    clearDrafts();
  });

  it("does not stash a replacement box's words when the check ends", async () => {
    act(() => root.render(draw()));
    act(() => composer.props?.onSendingFiles(true));
    const old = composer.props!;
    // the box's own cleanup runs a microtask after it unmounts, while the check is still on
    await act(async () => root.render(null));
    // Home is reopened and the person types into the new box
    await act(async () => root.render(draw()));
    setDraft(HOME_BOX, " second");
    await act(async () => {
      old.onSendingFiles(false);
      await Promise.resolve();
    });
    expect(stash.stashDraft).not.toHaveBeenCalled();
  });

  it("leaves the restored words as Home's draft, and keeps them in Drafts only if the page then closes", async () => {
    act(() => root.render(draw()));
    const old = composer.props!;
    act(() => old.onSendingFiles(true));
    setDraft(HOME_BOX, "restored");
    await act(async () => root.render(null));
    await act(async () => {
      old.onSendingFiles(false);
      await Promise.resolve();
    });
    // the words are Home's draft for the next box to find, not a Drafts row yet
    expect(stash.stashDraft).not.toHaveBeenCalled();
    expect(getDraft(HOME_BOX)).toBe("restored");
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
      await Promise.resolve();
    });
    expect(stash.stashDraft).toHaveBeenCalledWith(expect.objectContaining({ text: "restored" }));
    // a close handled, the left box has nothing more to keep: a second close of words typed after it is none of its business
    stash.stashDraft.mockClear();
    setDraft(HOME_BOX, "later");
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
      await Promise.resolve();
    });
    expect(stash.stashDraft).not.toHaveBeenCalled();
  });

  it("drops the retained close listener when a new Home box mounts, so one listener answers for the draft (CodeRabbit on #506)", async () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    try {
      act(() => root.render(draw()));
      const old = composer.props!;
      act(() => old.onSendingFiles(true));
      setDraft(HOME_BOX, "restored");
      await act(async () => root.render(null));
      await act(async () => {
        old.onSendingFiles(false);
        await Promise.resolve();
      });
      const pagehide = () => add.mock.calls.filter((c) => c[0] === "pagehide").length - remove.mock.calls.filter((c) => c[0] === "pagehide").length;
      // the left box still holds the draft: its listener is the one attached
      expect(pagehide()).toBe(1);
      await act(async () => root.render(draw()));
      // the new box has its own, and the retained one is gone
      expect(pagehide()).toBe(1);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });
});
