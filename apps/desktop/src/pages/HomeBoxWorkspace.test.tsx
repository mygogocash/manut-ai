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

// the Composer is not under test: it hands the box's send to the test, which presses Send as a person would
const composer = vi.hoisted(() => ({ props: null as null | { onSend: (text: string, how: string, key: "enter" | "cmd") => Promise<boolean> } }));
vi.mock("../chat/parts/Composer", () => ({
  Composer: (p: { onSend: (text: string, how: string, key: "enter" | "cmd") => Promise<boolean> }) => {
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
});
