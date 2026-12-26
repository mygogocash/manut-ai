// The second line of a member's row on the Team page: what they are doing, what waits for them, or why they are not at
// work, in the words of the design canvas's member states (StatesTeam.dc.html: Working, Needs you, Idle, Paused, Could
// not finish). It is decided from what the store and the runtime's jobs already hold, never from a number of its own.
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import type { JobRow } from "../runtime/mission";
import { WORKING, type Ask } from "../state/store";
import { lineWords, teamLine, type TeamLine } from "./teamLine";

const job = (over: Partial<JobRow> & { id: string }): JobRow => ({ title: "A job", bot: "nam", stage: "sent", at: 1_000, ...over });
const ask = (id: string, ts: number, command: string): Ask => ({ bot: "nam", ts, item: { kind: "approval", id, command, title: "", choices: ["once", "deny"], request_id: id } }) as unknown as Ask;
const base = { turn: null, asks: [], jobs: [], error: undefined, pausedSince: null };

afterEach(() => setLang("en"));

describe("what a member is doing", () => {
  it("is the running turn's own words and when the turn began", () => {
    expect(teamLine({ ...base, status: "working", turn: { status: "Drafting the post", startedAt: 5_000 } })).toEqual({ kind: "doing", text: "Drafting the post", since: 5_000 });
  });

  it("is the title of the member's running job when the turn says nothing, and nothing more than that they work when no job says it", () => {
    const running = job({ id: "j1", title: "Captions for the pre-order page", stage: "working", at: 3_000 });
    expect(teamLine({ ...base, status: "working", jobs: [job({ id: "j0", stage: "sent", at: 9_000 }), running] })).toEqual({ kind: "doing", text: "Captions for the pre-order page", since: null, job: "j1" });
    expect(teamLine({ ...base, status: "working", turn: { status: "", startedAt: 7_000 } })).toEqual({ kind: "doing", text: "", since: 7_000 });
    // a job Show older read is as it was then, so it does not name what they do now
    expect(teamLine({ ...base, status: "working", jobs: [{ ...running, older: true }] })).toEqual({ kind: "doing", text: "", since: null });
  });

  // Item 382c: the line and the job it names go together, since that job is what a press on it opens.
  it("names the job only when the job's title is what it says", () => {
    const running = job({ id: "j1", title: "Captions", stage: "working", at: 3_000 });
    expect(teamLine({ ...base, status: "working", turn: { status: "Drafting the post", startedAt: 5_000 }, jobs: [running] })).toEqual({ kind: "doing", text: "Drafting the post", since: 5_000 });
    // the words a turn found running on open carries are no words about the work, so the job's stand
    expect(teamLine({ ...base, status: "working", turn: { status: WORKING, startedAt: 5_000 }, jobs: [running] })).toEqual({ kind: "doing", text: "Captions", since: 5_000, job: "j1" });
  });

  it("says of Manut no title of a job, since Manut's list holds the tasks nobody has taken up", () => {
    const lying = job({ id: "j1", bot: "buddy", title: "Not taken up", stage: "working", at: 3_000 });
    expect(teamLine({ ...base, status: "working", jobs: [lying], lead: true })).toEqual({ kind: "doing", text: "", since: null });
    expect(teamLine({ ...base, status: "working", turn: { status: "Reading the mail", startedAt: 5_000 }, jobs: [lying], lead: true })).toEqual({ kind: "doing", text: "Reading the mail", since: 5_000 });
  });

  it("shows no password or key, in what a turn says or in a job's title, on whichever page the line is", () => {
    const text = (over: object) => (teamLine({ ...base, status: "working", ...over }) as Extract<TeamLine, { kind: "doing" }>).text;
    expect(text({ turn: { status: "Running curl -H password=hunter2", startedAt: 5_000 } })).toBe("Running curl -H password=••••");
    expect(text({ jobs: [job({ id: "j1", title: "Sign in with password=hunter2", stage: "working" })] })).toBe("Sign in with password=••••");
  });
});

