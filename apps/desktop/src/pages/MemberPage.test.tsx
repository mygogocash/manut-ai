// A team member's own page (MemberPage.tsx, memberJobs.ts; item 237l): its states drawn with react-dom/server, and the read of its
// jobs, which drops an answer that lands after another workspace is shown.
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { setLang, t } from "../i18n";
import type { JobRow } from "../runtime/mission";
import { withoutTags } from "../withoutTags";
import { LOADING, type Load } from "./load";
import { whenText } from "./job";
import { MemberPageView, type MemberPageProps } from "./MemberPage";
import { lastJobs, MEMBER_JOBS_SHOWN, readMemberJobs } from "./memberJobs";
import { powerRows } from "./addMemberRules";
import type { MemberStatus } from "./team";
import type { TeamLine } from "./teamLine";

const NOW = new Date(2026, 10, 24, 10, 0).getTime();
const job = (id: string, bot: string, at: number): JobRow => ({ id, title: `Job ${id}`, bot, stage: "checked", at });
const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const has = (html: string, id: string) => html.includes(`data-testid="${id}"`);

const props = (jobs: Load<JobRow[]>, over: Partial<MemberPageProps> = {}): MemberPageProps => ({
  member: { name: "nam", displayName: "Nam", role: "Customer replies", status: "idle" },
  powers: powerRows("nam"),
  jobs,
  nowMs: NOW,
  onBack: () => {},
  onMessage: () => {},
  onOpenJob: () => {},
  onRetry: () => {},
  ...over,
});
const draw = (p: MemberPageProps) => renderToString(<MemberPageView {...p} />);

beforeEach(() => setLang("en"));

describe("the member's page", () => {
  it("shows the role, the status, the powers read only and the last jobs", () => {
    const html = draw(props({ kind: "ready", value: [job("a", "nam", NOW / 1000 - 60)] }));
    expect(has(html, "member-page")).toBe(true);
    expect(words(html.slice(html.indexOf('data-testid="member-role"')))).toContain("Customer replies");
    expect(has(html, "member-status")).toBe(true);
    // plain sentences for every power: reads have no control, writes ask first, and nothing here renders a select or checkbox
    expect(has(html, "member-power-read_orders")).toBe(true);
    expect(words(html)).toContain("Nam can read orders.");
    expect(words(html)).toContain("Nam asks you first before replying to customers.");
    expect(html).not.toContain("<select");
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain('role="switch"');
    expect(has(html, "member-job")).toBe(true);
    expect(words(html)).toContain("Job a");
  });

  it("says the jobs could not be read when the read failed, never that there are none", () => {
    const html = draw(props({ kind: "unavailable", code: "internal", message: "boom" }));
    expect(has(html, "member-jobs-failed")).toBe(true);
    expect(has(html, "member-jobs-none")).toBe(false);
    expect(words(html)).toContain("Couldn't read Nam's jobs");
    expect(has(html, "member-jobs-retry")).toBe(true);
  });

  it("says there are no jobs when the read worked and found none", () => {
    const html = draw(props({ kind: "ready", value: [] }));
    expect(has(html, "member-jobs-none")).toBe(true);
    expect(has(html, "member-jobs-failed")).toBe(false);
    expect(words(html)).toContain("Nam has not done a job yet.");
  });

  it("says the newest work only was read, not that there are none, when older work may be missing", () => {
    const html = draw(props({ kind: "ready", value: [] }, { more: true }));
    expect(has(html, "member-jobs-older")).toBe(true);
    expect(has(html, "member-jobs-none")).toBe(false);
    expect(words(html)).toContain("Only the newest work was read, so older jobs by Nam may be missing.");
  });

  it("keeps one polite status region through loading, failure and an empty list, with Try again outside it", () => {
    for (const jobs of [LOADING, { kind: "unavailable", code: "internal", message: "x" }, { kind: "ready", value: [] }] as Load<JobRow[]>[]) {
      const html = draw(props(jobs));
      expect(html.match(/data-testid="member-jobs-status"/g)).toHaveLength(1);
      expect(html).toMatch(/role="status" aria-live="polite" data-testid="member-jobs-status"/);
      expect(html).not.toContain('role="alert"');
    }
    const failed = draw(props({ kind: "unavailable", code: "internal", message: "x" }));
    const region = failed.slice(failed.indexOf('data-testid="member-jobs-status"'));
    expect(region.slice(0, region.indexOf("</div>"))).not.toContain("member-jobs-retry");
  });

  it("says it is reading while the jobs load", () => {
    const html = draw(props(LOADING));
    expect(has(html, "member-jobs-loading")).toBe(true);
    expect(has(html, "member-jobs-none")).toBe(false);
  });

  it("says so for a member the roster has no powers for, and names no shop", () => {
    const html = draw(props(LOADING, { powers: powerRows("someone-new") }));
    expect(has(html, "member-powers-none")).toBe(true);
    expect(html.toLowerCase()).not.toContain("shop");
  });
});

