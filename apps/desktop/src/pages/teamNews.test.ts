// What Home says of the team (item 382a), as parts and not yet as words: which few things, in which order, and above all what it never
// says. "Everyone is free" and "Nothing needs your yes" are claims, and each rests on reads that can fail.
import { describe, expect, it } from "vitest";
import type { JobRow } from "../runtime/mission";
import type { Ask } from "../state/store";
import { teamNews, NAMED_MAX, READY_FOR_S, TITLE_MAX, titleWords, type NewsInput, type NewsPart } from "./teamNews";
import type { MemberStatus } from "./team";

const NOW_S = 1_800_000_000;
const SHOP = "shop-a";

const row = (name: string, status: MemberStatus = "idle", more: { lead?: boolean; description?: string } = {}): NewsInput["rows"][number] => ({
  name,
  displayName: name[0].toUpperCase() + name.slice(1),
  description: more.description ?? "",
  status,
  ...(more.lead ? { lead: true } : {}),
});
const manut = (status: MemberStatus = "idle") => ({ ...row("buddy", status, { lead: true }), displayName: "Manut" });

const job = (id: string, bot: string, stage: JobRow["stage"], more: Partial<JobRow> = {}): JobRow => ({ id, title: `Job ${id}`, bot, stage, at: NOW_S - 600, ...more });

const approval = (id: string, memberId?: string, shop: string | null = SHOP): Ask =>
  ({ bot: "buddy", ts: NOW_S - 60, item: { kind: "approval", id, ...(memberId ? { memberId } : {}), ...(shop ? { shop: { id: shop, name: "A" } } : {}) } }) as unknown as Ask;
const question = (id: string, bot: string, shop: string | null = SHOP): Ask =>
  ({ bot, ts: NOW_S - 60, item: { kind: "clarify", id, question: "Which size?", ...(shop ? { shopId: shop } : {}) } }) as unknown as Ask;

/** A team that was read, is free, and waits for nobody. */
const input = (more: Partial<NewsInput> = {}): NewsInput => ({
  rows: [manut(), row("nam"), row("kit")],
  read: "read",
  lost: false,
  jobs: [],
  jobsRead: "ready",
  asks: [],
  asksRead: "ready",
  paused: false,
  helping: false,
  shop: SHOP,
  nowS: NOW_S,
  opened: () => false,
  ...more,
});
const says = (more: Partial<NewsInput> = {}): NewsPart["say"][] => teamNews(input(more)).map((p) => p.say);

/** The words that tell a person they can look away. */
const QUIET: readonly NewsPart["say"][] = ["free", "still", "nothing"];

describe("what cannot be read is never told as quiet (item 382a)", () => {
  it.each<[string, Partial<NewsInput>]>([
    ["the team could not be read", { read: "failed", rows: [manut()], asksRead: "failed" }],
    ["the team could not be read, and an older list of it is still held", { read: "failed", asksRead: "failed" }],
    ["the connection is gone", { lost: true }],
    ["the connection went before the first read", { lost: true, read: "failed", rows: [], jobsRead: "failed", asksRead: "loading" }],
  ])("when %s, it says so and nothing else", (_, more) => {
    expect(says(more)).toEqual(["unseen"]);
  });

  it("says that it cannot see the team when the members were read and their jobs were not", () => {
    expect(says({ rows: [manut(), row("nam", "unread"), row("kit", "unread")], jobsRead: "failed" })).toEqual(["unseen", "nothing"]);
  });

  it("tells who is at work all the same, and that the others cannot be seen", () => {
    const rows = [manut("unread"), row("nam", "working"), row("kit", "unread")];
    expect(teamNews(input({ rows, jobsRead: "failed" }))).toEqual([
      { say: "working", who: [{ id: "nam", name: "Nam", status: "working" }], others: 0, on: null },
      { say: "unseenRest" },
      { say: "nothing" },
    ]);
  });

  it("does not take a title or a finished draft from a list whose newest read failed", () => {
    const rows = [manut(), row("nam", "working"), row("kit", "unread")];
    const parts = teamNews(input({ rows, jobs: [job("a", "nam", "working"), job("b", "kit", "drafted")], jobsRead: "failed" }));
    expect(parts[0]).toMatchObject({ say: "working", on: null });
    expect(parts.map((p) => p.say)).not.toContain("ready");
  });

  it("does not say that nothing waits when the asks could not be read", () => {
    expect(says({ asksRead: "failed" })).toEqual(["asksUnseen"]);
  });

  it("still counts the asks it has, whatever else could not be read", () => {
    const asks = [approval("1"), approval("2")];
    expect(says({ asks, asksRead: "failed" })).toEqual(["yes"]);
    expect(says({ asks, lost: true })).toEqual(["unseen", "yes"]);
    expect(says({ asks, read: "failed", asksRead: "failed" })).toEqual(["unseen", "yes"]);
  });

  it("says nothing of what is still being read", () => {
    expect(says({ read: "pending", rows: [], jobsRead: "loading", asksRead: "loading" })).toEqual([]);
    expect(says({ rows: [manut(), row("nam", "checking"), row("kit", "checking")], jobsRead: "loading", asksRead: "loading" })).toEqual([]);
    // the asks were read before the jobs: that much is known
    expect(says({ rows: [manut(), row("nam", "checking"), row("kit", "checking")], jobsRead: "loading" })).toEqual(["nothing"]);
    // and what is known already is said while the rest is on its way
    expect(says({ rows: [manut(), row("nam", "working"), row("kit", "checking")], jobsRead: "loading", asksRead: "loading" })).toEqual(["working"]);
  });

  it("does not call a member free, or the team quiet, while one member cannot be told", () => {
    for (const status of ["checking", "unread"] as const) {
      expect(says({ rows: [manut(), row("nam"), row("kit", status)] })).toEqual(["nothing"]);
    }
  });

  it("says quiet words only when every read they rest on has answered", () => {
    const bad: Partial<NewsInput>[] = [
      { read: "pending" }, { read: "failed" }, { lost: true }, { jobsRead: "failed" }, { asksRead: "failed" }, { asksRead: "loading" },
    ];
    for (const more of bad) expect(says(more).filter((s) => s === "free" || s === "still"), JSON.stringify(more)).toEqual([]);
    // the jobs have no part in what waits for the person
    for (const more of bad.filter((m) => m.jobsRead === undefined)) expect(says(more), JSON.stringify(more)).not.toContain("nothing");
    expect(says().filter((s) => QUIET.includes(s))).toEqual(["free", "nothing"]);
  });
});

