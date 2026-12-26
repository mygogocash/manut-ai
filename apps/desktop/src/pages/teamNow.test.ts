// Where Watch leads (item 382c): to what a member at work is on, which is the job their line names or the chat their turn runs in. What each
// row says and what it is on is teamRows.test.tsx's; the lists and the menu that press these are tested on their own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCharactersCache, draftFromPreset, getActiveCharacterId, saveCharacter, setActiveCharacterId } from "../runtime/characters";
import { setChatRoute, type Actions, type AppState } from "../state/store";
import type { TeamRow } from "./teamRows";
import { watchMember } from "./teamNow";

const CHAT = "fold:nam:t1";
const actions = { openJob: vi.fn(), selectBot: vi.fn(), openManut: vi.fn(), openMemberPage: vi.fn() };
const s = { ...actions, shops: { list: [], current: "a", left: [], dismissed: [], switching: null } } as unknown as AppState & Actions;
/** What was called, with what it was given. */
const did = () => Object.entries(actions).flatMap(([name, fn]) => fn.mock.calls.map((args) => [name, ...args]));
const watch = (over: Partial<Pick<TeamRow, "name" | "lead" | "doing">> = {}) => {
  watchMember(s, { name: "nam", ...over });
  return did();
};

let as: string;
beforeEach(async () => {
  vi.clearAllMocks();
  // Manut answers as somebody in this workspace, and looking on must leave that as it is
  const saved = await saveCharacter("a", { ...draftFromPreset("sales_closer"), name: "Fah" });
  if (!saved.ok) throw new Error("not saved");
  as = saved.character.id;
  setActiveCharacterId("a", as);
  expect(getActiveCharacterId("a")).toBe(as);
});
afterEach(() => {
  const now = getActiveCharacterId("a");
  clearCharactersCache();
  setChatRoute(CHAT, null);
  expect(now).toBe(as);
});

describe("Watch", () => {
  it("opens the job that the line names, by its id", () => {
    expect(watch({ doing: { job: "captions" } })).toEqual([["openJob", "captions"]]);
  });

  it("opens the chat of its own that the turn runs in, as that chat says it is opened", () => {
    const open = vi.fn();
    setChatRoute(CHAT, { send: vi.fn(), interrupt: vi.fn(), approve: vi.fn(), clarify: vi.fn(), label: "Nam", open });
    expect(watch({ doing: { chat: CHAT } })).toEqual([]);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("opens the member's main chat when the turn runs there, or in a chat nobody can open any more", () => {
    expect(watch({ doing: { chat: "nam" } })).toEqual([["selectBot", "nam"]]);
    vi.clearAllMocks();
    expect(watch({ doing: { chat: CHAT } })).toEqual([["selectBot", "nam"]]);
  });

  it("opens Manut's own chat with whoever Manut talks as there, and never as somebody else", () => {
    expect(watch({ name: "buddy", lead: true, doing: { chat: "buddy" } })).toEqual([["selectBot", "buddy"]]);
    vi.clearAllMocks();
    expect(watch({ name: "buddy", lead: true })).toEqual([["openManut"]]);
  });

  it("opens the member, as their name does everywhere, when only the runtime says that they work", () => {
    expect(watch()).toEqual([["openMemberPage", "nam"]]);
  });
});
