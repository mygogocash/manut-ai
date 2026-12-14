// @vitest-environment jsdom
// Item 361: Home's box and the workspace a draft belongs to. A send that ends after another workspace is shown leaves the box of the
// workspace it began in as it should be (what it took gone, what was typed since kept), and does not touch the box now shown.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts, getDraft, setDraft } from "../app/drafts";
import { setDraftShop } from "../app/draftScope";
import { MockHost, MockRuntime } from "../runtime/mock";
import { createStore } from "../state/store";
import type { Sent } from "./home";
import { HOME_BOX } from "./home";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// what the box hands the Composer: the Composer names the workspace its box was opened in as the last argument of each send
type BoxProps = {
  onSend: (text: string, how: string, key: "enter" | "cmd", shop?: string) => Promise<boolean>;
  onSendFiles?: (text: string, files: never[], how: string, key: "enter" | "cmd", taken?: string, shop?: string) => Promise<boolean>;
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
  const sentTo: Sent = { to: "main", bot: "buddy" };
  const draw = () => createElement(HomeBox, { mode: "chat", route: { to: "main", bot: "buddy" }, after: "stay", onSent: () => {} });
  beforeEach(async () => {
    const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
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

  it("clears what it took from the draft of the workspace it began in, keeps what was typed since there, and leaves the shown workspace's draft alone", async () => {
    setDraftShop("shop-a");
    await act(async () => root.render(draw()));
    setDraft(HOME_BOX, "the words that go");
    let result: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      result = composer.props!.onSend("the words that go", "send", "enter");
    });
    // more is typed in the box while the runtime thinks, and then another workspace is shown, with words of its own
    setDraft(HOME_BOX, "the words that go and some more");
    setDraftShop("shop-b");
    setDraft(HOME_BOX, "typed in b");
    await act(async () => {
      asked.end!(sentTo);
      expect(await result).toBe(true);
    });
    expect(getDraft(HOME_BOX)).toBe("typed in b");
    // back in the workspace it began in: the sent words are gone, and what was typed after them stays
    setDraftShop("shop-a");
    expect(getDraft(HOME_BOX)).toBe("and some more");
  });

  // A send with files reaches the box's `go` only after the Composer has asked each file for a byte, which is later than Send was pressed: another
  // workspace may be shown by then, so `go` is told the workspace the box was opened in and does not ask which is shown.
  it("clears what a send with files took from the draft of the workspace the Composer names, though another is shown by the time its files are checked", async () => {
    setDraftShop("shop-a");
    await act(async () => root.render(draw()));
    setDraft(HOME_BOX, "hello");
    // the person switches while the files are checked, to a workspace whose own draft begins with the same word
    setDraftShop("shop-b");
    setDraft(HOME_BOX, "hello later");
    let result: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      result = composer.props!.onSendFiles!("hello", [], "send", "enter", "hello", "shop-a");
    });
    await act(async () => {
      asked.end!(sentTo);
      expect(await result).toBe(true);
    });
    // the other workspace's draft is its own: the words that went were never in it
    expect(getDraft(HOME_BOX)).toBe("hello later");
    setDraftShop("shop-a");
    expect(getDraft(HOME_BOX)).toBe("");
  });

  it("does the same for a send without files, which names its workspace too", async () => {
    setDraftShop("shop-a");
    await act(async () => root.render(draw()));
    setDraft(HOME_BOX, "hello");
    setDraftShop("shop-b");
    setDraft(HOME_BOX, "hello later");
    let result: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      result = composer.props!.onSend("hello", "send", "enter", "shop-a");
    });
    await act(async () => {
      asked.end!(sentTo);
      expect(await result).toBe(true);
    });
    expect(getDraft(HOME_BOX)).toBe("hello later");
    setDraftShop("shop-a");
    expect(getDraft(HOME_BOX)).toBe("");
  });
});