describe("who is at work", () => {
  it("names one, with the title of the job that runs", () => {
    const parts = teamNews(input({ rows: [manut(), row("nam"), row("kit", "working")], jobs: [job("a", "kit", "working", { title: "The order form" })] }));
    expect(parts[0]).toEqual({ say: "working", who: [{ id: "kit", name: "Kit", status: "working" }], others: 0, on: "The order form" });
  });

  it("has no title to give for a turn that runs with no job, nor for the lead, whose list also holds what nobody took up", () => {
    expect(teamNews(input({ rows: [manut(), row("kit", "working")] }))[0]).toMatchObject({ on: null });
    const lead = teamNews(input({ rows: [manut("working"), row("kit")], jobs: [job("a", "buddy", "working")] }))[0];
    expect(lead).toMatchObject({ say: "working", who: [{ id: "buddy" }], on: null });
  });

  it("names up to three, then two and how many others", () => {
    const at = (n: number) => teamNews(input({ rows: [manut(), ...["nam", "pim", "ton", "kit", "mali"].slice(0, n).map((name) => row(name, "working"))] }))[0];
    expect(NAMED_MAX).toBe(3);
    expect(at(2)).toMatchObject({ who: [{ id: "nam" }, { id: "pim" }], others: 0, on: null });
    expect(at(3)).toMatchObject({ who: [{ id: "nam" }, { id: "pim" }, { id: "ton" }], others: 0 });
    expect(at(4)).toMatchObject({ who: [{ id: "nam" }, { id: "pim" }], others: 2 });
    expect(at(5)).toMatchObject({ who: [{ id: "nam" }, { id: "pim" }], others: 3 });
  });

  it("says what two members of one name do, so it is known which is meant", () => {
    const rows = [manut(), { ...row("nam", "working", { description: "Customer messages" }) }, { ...row("nam2", "idle", { description: "Bills" }), displayName: "nam" }];
    expect(teamNews(input({ rows }))[0]).toMatchObject({ who: [{ id: "nam", name: "Nam · Customer messages" }] });
  });
});

