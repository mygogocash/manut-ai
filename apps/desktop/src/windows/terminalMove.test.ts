// windows/terminalMove.ts (item 163j): moving a terminal to the second window and back, over the real owner of the terminal and a fake
// host. The count that ends each case is the one that matters: the program is not started (the fake host has no `start`), not closed,
// and what is told to the person is in words, in four languages.
import { ImageAddon } from "@xterm/addon-image";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DICT, LANGS } from "../i18n";
import { attachImages } from "../sessions/term/engine-image";
import { CAPTURE_REASONS } from "../sessions/term/capture-reasons";
import type { Registration } from "./bridge";
import { createViewClient } from "./viewClient";
import { assignedTo, FakeShell } from "./testkit";
import { bindTerminalOwner } from "./terminalBinding";
import { createTerminalDisplay } from "./terminalDisplay";
import { createTerminalMover, type MoveDeps, type Placement } from "./terminalMove";
import { ownerRig, rowsOf, until } from "./termkit";
import { explainRefusal, whyWords } from "./terminalWords";
import { sameTarget, type Target, type TerminalTarget } from "./protocol";

const cleanups: (() => void)[] = [];
afterEach(() => {
  try {
    for (const dispose of cleanups.splice(0).reverse()) dispose();
  } finally {
    vi.unstubAllGlobals();
  }
});

const target = (sessionId: string): Target => ({ kind: "session-terminal", sessionId });
const session = (sessionId: string): TerminalTarget => ({ kind: "session-terminal", sessionId });
const pane = (tabId: number, paneId: number): TerminalTarget => ({ kind: "panel-pane", tabId, paneId });
/** One string for each terminal, the kind first: the rig's own books are keyed by it, so a session "1" and the pane 1 are two entries. */
const keyOf = (t: Target): string => (t.kind === "session-terminal" ? `session:${t.sessionId}` : t.kind === "panel-pane" ? `pane:${t.tabId}:${t.paneId}` : `lane:${t.laneId}`);

/** The terminals a person has open: each session in `ids` and each pane in `options.panes` (tab, pane) with its owner over a fake host, and
 *  the shell's window made for each only if `windowFails` is not set. A window's registration is what the fake shell assigns it, so the
 *  real binding runs against a real display. The books are keyed by the typed target, never by a bare id. */
function rig(ids = ["a"], options: { windowFails?: boolean; bindFails?: boolean; panes?: [number, number][] } = {}) {
  const everyone: TerminalTarget[] = [...ids.map(session), ...(options.panes ?? []).map(([tab, p]) => pane(tab, p))];
  const rigs = new Map(everyone.map((t) => [keyOf(t), ownerRig()]));
  const shells = new Map<string, FakeShell>();
  const asked: TerminalTarget[] = [];
  const opened: Target[] = [];
  const closed: Target[] = [];
  // as the real shell (`register_secondary`): one window is registered at a time, and another is refused until it is given back
  let held: Target | null = null;
  const displays: ReturnType<typeof createTerminalDisplay>[] = [];
  const bound: string[] = [];
  // the shell's two focus commands (item 163l): which terminals were asked to come forward, and how often main was
  const focused: Target[] = [];
  const mains = { count: 0 };
  const deps: MoveDeps = {
    focus: async (t) => {
      focused.push(t);
      return true;
    },
    focusMain: async () => {
      mains.count += 1;
    },
    owner: (t) => {
      asked.push(t);
      return rigs.get(keyOf(t))?.owner ?? null;
    },
    open: async (t) => {
      opened.push(t);
      if (options.windowFails) throw new Error("could not make a window");
      if (held) throw new Error("a window is registered already");
      held = t;
      const shell = new FakeShell(assignedTo(t));
      shells.set(keyOf(t), shell);
      const client = createViewClient(shell.assigned, shell.bridgeFor("secondary"));
      const display = createTerminalDisplay(client, {}, { settleMs: 5, retryMs: 60 });
      displays.push(display);
      await client.connect();
      cleanups.push(() => {
        display.stop();
        client.stop();
      });
      return { label: "secondary", role: "secondary", target: t, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 } satisfies Registration;
    },
    close: async (t) => {
      closed.push(t);
      if (held && sameTarget(held, t)) held = null;
    },
    bind: async (role, owner, bindOptions) => {
      if (options.bindFails) throw new Error("could not bind");
      const key = keyOf(role.target!);
      bound.push(key);
      return bindTerminalOwner(shells.get(key)!.assigned, shells.get(key)!.bridgeFor("main"), owner, { keepaliveMs: 40, pollMs: 15, stallMs: 400, ...bindOptions });
    },
  };
  const mover = createTerminalMover(deps);
  const placements: Placement[] = [];
  mover.subscribe(() => placements.push(mover.placement()));
  cleanups.push(() => {
    void mover.back();
    for (const r of rigs.values()) r.dispose();
  });
  return {
    mover, rigs, asked, opened, closed, displays, bound, shells, placements, focused, mains,
    /** a session's rig, and a pane's */
    r: (id = "a") => rigs.get(keyOf(session(id)))!,
    p: (tabId: number, paneId: number) => rigs.get(keyOf(pane(tabId, paneId)))!,
    shell: (id = "a") => shells.get(keyOf(session(id)))!,
  };
}

