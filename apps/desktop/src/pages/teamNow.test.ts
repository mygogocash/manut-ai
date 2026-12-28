// Where Watch leads (item 382c): to what a member at work is on, which is the job their line names or the chat their turn runs in. What each
// row says and what it is on is teamRows.test.tsx's; the lists and the menu that press these are tested on their own. And what a member's page
// is told of the chat it was opened from (item 383c3a).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCharactersCache, draftFromPreset, getActiveCharacterId, saveCharacter, setActiveCharacterId } from "../runtime/characters";
import { setChatRoute, type Actions, type AppState } from "../state/store";
import type { TeamRow } from "./teamRows";
import { activeSpecialistOrigin, clearAllSpecialistPaths } from "./specialistPath";
import { openMember, watchMember } from "./teamNow";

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

describe("a member opened from a line of a chat", () => {
  const FROM = { sourceChat: CHAT, sourceLabel: "Manut", messageId: "m1", jobId: "j1", signedMemberId: "nam", signedMemberName: "Nam", scrollTop: 120, draftText: "", returnFocusSelector: null };
  afterEach(clearAllSpecialistPaths);

  it("is told which chat, for the way back, in the workspace shown", () => {
    openMember(s, { id: "nam", lead: false }, FROM);
    expect(did()).toEqual([["openMemberPage", "nam"]]);
    expect(activeSpecialistOrigin("a")).toMatchObject({ ...FROM, shopId: "a" });
    expect(activeSpecialistOrigin("b")).toBeNull();
  });

  it("is told of none when opened from anywhere else since, or by a person who only helps, whom it opens a chat for", () => {
    openMember(s, { id: "nam", lead: false }, FROM);
    openMember(s, { id: "nam", lead: false });
    expect(activeSpecialistOrigin("a")).toBeNull();
    vi.clearAllMocks();
    const helping = { ...s, shops: { ...s.shops, list: [{ id: "a", name: "Shop A", owner: "Fon", role: "helper" }] } } as unknown as AppState & Actions;
    openMember(helping, { id: "nam", lead: false }, FROM);
    expect(did()).toEqual([["selectBot", "nam"]]);
    expect(activeSpecialistOrigin("a")).toBeNull();
  });
});
