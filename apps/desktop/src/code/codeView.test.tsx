// The choice of what Kit's work shows on this Mac (item 251a): the default as the owner answered open question 1 on 3 Dec 2026, for each
// fact it rests on, decided once, and what it does when storage will not answer. The stand-in storage records every write, so a test can
// say that nothing was written as plainly as that something was.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { RECENT_KEY } from "../sessions/agents";
import { CODE_PREFS_KEY, CODE_VISIT_KEY } from "./codeVisitState";
import { KIT_KEY } from "./project";
import { CODE_VIEW_KEY, CODE_VIEWS, codeView, codeViewUnkept, isCodeView, resetCodeView, retrySaveCodeView, setCodeView, subscribeCodeView, useCodeView, type CodeView } from "./codeView";

let saved: Map<string, string>;
let writes: [string, string][];

/** A storage that remembers and records. `unreadable` names the keys whose read throws, and `refuseWrites` makes every write throw. */
function stubStorage(opts: { unreadable?: readonly string[]; refuseWrites?: boolean } = {}): void {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => {
      if (opts.unreadable?.includes(key)) throw Error("denied");
      return saved.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      if (opts.refuseWrites) throw Error("full");
      saved.set(key, value);
      writes.push([key, value]);
    },
  });
}

/** A listener of the store, taken off again after the test, so that one test's mock is never told of the next one's change. */
const offs: (() => void)[] = [];
const listen = (fn: () => void): (() => void) => {
  const off = subscribeCodeView(fn);
  offs.push(off);
  return off;
};

beforeEach(() => {
  saved = new Map();
  writes = [];
  stubStorage();
  resetCodeView();
});
afterEach(() => {
  for (const off of offs.splice(0)) off();
  vi.unstubAllGlobals();
  resetCodeView();
});

/** One record for each fact the default rests on, as the store that keeps it writes it. */
const SESSION = JSON.stringify([{ agent: "claude", cwd: "/w/shop", at: 1 }]);
const TERMINAL = JSON.stringify([{ agent: "shell", cwd: "/w/shop", at: 1 }]);
const LEVEL = JSON.stringify({ "/w/shop": { level: "edits_alone", rules: [], folders: [], blocked: [] } });
const PROJECT_CHOSEN = JSON.stringify({ project: "/w/shop", agent: null });
const AGENT_CHOSEN = JSON.stringify({ project: null, agent: "claude" });

describe("the default, as the owner answered open question 1", () => {
  it("is the owner's view for a person with nothing kept on this Mac, and is written at once", () => {
    expect(codeView()).toBe("owner");
    expect(saved.get(CODE_VIEW_KEY)).toBe("owner");
    expect(writes).toEqual([[CODE_VIEW_KEY, "owner"]]);
  });

  it.each([
    ["a coding session they started", RECENT_KEY, SESSION],
    ["a terminal session they started, which the Code page lists beside lanes", RECENT_KEY, TERMINAL],
    ["a project Kit holds a level for", KIT_KEY, LEVEL],
    ["a project chosen on the first visit", CODE_PREFS_KEY, PROJECT_CHOSEN],
    ["an agent chosen on the first visit", CODE_PREFS_KEY, AGENT_CHOSEN],
  ])("is the developer's view for a person who used Code before: %s", (_fact, key, record) => {
    saved.set(key, record);
    expect(codeView()).toBe("developer");
    expect(writes).toEqual([[CODE_VIEW_KEY, "developer"]]);
  });

  it.each([
    ["a list of recents that is not a list", RECENT_KEY, '{"agent":"claude","cwd":"/w","at":1}'],
    ["recents with nothing in them", RECENT_KEY, "[]"],
    ["recents that cannot be read", RECENT_KEY, "not json"],
    ["a recent for an agent id the app refuses", RECENT_KEY, JSON.stringify([{ agent: "/bin/sh", cwd: "/", at: 1 }])],
    ["Kit's record with no project in it", KIT_KEY, "{}"],
    ["Kit's record that is a list", KIT_KEY, "[]"],
    ["Kit's record that cannot be read", KIT_KEY, "{"],
    ["a first-visit record with no choice in it", CODE_PREFS_KEY, JSON.stringify({ project: null, agent: null })],
    ["a first-visit project that is not an absolute path", CODE_PREFS_KEY, JSON.stringify({ project: "shop" })],
    ["a first-visit agent that never asks first (pi)", CODE_PREFS_KEY, JSON.stringify({ agent: "pi" })],
    ["a first-visit record that cannot be read", CODE_PREFS_KEY, "{"],
  ])("is still the owner's view when what is kept shows nothing: %s", (_what, key, record) => {
    saved.set(key, record);
    expect(codeView()).toBe("owner");
  });

  it("does not count how far the first visit went: skipping every card chose nothing", () => {
    saved.set(CODE_VISIT_KEY, "done");
    expect(codeView()).toBe("owner");
  });
});

