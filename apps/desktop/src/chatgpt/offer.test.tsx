// The first launch's ChatGPT offer (item 311d): when it is drawn, that it is made once, and that nothing is read before the yes.
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { DICT, setLang } from "../i18n";
import { OfferView } from "./Chatgpt";
import { chatgptOfferMade, markChatgptOffered, resetChatgptOfferForTests, setupSeen, shouldOfferChatgpt } from "./offer";
import { chatgptOpen, closeChatgpt, openChatgpt } from "./open";
import { setChatStoreForTests } from "./store";

const KEY = "manut.chatgptOffer";
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const made = { offered: true, folders: [] };
const unmade = { offered: false, folders: [] };
const base = { firstRun: false, made: false, bring: made, bringComes: false };

/** Every element in a drawn tree that has a testid, found without a DOM: the dialog's `foot` holds the buttons. */
function byTestId(node: ReactNode, id: string): ReactElement<{ onClick?: () => void }> | null {
  if (!isValidElement(node)) return null;
  const p = node.props as { "data-testid"?: string; children?: ReactNode; foot?: ReactNode };
  if (p["data-testid"] === id) return node as ReactElement<{ onClick?: () => void }>;
  for (const c of [...Children.toArray(p.children), ...Children.toArray(p.foot)]) {
    const f = byTestId(c, id);
    if (f) return f;
  }
  return null;
}
/** A function component's own output, one level, so the dialog's props can be walked. */
const drawn = (el: ReactElement) => (typeof el.type === "function" ? (el.type as (p: unknown) => ReactElement)(el.props) : el);

/** This test environment has no localStorage: a small one, which can be made to fail, stands in for it. */
function fakeStorage(fail?: "get" | "set") {
  const m = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => {
      if (fail === "get") throw new Error("blocked");
      return m.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      if (fail === "set") throw new Error("full");
      m.set(k, v);
    },
  });
  return m;
}

beforeEach(() => {
  resetChatgptOfferForTests();
});
afterEach(() => {
  setLang("en");
  closeChatgpt();
  setChatStoreForTests(null);
  vi.unstubAllGlobals();
});

describe("when the offer is drawn", () => {
  it("is drawn on a launch once the setup is out of the way and it was not made", () => {
    expect(shouldOfferChatgpt(base)).toBe(true);
  });
  it("is not drawn while the first-run setup fills the window", () => {
    expect(shouldOfferChatgpt({ ...base, firstRun: true })).toBe(false);
  });
  it("is not drawn again once made", () => {
    expect(shouldOfferChatgpt({ ...base, made: true })).toBe(false);
  });
  it("waits for Bring over's own offer when this launch has one, and comes after it was made", () => {
    expect(shouldOfferChatgpt({ ...base, bringComes: true, bring: unmade })).toBe(false);
    expect(shouldOfferChatgpt({ ...base, bringComes: true, bring: made })).toBe(true);
  });
});

describe("which launch finishes the setup", () => {
  it("is offered only on a launch that saw the setup open and then close", () => {
    let s = { saw: false, finished: false };
    s = setupSeen(s, false);
    expect(s.finished).toBe(false);
    const open = setupSeen({ saw: false, finished: false }, true);
    expect(open).toEqual({ saw: true, finished: false });
    expect(setupSeen(open, true)).toBe(open);
    expect(setupSeen(open, false)).toEqual({ saw: true, finished: true });
  });
});

describe("what is kept", () => {
  it("is one flag, written once, and read back on the next launch", () => {
    const kept = fakeStorage();
    const set = vi.spyOn(kept, "set");
    expect(chatgptOfferMade()).toBe(false);
    markChatgptOffered();
    markChatgptOffered();
    expect(kept.get(KEY)).toBe("1");
    expect(set).toHaveBeenCalledTimes(1);
    resetChatgptOfferForTests();
    expect(chatgptOfferMade()).toBe(true);
  });
  it("reads as made when storage cannot be read, so it never nags", () => {
    fakeStorage("get");
    expect(chatgptOfferMade()).toBe(true);
  });
  it("holds up when storage cannot be written", () => {
    fakeStorage("set");
    markChatgptOffered();
    expect(chatgptOfferMade()).toBe(true);
  });
});

describe("the dialog", () => {
  it("asks one question, says nothing is read until the file is chosen, and reads in every language", () => {
    setLang("en");
    const html = renderToString(<OfferView onYes={() => {}} onNo={() => {}} />);
    expect(html).toMatch(/role="dialog"[^>]*aria-modal="true"/);
    expect(words(html)).toContain("Coming from ChatGPT?");
    expect(words(html)).toContain("Nothing is read or uploaded until you choose your export file");
    expect(html).toContain('data-testid="gpt-offer-yes"');
    expect(html).toContain('data-testid="gpt-offer-no"');
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      expect(words(renderToString(<OfferView onYes={() => {}} onNo={() => {}} />))).not.toContain("Coming from ChatGPT?");
    }
    expect(Object.keys(DICT.en).filter((k) => k.startsWith("gptoffer."))).toHaveLength(5);
  });

  it("presses through to the right callback: Yes is Yes and Not now is No", () => {
    const onYes = vi.fn();
    const onNo = vi.fn();
    const tree = drawn(<OfferView onYes={onYes} onNo={onNo} />);
    byTestId(tree, "gpt-offer-no")?.props.onClick?.();
    expect(onNo).toHaveBeenCalledTimes(1);
    expect(onYes).not.toHaveBeenCalled();
    byTestId(tree, "gpt-offer-yes")?.props.onClick?.();
    expect(onYes).toHaveBeenCalledTimes(1);
  });

  it("is a dialog kind of its own that a later open replaces", () => {
    openChatgpt({ kind: "offer" });
    expect(chatgptOpen()?.kind).toBe("offer");
    openChatgpt({ kind: "import" });
    expect(chatgptOpen()?.kind).toBe("import");
  });

  it("reads nothing: drawing the offer never opens the chat store", () => {
    const spy = vi.fn(() => {
      throw new Error("the store must stay shut");
    });
    setChatStoreForTests({ get: spy, heads: spy, put: spy, remove: spy });
    renderToString(<OfferView onYes={() => {}} onNo={() => {}} />);
    expect(spy).not.toHaveBeenCalled();
  });
});
