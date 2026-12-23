// What the app knows of Pause everyone, shared by the banner over every page and My team (pauseShared.ts), kept for each shop.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TeamState } from "../runtime/mission";
import type { Load } from "./load";
import { adoptShared, pageRead, pageReadDone, sharedPause, useSharedPause } from "./pauseShared";

const paused: TeamState = { paused: true, since: 1_000, members: ["nam"], routines: 0, running: [], holds: "team" };
/** Two shops of one owner, as `shops.current` names them. */
const A = "pilot:northlight";
const B = "pilot:ran-dok";
afterEach(() => sharedPause.clear());

/** A place that draws one shop's pause, as the banner does: a word for a pause it was given, and another for nothing. */
function Shown({ shop }: { shop: string | null }) {
  return createElement("i", null, useSharedPause(shop)?.paused ? "paused" : "none");
}

describe("overlapping member operations", () => {
  it("keeps the later-issued answer when the earlier one arrives last", () => {
    const one = { ...paused, paused: false, pausedMembers: { nam: 1 } } as TeamState;
    const both = { ...paused, paused: false, pausedMembers: { nam: 1, ton: 2 } } as TeamState;
    const first = sharedPause.issueMember(A);
    const second = sharedPause.issueMember(A);
    expect(sharedPause.settleMember(both, A, second)).toBe(true);
    expect(sharedPause.settleMember(one, A, first)).toBe(false);
    expect(sharedPause.get(A)).toBe(both);
  });

  it("drops a member answer that arrives after Resume everyone answered", () => {
    const resumed = { ...paused, paused: false, since: null, pausedMembers: {} } as TeamState;
    const member = sharedPause.issueMember(A);
    sharedPause.settle(resumed, A);
    expect(sharedPause.settleMember(paused, A, member)).toBe(false);
    expect(sharedPause.get(A)).toBe(resumed);
    // a member operation issued after that answer is kept as before
    expect(sharedPause.settleMember(paused, A, sharedPause.issueMember(A))).toBe(true);
  });

  // CodeRabbit on #546: the barrier was the member operations issued by the time a whole-team answer ARRIVED, not by the time its request
  // was SENT, so a member's Pause sent after Resume everyone but answered after it was dropped.
  it("keeps a member answer whose operation was sent after Resume everyone, though it answers after it", () => {
    const resumed = { ...paused, paused: false, since: null, pausedMembers: {} } as TeamState;
    const nam = { ...paused, paused: false, pausedMembers: { nam: 1 } } as TeamState;
    const resume = sharedPause.issue(A);
    const member = sharedPause.issue(A);
    expect(sharedPause.settle(resumed, A, resume)).toBe(true);
    expect(sharedPause.settleMember(nam, A, member)).toBe(true);
    expect(sharedPause.get(A)).toBe(nam);
  });

  it("drops a whole-team answer that arrives after the answer of a member operation sent later", () => {
    const resumed = { ...paused, paused: false, since: null, pausedMembers: {} } as TeamState;
    const nam = { ...paused, paused: false, pausedMembers: { nam: 1 } } as TeamState;
    const resume = sharedPause.issue(A);
    const member = sharedPause.issue(A);
    expect(sharedPause.settleMember(nam, A, member)).toBe(true);
    // the delayed Resume everyone would put Nam's hold back out of the team's state
    expect(sharedPause.settle(resumed, A, resume)).toBe(false);
    expect(sharedPause.get(A)).toBe(nam);
  });

  it("settles answers that arrive in order, and orders each shop on its own", () => {
    const a = sharedPause.issueMember(A);
    const b = sharedPause.issueMember(B);
    expect(sharedPause.settleMember(paused, A, a)).toBe(true);
    expect(sharedPause.settleMember(paused, B, b)).toBe(true);
    expect(sharedPause.settleMember(paused, A, sharedPause.issueMember(A))).toBe(true);
  });
});

