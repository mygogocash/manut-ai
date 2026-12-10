// The line under the lane pane's chips, closed for good (item 358): the one flag both panes read and the one function that closes it. A
// node test has no document, so storage and the window are stood in for, the pane's chips are stood in for by objects that answer the
// two questions the close asks of them, and the draw is a string; the real keyboard and the second window are e2e/lane-pane-hint.spec.ts.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closePaneHint, PANE_HINT_KEY, paneHintClosed, resetPaneHintForTests, subscribePaneHint, usePaneHint } from "./paneHint";

/** Storage that keeps what it is given, and notes every write in `log` next to anything else the test notes there. */
function storage(initial: Record<string, string> = {}, log: string[] = []) {
  const kept = new Map(Object.entries(initial));
  return {
    kept,
    api: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => {
        log.push(`write ${key}=${value}`);
        kept.set(key, value);
      },
    },
  };
}

beforeEach(() => {
  resetPaneHintForTests();
  // a window that hears nothing, for the tests that subscribe without caring about its events
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
});
afterEach(() => vi.unstubAllGlobals());

describe("whether the line was closed", () => {
  it("is no until the flag is 1 under the line's own key, and any other stored value leaves the line shown", () => {
    expect(PANE_HINT_KEY).toBe("manut.code.paneHint");
    for (const stored of [undefined, "0", "", "true", "yes", "1 ", "[1]"]) {
      vi.stubGlobal("localStorage", storage(stored === undefined ? {} : { [PANE_HINT_KEY]: stored }).api);
      expect(paneHintClosed(), String(stored)).toBe(false);
    }
    vi.stubGlobal("localStorage", storage({ [PANE_HINT_KEY]: "1" }).api);
    expect(paneHintClosed()).toBe(true);
  });

  it("is no for another key holding 1, so the other flags of the app do not close it", () => {
    vi.stubGlobal("localStorage", storage({ "manut.panelPicked": "1", "manut.chatgptOffer": "1", "manut.code.view": "1" }).api);
    expect(paneHintClosed()).toBe(false);
  });

  it("is no when storage cannot be read or there is none, since the line is a quiet note and a failed read is not a close", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); } });
    expect(paneHintClosed()).toBe(false);
    vi.stubGlobal("localStorage", undefined);
    expect(paneHintClosed()).toBe(false);
  });
});

describe("closing it", () => {
  it("writes the flag once and no more, and a second close tells no one", () => {
    const log: string[] = [];
    const s = storage({}, log);
    vi.stubGlobal("localStorage", s.api);
    const heard = vi.fn();
    subscribePaneHint(heard);
    closePaneHint();
    expect(log).toEqual([`write ${PANE_HINT_KEY}=1`]);
    expect(s.kept.get(PANE_HINT_KEY)).toBe("1");
    expect(paneHintClosed()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    closePaneHint();
    expect(log).toHaveLength(1);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("holds for the run when storage refuses the flag, and is forgotten with the run", () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("full"); } });
    const heard = vi.fn();
    subscribePaneHint(heard);
    expect(() => closePaneHint()).not.toThrow();
    // the person pressed Close: the line does not come back under their eyes in this run because a write failed
    expect(paneHintClosed()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    resetPaneHintForTests();
    expect(paneHintClosed()).toBe(false);
  });

  it("works with no storage at all", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(() => closePaneHint()).not.toThrow();
    expect(paneHintClosed()).toBe(true);
  });
});

/** A pane's chips as the close sees them: it asks the button's aside for its group, and the group for the picked chip that can take
 *  focus and then for the first chip that can, and it focuses what it is given. */
function pane(chips: { picked?: HTMLElement | null; first?: HTMLElement | null }, log: string[]) {
  const group = {
    querySelector: (selector: string) => {
      log.push(`ask ${selector}`);
      if (selector === '[aria-pressed="true"]:not(:disabled)') return chips.picked ?? null;
      if (selector === "button:not(:disabled)") return chips.first ?? null;
      return null;
    },
  };
  const aside = { querySelector: (selector: string) => (selector === '[role="group"]' ? group : null) };
  return { closest: (selector: string) => (selector === "aside" ? aside : null) } as unknown as Element;
}
const chip = (name: string, log: string[]) => ({ focus: () => log.push(`focus ${name}`) }) as unknown as HTMLElement;

