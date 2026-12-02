// The resume snapshot and the terminal helper (item 153f): a terminal row whose program the helper keeps saves the helper's name for
// it, and nothing else does. A name that is not one the helper makes is left out when it is read back, and the row is read as it
// always was.
import { describe, expect, it } from "vitest";
import { buildResume, parseResume, RESUME_KEY, type ResumeInput, type SavedSession } from "./resume";

const ID = "s12-0123456789abcdef";
const T = 1_800_000_000_000;
const base = (over: Partial<SavedSession> = {}): SavedSession => ({ id: "s1", agent: "claude", cwd: "/w/shop", startedAt: T, view: "terminal", running: true, ...over });
const input = (sessions: SavedSession[]): ResumeInput => ({ bot: null, bots: [], view: "home", session: null, panelOpen: false, panelTab: "details", runsFull: false, runId: null, drafts: {}, sessions, messages: () => undefined });
const roundTrip = (sessions: SavedSession[]) => parseResume(JSON.stringify(buildResume(input(sessions), T)))!.sessions;

describe("a saved terminal row and the helper's name for its program", () => {
  it("keeps the name for a terminal that ran", () => {
    expect(RESUME_KEY).toBe("manut.resume");
    expect(roundTrip([base({ daemon: ID })])[0].daemon).toBe(ID);
  });

  it("drops a name that is not one the helper makes, one on a row that did not run, and one on a chat", () => {
    for (const bad of ["../../x", "s12", "s12-0123456789abcdeg", "", 3 as unknown as string]) expect(roundTrip([base({ daemon: bad })])[0].daemon, String(bad)).toBeUndefined();
    expect(roundTrip([base({ daemon: ID, running: false })])[0].daemon).toBeUndefined();
    expect(roundTrip([base({ daemon: ID, view: "chat" })])[0].daemon).toBeUndefined();
  });

  it("is absent from a row that never had one, so a snapshot made with the switch off reads as it always did", () => {
    const [row] = roundTrip([base()]);
    expect("daemon" in row).toBe(false);
  });
});