describe("a terminal whose copy is overtaken", () => {
  it("gives the keys back when its probe is overtaken while it runs (a picture, a refit), so main can type again", async () => {
    const h = rig();
    await h.r().port.output("hello\r\n");
    const shown = h.mover.show(session("a"));
    // a picture arrives while the screen is being copied: the copy is superseded
    h.r().owner.pictureAdded();
    expect(await shown).toMatchObject({ ok: false, reason: "superseded" });
    expect(h.opened).toEqual([]);
    expect(h.mover.placement()).toBe("main");
    expect(h.r().owner.active).toBe("main");
    h.r().canonical.input("m", true);
    expect(h.r().pty.typed).toEqual(["m"]);
  });
});

describe("a terminal that can move", () => {
  it("is shown in one new window made for exactly that terminal, and is the second window's until it is taken back", async () => {
    const h = rig();
    await h.r().port.output("hello\r\n");
    expect(await h.mover.show(session("a"))).toEqual({ ok: true });
    expect(h.opened).toEqual([target("a")]);
    expect(h.mover.placement()).toBe("secondary");
    expect(h.mover.shown()).toEqual(session("a"));
    await until(() => h.displays[0].getSnapshot().kind === "live", "the window to show it");
    expect(rowsOf(h.displays[0].presentation.term)[0]).toBe("hello");
    // asking for the one already shown makes no second window, and brings the one it has forward (item 163l)
    expect(await h.mover.show(session("a"))).toEqual({ ok: true });
    expect(h.opened).toHaveLength(1);
    expect(h.focused).toEqual([target("a")]);
    expect(h.mains.count).toBe(0);
    await h.mover.back();
    expect(h.mover.placement()).toBe("main");
    expect(h.mover.shown()).toBeNull();
    expect(h.placements).toEqual(["opening", "secondary", "returning", "main"]);
    // the program was neither started nor closed by any of it, and the keys are the main window's again
    expect(h.r().pty.closes).toEqual([]);
    expect(h.r().owner.active).toBe("main");
    h.r().canonical.input("m", true);
    expect(h.r().pty.typed).toEqual(["m"]);
    // and back again, which is a new window and a new display
    expect(await h.mover.show(session("a"))).toEqual({ ok: true });
    expect(h.opened).toHaveLength(2);
  });

  it("gives its window back when the terminal goes back, and one the terminal's own Return left open before the next, so a window can be made again", async () => {
    const h = rig(["a", "b"]);
    await h.mover.show(session("a"));
    await until(() => h.displays[0].getSnapshot().kind === "live", "the first window");
    await h.mover.back();
    expect(h.closed).toEqual([target("a")]);
    // the window's own Return: the terminal comes back and its window stays to say so, until another is asked for
    expect(await h.mover.show(session("b"))).toEqual({ ok: true });
    await until(() => h.displays[1].getSnapshot().kind === "live", "the second window");
    h.displays[1].giveBack();
    await until(() => h.mover.placement() === "main", "b to come back");
    expect(await h.mover.show(session("b"))).toEqual({ ok: true });
    expect(h.closed).toEqual([target("a"), target("b")]);
    expect(h.opened).toEqual([target("a"), target("b"), target("b")]);
  });

  // Item 163n: a lane the person opens in its own window takes the one window, so the mover gives it up first (windows/openInWindow.ts).
  it("gives the window up for a lane: a terminal shown there comes back without main brought forward, and a window still held is given back", async () => {
    const h = rig(["a", "b"]);
    // nothing shown and no window held: nothing to give up
    await h.mover.yieldWindow();
    expect(h.closed).toEqual([]);
    await h.mover.show(session("a"));
    await until(() => h.displays[0].getSnapshot().kind === "live", "a's window");
    await h.mover.yieldWindow();
    expect(h.mover.placement()).toBe("main");
    expect(h.closed).toEqual([target("a")]);
    // the window about to be made for the lane takes the keyboard, not main
    expect(h.mains.count).toBe(0);
    // the window's own Return leaves it open, saying the terminal is back: it is given back too
    await h.mover.show(session("b"));
    await until(() => h.displays[1].getSnapshot().kind === "live", "b's window");
    h.displays[1].giveBack();
    await until(() => h.mover.placement() === "main", "b to come back");
    await h.mover.yieldWindow();
    expect(h.closed).toEqual([target("a"), target("b")]);
    // neither program was started or closed by any of it
    expect(h.r("a").pty.closes).toEqual([]);
    expect(h.r("b").pty.closes).toEqual([]);
  });

  it("brings main forward when the person asks for the terminal back or the window's own Return does, and when nothing asked it does not", async () => {
    const h = rig(["a", "b"]);
    await h.mover.show(session("a"));
    await until(() => h.displays[0].getSnapshot().kind === "live", "the first window");
    await h.mover.back();
    expect(h.mains.count).toBe(1);
    // the window's own Return is the person asking
    await h.mover.show(session("b"));
    await until(() => h.displays[1].getSnapshot().kind === "live", "the second window");
    h.displays[1].giveBack();
    await until(() => h.mover.placement() === "main", "b to come back");
    await until(() => h.mains.count === 2, "main to come forward");
    // another terminal asked for replaces the first, and the window about to be made takes the keyboard, not main
    await h.mover.show(session("a"));
    await until(() => h.displays[2].getSnapshot().kind === "live", "a's window");
    await h.mover.show(session("b"));
    expect(h.mains.count).toBe(2);
    // and a window that went by itself leaves the keyboard where it is
    h.shell("b").revoked = true;
    await until(() => h.mover.placement() === "main", "b to come back by itself");
    expect(h.mains.count).toBe(2);
    expect(h.r("b").pty.closes).toEqual([]);
  });

  it("goes back all the same when main could not be brought forward, and shows a terminal whose window could not be brought forward as shown", async () => {
    const h = rig();
    const failing = createTerminalMover({
      owner: (t) => (keyOf(t) === keyOf(session("a")) ? h.r().owner : null),
      open: async () => {
        throw new Error("no window");
      },
      close: async () => {},
      bind: async () => {
        throw new Error("no bind");
      },
      focus: async () => Promise.reject(new Error("no shell")),
      focusMain: async () => Promise.reject(new Error("no shell")),
    });
    expect(await failing.show(session("a"))).toMatchObject({ ok: false });
    await expect(failing.back()).resolves.toBeUndefined();
    // a terminal shown, asked for again with a shell that cannot bring its window forward, is still shown
    await h.mover.show(session("a"));
    await until(() => h.displays[0].getSnapshot().kind === "live", "the window");
    expect(await h.mover.show(session("a"))).toEqual({ ok: true });
  });

  it("sends the first terminal back before it shows another, and the first stays running", async () => {
    const h = rig(["a", "b"]);
    await h.mover.show(session("a"));
    await until(() => h.displays[0].getSnapshot().kind === "live", "the first window");
    expect(await h.mover.show(session("b"))).toEqual({ ok: true });
    expect(h.mover.shown()).toEqual(session("b"));
    expect(h.opened).toEqual([target("a"), target("b")]);
    expect(h.r("a").owner.active).toBe("main");
    expect(h.r("a").pty.closes).toEqual([]);
    expect(h.r("b").pty.closes).toEqual([]);
  });

  it("is the main window's again by itself when the window goes, with nothing asked of it", async () => {
    const h = rig();
    await h.mover.show(session("a"));
    await until(() => h.displays[0].getSnapshot().kind === "live", "the window");
    h.shell("a").revoked = true;
    await until(() => h.mover.placement() === "main", "the terminal to come back");
    expect(h.mover.shown()).toBeNull();
    expect(h.r().owner.active).toBe("main");
    expect(h.r().pty.closes).toEqual([]);
  });
});

