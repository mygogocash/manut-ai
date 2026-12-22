// How a snapshot reaches the page (item 163p, the lead's review of 163o): on a channel main's page makes and gives the shell
// (`snapshot_listen`), and not as an app event (`app-snapshot`). An app event reaches every window whose page listens for its name, and
// the second window may listen; a snapshot holds the words of whatever window was in front. The shell stands in here as a channel that
// can be sent on, and the event module as one that fails the test if the page listens for anything.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  channels: [] as { onmessage: (m: unknown) => void }[],
  invoked: [] as [string, Record<string, unknown> | undefined][],
  listened: [] as string[],
  /** what the shell answers a command with, or a rejection */
  answer: (_command: string, _args?: Record<string, unknown>): Promise<unknown> => Promise.resolve(null),
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: (m: unknown) => void = () => {};
    constructor() {
      tauri.channels.push(this);
    }
  },
  invoke: async (command: string, args?: Record<string, unknown>) => {
    tauri.invoked.push([command, args]);
    return tauri.answer(command, args);
  },
}));
// the page's store is not made here: it asks the shell about other things as it starts, and nothing below opens a chat
vi.mock("../state/store", async (original) => ({ ...(await original<typeof import("../state/store")>()), getStore: () => ({}) as never }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string) => {
    tauri.listened.push(name);
    return () => {};
  },
}));

beforeEach(() => {
  vi.resetModules();
  // the number of deliberate sign-outs is kept in the page's session storage (app/draftScope.ts), which this runtime has too: none yet
  globalThis.sessionStorage?.clear();
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  tauri.channels.length = 0;
  tauri.invoked.length = 0;
  tauri.listened.length = 0;
  tauri.answer = () => Promise.resolve(null);
});
afterEach(() => vi.unstubAllGlobals());

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
/** The shell's number of deliberate sign-outs as snap.rs keeps it: a sign-out is given a number of its own, past the shell's and at least
 *  the page's (`Snap::signed_out`), while a listen and a word said again keep the higher of the two (`Snap::listen`, `Snap::set_cleared`).
 *  Each answer is the number the shell keeps once it acted, and waits for `release` while answers are held. */
function fakeShell() {
  let n = 0;
  let held: (() => void)[] | null = null;
  return {
    number: () => n,
    hold: () => {
      held = [];
    },
    release: () => {
      const waiting = held ?? [];
      held = null;
      for (const go of waiting) go();
    },
    answer: (command: string, args?: Record<string, unknown>): Promise<unknown> => {
      if (command !== "snapshot_listen" && command !== "snapshot_cleared") return Promise.resolve(null);
      const page = typeof args?.cleared === "number" ? args.cleared : 0;
      n = command === "snapshot_cleared" && args?.again !== true ? Math.max(n + 1, page) : Math.max(n, page);
      const answer = n;
      const waiting = held;
      return waiting === null ? Promise.resolve(answer) : new Promise((resolve) => waiting.push(() => resolve(answer)));
    },
  };
}
/** Main's page storage, which refuses every write while `refuse` says so. */
function storage(refuse: () => boolean) {
  const kept = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refuse()) throw new Error("QuotaExceededError");
      kept.set(k, v);
    },
    removeItem: (k: string) => void kept.delete(k),
  });
  return kept;
}
/** What the page asked of the shell about its snapshots. */
const asked = () => tauri.invoked.filter(([command]) => command === "snapshot_listen");
/** Each number of deliberate sign-outs the page told the shell it holds since it listened (item 377). */
const told = () => tauri.invoked.filter(([command]) => command === "snapshot_cleared").map(([, args]) => args);
/** The notice the page shows now, read the way the page reads it. */
async function noticeKind() {
  const { useSnapshotNotice } = await import("./snapshot");
  const Probe = () => createElement("i", null, useSnapshotNotice()?.kind ?? "none");
  return renderToStaticMarkup(createElement(Probe)).replace(/<\/?i>/g, "");
}