describe("decided once", () => {
  it("a session started after the first read changes nothing, in this run and after a quit", () => {
    expect(codeView()).toBe("owner");
    saved.set(RECENT_KEY, SESSION);
    saved.set(KIT_KEY, LEVEL);
    saved.set(CODE_PREFS_KEY, PROJECT_CHOSEN);
    expect(codeView()).toBe("owner");
    resetCodeView();
    expect(codeView()).toBe("owner");
    expect(writes).toEqual([[CODE_VIEW_KEY, "owner"]]);
  });

  it("a developer decided at the first read stays one when what showed it is gone", () => {
    saved.set(RECENT_KEY, SESSION);
    expect(codeView()).toBe("developer");
    saved.delete(RECENT_KEY);
    resetCodeView();
    expect(codeView()).toBe("developer");
  });

  it("holds for the run even where nothing can be kept, since each read would otherwise decide again", () => {
    stubStorage({ refuseWrites: true });
    expect(codeView()).toBe("owner");
    saved.set(RECENT_KEY, SESSION);
    expect(codeView()).toBe("owner");
  });

  it("never decides over a choice that is kept, and never writes it again", () => {
    saved.set(CODE_VIEW_KEY, "owner");
    saved.set(RECENT_KEY, SESSION);
    expect(codeView()).toBe("owner");
    resetCodeView();
    saved.set(CODE_VIEW_KEY, "developer");
    saved.delete(RECENT_KEY);
    expect(codeView()).toBe("developer");
    expect(writes).toEqual([]);
  });

  it.each(["banana", "", "Owner", "DEVELOPER", " developer", "null"])("takes a kept value that is neither view (%j) for no choice, and decides over it", (value) => {
    saved.set(CODE_VIEW_KEY, value);
    expect(codeView()).toBe("owner");
    expect(writes).toEqual([[CODE_VIEW_KEY, "owner"]]);
    resetCodeView();
    saved.set(CODE_VIEW_KEY, value);
    saved.set(RECENT_KEY, SESSION);
    expect(codeView()).toBe("developer");
    expect(saved.get(CODE_VIEW_KEY)).toBe("developer");
  });
});

describe("storage that throws or is not there", () => {
  it("leaves the owner's view for this run and writes nothing when nothing can be read", () => {
    stubStorage({ unreadable: [CODE_VIEW_KEY, RECENT_KEY, KIT_KEY, CODE_PREFS_KEY] });
    expect(codeView()).toBe("owner");
    expect(writes).toEqual([]);
  });

  it("is the same with no storage object at all", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(codeView()).toBe("owner");
    setCodeView("developer");
    expect(codeView()).toBe("developer");
  });

  it("never writes over a choice it could not read, whatever the facts say", () => {
    stubStorage({ unreadable: [CODE_VIEW_KEY] });
    expect(codeView()).toBe("owner");
    resetCodeView();
    saved.set(RECENT_KEY, SESSION);
    expect(codeView()).toBe("developer");
    expect(writes).toEqual([]);
  });

  it("writes no default when a fact could not be read and none was found, so the next run decides again from all of them", () => {
    stubStorage({ unreadable: [RECENT_KEY] });
    expect(codeView()).toBe("owner");
    expect(writes).toEqual([]);
    // the next run: the storage answers, and the person has a session
    stubStorage();
    saved.set(RECENT_KEY, SESSION);
    resetCodeView();
    expect(codeView()).toBe("developer");
    expect(saved.get(CODE_VIEW_KEY)).toBe("developer");
  });

  it("writes the default when a fact was found, even if another could not be read: one found is enough", () => {
    stubStorage({ unreadable: [RECENT_KEY] });
    saved.set(KIT_KEY, LEVEL);
    expect(codeView()).toBe("developer");
    expect(writes).toEqual([[CODE_VIEW_KEY, "developer"]]);
  });

  it("keeps a choice for this run when the write throws, marks it unkept, and recovers cleanly on retry", () => {
    stubStorage({ refuseWrites: true });
    const told = vi.fn();
    listen(told);
    setCodeView("developer");
    expect(codeView()).toBe("developer");
    expect(codeViewUnkept()).toBe(true);
    expect(told).toHaveBeenCalledTimes(1);
    expect(saved.has(CODE_VIEW_KEY)).toBe(false);

    // Retry while storage still fails keeps unkept true and returns false.
    expect(retrySaveCodeView()).toBe(false);
    expect(codeViewUnkept()).toBe(true);

    // Once storage works again, retry persists the chosen view, clears unkept, and notifies readers.
    stubStorage();
    expect(retrySaveCodeView()).toBe(true);
    expect(codeViewUnkept()).toBe(false);
    expect(saved.get(CODE_VIEW_KEY)).toBe("developer");
    expect(told).toHaveBeenCalledTimes(2);
  });
});