// A session's id is a string and a panel pane is named by two numbers, which overlap with one another (a tab's key and a pane's id are counted
// apart), so a terminal is named by its typed target everywhere and never by a bare id (item 163k, "Panel pane id versus session id").
describe("a session's terminal and a panel pane", () => {
  it("are never taken for one another, even when their numbers read alike: the one shown goes back before the other is shown", async () => {
    const h = rig(["1"], { panes: [[1, 1]] });
    await h.r("1").port.output("session\r\n");
    await h.p(1, 1).port.output("pane\r\n");
    expect(await h.mover.show(session("1"))).toEqual({ ok: true });
    await until(() => h.displays[0].getSnapshot().kind === "live", "the session's window");
    // not "already shown": the panel's pane 1 is another terminal, so the session goes back and a window is made for the pane
    expect(await h.mover.show(pane(1, 1))).toEqual({ ok: true });
    expect(h.mover.shown()).toEqual(pane(1, 1));
    expect(h.opened).toEqual([session("1"), pane(1, 1)]);
    expect(h.closed).toEqual([session("1")]);
    expect(h.r("1").owner.active).toBe("main");
    await until(() => h.displays[1].getSnapshot().kind === "live", "the pane's window");
    expect(rowsOf(h.displays[1].presentation.term)[0]).toBe("pane");
    // and the other way round
    expect(await h.mover.show(session("1"))).toEqual({ ok: true });
    expect(h.mover.shown()).toEqual(session("1"));
    expect(h.opened).toEqual([session("1"), pane(1, 1), session("1")]);
    expect(h.closed).toEqual([session("1"), pane(1, 1)]);
    expect(h.p(1, 1).owner.active).toBe("main");
    // neither program was started or closed by any of it
    expect(h.r("1").pty.closes).toEqual([]);
    expect(h.p(1, 1).pty.closes).toEqual([]);
  });

  it("are asked for their own owner, by the kind of terminal they are", async () => {
    const h = rig(["1"], { panes: [[1, 1], [3, 3], [1, 3]] });
    for (const t of [session("1"), pane(1, 1), pane(3, 3), pane(1, 3)]) {
      expect(await h.mover.show(t)).toEqual({ ok: true });
    }
    expect(h.asked).toEqual([session("1"), pane(1, 1), pane(3, 3), pane(1, 3)]);
    expect(h.opened).toEqual(h.asked);
    // tab 3's pane 3 and tab 1's pane 3 are two terminals: the second is not "already shown" because its pane id is the same
    expect(h.closed).toEqual([session("1"), pane(1, 1), pane(3, 3)]);
    expect(h.mover.shown()).toEqual(pane(1, 3));
  });

  it("are shown once however often one is asked, and two windows are never made for the one terminal", async () => {
    const h = rig([], { panes: [[2, 5]] });
    expect(await h.mover.show(pane(2, 5))).toEqual({ ok: true });
    expect(await h.mover.show(pane(2, 5))).toEqual({ ok: true });
    expect(h.opened).toEqual([pane(2, 5)]);
    // a pane the panel does not hold (the same two numbers the other way round) has no owner, so it is refused with no window opened for it
    expect(await h.mover.show(pane(5, 2))).toMatchObject({ ok: false, reason: "closed" });
    expect(h.opened).toEqual([pane(2, 5)]);
  });
});