describe("what waits for a member", () => {
  it("is the newest ask of theirs, with how many more wait behind it", () => {
    const asks = [ask("a", 100, "git push"), ask("b", 300, "pnpm test"), ask("c", 200, "ls")];
    expect(teamLine({ ...base, status: "needs", asks })).toEqual({ kind: "asks", text: "Allow `pnpm test`?", more: 2 });
    expect(teamLine({ ...base, status: "needs", asks: [asks[0]] })).toEqual({ kind: "asks", text: "Allow `git push`?", more: 0 });
  });

  // Item 381a: the whole message is on the card; a row says what it does with it, as the card's own first line does.
  it("is how the words go when the ask says so, every hidden character marked, never the message itself (item 381a)", () => {
    const sent = (how: string) => ({ ...ask("d", 400, "Send on LINE: \u201cYour order ships tomorrow.\u201d"), item: { ...ask("d", 400, "").item, command: "Send on LINE: \u201cYour order ships tomorrow.\u201d", how } }) as unknown as Ask;
    expect(teamLine({ ...base, status: "needs", asks: [sent("Send on LINE")] })).toEqual({ kind: "asks", text: "Send on LINE", more: 0 });
    const line = teamLine({ ...base, status: "needs", asks: [sent("Send on LI\u202eNE")] }) as Extract<TeamLine, { kind: "asks" }>;
    expect(line.text).not.toContain("\u202e");
    expect(line.text).toContain("Send on LI");
  });

  // CodeRabbit on #1308: these rows are in the menu of every page, so what the card masks they mask too.
  it("shows no password or key that the card would mask, in how the words go, in a title or in a question", () => {
    const item = (over: object): Ask => ({ ...ask("d", 400, ""), item: { ...ask("d", 400, "").item, ...over } });
    const text = (over: object) => (teamLine({ ...base, status: "needs", asks: [item(over)] }) as Extract<TeamLine, { kind: "asks" }>).text;
    expect(text({ how: "Sign in with password=hunter2" })).toBe("Sign in with password=••••");
    expect(text({ title: "Use password=hunter2 to sign in?" })).toBe("Use password=•••• to sign in?");
    expect(text({ kind: "clarify", question: "Is password=hunter2 still right?" })).toBe("Is password=•••• still right?");
  });
});

describe("why a member is not at work", () => {
  it("shows no password or key in the reason, not even one the cut would leave half of (CodeRabbit on #1308)", () => {
    const line = (error: string) => (teamLine({ ...base, status: "stuck", error }) as Extract<TeamLine, { kind: "stuck" }>).reason;
    expect(line("Refused: password=hunter2")).toBe("Refused: password=••••");
    // a password in an address is known by the @ after it, so one that was cut first would stand there half
    const address = `${"x".repeat(116)} postgres://admin:hunter2@db.example/shop`;
    expect(address.slice(0, 139)).toMatch(/admin:hunte$/);
    expect(line(address)).toBe(`${"x".repeat(116)} postgres://admin:••••@…`);
  });

  it("is when Pause everyone began, or only that they are paused when the runtime did not say", () => {
    expect(teamLine({ ...base, status: "paused", pausedSince: 4_000 })).toEqual({ kind: "paused", since: 4_000 });
    expect(teamLine({ ...base, status: "paused" })).toEqual({ kind: "paused", since: null });
    // A member the owner paused alone says so; Pause everyone over it says the wider pause.
    expect(teamLine({ ...base, status: "paused", pausedAlone: 3_000 })).toEqual({ kind: "paused", since: 3_000, alone: true });
    expect(teamLine({ ...base, status: "paused", pausedSince: 4_000, pausedAlone: 3_000 })).toEqual({ kind: "paused", since: 4_000 });
  });

  it("is the reason the last turn gave for stopping, its first line only and no longer than a line can show", () => {
    expect(teamLine({ ...base, status: "stuck", error: "  Shopee did not answer.\nRetried 3 times.  " })).toEqual({ kind: "stuck", reason: "Shopee did not answer." });
    const long = "x".repeat(300);
    const reason = (teamLine({ ...base, status: "stuck", error: long }) as Extract<TeamLine, { kind: "stuck" }>).reason;
    expect(reason.length).toBeLessThanOrEqual(140);
    expect(reason.endsWith("…")).toBe(true);
    expect(teamLine({ ...base, status: "stuck" })).toEqual({ kind: "stuck", reason: "" });
  });

  it("is when the last job finished for a member with nothing to do, not counting a job still open", () => {
    const jobs = [job({ id: "a", stage: "sent", at: 2_000 }), job({ id: "b", stage: "checked", at: 5_000 }), job({ id: "c", stage: "working", at: 9_000 }), job({ id: "d", stage: "proposed", at: 9_500 }), job({ id: "e", stage: "failed", at: 4_000 })];
    expect(teamLine({ ...base, status: "idle", jobs })).toEqual({ kind: "idle", last: 5_000 });
    expect(teamLine({ ...base, status: "idle", jobs: [...jobs, job({ id: "f", stage: "unconfirmed", at: 6_000 })] })).toEqual({ kind: "idle", last: 6_000 });
    expect(teamLine({ ...base, status: "idle", jobs: [jobs[2], jobs[3]] })).toEqual({ kind: "idle", last: null });
    expect(teamLine({ ...base, status: "idle" })).toEqual({ kind: "idle", last: null });
  });

  it("is nothing for a member the runtime cannot reach: the status already says so", () => {
    expect(teamLine({ ...base, status: "offline" })).toBeNull();
  });

  it("is nothing for a member whose agent is still starting: a line would guess a status the app does not know yet", () => {
    expect(teamLine({ ...base, status: "checking" })).toBeNull();
    // even with a turn, asks and jobs in the store, which belong to an earlier run of the agent
    expect(teamLine({ ...base, status: "checking", turn: { status: "Drafting", startedAt: 1_000 }, error: "old failure" })).toBeNull();
  });

  it("is nothing for a member whose jobs could not be read: the word says that, and an older read is no reason (item 381a)", () => {
    expect(teamLine({ ...base, status: "unread", jobs: [job({ id: "a", stage: "sent", at: 2_000 })] })).toBeNull();
  });
});