describe("the shared pause state", () => {
  it("is null until somebody reads the team: no banner is drawn for a state nobody has read", () => {
    expect(sharedPause.get(A)).toBeNull();
  });

  it("holds what was read and tells every listener once per change", () => {
    const a = vi.fn();
    const b = vi.fn();
    const offA = sharedPause.subscribe(a);
    sharedPause.subscribe(b);
    sharedPause.set(paused, A);
    expect(sharedPause.get(A)).toBe(paused);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    // the same state set again is no change
    sharedPause.set(paused, A);
    expect(a).toHaveBeenCalledTimes(1);
    // a resume is a change, and a listener that left hears nothing more
    offA();
    sharedPause.set({ ...paused, paused: false, since: null }, A);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
  });

  it("can be put back to unknown, as when the switcher shows a shop the person only helps at", () => {
    sharedPause.set(paused, A);
    sharedPause.set(null, A);
    expect(sharedPause.get(A)).toBeNull();
  });

  it("forgets every shop's team at once, and says so once", () => {
    sharedPause.set(paused, A);
    sharedPause.set(paused, B);
    const heard = vi.fn();
    const off = sharedPause.subscribe(heard);
    sharedPause.clear();
    expect([sharedPause.get(A), sharedPause.get(B)]).toEqual([null, null]);
    expect(heard).toHaveBeenCalledTimes(1);
    sharedPause.clear();
    expect(heard).toHaveBeenCalledTimes(1);
    off();
  });
});

describe("a team is a shop's (CodeRabbit, 5 Dec 2026)", () => {
  const resumed: TeamState = { ...paused, paused: false, since: null };

  it("holds each shop's own state: the pause of one is not the other's", () => {
    sharedPause.set(paused, A);
    expect(sharedPause.get(B)).toBeNull();
    sharedPause.set(resumed, B);
    expect(sharedPause.get(A)).toBe(paused);
    expect(sharedPause.get(B)).toBe(resumed);
  });

  it("holds the runtime that shows no shops as a place of its own, not as every shop", () => {
    sharedPause.set(paused, null);
    expect(sharedPause.get(null)).toBe(paused);
    expect(sharedPause.get(A)).toBeNull();
    sharedPause.set(resumed, A);
    expect(sharedPause.get(null)).toBe(paused);
  });

  it("is drawn for the shop that is shown and for no other, so the banner of one shop never stands over another", () => {
    const shown = (shop: string | null) => renderToString(createElement(Shown, { shop }));
    sharedPause.set(paused, A);
    expect(shown(A)).toContain("paused");
    // the switcher moved to B, whose team has not been read yet: nothing is drawn, and so no Resume is offered for A's pause
    expect(shown(B)).toContain("none");
    sharedPause.set(resumed, B);
    expect(shown(B)).toContain("none");
    expect(shown(A)).toContain("paused");
  });

  it("is not outranked by an operation on another shop: a Resume at A leaves a read of B's team standing", () => {
    const readB = sharedPause.mark(B);
    const readA = sharedPause.mark(A);
    sharedPause.settle(resumed, A);
    expect(sharedPause.since(readB)).toBe(true);
    expect(sharedPause.since(readA)).toBe(false);
  });

  it("keeps a late answer for the shop that was left from taking the place of the one now shown", () => {
    // B was read, and then the answer of a read made for A, which the person had already left, arrives
    sharedPause.set(paused, B);
    sharedPause.set(resumed, A);
    expect(sharedPause.get(B)).toBe(paused);
    expect(sharedPause.get(A)).toBe(resumed);
  });
});