describe("a terminal that cannot move", () => {
  const screens: [string, string][] = [
    ["mouse tracking", "\x1b[?1000h\x1b[?1006h"],
    ["origin mode", "\x1b[?6h"],
    ["scroll region", "\x1b[2;8r"],
    ["synchronized output", "\x1b[?2026h"],
    ["charset", "\x1b(0"],
    ["mid sequence", "hello\x1b[3"],
    ["pending wrap", "x".repeat(60)],
    ["truncated wrapped scrollback", "x".repeat(60 * 220) + "\r\n"],
  ];
  it.each(screens)("makes no window for %s, says why in words, and leaves the terminal exactly as it was", async (reason, text) => {
    const h = rig();
    await h.r().port.output(text);
    const before = rowsOf(h.r().canonical);
    const result = await h.mover.show(session("a"));
    expect(result).toMatchObject({ ok: false, reason });
    if (result.ok) return;
    expect(result.words).toBe(explainRefusal(reason));
    expect(result.words).toContain("stays here and keeps running");
    expect(h.opened).toEqual([]);
    expect(h.mover.placement()).toBe("main");
    expect(h.placements).toEqual(["opening", "main"]);
    expect(rowsOf(h.r().canonical)).toEqual(before);
    // the keys are the main window's, the program was not touched, and the page may fit the terminal
    expect(h.r().owner.active).toBe("main");
    expect(h.r().owner.mayFit()).toBe(true);
    h.r().canonical.input("m", true);
    expect(h.r().pty.typed).toEqual(["m"]);
    expect(h.r().pty.closes).toEqual([]);
    expect(h.r().pty.resizes).toEqual([]);
  });

  it("makes no window for a picture in its scrollback, and says so in words about pictures", async () => {
    vi.stubGlobal("window", Object.assign(Object.create(globalThis), { addEventListener: () => undefined, removeEventListener: () => undefined }));
    const h = rig();
    const made: ImageAddon[] = [];
    class Probe extends ImageAddon {
      constructor(o?: ConstructorParameters<typeof ImageAddon>[0]) {
        super(o);
        made.push(this);
      }
    }
    attachImages(h.r().canonical, Probe, false, () => h.r().owner.pictureAdded());
    await h.r().port.output("text");
    (made.at(-1) as unknown as { _storage: { addImage(i: { width: number; height: number }, o: object): number } })._storage.addImage({ width: 14, height: 28 }, { scrolling: true, layer: "top", zIndex: 0, cursorPos: "vt340" });
    const result = await h.mover.show(session("a"));
    expect(result).toEqual({ ok: false, reason: "images", words: explainRefusal("images") });
    expect(explainRefusal("images")).toMatch(/picture/);
    expect(h.opened).toEqual([]);
    expect(h.r().pty.closes).toEqual([]);
  });

  it("is told it could not be shown, and keeps no binding, when the window ends while it is being bound", async () => {
    const r = ownerRig();
    cleanups.push(r.dispose);
    const closed: string[] = [];
    let bindings = 0;
    const mover = createTerminalMover({
      owner: () => r.owner,
      open: async (t) => ({ label: "secondary", role: "secondary", target: t, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 }) satisfies Registration,
      close: async () => undefined,
      bind: async (_role, owner, options) => {
        bindings++;
        // the window closed at once: the display is over before the binding is handed back, and the terminal is the page's again
        owner.close();
        options.onEnd?.("lost");
        return { resync: async () => undefined, stop: async () => void closed.push("stop"), ended: Promise.resolve("lost" as const) };
      },
    });
    const first = await mover.show(session("a"));
    expect(first).toMatchObject({ ok: false, reason: "window" });
    expect(mover.placement()).toBe("main");
    expect(mover.shown()).toBeNull();
    // nothing is held: taking it back asks nothing of a binding that is gone, and a second ask is a new move
    await mover.back();
    expect(closed).toEqual([]);
    expect(await mover.show(session("a"))).toMatchObject({ ok: false, reason: "window" });
    expect(bindings).toBe(2);
    expect(r.pty.closes).toEqual([]);
  });

  it("is refused in the same words however often it is asked, and moves once the state has passed", async () => {
    const h = rig();
    await h.r().port.output("\x1b[?1000h");
    const first = await h.mover.show(session("a"));
    const second = await h.mover.show(session("a"));
    expect(second).toEqual(first);
    await h.r().port.output("\x1b[?1000l");
    expect(await h.mover.show(session("a"))).toEqual({ ok: true });
  });

  it("is refused when the terminal is not there, and is left alone when the window could not be made or bound", async () => {
    const none = rig(["a"]);
    expect(await none.mover.show(session("missing"))).toMatchObject({ ok: false, reason: "closed" });
    for (const options of [{ windowFails: true }, { bindFails: true }]) {
      const h = rig(["a"], options);
      await h.r().port.output("hello");
      const result = await h.mover.show(session("a"));
      expect(result).toMatchObject({ ok: false, reason: "window" });
      expect(h.mover.placement()).toBe("main");
      expect(h.r().owner.active).toBe("main");
      expect(h.r().owner.mayFit()).toBe(true);
      h.r().canonical.input("m", true);
      expect(h.r().pty.typed).toEqual(["m"]);
      expect(h.r().pty.closes).toEqual([]);
    }
  });
});