describe("the person's own choice", () => {
  it("is kept, and read again after a quit", () => {
    setCodeView("developer");
    expect(saved.get(CODE_VIEW_KEY)).toBe("developer");
    resetCodeView();
    expect(codeView()).toBe("developer");
    setCodeView("owner");
    resetCodeView();
    expect(codeView()).toBe("owner");
  });

  it("is written even when it is the view already held: a default decided for this run alone was never written", () => {
    stubStorage({ unreadable: [CODE_VIEW_KEY] });
    expect(codeView()).toBe("owner");
    expect(writes).toEqual([]);
    stubStorage();
    setCodeView("owner");
    expect(writes).toEqual([[CODE_VIEW_KEY, "owner"]]);
  });

  it("beats the default without deciding it first: one write, and the facts are never asked", () => {
    saved.set(RECENT_KEY, SESSION);
    setCodeView("owner");
    expect(codeView()).toBe("owner");
    expect(writes).toEqual([[CODE_VIEW_KEY, "owner"]]);
  });

  it("tells its listeners once for each change, and not for a press that changes nothing", () => {
    const told = vi.fn();
    const off = listen(told);
    setCodeView("developer");
    expect(told).toHaveBeenCalledTimes(1);
    setCodeView("developer");
    expect(told).toHaveBeenCalledTimes(1);
    setCodeView("owner");
    expect(told).toHaveBeenCalledTimes(2);
    off();
    setCodeView("developer");
    expect(told).toHaveBeenCalledTimes(2);
  });

  it("is not told of the first read, which decides and changes nothing a reader holds", () => {
    const told = vi.fn();
    listen(told);
    codeView();
    expect(told).not.toHaveBeenCalled();
  });

  it("refuses a value that is neither view: nothing is written, nobody is told, the view stays", () => {
    const told = vi.fn();
    listen(told);
    expect(codeView()).toBe("owner");
    writes.length = 0;
    for (const bad of ["banana", "", "Owner", null, undefined, 1]) setCodeView(bad as unknown as CodeView);
    expect(writes).toEqual([]);
    expect(told).not.toHaveBeenCalled();
    expect(codeView()).toBe("owner");
  });

  it("knows the two views and no other", () => {
    expect(CODE_VIEWS).toEqual(["owner", "developer"]);
    expect(CODE_VIEWS.every(isCodeView)).toBe(true);
    for (const bad of ["", "Owner", "helper", "both", null, undefined, 0, {}]) expect(isCodeView(bad)).toBe(false);
  });
});

describe("the one hook", () => {
  function Probe() {
    return <b data-view={useCodeView()} />;
  }

  it("draws the view held, decided at the first draw, and the view the person chose after it", () => {
    saved.set(RECENT_KEY, SESSION);
    expect(renderToString(<Probe />)).toContain('data-view="developer"');
    expect(saved.get(CODE_VIEW_KEY)).toBe("developer");
    setCodeView("owner");
    expect(renderToString(<Probe />)).toContain('data-view="owner"');
  });

  it("is the owner's view with no storage, drawn in a render with no browser", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(renderToString(<Probe />)).toContain('data-view="owner"');
  });
});