// Item 359 (flows/team.md, "Open a member": "what it is doing now"; "A member with a failed job shows Needs a look in red words, with the
// reason on its page"). The line is the tile's own, decided once (teamLine.ts), so the page and the tile never disagree; the reason a
// failed job's steps give (memberWhy.ts) is drawn under it only for a member that needs a look.
describe("what the member is doing now, and why it needs a look (item 359)", () => {
  const as = (status: MemberStatus) => ({ name: "nam", displayName: "Nam", role: "Customer replies", status });
  /** The words of the element whose opening tag holds `mark`, from the end of that tag to the next `close`, or null when there is none. */
  const inner = (html: string, mark: string, close: string) => {
    const at = html.indexOf(mark);
    if (at < 0) return null;
    const from = html.indexOf(">", at) + 1;
    return words(html.slice(from, html.indexOf(close, from)));
  };
  /** The words inside the page's polite region for the line, and the quiet time beside it, which is outside that region. */
  const said = (html: string) => inner(html, 'class="mem-said"', "</div>");
  const meta = (html: string) => inner(html, 'data-testid="member-line-meta"', "</span>");
  const stuck = (reason: string): TeamLine => ({ kind: "stuck", reason });
  const draws = (status: MemberStatus, line: TeamLine | null, why?: Load<string | null> | null) => draw(props(LOADING, { member: as(status), line, ...(why !== undefined ? { why } : {}) }));

  it("says what the member is doing, and how long the turn has run beside it, outside the polite region", () => {
    const html = draws("working", { kind: "doing", text: "Replying to Khun Fon", since: NOW - 3 * 60_000 });
    expect(said(html)).toBe("Replying to Khun Fon");
    expect(meta(html)).toBe(t("unit.m", { n: 3 }));
    // the elapsed time moves with the clock: said in the region it would be read out at every step
    expect(html.indexOf('data-testid="member-line-meta"')).toBeGreaterThan(html.indexOf("</div>", html.indexOf('class="mem-said"')));
  });

  it("keeps one polite region for the line, there before there is anything in it, so a change is said once", () => {
    for (const line of [null, { kind: "idle", last: null } as TeamLine, { kind: "doing", text: "Writing", since: null } as TeamLine]) {
      const html = draws("idle", line);
      expect(html.match(/class="mem-said"/g)).toHaveLength(1);
      expect(html).toMatch(/<div role="status" aria-live="polite" class="mem-said">/);
    }
  });

  it("says nothing of its work for a member that has no line: the status already says all there is", () => {
    for (const status of ["offline", "checking"] as const) {
      const html = draws(status, null);
      expect(said(html)).toBe("");
      expect(has(html, "member-line-meta")).toBe(false);
    }
    // an idle member that has finished no job has nothing more to say than Free
    expect(said(draws("idle", { kind: "idle", last: null }))).toBe("");
  });

  it("says that a member at work with nothing to say of it is Working, and only how long it has run", () => {
    const html = draws("working", { kind: "doing", text: "", since: NOW - 90_000 });
    expect(said(html)).toBe("");
    expect(meta(html)).toBe(t("unit.m", { n: 1 }));
  });

  it("says what waits for the person, and how many more behind it", () => {
    const html = draws("needs", { kind: "asks", text: "Send the order list?", more: 2 });
    expect(said(html)).toBe("Send the order list?");
    expect(meta(html)).toBe(t("needs.more", { n: 2 }));
  });

  it("says that the member is paused, and by whom, when the runtime says", () => {
    expect(said(draws("paused", { kind: "paused", since: null }))).toBe("Paused. Starts nothing new.");
    expect(said(draws("paused", { kind: "paused", since: null, alone: true }))).toBe("Paused by you. Starts nothing new.");
  });

  it("says when the member's last job was, for one with nothing to do", () => {
    const last = NOW / 1000 - 3600;
    expect(said(draws("idle", { kind: "idle", last }))).toBe(`Nothing to do right now. Last job: ${whenText(last, NOW)}.`);
  });

  it("marks a member that needs a look, so its words can be red, and says why it stopped as the tile does", () => {
    const html = draws("stuck", stuck("The LINE sign-in ran out"));
    expect(html).toContain('data-kind="stuck"');
    expect(said(html)).toBe("The LINE sign-in ran out");
    // a turn that gave no reason says the tile's own words
    expect(said(draws("stuck", stuck("")))).toBe("The last job stopped part way.");
  });

  it("adds the reason a failed job's steps give, in the same region, for a member that needs a look", () => {
    const html = draws("stuck", stuck(""), { kind: "ready", value: "Not sent: the customer's number is missing" });
    expect(has(html, "member-why")).toBe(true);
    expect(said(html)).toBe("The last job stopped part way. Why: Not sent: the customer's number is missing");
  });

  it("does not say the same words twice", () => {
    const html = draws("stuck", stuck("The LINE sign-in ran out"), { kind: "ready", value: "The LINE sign-in ran out" });
    expect(has(html, "member-why")).toBe(false);
    expect(said(html)).toBe("The LINE sign-in ran out");
  });

  it("says no reason it has not read: while reading, when the read failed, when no step failed, and for a member that does not need a look", () => {
    const notRead: (Load<string | null> | null | undefined)[] = [LOADING, { kind: "unavailable", code: "internal", message: "x" }, { kind: "ready", value: null }, null, undefined];
    for (const why of notRead) {
      const html = draws("stuck", stuck("The LINE sign-in ran out"), why);
      expect(has(html, "member-why")).toBe(false);
      // what is already known stays said: a refused read of one more detail takes nothing back
      expect(said(html)).toBe("The LINE sign-in ran out");
    }
    // a reason read for a member that has since gone back to work is not drawn under its new line
    const working = draws("working", { kind: "doing", text: "Writing", since: null }, { kind: "ready", value: "Not sent" });
    expect(has(working, "member-why")).toBe(false);
  });

  it("is said in the other languages, with the reason inside the sentence's own words", () => {
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      const html = draws("stuck", stuck(""), { kind: "ready", value: "REASON" });
      expect(said(html), lang).toContain(t("member.why", { reason: "REASON" }));
      expect(t("member.why", { reason: "REASON" }), lang).toContain("REASON");
    }
  });
});