describe("the page's side of the snapshot's key", () => {
  it("listens on a channel it makes and hands the shell, and installs no listener for an app event", async () => {
    const { startSnapshots } = await import("./snapshot");
    startSnapshots();
    await settle();
    expect(tauri.channels).toHaveLength(1);
    expect(asked()).toHaveLength(1);
    // the shell's command takes the channel as `on_taken`, which Tauri names `onTaken` on this side, and the number of deliberate sign-outs
    // the page holds (item 377), none yet
    expect(Object.keys(asked()[0][1] ?? {})).toEqual(["onTaken", "cleared"]);
    expect(asked()[0][1]?.onTaken).toBe(tauri.channels[0]);
    expect(asked()[0][1]?.cleared).toBe(0);
    expect(tauri.listened).toEqual([]);
    // once per page load
    startSnapshots();
    await settle();
    expect(asked()).toHaveLength(1);
  });

  it("opens what the shell sends on the channel, and reads a message it cannot read as nothing", async () => {
    const { startSnapshots } = await import("./snapshot");
    startSnapshots();
    await settle();
    expect(await noticeKind()).toBe("none");
    tauri.channels[0].onmessage({ nothing: "a snapshot is not this" });
    tauri.channels[0].onmessage(null);
    await settle();
    expect(await noticeKind()).toBe("none");
    // the shell hands each press over with the number of deliberate sign-outs it was taken under (item 377), so one without it is refused
    tauri.channels[0].onmessage({ kind: "needs", what: "accessibility" });
    await settle();
    expect(await noticeKind()).toBe("none");
    // what the shell says when Accessibility is not on: the notice with the button that opens its pane
    tauri.channels[0].onmessage({ cleared: 0, kind: "needs", what: "accessibility" });
    await settle();
    expect(await noticeKind()).toBe("needs");
  });

  // item 377: what a press read is the person's who pressed the key, and the shell may hand it over before it hears of a sign-out
  it("tells the shell of a deliberate sign-out, opens nothing a press took before it, and tells the shell again when one comes", async () => {
    // the shell answers as snap.rs does, a sign-out with a number at least the one it was told, which confirms it
    const shell = fakeShell();
    tauri.answer = shell.answer;
    const { startSnapshots } = await import("./snapshot");
    const { clearHalfDone } = await import("../app/signOutClear");
    startSnapshots();
    await settle();
    clearHalfDone({ dispatch: () => {} });
    await settle();
    expect(told()).toEqual([{ cleared: 1 }]);
    // handed over under the number before, as the shell had not heard yet: no notice, nothing opened, and the shell is told the page's again,
    // as a word said again and not as another sign-out
    tauri.channels[0].onmessage({ cleared: 0, kind: "needs", what: "accessibility" });
    await settle();
    expect(await noticeKind()).toBe("none");
    expect(told()).toEqual([{ cleared: 1 }, { cleared: 1, again: true }]);
    // a press under the page's number opens as before, and tells the shell nothing
    tauri.channels[0].onmessage({ cleared: 1, kind: "needs", what: "accessibility" });
    await settle();
    expect(await noticeKind()).toBe("needs");
    expect(told()).toHaveLength(2);
    // a page that listens again says the number it holds, and the shell keeps a press for it only under that
    expect(asked().map(([, args]) => args?.cleared)).toEqual([0]);
  });

  it("tells the shell the number it holds when it listens after a deliberate sign-out", async () => {
    const { clearHalfDone } = await import("../app/signOutClear");
    clearHalfDone({ dispatch: () => {} });
    const { startSnapshots } = await import("./snapshot");
    startSnapshots();
    await settle();
    expect(asked().map(([, args]) => args?.cleared)).toEqual([1]);
  });

  it("tells the shell to forget the messages a lane's own window held for main", async () => {
    const { clearHalfDone } = await import("../app/signOutClear");
    clearHalfDone({ dispatch: () => {} });
    await settle();
    expect(tauri.invoked.filter(([command]) => command === "core_lane_cleared")).toEqual([["core_lane_cleared", undefined]]);
  });

  // CodeRabbit on #1180: the page's storage refuses the sign-out's number, main's page loads again with the number before it, and a press
  // read before the sign-out arrives under that number. The shell keeps the higher number (snap.rs `Snap::listen`) and answers the listen
  // with it; the page takes it up for its presses, so the press is opened nowhere, even were the shell to hand it over, and a press after it
  // opens. The page's own count of sign-outs, which keys its boxes, stays where its storage left it (CodeRabbit on #1180, its fourth round).
  it("a page loaded again after a sign-out its storage refused takes up the shell's number for its presses alone, and opens nothing read before the sign-out", async () => {
    let refuse = false;
    const kept = storage(() => refuse);
    const shell = fakeShell();
    tauri.answer = shell.answer;
    const first = await import("./snapshot");
    first.startSnapshots();
    await settle();
    refuse = true;
    const { clearHalfDone } = await import("../app/signOutClear");
    clearHalfDone({ dispatch: () => {} });
    await settle();
    expect(shell.number()).toBe(1);
    expect(kept.has("manut.signOutClears")).toBe(false);
    // main's page loads again: its storage still says no sign-out
    vi.resetModules();
    refuse = false;
    const { startSnapshots } = await import("./snapshot");
    const { draftGen } = await import("../app/draftScope");
    expect(draftGen()).toBe(0);
    startSnapshots();
    await settle();
    expect(asked().at(-1)?.[1]?.cleared).toBe(0);
    expect(draftGen()).toBe(0);
    expect(kept.has("manut.signOutClears")).toBe(false);
    tauri.channels.at(-1)!.onmessage({ cleared: 0, kind: "needs", what: "accessibility" });
    await settle();
    expect(await noticeKind()).toBe("none");
    tauri.channels.at(-1)!.onmessage({ cleared: 1, kind: "needs", what: "accessibility" });
    await settle();
    expect(await noticeKind()).toBe("needs");
  });

  // CodeRabbit on #1180, its third round: main's page, loaded again after a sign-out its storage refused, is signed out again before the
  // shell's answer to its listen comes. Its own raise is then the number the shell gave the first sign-out, under which the shell read a press
  // of the person signing out now. The shell gives the second sign-out a number of its own (snap.rs `Snap::signed_out`), the page takes it
  // up, and until it has, it opens no press.
  it("a second sign-out before the shell answers a page loaded again opens nothing read under the number the first one was given", async () => {
    storage(() => true);
    const shell = fakeShell();
    tauri.answer = shell.answer;
    const first = await import("./snapshot");
    first.startSnapshots();
    await settle();
    const firstClear = await import("../app/signOutClear");
    firstClear.clearHalfDone({ dispatch: () => {} });
    await settle();
    expect(shell.number()).toBe(1);
    // main's page loads again, its storage holding no sign-out, and listens; the shell's answers wait
    vi.resetModules();
    const { startSnapshots } = await import("./snapshot");
    const { draftGen } = await import("../app/draftScope");
    const { clearHalfDone } = await import("../app/signOutClear");
    expect(draftGen()).toBe(0);
    shell.hold();
    startSnapshots();
    await settle();
    // the next person presses the key, which the shell reads under its number, and signs out before the shell's answers come
    const read = { cleared: shell.number(), kind: "needs", what: "accessibility" };
    clearHalfDone({ dispatch: () => {} });
    await settle();
    expect(draftGen()).toBe(1);
    expect(told().at(-1)).toEqual({ cleared: 1 });
    expect(shell.number()).toBe(2);
    tauri.channels.at(-1)!.onmessage(read);
    await settle();
    expect(await noticeKind()).toBe("none");
    // the answers come: the page takes up the sign-out's own number for its presses, and the press read before it is still opened nowhere;
    // its own count stays its raise
    shell.release();
    await settle();
    expect(draftGen()).toBe(1);
    tauri.channels.at(-1)!.onmessage(read);
    await settle();
    expect(await noticeKind()).toBe("none");
    expect(told().at(-1)).toEqual({ cleared: 2, again: true });
    expect(shell.number()).toBe(2);
    // a press after the sign-out is the page's
    tauri.channels.at(-1)!.onmessage({ cleared: 2, kind: "needs", what: "accessibility" });
    await settle();
    expect(await noticeKind()).toBe("needs");
  });

  // CodeRabbit on #1180, its eighth round: two sign-outs before the module that speaks to the shell has loaded tell the shell a number each,
  // and the shell, which gives each sign-out a number of its own, ends level with the page rather than one ahead of it
  it("tells the shell one number for each of two sign-outs said before either word left, and the shell ends level with the page", async () => {
    const kept = storage(() => false);
    const shell = fakeShell();
    tauri.answer = shell.answer;
    const snap = await import("./snapshot");
    snap.snapshotCleared();
    snap.snapshotCleared();
    await snap.snapshotAnsweredForTests();
    expect(told()).toEqual([{ cleared: 1 }, { cleared: 2 }]);
    expect(shell.number()).toBe(2);
    expect(kept.get("manut.snapshotFence")).toBe("2");
  });

  // CodeRabbit on #1180, its eighth round: the shell is one ahead of the page's count of sign-outs, and the page took its number up. A page
  // loaded again that started from the count would move, at a sign-out whose word to the shell fails, to the shell's number, under which a
  // press read before the sign-out was taken.
  it("a page loaded again starts from the shell's number it took up, so a sign-out whose word fails still opens nothing read before it", async () => {
    const kept = storage(() => false);
    tauri.answer = (command) => Promise.resolve(command === "snapshot_listen" ? 1 : null);
    const first = await import("./snapshot");
    first.startSnapshots();
    await first.snapshotAnsweredForTests();
    expect(kept.get("manut.snapshotFence")).toBe("1");
    // main's page loads again, and the shell's answers to it are lost
    vi.resetModules();
    tauri.answer = (command) => (command === "snapshot_listen" || command === "snapshot_cleared" ? Promise.reject(new Error("lost")) : Promise.resolve(null));
    const snap = await import("./snapshot");
    const { draftGen } = await import("../app/draftScope");
    const { clearHalfDone } = await import("../app/signOutClear");
    expect(draftGen()).toBe(0);
    snap.startSnapshots();
    await snap.snapshotAnsweredForTests();
    // a press the shell read under its number, and then a sign-out whose word to the shell fails
    const read = { cleared: 1, kind: "needs", what: "accessibility" };
    clearHalfDone({ dispatch: () => {} });
    await snap.snapshotAnsweredForTests();
    expect(told()).toEqual([{ cleared: 2 }]);
    expect(await snap.openHanded(read, true)).toEqual({ to: "none" });
    expect(draftGen()).toBe(1);
  });

  // CodeRabbit on #1180, its ninth round: main's page storage refused both numbers at a sign-out, so the page loaded again starts below the
  // shell. The shell reads a press under its number, and then a sign-out's word to the shell fails: the page's own raise reaches the shell's
  // number, under which that press was read. No press opens until a later sign-out the shell confirms moves the shell past it.
  it("opens no press after a sign-out the shell did not confirm, a listen's answer included, until a later sign-out it confirms", async () => {
    storage(() => true);
    const shell = fakeShell();
    tauri.answer = shell.answer;
    const first = await import("./snapshot");
    const firstClear = await import("../app/signOutClear");
    first.startSnapshots();
    await first.snapshotAnsweredForTests();
    firstClear.clearHalfDone({ dispatch: () => {} });
    await first.snapshotAnsweredForTests();
    expect(shell.number()).toBe(1);
    // main's page loads again with neither number kept
    vi.resetModules();
    const snap = await import("./snapshot");
    const { draftGen } = await import("../app/draftScope");
    const { clearHalfDone } = await import("../app/signOutClear");
    expect(draftGen()).toBe(0);
    // a press the shell read under its number, and then a sign-out whose word to the shell is lost
    const read = { cleared: 1, kind: "needs", what: "accessibility" };
    tauri.answer = (command, args) => (command === "snapshot_cleared" && args?.again !== true ? Promise.reject(new Error("lost")) : shell.answer(command, args));
    clearHalfDone({ dispatch: () => {} });
    await snap.snapshotAnsweredForTests();
    expect(await snap.openHanded(read, true)).toEqual({ to: "none" });
    expect(told().filter((said) => said?.again === true)).toEqual([]);
    // the page listens, and the shell's answer brings the two level without moving the shell: still nothing opens
    snap.startSnapshots();
    await snap.snapshotAnsweredForTests();
    expect(asked().at(-1)?.[1]?.cleared).toBe(1);
    expect(await snap.openHanded(read, true)).toEqual({ to: "none" });
    // a later sign-out the shell confirms moves it past that press, which still opens nowhere, and a press after it opens
    tauri.answer = shell.answer;
    clearHalfDone({ dispatch: () => {} });
    await snap.snapshotAnsweredForTests();
    expect(shell.number()).toBe(2);
    expect(await snap.openHanded(read, true)).toEqual({ to: "none" });
    expect(await snap.openHanded({ cleared: 2, kind: "needs", what: "accessibility" }, true)).toEqual({ to: "notice" });
    expect(await noticeKind()).toBe("needs");
  });

  it("keeps refusing presses when an earlier sign-out's word is confirmed after a later one's was lost", async () => {
    storage(() => false);
    let answerFirst: () => void = () => {};
    let secondAsked: () => void = () => {};
    const second = new Promise<void>((resolve) => (secondAsked = resolve));
    let words = 0;
    tauri.answer = (command, args) => {
      if (command !== "snapshot_cleared" || args?.again === true) return Promise.resolve(null);
      words += 1;
      if (words === 1) return new Promise((resolve) => (answerFirst = () => resolve(1)));
      secondAsked();
      return Promise.reject(new Error("lost"));
    };
    const snap = await import("./snapshot");
    snap.snapshotCleared();
    snap.snapshotCleared();
    await second;
    answerFirst();
    await snap.snapshotAnsweredForTests();
    expect(told()).toEqual([{ cleared: 1 }, { cleared: 2 }]);
    expect(await snap.openHanded({ cleared: 2, kind: "needs", what: "accessibility" }, true)).toEqual({ to: "none" });
  });

  /** Resolves once the page has asked the shell `n` things about its snapshots in all, counted by `answer`'s wrapper (`count`). */
  function counted() {
    let seen = 0;
    let waiting: { n: number; go: () => void }[] = [];
    return {
      count: () => {
        seen += 1;
        const due = waiting.filter((w) => seen >= w.n);
        waiting = waiting.filter((w) => seen < w.n);
        for (const w of due) w.go();
      },
      asked: (n: number) => new Promise<void>((go) => (seen >= n ? go() : waiting.push({ n, go }))),
    };
  }
  /** The turns a chain of answered promises takes to settle, with no timer: the shell's answer, the module's own steps after it. */
  const turns = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };

  // CodeRabbit on #1180, its tenth round: an earlier sign-out's word that never settles holds up no press once a later one is confirmed
  it("opens a press under a later sign-out's confirmed number while an earlier sign-out's word never settles", async () => {
    storage(() => false);
    const shell = fakeShell();
    const c = counted();
    let words = 0;
    tauri.answer = (command, args) => {
      c.count();
      if (command === "snapshot_cleared" && args?.again !== true && ++words === 1) return new Promise(() => {});
      return shell.answer(command, args);
    };
    const snap = await import("./snapshot");
    snap.snapshotCleared();
    snap.snapshotCleared();
    // not `snapshotAnsweredForTests`, which waits on the first word too: the second is asked, and its answer's steps are run
    await c.asked(2);
    await turns();
    expect(shell.number()).toBe(2);
    expect(await snap.openHanded({ cleared: 2, kind: "needs", what: "accessibility" }, true)).toEqual({ to: "notice" });
  });

  // CodeRabbit on #1180, its tenth round, a finding on the architecture: with the page's storage working, the shell hears the page's listen
  // and then its sign-out, whose answer is held, and a press is read under the shell's number. A second sign-out raises the page to that
  // number, and its word never reaches the shell. The page loaded again carries the unconfirmed sign-out over and tells the shell of it
  // before it listens.
  it("carries a sign-out the shell did not confirm over a reload, and tells the shell of it before the page listens", async () => {
    const kept = storage(() => false);
    const shell = fakeShell();
    const c = counted();
    let clears = 0;
    tauri.answer = (command, args) => {
      c.count();
      if (command === "snapshot_cleared" && args?.again !== true && ++clears === 2) return Promise.reject(new Error("lost"));
      return shell.answer(command, args);
    };
    const first = await import("./snapshot");
    shell.hold();
    first.startSnapshots();
    first.snapshotCleared();
    await c.asked(2);
    expect(shell.number()).toBe(2);
    const read = { cleared: 2, kind: "needs", what: "accessibility" };
    first.snapshotCleared();
    await c.asked(3);
    expect(kept.get("manut.snapshotFence")).toBe("2");
    expect(kept.get("manut.snapshotUnconfirmed")).toBe("1");
    // main's page loads again, and the sign-out it carries over is lost on its way to the shell too
    vi.resetModules();
    shell.release();
    tauri.answer = (command, args) => (command === "snapshot_cleared" && args?.again !== true ? Promise.reject(new Error("lost")) : shell.answer(command, args));
    const second = await import("./snapshot");
    expect(await second.openHanded(read, true)).toEqual({ to: "none" });
    second.startSnapshots();
    await second.snapshotAnsweredForTests();
    expect(await second.openHanded(read, true)).toEqual({ to: "none" });
    expect(kept.get("manut.snapshotUnconfirmed")).toBe("1");
    // and again, the shell answering: it is told of the sign-out before the page listens, and moves past the press
    vi.resetModules();
    tauri.answer = shell.answer;
    tauri.invoked.length = 0;
    const third = await import("./snapshot");
    third.startSnapshots();
    await third.snapshotAnsweredForTests();
    expect(tauri.invoked.map(([command, args]) => [command, args?.cleared])).toEqual([
      ["snapshot_cleared", 2],
      ["snapshot_listen", 3],
    ]);
    expect(shell.number()).toBe(3);
    expect(kept.has("manut.snapshotUnconfirmed")).toBe(false);
    expect(await third.openHanded(read, true)).toEqual({ to: "none" });
    expect(await third.openHanded({ cleared: 3, kind: "needs", what: "accessibility" }, true)).toEqual({ to: "notice" });
  });

  // CodeRabbit on #1180, its tenth round: the page's storage refused an earlier sign-out's numbers, and works at the next one, whose word is
  // lost. The page loaded again starts on the shell's number, under which a press was read before that sign-out.
  it("carries an unconfirmed sign-out over a reload when an earlier sign-out's numbers were not kept", async () => {
    let refuse = true;
    const kept = storage(() => refuse);
    const shell = fakeShell();
    tauri.answer = shell.answer;
    const first = await import("./snapshot");
    first.snapshotCleared();
    await first.snapshotAnsweredForTests();
    expect(shell.number()).toBe(1);
    // main's page loads again with nothing kept; a press is read under the shell's number, and the next sign-out's word is lost
    vi.resetModules();
    refuse = false;
    const read = { cleared: 1, kind: "needs", what: "accessibility" };
    tauri.answer = (command, args) => (command === "snapshot_cleared" && args?.again !== true ? Promise.reject(new Error("lost")) : shell.answer(command, args));
    const second = await import("./snapshot");
    second.snapshotCleared();
    await second.snapshotAnsweredForTests();
    expect(kept.get("manut.snapshotFence")).toBe("1");
    expect(kept.get("manut.snapshotUnconfirmed")).toBe("1");
    // loaded again: the press still opens nowhere, until the shell confirms the carried sign-out as the page starts
    vi.resetModules();
    tauri.answer = shell.answer;
    const third = await import("./snapshot");
    expect(await third.openHanded(read, true)).toEqual({ to: "none" });
    third.startSnapshots();
    await third.snapshotAnsweredForTests();
    expect(shell.number()).toBe(2);
    expect(await third.openHanded(read, true)).toEqual({ to: "none" });
    expect(await third.openHanded({ cleared: 2, kind: "needs", what: "accessibility" }, true)).toEqual({ to: "notice" });
  });

  // The unconfirmed mark is the desktop app's alone: a page in a browser never writes it and has no shell to confirm it by, so it does not
  // read it either, and a mark found in its storage refuses no press.
  it("leaves a page in a browser opening presses when its storage holds the desktop app's unconfirmed mark", async () => {
    vi.stubGlobal("window", {});
    const kept = storage(() => false);
    kept.set("manut.snapshotUnconfirmed", "1");
    const snap = await import("./snapshot");
    expect(await snap.openHanded({ kind: "needs", what: "accessibility" }, false)).toEqual({ to: "notice" });
    expect(await noticeKind()).toBe("needs");
    expect(tauri.invoked).toEqual([]);
  });

  // CodeRabbit on #1180, its eleventh round: a page loaded again tells the shell of the sign-out it carries before it listens, and that
  // word has no answer. A later sign-out the shell confirms moves the shell past every press read before the carried one too, so the page
  // listens then, and what the shell hands over on the channel after it opens as usual.
  it("listens once a later sign-out is confirmed while the carried sign-out's word has no answer, and opens what the channel brings after it", async () => {
    const kept = storage(() => false);
    kept.set("manut.snapshotFence", "2");
    kept.set("manut.snapshotUnconfirmed", "1");
    const shell = fakeShell();
    await shell.answer("snapshot_listen", { cleared: 2 });
    const c = counted();
    let clears = 0;
    tauri.answer = (command, args) => {
      if (command !== "snapshot_cleared" || args?.again === true) return shell.answer(command, args);
      clears += 1;
      c.count();
      // the carried sign-out's word never reaches the shell, and is never answered
      return clears === 1 ? new Promise(() => {}) : shell.answer(command, args);
    };
    const snap = await import("./snapshot");
    const { clearHalfDone } = await import("../app/signOutClear");
    snap.startSnapshots();
    await c.asked(1);
    await turns();
    // the word goes first, and the page does not listen while it has no answer
    expect(told()).toEqual([{ cleared: 2 }]);
    expect(asked()).toEqual([]);
    expect(tauri.channels).toHaveLength(0);
    // not `snapshotAnsweredForTests`, which would wait on the page's start: the later sign-out's word is asked, and then the page's steps
    // run a turn at a time, a bounded number of them, until it listens
    clearHalfDone({ dispatch: () => {} });
    await c.asked(2);
    for (let i = 0; i < 50 && asked().length === 0; i++) await Promise.resolve();
    expect(shell.number()).toBe(3);
    expect(told()).toEqual([{ cleared: 2 }, { cleared: 3 }]);
    expect(asked().map(([, args]) => args?.cleared)).toEqual([3]);
    expect(tauri.channels).toHaveLength(1);
    // a press read before that sign-out opens nowhere, and one after it opens
    tauri.channels[0].onmessage({ cleared: 2, kind: "needs", what: "accessibility" });
    expect(await noticeKind()).toBe("none");
    tauri.channels[0].onmessage({ cleared: 3, kind: "needs", what: "accessibility" });
    expect(await noticeKind()).toBe("needs");
  });

  // CodeRabbit on #1180, its fourth round: on a page loaded again after a sign-out its storage refused, the shell answers the next sign-out
  // with a number above the page's own count. A message the next person sends while an answer runs waits under the page's count, and the
  // shell's number, coming after it, is the snapshots' alone: the message still goes when the turn ends.
  it("a message held after a sign-out, before the shell's higher number for it comes, goes when its turn ends", async () => {
    storage(() => true);
    const shell = fakeShell();
    tauri.answer = shell.answer;
    const first = await import("./snapshot");
    const firstClear = await import("../app/signOutClear");
    first.startSnapshots();
    await first.snapshotAnsweredForTests();
    firstClear.clearHalfDone({ dispatch: () => {} });
    await first.snapshotAnsweredForTests();
    expect(shell.number()).toBe(1);
    // main's page loads again, its storage holding no sign-out, and the shell's answers wait
    vi.resetModules();
    const snap = await import("./snapshot");
    const { clearHalfDone } = await import("../app/signOutClear");
    const { draftGen } = await import("../app/draftScope");
    const { createSteerQueue, SIGNED_OUT } = await import("../sessions/steerQueue");
    const { initialState, reduce } = await import("../state/store");
    const { emptyChat } = await import("../state/helpers");
    type Action = Parameters<typeof reduce>[1];
    let state: ReturnType<typeof initialState> = { ...initialState(), chats: { "agent:s1": emptyChat() } };
    const store = { getState: () => state, dispatch: (a: Action) => void (state = reduce(state, a)) };
    const handed: string[] = [];
    const queue = createSteerQueue({
      store: () => store,
      keyOf: () => "agent:s1",
      isAgent: () => true,
      // the agent's send asks `still` right before the hand-over, as sessions.ts `input` does
      input: async (_id, i, still) => {
        const refused = i.kind === "send" ? still?.() : null;
        if (refused) throw new Error(refused);
        if (i.kind === "send") handed.push(i.text);
      },
      dispatchChat: () => {},
      note: () => {},
      steers: () => false,
      draftOf: () => "",
      later: (fn) => fn(),
      refused: (e) => e instanceof Error && e.message === SIGNED_OUT,
    });
    shell.hold();
    snap.startSnapshots();
    clearHalfDone(store);
    expect(draftGen()).toBe(1);
    // the next person's message waits for the running answer to end, before any answer of the shell's can come
    const words = "the next person's words";
    queue.hold("s1", "agent:s1", "l1", { kind: "send", text: words, id: "l1" }, () => store.dispatch({ type: "local.user", bot: "agent:s1", id: "l1", text: words, now: 1, held: true }));
    shell.release();
    await snap.snapshotAnsweredForTests();
    expect(shell.number()).toBe(2);
    queue.afterTurn("s1", false);
    expect(handed).toEqual([words]);
    expect(state.chats["agent:s1"]?.items.find((i) => i.kind === "user" && i.id === "l1")).toMatchObject({ text: words });
    expect(draftGen()).toBe(1);
  });

  it("takes up a number above its own that a press arrives under before the shell's answer to its listen, and opens that press nowhere", async () => {
    const { startSnapshots } = await import("./snapshot");
    const { draftGen } = await import("../app/draftScope");
    startSnapshots();
    await settle();
    tauri.channels[0].onmessage({ cleared: 2, kind: "needs", what: "accessibility" });
    await settle();
    expect(await noticeKind()).toBe("none");
    expect(draftGen()).toBe(0);
    expect(told()).toEqual([]);
    tauri.channels[0].onmessage({ cleared: 2, kind: "needs", what: "accessibility" });
    await settle();
    expect(await noticeKind()).toBe("needs");
  });

  it("tries again on the next call when the shell would not take the channel", async () => {
    tauri.answer = () => Promise.reject(new Error("not allowed"));
    const { startSnapshots } = await import("./snapshot");
    startSnapshots();
    await settle();
    tauri.answer = () => Promise.resolve(null);
    startSnapshots();
    await settle();
    expect(asked()).toHaveLength(2);
  });
});
