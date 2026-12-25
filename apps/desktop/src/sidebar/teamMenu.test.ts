// What the side menu says of the team (teamMenu.ts, item 381a): each row's line, its time and its dot, the one sentence it reads as, the
// order and the fold, and which row is lit. The first two tests are the item's own: a member who asks shows the words and the amber dot,
// and a read that failed says so and never "Free".
import { afterEach, describe, expect, it } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import type { MemberStatus } from "../pages/team";
import type { TeamRow } from "../pages/teamRows";
import { litRow, TEAM_ROWS, teamMenu, type TeamMenuInput, type TeamMenuRow } from "./teamMenu";

// A Saturday afternoon, by this computer's calendar.
const NOW = new Date(2026, 11, 26, 14, 30, 0).getTime();
const at = (h: number, m: number, day = 26) => new Date(2026, 11, day, h, m).getTime() / 1000;

const member = (name: string, over: Partial<TeamRow> = {}): TeamRow => ({ name, displayName: name[0].toUpperCase() + name.slice(1), description: "", status: "idle", open: () => {}, ...over });
const manut = (over: Partial<TeamRow> = {}): TeamRow => member("buddy", { displayName: "Manut", description: "Your assistant", lead: true, ...over });
const character = (id: string, name: string, role = "Sales closer") => ({ id, name, role, look: { colour: "sky", accessory: "none" } as const });
const input = (over: Partial<TeamMenuInput> = {}): TeamMenuInput => ({ read: "read", members: [manut()], lead: "buddy", characters: [], nowMs: NOW, live: true, all: false, ...over });
const rows = (over: Partial<TeamMenuInput>) => teamMenu(input(over)).rows;
/** Ton's row, with what is known of Ton. */
const ton = (over: Partial<TeamRow>, more: Partial<TeamMenuInput> = {}): TeamMenuRow =>
  rows({ members: [manut(), member("ton", { description: "Invoices", ...over })], ...more }).find((r) => r.id === "ton")!;

afterEach(() => setLang("en"));

