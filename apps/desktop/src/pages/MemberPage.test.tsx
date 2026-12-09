// A team member's own page (MemberPage.tsx, memberJobs.ts; item 237l): its states drawn with react-dom/server, and the read of its
// jobs, which drops an answer that lands after another workspace is shown.
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import type { JobRow } from "../runtime/mission";
import { withoutTags } from "../withoutTags";
import { LOADING, type Load } from "./load";
import { MemberPageView, type MemberPageProps } from "./MemberPage";
import { lastJobs, MEMBER_JOBS_SHOWN, readMemberJobs } from "./memberJobs";
import { powerRows } from "./addMemberRules";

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
    // a read is allowed, a write asks first; nothing here is a control that changes one
    expect(has(html, "member-power-read_orders")).toBe(true);
    expect(words(html)).toContain("Read orders Allowed");
    expect(words(html)).toContain("Reply to customers Asks first");
    expect(html).not.toContain("<select");
    expect(html).not.toContain('type="checkbox"');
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
