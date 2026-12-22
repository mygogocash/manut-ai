// Item 254: a note on a request's diff lines waits for the request's lane when there is none, and goes into that lane's box, unsent,
// the moment the person makes it. The sessions and the store are stood in for: the rule under test is what is held, when it moves, and
// that moving it sends nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionRec } from "../sessions/agents";
import type { BoardRow } from "./board";

const world = vi.hoisted(() => ({
  list: [] as unknown[],
  listeners: new Set<() => void>(),
  opened: [] as string[],
  sent: [] as string[],
}));
vi.mock("../sessions/sessions", () => ({
  getSessions: () => ({
    getState: () => ({ list: world.list }),
    chatKey: (id: string) => (world.list.some((r) => (r as SessionRec).id === id && (r as SessionRec).status !== "draft") ? `agent:${id}:chat` : null),
    subscribe: (fn: () => void) => {
      world.listeners.add(fn);
      return () => void world.listeners.delete(fn);
    },
  }),
}));
vi.mock("../state/store", () => ({ getStore: () => ({ actions: { openSession: (id: string) => void world.opened.push(id) } }) }));

const { holdNote, heldNotes, dropHeld, removeHeldNote, resetHeld, pullKey, settleHeld } = await import("./pullNotes");
const { getCarried, noteChip, setCarryStorage, NOTES_MAX } = await import("../chat/box/carry");

const row: BoardRow = { source: "github", repo: "o/r", folder: "/code/shop", pull: { number: 12, title: "T", url: "u", head: "fix/x", base: "main", state: "open", labels: [], author: "noi", created: 1, updated: 2, checks: null, review: "changes", conflict: false, same: false } };
const chip = (text = "+const a = 1;") => noteChip(text, "check this", {}, undefined, { file: "src/a.ts", range: { from: 3, to: 4, side: "new" } })!;
const laneFor = (status: "draft" | "running"): SessionRec => ({ id: "s1", agent: "claude", cwd: row.folder, view: "chat", status, startedAt: 1, laneSource: { kind: "pull", source: "github", repo: "o/r", number: 12 }, ...(status === "running" ? { lane: { name: "kit/x", base: "main", dir: "/l", worktree: "/l" } } : {}) });
const tell = () => world.listeners.forEach((f) => f());

beforeEach(() => {
  setCarryStorage({ getItem: () => null, setItem: () => undefined });
  world.list = [];
  world.opened = [];
  resetHeld();
});
afterEach(() => resetHeld());

describe("notes held for a request's lane", () => {
  it("holds a note per request, keeps the file and lines, and listens to the sessions only while one waits", () => {
    expect(world.listeners.size).toBe(0);
    expect(holdNote(row, chip())).toBeNull();
    expect(world.listeners.size).toBe(1);
    const held = heldNotes(pullKey(row));
    expect(held).toHaveLength(1);
    expect(held[0].at).toEqual({ file: "src/a.ts", range: { from: 3, to: 4, side: "new" } });
    expect(heldNotes("github:o/r:99")).toHaveLength(0);
    dropHeld(pullKey(row));
    expect(heldNotes(pullKey(row))).toHaveLength(0);
    expect(world.listeners.size).toBe(0);
  });

  it("refuses the note past the box's own cap, so none is lost when the lane comes", () => {
    for (let i = 0; i < NOTES_MAX; i++) expect(holdNote(row, chip(`+line ${i}`))).toBeNull();
    expect(holdNote(row, chip("+one too many"))).toBe("notes");
    expect(heldNotes(pullKey(row))).toHaveLength(NOTES_MAX);
  });

  it("stays held while the lane is not made, and moves into a draft lane's box when the person picks an agent, unsent", () => {
    holdNote(row, chip());
    world.list = [{ ...laneFor("draft"), laneSource: { kind: "pull", source: "github", repo: "o/r", number: 13 } }];
    tell();
    expect(heldNotes(pullKey(row))).toHaveLength(1);
    world.list = [laneFor("draft")];
    tell();
    expect(heldNotes(pullKey(row))).toHaveLength(0);
    const box = getCarried("agent:s1");
    expect(box).toHaveLength(1);
    expect(box[0].kind === "note" && box[0].at?.file).toBe("src/a.ts");
    expect(world.opened).toEqual(["s1"]);
    // nothing was sent: the box only holds the chip, and the sessions were only read
    expect(world.listeners.size).toBe(0);
  });

  it("also settles a request whose lane is already running, and notes of two requests do not mix", () => {
    holdNote(row, chip());
    holdNote({ ...row, pull: { ...row.pull, number: 13 } }, chip("+other"));
    world.list = [laneFor("running")];
    settleHeld();
    expect(getCarried("agent:s1:chat")).toHaveLength(1);
    expect(heldNotes(pullKey(row))).toHaveLength(0);
    expect(heldNotes("github:o/r:13")).toHaveLength(1);
  });

  it("preserves revision anchors on held notes and lets the reviewer remove an individual note before settling", () => {
    const first = noteChip("+const x = 1;", "Note 1", {}, "h-1", { file: "src/a.ts", range: { from: 1, to: 1, side: "new" } }, { anchorRev: "pr-sha-1", anchorStatus: "valid" })!;
    const second = noteChip("+const y = 2;", "Note 2", {}, "h-2", { file: "src/b.ts", range: { from: 2, to: 2, side: "new" } }, { anchorRev: "pr-sha-1", anchorStatus: "valid" })!;
    expect(holdNote(row, first)).toBeNull();
    expect(holdNote(row, second)).toBeNull();
    removeHeldNote(pullKey(row), "h-1");
    const left = heldNotes(pullKey(row));
    expect(left).toHaveLength(1);
    expect(left[0].id).toBe("h-2");
    expect(left[0].anchorRev).toBe("pr-sha-1");
    expect(left[0].anchorStatus).toBe("valid");
  });
});
