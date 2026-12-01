// The sessions store's side of a terminal shown in another window (item 163j): the store hands out the terminal's owner, and a key
// typed in that window marks the row used, as one pressed on the page does. A Claude Code or Codex conversation nobody used is started
// again as a new one after a restart, so a conversation typed only in the second window must count.
import { afterEach, describe, expect, it } from "vitest";
import { transferTerminal } from "../windows/terminalPresentation";
import { createTerminals, type TerminalsDeps } from "./terminals";
import type { SessionRec } from "./agents";
import type { SessionHost } from "./host";
import type { Term } from "./sessionTypes";

const ends: (() => void)[] = [];
afterEach(() => {
  for (const end of ends.splice(0)) end();
});

function setup(agent = "claude") {
  const patches: Partial<SessionRec>[] = [];
  let rec: SessionRec = { id: "s1", agent, cwd: "/w/app", startedAt: 1, status: "running", view: "terminal" };
  const host = { start: async () => 7, ack: () => {}, resize: async () => {}, close: async () => {}, write: async () => {}, historyRead: async () => null, historyWrite: async () => {} } as unknown as SessionHost;
  const deps: TerminalsDeps = {
    host,
    rec: (id) => (id === rec.id ? rec : undefined),
    patchRec: (_id, p) => {
      patches.push(p);
      rec = { ...rec, ...p };
    },
    agents: () => null,
    accountOf: () => undefined,
    nameOf: () => "",
    flag: () => false,
    seen: () => {},
    notifyState: () => null,
    tellEnd: () => {},
    setSessionFg: () => {},
    ready: async () => undefined,
    close: () => {},
    graceFinish: () => {},
    terms: new Map(),
    histOf: new Map(),
    termAgain: new Set(),
    histBack: new Set(),
  };
  const xterm = transferTerminal();
  ends.push(() => xterm.dispose());
  const t = { term: xterm, raw: xterm, el: new EventTarget(), run: 1, closed: false, hostId: 7 as number | null, settle: null, told: null, io: host, reflowed: false, keyed: false, heard: false, keyedHeard: false } as unknown as Term;
  const x = createTerminals(deps);
  deps.terms.set("s1", t);
  // what mounting the terminal does for each xterm it makes: its keys and replies go to the owner
  const watching = x.ownerFor("s1")!.watch(xterm);
  ends.push(() => watching.dispose());
  return { x, t, patches, deps, xterm };
}

/** The owner has made a display the one that holds the keys, as it does once the display has taken in a whole screen. */
async function holdKeys(x: ReturnType<typeof setup>["x"]) {
  const owner = x.ownerFor("s1")!;
  const captured = await owner.capture();
  if (!captured.supported) throw new Error(captured.reason);
  expect(owner.delivered(captured.frame)).toBe(true);
  expect(owner.ready(captured.frame)).toBe(true);
  return { owner, generation: captured.frame.generation };
}

describe("the terminal's owner, from the store", () => {
  it("is the same owner every time for one terminal, and none for a session with no terminal", () => {
    const { x } = setup();
    expect(x.ownerFor("nobody")).toBeNull();
    expect(x.ownerFor("s1")).toBe(x.ownerFor("s1"));
    expect(x.ownerFor("s1")).not.toBeNull();
  });
});

describe("keys typed in the display of a terminal", () => {
  it("mark its row used, once, when the program has printed something first, as keys pressed on the page do", async () => {
    const s = setup();
    s.t.heard = true;
    const { owner, generation } = await holdKeys(s.x);
    expect(owner.user("presentation", generation, "h")).toBe(true);
    expect(owner.user("presentation", generation, "i")).toBe(true);
    expect(s.t.keyed).toBe(true);
    expect(s.t.keyedHeard).toBe(true);
    expect(s.patches).toEqual([{ used: true }]);
  });

  it("are not counted before the program has printed anything: they set the shell's key mark and no more", async () => {
    const s = setup();
    const { owner, generation } = await holdKeys(s.x);
    owner.user("presentation", generation, "h");
    expect(s.t.keyed).toBe(true);
    expect(s.t.keyedHeard).toBe(false);
    expect(s.patches).toEqual([]);
  });

  it("are not counted when the owner refuses them: another display, an old generation, a program that does not run", async () => {
    const s = setup();
    s.t.heard = true;
    const { owner, generation } = await holdKeys(s.x);
    expect(owner.user("main", generation, "a")).toBe(false);
    expect(owner.user("presentation", generation - 1, "b")).toBe(false);
    s.t.closed = true;
    expect(owner.user("presentation", generation, "c")).toBe(false);
    s.t.closed = false;
    s.t.hostId = null;
    expect(owner.user("presentation", generation, "d")).toBe(false);
    expect(s.t.keyed).toBe(false);
    expect(s.patches).toEqual([]);
  });

  it("never count the terminal's own replies to its program's queries", async () => {
    const s = setup();
    s.t.heard = true;
    await new Promise<void>((done) => s.xterm.write("\x1b[5n\x1b[6n", done));
    expect(s.t.keyed).toBe(false);
    expect(s.patches).toEqual([]);
  });

  it("do not mark a row of an agent that does not continue its conversation", async () => {
    const s = setup("grok");
    s.t.heard = true;
    const { owner, generation } = await holdKeys(s.x);
    owner.user("presentation", generation, "h");
    expect(s.t.keyedHeard).toBe(true);
    expect(s.patches).toEqual([]);
  });
});