describe("a member's row", () => {
  it("shows the words of what waits for the person, when it was asked, and the amber dot", () => {
    const row = ton({ status: "needs", line: { kind: "asks", text: "Allow `refund order SP-2291`?", more: 2 }, at: at(14, 2) });
    expect(row).toMatchObject({ row: "member:ton", kind: "member", name: "Ton", line: "Waiting for you: Allow refund order SP-2291?", time: "14:02", dot: "wait", moving: false, face: "ask" });
    // the whole row in one sentence, with what the drawing has no room for: the role, and how many more wait
    expect(row.label).toBe("Ton, Invoices, Waiting for you: Allow refund order SP-2291?, +2 more, 14:02");
  });

  it("says that a check failed or is still on its way, and never Free", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const free = ton({ status: "idle", line: { kind: "idle", last: null } }).line;
      for (const status of ["unread", "checking"] as const) {
        const row = ton({ status, line: null });
        expect(row.line, `${lang} ${status}`).not.toBe(free);
        expect(row, `${lang} ${status}`).toMatchObject({ time: null, dot: null, moving: false, face: null });
      }
    }
    setLang("en");
    expect(ton({ status: "unread", line: null }).line).toBe("Couldn't check");
    expect(ton({ status: "checking", line: null }).line).toBe("Checking…");
  });

  it("says what a member at work is doing now, with the blue dot, and what it can when the work says nothing", () => {
    const row = ton({ status: "working", line: { kind: "doing", text: "Sorting yesterday's receipts", since: NOW - 38_000 }, at: null });
    expect(row).toMatchObject({ line: "Sorting yesterday's receipts", time: "Now", dot: "work", moving: true, face: "work" });
    // the sentence says Working once: "Now" beside it would say it again
    expect(row.label).toBe("Ton, Invoices, Working, Sorting yesterday's receipts");
    const quiet = ton({ status: "working", line: { kind: "doing", text: "", since: null } });
    expect(quiet.line).toBe("Working now");
    expect(quiet.label).toBe("Ton, Invoices, Working");
  });

  it("says that a member is free and when something last happened with them, and no time when nothing has", () => {
    expect(ton({ status: "idle", line: { kind: "idle", last: at(9, 20) }, at: at(9, 20) })).toMatchObject({ line: "Free", time: "09:20", dot: null, face: "idle" });
    expect(ton({ status: "idle", line: { kind: "idle", last: null }, at: at(20, 5, 24) }).time).toBe("Thu");
    expect(ton({ status: "idle", line: { kind: "idle", last: null }, at: at(20, 5, 2) }).time).toBe("Dec 2");
    expect(ton({ status: "idle", line: { kind: "idle", last: null }, at: null }).time).toBeNull();
    // a moment ago is a time of the clock: "Now" is said of a member at work alone
    expect(ton({ status: "idle", line: { kind: "idle", last: null }, at: NOW / 1000 - 20 }).time).toBe("14:29");
  });

  it("says why a member needs a look, with the red dot, and the word alone when nothing says why", () => {
    const row = ton({ status: "stuck", line: { kind: "stuck", reason: "The bank did not answer." }, at: at(11, 40) });
    expect(row).toMatchObject({ line: "Needs a look: The bank did not answer.", time: "11:40", dot: "bad", moving: false });
    // the reason's own full stop would sit in the middle of the sentence
    expect(row.label).toBe("Ton, Invoices, Needs a look: The bank did not answer, 11:40");
    expect(ton({ status: "stuck", line: { kind: "stuck", reason: "" } }).line).toBe("Needs a look");
  });

  it("says that a member is paused and since when, and that one who cannot be reached is not connected", () => {
    expect(ton({ status: "paused", line: { kind: "paused", since: at(10, 30) }, at: at(10, 30) })).toMatchObject({ line: "Paused", time: "10:30", dot: null, face: "paused" });
    expect(ton({ status: "offline", line: null })).toMatchObject({ line: "Not connected", time: null, dot: null, face: null });
  });

  it("puts what waits and what went wrong in a whole sentence of every language", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const waits = ton({ status: "needs", line: { kind: "asks", text: "LINE", more: 0 } });
      const look = ton({ status: "stuck", line: { kind: "stuck", reason: "LINE" } });
      for (const line of [waits.line, look.line]) {
        expect(line, lang).toMatch(/.+LINE$/);
        expect(line, lang).not.toContain("menu.team");
        expect(line, lang).not.toContain("{");
      }
      expect(waits.line, lang).not.toBe(look.line);
    }
  });

  it("claims nothing of this moment while the rows are only the last known", () => {
    const row = ton({ status: "working", line: { kind: "doing", text: "Sorting receipts", since: NOW }, at: null }, { live: false });
    expect(row).toMatchObject({ line: "Sorting receipts", time: null, dot: "work", moving: false, face: null });
    // with no words for the work it says that they work, and never that they do now (CodeRabbit on #1308)
    for (const lang of LANGS) {
      setLang(lang);
      const quiet = (live: boolean) => ton({ status: "working", line: { kind: "doing", text: "", since: null } }, { live }).line;
      expect([quiet(true), quiet(false)], lang).toEqual([t("team.line.working"), t("team.s.working")]);
    }
    setLang("en");
    expect(ton({ status: "working", line: { kind: "doing", text: "", since: null } }, { live: false })).toMatchObject({ line: "Working", label: "Ton, Invoices, Working" });
    // what waited then waits still, and its time is a time of the clock
    expect(ton({ status: "needs", line: { kind: "asks", text: "Send on LINE", more: 0 }, at: at(14, 2) }, { live: false })).toMatchObject({ time: "14:02", dot: "wait", face: "ask" });
  });

  it("tells two members of one name apart by what they do", () => {
    const two = rows({ members: [manut(), member("nok", { displayName: "Nok", description: "Books" }), member("nok-2", { displayName: "Nok", description: "Sales" })] });
    expect(two.map((r) => r.name)).toEqual(["Manut", "Nok · Books", "Nok · Sales"]);
  });
});

