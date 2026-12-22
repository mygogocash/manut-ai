// @vitest-environment jsdom
// Item 361: Home's box and the workspace a draft belongs to. A send that ends after another workspace is shown is settled by the Composer, for
// the workspace its box was opened in (chat/parts/draftWorkspace.test.tsx says how); Home asks it to do so at the one moment that matters to
// Home, before it opens the chat it started, and writes no draft itself, which the box could not tell from a draft some other box wrote
// (CodeRabbit on #1096).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts, draftRev, getDraft, setDraft } from "../app/drafts";
import { setDraftShop } from "../app/draftScope";
import { MockHost, MockRuntime } from "../runtime/mock";
import { createStore } from "../state/store";
import type { Sent } from "./home";
import { HOME_BOX } from "./home";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// what the box hands the Composer: the Composer names the workspace its box was opened in, and gives a `settle` that takes what the send took
type BoxProps = {
  onSend: (text: string, how: string, key: "enter" | "cmd", shop?: string, settle?: () => void) => Promise<boolean>;
  onSendFiles?: (text: string, files: never[], how: string, key: "enter" | "cmd", taken?: string, shop?: string, settle?: () => void) => Promise<boolean>;
};
// the Composer is not under test: it hands the box's send to the test, which presses Send as a person would
const composer = vi.hoisted(() => ({ props: null as null | BoxProps }));
vi.mock("../chat/parts/Composer", () => ({
  Composer: (p: BoxProps) => {
    composer.props = p;
    return null;
  },
}));
// the send is held until the test lets it end, which is when the runtime answers
const asked = vi.hoisted(() => ({ end: null as null | ((to: unknown) => void), sendAsk: vi.fn() }));
vi.mock("./home", async (orig) => ({ ...(await orig<typeof import("./home")>()), sendAsk: asked.sendAsk }));

const { HomeBox } = await import("./HomeBox");

describe("a Home send that ends after another workspace is shown", () => {
  let host: HTMLDivElement;
  let root: Root;
  /** What happened, in order: the box was told to settle, and the chat the send started was opened. */
  let order: string[];
  const settle = () => void order.push("settle");
  const sentTo: Sent = { to: "main", bot: "buddy" };
  const draw = () => createElement(HomeBox, { mode: "chat", route: { to: "main", bot: "buddy" }, after: "stay", onSent: () => void order.push("opened") });
  beforeEach(async () => {
    const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    order = [];
    asked.sendAsk.mockReset();
    asked.sendAsk.mockImplementation(() => new Promise((r) => void (asked.end = r)));
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    clearDrafts();
  });

  it("has what it took settled once the send has gone and before the chat it started is opened, and writes no draft of its own", async () => {
    setDraftShop("shop-a");
    await act(async () => root.render(draw()));
    setDraft(HOME_BOX, "the words that go");
    const left = draftRev(HOME_BOX, "shop-a");
    let result: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      result = composer.props!.onSend("the words that go", "send", "enter", "shop-a", settle);
    });
    // nothing is settled while the runtime thinks: the words have not gone yet
    expect(order).toEqual([]);
    // more is typed in the box meanwhile, and another workspace is shown, with words of its own
    setDraft(HOME_BOX, "the words that go and some more");
    const typedSince = draftRev(HOME_BOX, "shop-a");
    setDraftShop("shop-b");
    setDraft(HOME_BOX, "typed in b");
    await act(async () => {
      asked.end!(sentTo);
      expect(await result).toBe(true);
    });
    expect(order).toEqual(["settle", "opened"]);
    // Home wrote neither workspace's draft: what the box settles is the box's to say, by the draft it left (draftWorkspace.test.tsx)
    expect(getDraft(HOME_BOX)).toBe("typed in b");
    setDraftShop("shop-a");
    expect(getDraft(HOME_BOX)).toBe("the words that go and some more");
    expect(draftRev(HOME_BOX, "shop-a")).toBe(typedSince);
    expect(typedSince).not.toBe(left);
  });

  // A send with files reaches the box's `go` only after the Composer has asked each file for a byte, which is later than Send was pressed: another
  // workspace may be shown by then, and the Composer's `settle` is the one for the box as it was opened, whatever Home is told.
  it("settles a send with files the same way, once the send has gone", async () => {
    setDraftShop("shop-a");
    await act(async () => root.render(draw()));
    setDraft(HOME_BOX, "hello");
    setDraftShop("shop-b");
    let result: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      result = composer.props!.onSendFiles!("hello", [], "send", "enter", "hello", "shop-a", settle);
    });
    expect(order).toEqual([]);
    await act(async () => {
      asked.end!(sentTo);
      expect(await result).toBe(true);
    });
    expect(order).toEqual(["settle", "opened"]);
  });

  // Item 375: the store's actions send only while the workspace the box was opened in is the one shown (state/sendWorkspace.test.tsx), so
  // Home hands that workspace on with words alone and with files, whichever workspace is shown when the box's send reaches it.
  it("hands the send the workspace its box was opened in, with words alone and with files", async () => {
    setDraftShop("shop-a");
    await act(async () => root.render(draw()));
    setDraftShop("shop-b");
    let result: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      result = composer.props!.onSend("hello", "send", "enter", "shop-a", settle);
    });
    expect(asked.sendAsk.mock.calls[0]![4]).toMatchObject({ shop: "shop-a" });
    await act(async () => {
      asked.end!(sentTo);
      expect(await result).toBe(true);
    });
    await act(async () => {
      result = composer.props!.onSendFiles!("with a file", [], "send", "enter", "with a file", "shop-a", settle);
    });
    expect(asked.sendAsk.mock.calls[1]![4]).toMatchObject({ shop: "shop-a" });
    await act(async () => {
      asked.end!(sentTo);
      expect(await result).toBe(true);
    });
  });

  it("settles nothing when the send did not go, so the box keeps its words and the chat is not opened", async () => {
    setDraftShop("shop-a");
    await act(async () => root.render(draw()));
    setDraft(HOME_BOX, "hello");
    let result: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      result = composer.props!.onSend("hello", "send", "enter", "shop-a", settle);
    });
    await act(async () => {
      // the runtime did not take it
      asked.end!(null);
      expect(await result).toBe(false);
    });
    expect(order).toEqual([]);
    expect(getDraft(HOME_BOX, "shop-a")).toBe("hello");
  });

  it("settles nothing for a send with no text and no file, which does not begin", async () => {
    setDraftShop("shop-a");
    await act(async () => root.render(draw()));
    let result: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      result = composer.props!.onSend("   ", "send", "enter", "shop-a", settle);
    });
    expect(await result).toBe(false);
    expect(asked.sendAsk).not.toHaveBeenCalled();
    expect(order).toEqual([]);
  });
});