describe("the words of a line", () => {
  const NOW = new Date(2026, 10, 22, 12, 0, 0).getTime();
  const at = (h: number, m: number, day = 22) => new Date(2026, 10, day, h, m).getTime() / 1000;

  it("says what is being done with how long it has run, or only that the member works", () => {
    setLang("en");
    expect(lineWords({ kind: "doing", text: "Drafting the post", since: NOW - 38_000 }, NOW)).toEqual({ words: "Drafting the post", meta: "38s" });
    expect(lineWords({ kind: "doing", text: "", since: null }, NOW)).toEqual({ words: "Working now", meta: null });
  });

  it("says the ask's words and how many more wait", () => {
    setLang("en");
    expect(lineWords({ kind: "asks", text: "Allow `pnpm test`?", more: 2 }, NOW)).toEqual({ words: "Allow `pnpm test`?", meta: "+2 more" });
    expect(lineWords({ kind: "asks", text: "Allow `ls`?", more: 0 }, NOW)).toEqual({ words: "Allow `ls`?", meta: null });
  });

  it("says when the member was paused, with the day when it was another", () => {
    setLang("en");
    expect(lineWords({ kind: "paused", since: at(10, 30) }, NOW).words).toBe("Paused 10:30. Starts nothing new.");
    expect(lineWords({ kind: "paused", since: at(15, 10, 21) }, NOW).words).toBe("Paused Yesterday 15:10. Starts nothing new.");
    expect(lineWords({ kind: "paused", since: null }, NOW).words).toBe("Paused. Starts nothing new.");
    expect(lineWords({ kind: "paused", since: at(10, 30), alone: true }, NOW).words).toBe("Paused by you 10:30. Starts nothing new.");
  });

  it("says why the member stopped, or that the last job stopped part way when nobody said why", () => {
    setLang("en");
    expect(lineWords({ kind: "stuck", reason: "Shopee did not answer." }, NOW).words).toBe("Shopee did not answer.");
    expect(lineWords({ kind: "stuck", reason: "" }, NOW).words).toBe("The last job stopped part way.");
  });

  it("says when the last job was, or only that there is nothing to do", () => {
    setLang("en");
    expect(lineWords({ kind: "idle", last: at(9, 20) }, NOW).words).toBe("Nothing to do right now. Last job: 09:20.");
    expect(lineWords({ kind: "idle", last: at(15, 10, 21) }, NOW).words).toBe("Nothing to do right now. Last job: Yesterday 15:10.");
    expect(lineWords({ kind: "idle", last: null }, NOW).words).toBe("Nothing to do right now.");
  });
});