describe("Manut's row", () => {
  it("is Manut's own, wherever the team puts it", () => {
    const listed = rows({ members: [member("nam", { pinned: true }), manut()] });
    expect(listed.map((r) => [r.row, r.kind])).toEqual([["member:nam", "member"], ["manut", "lead"]]);
  });

  it("stands alone while the team is being read or could not be, and says which", () => {
    // what the store still holds is another workspace's team until this one's is read
    const stale = { members: [manut(), member("nam")], lead: "buddy" };
    expect(rows({ ...stale, read: "pending" })).toEqual([expect.objectContaining({ row: "manut", kind: "lead", name: "Manut", line: "Checking…", time: null, dot: null, label: "Manut, Checking…" })]);
    expect(rows({ ...stale, read: "failed" })).toEqual([expect.objectContaining({ row: "manut", line: "Couldn't check", label: "Manut, Couldn't check" })]);
  });

  it("is there when the runtime lists nobody, and says Manut is not reached", () => {
    expect(rows({ members: [], lead: null })).toEqual([expect.objectContaining({ row: "manut", kind: "lead", line: "Not connected" })]);
  });
});

describe("a character", () => {
  it("is a row after the members, with its role in place of a status, and says that it is one", () => {
    const list = rows({ members: [manut(), member("nam")], characters: [character("c1", "Fah")] });
    expect(list.map((r) => r.row)).toEqual(["manut", "member:nam", "character:c1"]);
    expect(list[2]).toMatchObject({ kind: "character", id: "c1", name: "Fah", line: "Sales closer", time: null, dot: null, label: "Fah, Character, Sales closer", look: { colour: "sky", accessory: "none" } });
  });

  it("is kept on this computer, so it stays when the team could not be read, and waits while it is being read", () => {
    const characters = [character("c1", "Fah")];
    expect(rows({ read: "failed", characters }).map((r) => r.row)).toEqual(["manut", "character:c1"]);
    expect(rows({ read: "pending", characters }).map((r) => r.row)).toEqual(["manut"]);
  });
});

describe("a big team", () => {
  const many = (n: number, status: (i: number) => MemberStatus = () => "idle") => [manut(), ...Array.from({ length: n - 1 }, (_, i) => member(`m${i + 1}`, { status: status(i + 1) }))];

  it("is drawn whole up to eight rows, and folds the ninth", () => {
    expect(TEAM_ROWS).toBe(8);
    expect(teamMenu(input({ members: many(8) }))).toMatchObject({ folded: 0, rows: { length: 8 } });
    expect(teamMenu(input({ members: many(9) }))).toMatchObject({ folded: 1, rows: { length: 8 } });
    // characters are rows of the same list
    expect(teamMenu(input({ members: many(7), characters: [character("c1", "Fah"), character("c2", "Mook")] }))).toMatchObject({ folded: 1, rows: { length: 8 } });
  });

  it("is drawn whole once the person asks for the rest", () => {
    expect(teamMenu(input({ members: many(12), all: true }))).toMatchObject({ folded: 0, rows: { length: 12 } });
  });

  it("puts who waits and who works where they are seen, in My team's own order", () => {
    const list = rows({ members: many(12, (i) => (i === 11 ? "needs" : i === 10 ? "working" : "idle")) });
    expect(list.slice(0, 4).map((r) => r.id)).toEqual(["buddy", "m11", "m10", "m1"]);
  });
});

describe("the lit row", () => {
  const drawn = [{ row: "manut" as const }, { row: "member:nam" as const }, { row: "character:c1" as const }];

  it("is the person's own", () => {
    for (const row of ["manut", "member:nam", "character:c1"] as const) expect(litRow(row, drawn), row).toBe(row);
  });

  it("is My team's heading for someone whose row is folded away or not listed", () => {
    expect(litRow("member:ton", drawn)).toBe("team");
    expect(litRow("character:gone", drawn)).toBe("team");
  });

  it("is left as it is for every other place", () => {
    for (const row of ["new", "search", "needs", "team", "more", "code"] as const) expect(litRow(row, drawn), row).toBe(row);
    expect(litRow(null, drawn)).toBeNull();
  });
});
