// @vitest-environment jsdom
// Item rfc1: the first run's Welcome fetches no dictionary but the active one until a person reaches for the language picker.
// Like i18n/lazy.test.ts, this replaces `../i18n/dictionaries` with loaders the test controls, because the suite's own alias
// has all four languages in place and so could never show a fetch.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { en } from "../i18n/en";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Words = Record<string, string>;
const word = (l: string): Words => ({ ...en, "onb.welcome.tagline": `${l}:tagline` });

function deferred() {
  let resolve!: (w: Words) => void;
  const promise = new Promise<Words>((res) => (resolve = res));
  return { promise, resolve };
}

/** Boot the i18n module with English in place alone and the three loaders given, then mount Welcome as the store would:
 *  the shown language follows `setLanguage`, which is `switchLang` here. */
async function mount(loaders: Record<"ja" | "ko" | "zh", () => Promise<Words>> & { th?: () => Promise<Words> }) {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "manut.lang" ? "en" : "1"), setItem: () => {} });
  vi.doMock("../i18n/dictionaries.eager", () => ({
    startDictionaries: () => ({ en }),
    loaders: { en: async () => en, th: async () => word("th"), ...loaders },
  }));
  const i18n = await import("../i18n");
  const { Welcome } = await import("./Onboarding");
  await i18n.ready;
  const host = document.createElement("div");
  document.body.append(host);
  const root: Root = createRoot(host);
  const shown = { lang: "en" as "en" | "th" | "ja" | "ko" | "zh" };
  const draw = () =>
    root.render(<Welcome lang={shown.lang} onEvent={() => {}} onLang={(l) => void i18n.switchLang(l).then((ok) => ok && ((shown.lang = l), draw()))} />);
  await act(async () => draw());
  const picker = host.querySelector<HTMLElement>(".langs")!;
  return { i18n, host, root, picker, tagline: () => host.querySelector(".tagline")!.textContent };
}

beforeEach(() => vi.useRealTimers());
afterEach(() => {
  document.body.innerHTML = "";
  vi.doUnmock("../i18n/dictionaries.eager");
  vi.unstubAllGlobals();
});

describe("Welcome's language picker", () => {
  it("requests no dictionary but the active one when it shows", async () => {
    const ja = vi.fn(async () => word("ja"));
    const ko = vi.fn(async () => word("ko"));
    const zh = vi.fn(async () => word("zh"));
    const w = await mount({ ja, ko, zh });
    expect(w.picker).not.toBeNull();
    expect(ja).not.toHaveBeenCalled();
    expect(ko).not.toHaveBeenCalled();
    expect(zh).not.toHaveBeenCalled();
    await act(async () => w.root.unmount());
  });

  it("requests the others once when the picker gets focus, and nothing more on a second focus or a pointer", async () => {
    const ja = vi.fn(async () => word("ja"));
    const ko = vi.fn(async () => word("ko"));
    const zh = vi.fn(async () => word("zh"));
    const w = await mount({ ja, ko, zh });
    const chip = w.picker.querySelector<HTMLButtonElement>('[data-testid="frun-lang-ko"]')!;
    expect([ja.mock.calls.length, ko.mock.calls.length, zh.mock.calls.length]).toEqual([0, 0, 0]);
    await act(async () => chip.focus());
    expect([ja.mock.calls.length, ko.mock.calls.length, zh.mock.calls.length]).toEqual([1, 1, 1]);
    await act(async () => {
      chip.blur();
      chip.focus();
      w.picker.dispatchEvent(new Event("pointerover", { bubbles: true }));
    });
    expect([ja.mock.calls.length, ko.mock.calls.length, zh.mock.calls.length]).toEqual([1, 1, 1]);
    await act(async () => w.root.unmount());
  });

  it("requests the others when a pointer comes over the picker", async () => {
    const ja = vi.fn(async () => word("ja"));
    const w = await mount({ ja, ko: async () => word("ko"), zh: async () => word("zh") });
    expect(ja).not.toHaveBeenCalled();
    await act(async () => w.picker.dispatchEvent(new PointerEvent("pointerover", { bubbles: true })));
    expect(ja).toHaveBeenCalledTimes(1);
    await act(async () => w.root.unmount());
  });

  it("shows a pick's words when its dictionary arrives, and a newer pick made meanwhile wins", async () => {
    const ja = deferred();
    const ko = deferred();
    const w = await mount({ ja: () => ja.promise, ko: () => ko.promise, zh: async () => word("zh") });
    const click = (l: string) => act(async () => w.picker.querySelector<HTMLButtonElement>(`[data-testid="frun-lang-${l}"]`)!.click());
    await click("ja");
    await click("ko");
    expect(w.tagline()).toBe(en["onb.welcome.tagline"]);
    // The older pick's dictionary arrives last: it must change nothing.
    await act(async () => ko.resolve(word("ko")));
    expect(w.tagline()).toBe("ko:tagline");
    await act(async () => ja.resolve(word("ja")));
    expect(w.tagline()).toBe("ko:tagline");
    expect(w.i18n.lang()).toBe("ko");
    await act(async () => w.root.unmount());
  });
});