describe("where focus goes when it is closed", () => {
  it("is the chip the pane shows, and it goes there before the flag is written, so a keyboard is never left on a button that is gone", () => {
    const log: string[] = [];
    vi.stubGlobal("localStorage", storage({}, log).api);
    closePaneHint(pane({ picked: chip("picked", log), first: chip("first", log) }, log));
    expect(log.filter((line) => line.startsWith("focus") || line.startsWith("write"))).toEqual(["focus picked", `write ${PANE_HINT_KEY}=1`]);
  });

  it("is the first chip that can take it when the picked one cannot (a file is being saved, so the chips are disabled)", () => {
    const log: string[] = [];
    vi.stubGlobal("localStorage", storage({}, log).api);
    closePaneHint(pane({ picked: null, first: chip("first", log) }, log));
    expect(log.filter((line) => line.startsWith("focus"))).toEqual(["focus first"]);
    expect(paneHintClosed()).toBe(true);
  });

  it("is nowhere, and the line still closes, when the button is in no pane or the pane has no chip that can take it", () => {
    vi.stubGlobal("localStorage", storage().api);
    const log: string[] = [];
    expect(() => closePaneHint(pane({}, log))).not.toThrow();
    expect(log.filter((line) => line.startsWith("focus"))).toEqual([]);
    expect(paneHintClosed()).toBe(true);
    resetPaneHintForTests();
    vi.stubGlobal("localStorage", storage().api);
    expect(() => closePaneHint({ closest: () => null } as unknown as Element)).not.toThrow();
    expect(paneHintClosed()).toBe(true);
    resetPaneHintForTests();
    vi.stubGlobal("localStorage", storage().api);
    expect(() => closePaneHint(null)).not.toThrow();
    expect(paneHintClosed()).toBe(true);
  });
});

describe("hearing a close made in the other window", () => {
  const events = () => {
    const handlers = new Map<string, Set<() => void>>();
    const win = {
      addEventListener: (name: string, fn: () => void) => void (handlers.get(name) ?? handlers.set(name, new Set()).get(name)!).add(fn),
      removeEventListener: (name: string, fn: () => void) => void handlers.get(name)?.delete(fn),
    };
    return { handlers, win };
  };

  it("listens for a storage event and for the window coming back to the front, and for nothing once it is let go", () => {
    const { handlers, win } = events();
    vi.stubGlobal("window", win);
    const changed = vi.fn();
    const stop = subscribePaneHint(changed);
    expect([...handlers.keys()].sort()).toEqual(["focus", "storage"]);
    for (const name of ["storage", "focus"]) for (const fn of handlers.get(name)!) fn();
    expect(changed).toHaveBeenCalledTimes(2);
    stop();
    expect([...handlers.values()].map((set) => set.size)).toEqual([0, 0]);
  });

  it("is drawn as closed once the other window wrote the flag, on whichever of the two it hears first", () => {
    const s = storage();
    vi.stubGlobal("localStorage", s.api);
    const { win } = events();
    vi.stubGlobal("window", win);
    expect(paneHintClosed()).toBe(false);
    // the other window's write reaches this one as a changed key in the shared storage; the read at the next event is what is drawn
    s.kept.set(PANE_HINT_KEY, "1");
    expect(paneHintClosed()).toBe(true);
  });
});

describe("the one function both panes call", () => {
  function Probe() {
    const hint = usePaneHint();
    return <i data-shown={String(hint.shown)} data-close={String(hint.close === closePaneHint)} />;
  }

  it("says the line shows until the flag is set, and hands out the one close", () => {
    vi.stubGlobal("localStorage", storage().api);
    expect(renderToStaticMarkup(<Probe />)).toBe('<i data-shown="true" data-close="true"></i>');
    vi.stubGlobal("localStorage", storage({ [PANE_HINT_KEY]: "1" }).api);
    expect(renderToStaticMarkup(<Probe />)).toBe('<i data-shown="false" data-close="true"></i>');
  });
});