describe("the words", () => {
  it("explain every reason the owner can give, in every language, with nothing left of the template", () => {
    for (const reason of CAPTURE_REASONS) {
      for (const l of LANGS) {
        const words = explainRefusal(reason, l);
        expect(words.length, `${l} ${reason}`).toBeGreaterThan(20);
        expect(words, `${l} ${reason}`).not.toMatch(/[{}]/);
        if (l !== "en") expect(words, `${l} ${reason}`).not.toBe(explainRefusal(reason, "en"));
      }
    }
    for (const l of LANGS) for (const key of ["second.whyImages", "second.whySelection", "second.whyBusy", "second.whyMode", "second.whyBig", "second.whyFailed"] as const) expect(DICT[l][key]).toBeTruthy();
    // every word of a terminal's own window is in all four, and only the one that takes a reason has a slot
    const own = (l: (typeof LANGS)[number]) => Object.keys(DICT[l]).filter((k) => /^second\.(term|why)/.test(k)).sort();
    expect(own("en").length).toBeGreaterThanOrEqual(20);
    for (const l of LANGS) {
      expect(own(l), l).toEqual(own("en"));
      for (const key of own(l) as (keyof (typeof DICT)["en"])[]) {
        if (key === "second.termWontMove") expect(DICT[l][key], l).toContain("{why}");
        else expect(DICT[l][key], `${l} ${key}`).not.toMatch(/[{}]/);
      }
    }
    expect(whyWords("a reason from a newer owner")).toBe(whyWords("serialization failed"));
  });

  it("keep up with the owner: every reason its capture or its parking check gives is in the list the words are held to", () => {
    const owner = readFileSync(new URL("../sessions/termOwner.ts", import.meta.url), "utf8");
    const park = readFileSync(new URL("../sessions/term/park.ts", import.meta.url), "utf8");
    const named = [...owner.matchAll(/(?:fail|reason: )\(?"([^"]+)"/g)].map((m) => m[1]);
    const failed = [...owner.matchAll(/fail\("([^"]+)"\)/g)].map((m) => m[1]);
    const parked = [...(park.split("export function cannotPark")[1].split("\n}\n")[0] ?? "").matchAll(/return "([^"]+)"/g)].map((m) => m[1]);
    expect(failed.length).toBeGreaterThan(5);
    expect(parked.length).toBeGreaterThan(4);
    for (const reason of [...failed, ...parked, ...named.filter((n) => n === "superseded" || n === "closed")]) expect(CAPTURE_REASONS as readonly string[], reason).toContain(reason);
    // and no reason in the list is a word nothing says
    for (const reason of CAPTURE_REASONS) expect([...failed, ...parked, "superseded", "closed"], reason).toContain(reason);
  });
});