describe("who needs a look, and what is ready", () => {
  it("names the member whose work stopped before the ones at work", () => {
    expect(says({ rows: [manut(), row("nam", "stuck"), row("kit", "working")] })).toEqual(["look", "working", "nothing"]);
  });

  it("offers a finished draft by its title, and the job to open", () => {
    const parts = teamNews(input({ jobs: [job("a", "nam", "drafted", { title: "A price list" })] }));
    expect(parts[0]).toEqual({ say: "ready", who: { id: "nam", name: "Nam", status: "idle" }, what: "A price list", job: "a" });
    expect(parts.map((p) => p.say)).toEqual(["ready", "nothing"]);
  });

  it("counts several", () => {
    expect(teamNews(input({ jobs: [job("a", "nam", "drafted"), job("b", "kit", "drafted")] }))[0]).toEqual({ say: "readyMany", n: 2 });
  });

  it("leaves out one that was opened, one from an older page, one more than a day old, one that is not a draft and one by nobody on the team", () => {
    const old = [
      job("opened", "nam", "drafted"),
      job("older", "nam", "drafted", { older: true }),
      job("day", "nam", "drafted", { at: NOW_S - READY_FOR_S - 1 }),
      job("sent", "nam", "sent"),
      job("gone", "pim", "drafted"),
    ];
    const opened = (id: string) => id === "opened";
    expect(says({ jobs: old, opened })).toEqual(["free", "nothing"]);
    // what was made overnight is there in the morning
    expect(teamNews(input({ jobs: [...old, job("night", "nam", "drafted", { at: NOW_S - READY_FOR_S })], opened }))[0]).toMatchObject({ say: "ready", job: "night" });
  });

  it("says two things of the team at the most, and leaves who is at work to the list under the box", () => {
    const rows = [manut(), row("nam", "stuck"), row("kit", "working")];
    expect(says({ rows, jobs: [job("a", "kit", "drafted")] })).toEqual(["look", "ready", "nothing"]);
  });

  it("masks a key in a title, before the cut could leave half of one, and cuts a long title at a word", () => {
    const key = ["sk", "abcdefghijklmnopqrstuvwxyz1234567890"].join("-");
    expect(titleWords(`Check the key ${key} in the app`)).not.toContain("sk-abc");
    // the cut would fall inside this one, and the half it leaves is too short to be known for a key
    expect(titleWords(`https://example.com/settings/of/${key}`)).not.toContain("sk-");
    expect(titleWords("Replies about the parcels\nthat went to the wrong town last Friday")).toBe("Replies about the parcels that went to the…");
    const long = titleWords("x".repeat(TITLE_MAX + 1));
    expect(long).toHaveLength(TITLE_MAX);
    expect(long.endsWith("…")).toBe(true);
    expect(titleWords("x".repeat(TITLE_MAX))).toBe("x".repeat(TITLE_MAX));
    expect(teamNews(input({ rows: [manut(), row("kit", "working")], jobs: [job("a", "kit", "working", { title: "y".repeat(500) })] }))[0]).toMatchObject({ on: `${"y".repeat(TITLE_MAX - 1)}…` });
  });

  it("offers a draft whose title is empty by counting it, never as a pair of empty marks", () => {
    expect(teamNews(input({ jobs: [job("a", "nam", "drafted", { title: "  " })] }))[0]).toEqual({ say: "readyMany", n: 1 });
    expect(teamNews(input({ rows: [manut(), row("kit", "working")], jobs: [job("a", "kit", "working", { title: " " })] }))[0]).toMatchObject({ on: null });
  });
});

describe("a team at rest", () => {
  it("is free when everyone is", () => {
    expect(says()).toEqual(["free", "nothing"]);
  });

  it("is not called free while one of them is paused alone or cannot be reached", () => {
    expect(says({ rows: [manut(), row("nam"), row("kit", "paused")] })).toEqual(["still", "nothing"]);
    expect(says({ rows: [manut(), row("nam"), row("kit", "offline")] })).toEqual(["still", "nothing"]);
  });

  it("says that Pause everyone holds, and still what was made before it", () => {
    const rows = [manut("paused"), row("nam", "paused"), row("kit", "paused")];
    expect(says({ rows, paused: true })).toEqual(["paused", "nothing"]);
    expect(says({ rows, paused: true, jobs: [job("a", "nam", "drafted")], asks: [approval("1", "nam")] })).toEqual(["paused", "ready", "yes"]);
  });

  it("has no news of a team that is Manut alone, or of none", () => {
    expect(says({ rows: [manut()] })).toEqual(["nothing"]);
    expect(says({ rows: [] })).toEqual(["nothing"]);
  });

  it("leaves the rest unsaid when something waits: the members who wait are not free", () => {
    expect(says({ rows: [manut(), row("nam", "needs"), row("kit")], asks: [approval("1", "nam")] })).toEqual(["yes"]);
  });
});

describe("what waits for the person", () => {
  it("counts what needs a yes, in every workspace, as the menu does", () => {
    expect(teamNews(input({ asks: [approval("1", "nam"), approval("2", "nam", "shop-b")] })).at(-1)).toEqual({ say: "yes", n: 2 });
  });

  it("names who asks when one question is all that waits", () => {
    const parts = teamNews(input({ rows: [manut(), row("nam", "needs"), row("kit")], asks: [question("q", "nam")] }));
    expect(parts.at(-1)).toEqual({ say: "question", who: { id: "nam", name: "Nam", status: "needs" }, ask: { bot: "nam", id: "q" } });
  });

  it("does not name a member for a question of another workspace, or of a chat that is no member's", () => {
    expect(teamNews(input({ asks: [question("q", "nam", "shop-b")] })).at(-1)).toEqual({ say: "waiting", n: 1 });
    expect(teamNews(input({ asks: [question("q", "session:abc")] })).at(-1)).toEqual({ say: "waiting", n: 1 });
  });

  it("does not call a question a yes", () => {
    expect(teamNews(input({ asks: [question("q", "nam"), approval("1", "kit")] })).at(-1)).toEqual({ say: "waiting", n: 2 });
    expect(teamNews(input({ asks: [question("q", "nam"), question("r", "kit")] })).at(-1)).toEqual({ say: "waiting", n: 2 });
  });
});

describe("a person who helps", () => {
  it("is told only what waits for them: the team is its owner's", () => {
    const rows = [manut(), row("nam", "working")];
    expect(says({ helping: true, rows })).toEqual([]);
    expect(says({ helping: true, rows, lost: true })).toEqual([]);
    expect(teamNews(input({ helping: true, rows, asks: [approval("1", "nam")] }))).toEqual([{ say: "waiting", n: 1 }]);
  });
});