describe("an operation outranks the reads that were on their way when it answered (CodeRabbit, 5 Dec 2026)", () => {
  const resumed: TeamState = { ...paused, paused: false, since: null };

  /** The banner's way of reading: take the mark as the read begins, and put what it found only if it is still the newest word. */
  const read = (found: TeamState, shop: string | null = A) => {
    const at = sharedPause.mark(shop);
    return () => {
      if (sharedPause.since(at)) sharedPause.set(found, shop);
    };
  };

  it("drops a read that began before a Resume answered and was answered after it, so the banner does not come back", () => {
    // whether the read was sent before the Resume or while it was on its way, nothing says which the runtime met first, so the
    // operation's answer stands
    sharedPause.set(paused, A);
    const answers = read(paused);
    sharedPause.settle(resumed, A);
    answers();
    expect(sharedPause.get(A)).toBe(resumed);
  });

  it("keeps a read that began after the operation answered, and one that was answered before it", () => {
    const early = read(paused);
    early();
    expect(sharedPause.get(A)).toBe(paused);
    sharedPause.settle(resumed, A);
    read(paused)();
    expect(sharedPause.get(A)).toBe(paused);
  });

  it("is counted for every operation, so a read is dropped by the second of two that answered while it waited", () => {
    // the read begins after the first answer, so only the second can make it stale (CodeRabbit, 5 Dec 2026)
    sharedPause.settle(resumed, A);
    const answers = read(paused);
    sharedPause.settle({ ...resumed, members: ["nam", "pim"] }, A);
    answers();
    expect(sharedPause.get(A)?.members).toEqual(["nam", "pim"]);
  });

  it("tells the listeners as it settles, once", () => {
    const heard = vi.fn();
    const off = sharedPause.subscribe(heard);
    sharedPause.settle(paused, A);
    expect(heard).toHaveBeenCalledTimes(1);
    off();
  });
});

describe("what My team keeps of a read of its own, and of the shared place (CodeRabbit, 5 Dec 2026)", () => {
  const working: TeamState = { ...paused, paused: false, since: null };
  const refused: Load<TeamState> = { kind: "unavailable", code: "unavailable", message: "Try again in a moment." };
  const read = (value: TeamState): Load<TeamState> => ({ kind: "ready", value });

  it("keeps its own answer while no operation answered meanwhile, whatever the shared place holds", () => {
    expect(pageRead(read(paused), { fresh: true, seen: working, latest: working })).toEqual(read(paused));
  });

  it("takes the shared team when an operation answered while the read was out, whether the read worked or failed", () => {
    expect(pageRead(read(working), { fresh: false, seen: working, latest: paused })).toEqual(read(paused));
    expect(pageRead(refused, { fresh: false, seen: working, latest: paused })).toEqual(read(paused));
    // with nothing shared to take, an outrun read keeps what the page has
    expect(pageRead(refused, { fresh: false, seen: null, latest: null })).toBeNull();
  });

  it("says its own failure over a shared team that was there before the read began: that older team is no answer to it", () => {
    // the team was read unpaused, then paused elsewhere, and the page's read of it and the banner's were both refused
    expect(pageRead(refused, { fresh: true, seen: working, latest: working })).toEqual(refused);
    expect(pageRead(refused, { fresh: true, seen: null, latest: null })).toEqual(refused);
  });

  it("takes the team another place read while its own read was out and failed, not a \"could not read\" over it", () => {
    expect(pageRead(refused, { fresh: true, seen: working, latest: paused })).toEqual(read(paused));
    expect(pageRead(refused, { fresh: true, seen: null, latest: paused })).toEqual(read(paused));
  });

  it("puts its own answer in the shared place in the step that finds it still the newest, and never one a Resume outran (CodeRabbit, 5 Dec 2026)", () => {
    const at = sharedPause.mark(A);
    expect(pageReadDone(read(paused), at, null)).toEqual(read(paused));
    expect(sharedPause.get(A)).toBe(paused);
    // a read that began before a Resume answered is kept out of the shared place, and the page takes the Resume's team instead
    const late = sharedPause.mark(A);
    sharedPause.settle(working, A);
    expect(pageReadDone(read(paused), late, paused)).toEqual(read(working));
    expect(sharedPause.get(A)).toBe(working);
    // a failed read puts nothing there
    expect(pageReadDone(refused, sharedPause.mark(A), working)).toEqual(refused);
    expect(sharedPause.get(A)).toBe(working);
  });

  it("takes a shared team that changed over an older team or a failed read, and waits while its own first read is out", () => {
    expect(adoptShared(read(working), paused)).toBe(paused);
    expect(adoptShared(refused, paused)).toBe(paused);
    expect(adoptShared({ kind: "loading" }, paused)).toBeNull();
    expect(adoptShared(read(paused), paused)).toBeNull();
    expect(adoptShared(refused, null)).toBeNull();
  });
});