describe("a member's jobs", () => {
  it("keeps this member's, newest first, at the limit and no more", () => {
    const jobs = [...Array.from({ length: MEMBER_JOBS_SHOWN + 1 }, (_, i) => job(`n${i}`, "nam", 100 + i)), job("k", "kit", 999)];
    const shown = lastJobs(jobs, "nam");
    expect(shown).toHaveLength(MEMBER_JOBS_SHOWN);
    expect(shown[0].id).toBe(`n${MEMBER_JOBS_SHOWN}`);
    expect(shown.every((j) => j.bot === "nam")).toBe(true);
  });

  it("drops an answer that lands after another workspace is shown", async () => {
    let shown: string | null = "shop-a";
    let release!: (v: { jobs: JobRow[] }) => void;
    const slow = new Promise<{ jobs: JobRow[] }>((r) => (release = r));
    const read = readMemberJobs({ shop: "shop-a", member: "nam", ask: () => slow, shown: () => shown, latest: () => true });
    shown = "shop-b";
    release({ jobs: [job("a", "nam", 1)] });
    expect(await read).toBeNull();
  });

  it("drops an answer from a read that a later one replaced", async () => {
    const read = await readMemberJobs({ shop: "s", member: "nam", ask: async () => ({ jobs: [job("a", "nam", 1)] }), shown: () => "s", latest: () => false });
    expect(read).toBeNull();
  });

  it("reads nothing while a switch of workspace is unresolved, and drops an answer that lands during one", async () => {
    let asked = 0;
    const idle = await readMemberJobs({ shop: "s", member: "nam", ask: async () => (asked++, { jobs: [] }), shown: () => "s", latest: () => true, switching: () => true });
    expect(idle).toBeNull();
    expect(asked).toBe(0);
    let switching = false;
    const read = readMemberJobs({ shop: "s", member: "nam", ask: async () => ({ jobs: [job("a", "nam", 1)] }), shown: () => "s", latest: () => true, switching: () => switching });
    switching = true;
    expect(await read).toBeNull();
  });

  it("keeps the runtime's first-page marker: a partial read may be missing older jobs, a full page of this member's included", async () => {
    const ask = (older: "more" | "end") => async () => ({ jobs: [job("k", "kit", 5)], older });
    const base = { shop: "s", member: "nam", shown: () => "s", latest: () => true };
    expect(await readMemberJobs({ ...base, ask: ask("more") })).toEqual({ kind: "ready", value: [], more: true });
    expect(await readMemberJobs({ ...base, ask: ask("end") })).toEqual({ kind: "ready", value: [] });
    const full = Array.from({ length: MEMBER_JOBS_SHOWN }, (_, i) => job(`n${i}`, "nam", i));
    const r = await readMemberJobs({ ...base, ask: async () => ({ jobs: full, older: "more" as const }) });
    // Five matching jobs in a partial read do not prove they are the newest five (the API pages by creation, the page sorts by
    // movement), so the notice stays (CodeRabbit on #915).
    expect(r).toMatchObject({ kind: "ready", more: true });
  });

  it("returns a refusal as a refusal and not as an empty list", async () => {
    const read = await readMemberJobs({
      shop: "s",
      member: "nam",
      ask: () => Promise.reject(new Error("offline")),
      shown: () => "s",
      latest: () => true,
    });
    expect(read?.kind).toBe("unavailable");
  });
});
