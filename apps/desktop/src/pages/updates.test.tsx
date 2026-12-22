// Manut's updates on the Manut page (item 333a), drawn from the state they are given as the other pages' tests draw theirs: each
// kind's one sentence in every language the dictionaries have, Kit's coding jobs from this Mac's lanes with no title, the newest
// twenty and then days with Show older, where a click goes, and the flow's states (two skeleton cards, all caught up, couldn't load
// with Try again). For a screen reader the feed is a list of articles named by member and time, and each post's way in is a button.
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang } from "../i18n";
import { CLOUD_KINDS, type UpdatePost } from "../runtime/updates";
import { UpdatesView, type UpdatesViewProps } from "./UpdatesPage";
import { dayLabel, destinationOf, itWasMe, kitPosts, layout, merged, readable, rememberItWasMe, sentence, UPDATES_SHOWN, whoOf } from "./updates";

const NOW = new Date(2026, 11, 5, 15, 0).getTime();
const HOUR = 3_600_000;
const BOTS = [
  { name: "buddy", display_name: "Manut" },
  { name: "ton", display_name: "Ton" },
  { name: "nam", display_name: "Nam" },
  { name: "kit", display_name: "Kit" },
];
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

const post = (over: Partial<UpdatePost> = {}): UpdatePost => ({ id: `upd-${Math.random().toString(36).slice(2)}`, kind: "job.done",
  member: "ton", at: NOW - HOUR, opens: { task: "worker-task-1" }, params: { taskId: "worker-task-1" }, ...over });

function draw(over: Partial<UpdatesViewProps>): string {
  const noop = () => {};
  return renderToString(
    <UpdatesView load={{ kind: "ready", value: { shop: "pilot:a", posts: [], next: null } }} kit={[]} bots={BOTS} nowMs={NOW}
      shown={UPDATES_SHOWN} reading={false} seen={new Set()} onOpen={noop} onOlder={noop} onRetry={noop} onBack={noop}
      onItWasMe={noop} {...over} />,
  );
}

function fakeStorage(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(), key: () => null, length: 0 } as Storage;
}

beforeEach(() => setLang("en"));
afterEach(() => {
  setLang("en");
  vi.unstubAllGlobals();
});

describe("what each post says", () => {
  it("is one fixed sentence a kind, filled with the member's name and counts, in every language", () => {
    const all = [...CLOUD_KINDS, "kit.done", "kit.stopped"] as const;
    for (const lang of LANGS) {
      setLang(lang);
      for (const kind of all) {
        const said = sentence(post({ kind, params: { count: 3, hours: 26, percent: 80 } }), "Ton");
        expect(said, `${lang} ${kind}`).not.toMatch(/mfeed\.|\{/);
      }
    }
    setLang("en");
    expect(sentence(post({ kind: "night.replied", member: "nam", params: { count: 3 } }), "Nam"))
      .toBe("Nam answered 3 order questions overnight, under your allowance.");
    expect(sentence(post({ kind: "budget.near", params: { percent: 80 } }), "Manut")).toBe("80% of this month's AI budget is used.");
    expect(whoOf(BOTS, { member: "manut" })).toBe("Manut");
  });

  it("says morning notes for quiet nights, answered plus waiting, waiting only, and failed replies in red words across all locales", () => {
    const cases: { params: Record<string, number>; en: string }[] = [
      { params: { count: 0 }, en: "Nobody wrote last night." },
      { params: { count: 2, waiting: 1 }, en: "Answered 2 last night. 1 is waiting for you." },
      { params: { count: 2, waiting: 3 }, en: "Answered 2 last night. 3 are waiting for you." },
      { params: { count: 0, waiting: 1 }, en: "1 is waiting for you from last night." },
      { params: { count: 0, waiting: 2 }, en: "2 are waiting for you from last night." },
      { params: { count: 0, failed: 1 }, en: "1 reply couldn't be confirmed last night. Open to check." },
      { params: { count: 2, waiting: 1, failed: 2 }, en: "Answered 2 last night. 1 is waiting for you. 2 replies couldn't be confirmed last night. Open to check." },
    ];
    for (const c of cases) {
      setLang("en");
      expect(sentence(post({ kind: "night.replied", member: "nam", params: c.params }), "Nam")).toBe(c.en);
      for (const lang of LANGS) {
        setLang(lang);
        const said = sentence(post({ kind: "night.replied", member: "nam", params: c.params }), "Nam");
        expect(said, `${lang} ${JSON.stringify(c.params)}`).not.toMatch(/mfeed\.|\{/);
        expect(said.length, `${lang} ${JSON.stringify(c.params)}`).toBeGreaterThan(0);
      }
    }
    setLang("en");
    const failedPost = post({ kind: "night.replied", member: "nam", opens: { routine: "rt-1" }, params: { routineId: "rt-1", count: 2, waiting: 1, failed: 1 } });
    const html = draw({ load: { kind: "ready", value: { shop: "pilot:a", posts: [failedPost], next: null } } });
    expect(html).toContain('class="mfeed-night-err"');
    expect(html).toContain('data-testid="upd-night-err"');
    expect(words(html)).toContain("Answered 2 last night. 1 is waiting for you.");
    expect(words(html)).toContain("1 reply couldn't be confirmed last night. Open to check.");
  });
});

describe("Kit's coding jobs on this Mac", () => {
  it("are a post for each lane whose turn ended, never its title, and nothing for one at work, asking, or only started", () => {
    const rows = [
      { id: "s1", status: "checked" as const, endedAt: NOW - 2 * HOUR, lastAt: NOW - HOUR, title: "Fix Khun Nok's order page" },
      { id: "s2", status: "failed" as const, lastAt: NOW - 3 * HOUR },
      { id: "s3", status: "working" as const, lastAt: NOW },
      { id: "s4", status: "needs_you" as const, lastAt: NOW },
      { id: "s5", status: "not_run" as const },
      // a session that started and whose turn the lane never saw end is no finished job
      { id: "s6", status: "not_run" as const, lastAt: NOW - 4 * HOUR },
      { id: "s7", status: "reverted" as const, endedAt: NOW - 4 * HOUR },
    ];
    const kit = kitPosts(rows);
    expect(kit.map((p) => [p.kind, p.member, p.opens, p.at])).toEqual([
      ["kit.done", "kit", { lane: "s1" }, NOW - 2 * HOUR],
      ["kit.stopped", "kit", { lane: "s2" }, NOW - 3 * HOUR],
    ]);
    // A turn that ended in an error while the session lives on is a stop, not a finished job.
    expect(kitPosts([{ id: "e1", status: "not_run", endedAt: NOW - HOUR, endedInError: true }]).map((p) => p.kind)).toEqual(["kit.stopped"]);
    // A turn the person stopped is not a finished job and no error stopped it, so it says nothing.
    expect(kitPosts([{ id: "i1", status: "checked", endedAt: NOW - HOUR, endedInterrupted: true }])).toEqual([]);
    expect(JSON.stringify(kit)).not.toContain("Khun Nok");
    expect(merged([post({ at: NOW - 90 * 60_000 })], kit).map((p) => p.kind)).toEqual(["job.done", "kit.done", "kit.stopped"]);
  });
});

describe("Yesterday and a failed session's stop", () => {
  it("is the preceding calendar date, even across a daylight-saving change", () => {
    const was = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      // 00:30 on 9 March 2026, an hour after the clocks went forward: 24 hours back is 23:30 on the 7th.
      const now = Date.UTC(2026, 2, 9, 4, 30);
      expect(dayLabel(Date.UTC(2026, 2, 9, 3, 30), now)).toBe("Yesterday");
      expect(dayLabel(Date.UTC(2026, 2, 8, 12, 0), now)).toBe("Yesterday");
      // 23:30 on the 7th is two calendar dates old
      expect(dayLabel(Date.UTC(2026, 2, 8, 4, 30), now)).not.toBe("Yesterday");
    } finally {
      if (was === undefined) delete process.env.TZ;
      else process.env.TZ = was;
    }
  });
  it("dates a failed session no earlier than its last message, but a turn that ended in an error by its own end", () => {
    expect(kitPosts([{ id: "f1", status: "failed", endedAt: NOW - 5 * HOUR, lastAt: NOW - HOUR }]).map((p) => p.at)).toEqual([NOW - HOUR]);
    expect(kitPosts([{ id: "f2", status: "failed", endedAt: NOW - HOUR }]).map((p) => p.at)).toEqual([NOW - HOUR]);
    expect(kitPosts([{ id: "e1", status: "not_run", endedAt: NOW - 2 * HOUR, lastAt: NOW - HOUR, endedInError: true }]).map((p) => p.at)).toEqual([NOW - 2 * HOUR]);
  });
});

describe("the list", () => {
  it("is twenty at most as one list, then days with Show older, with an older page the API has counted as more", () => {
    const few = Array.from({ length: 5 }, (_, i) => post({ at: NOW - i * HOUR }));
    expect(layout(few, UPDATES_SHOWN, false, NOW)).toMatchObject({ days: null, more: false });
    const many = Array.from({ length: 30 }, (_, i) => post({ at: NOW - i * 4 * HOUR }));
    const told = layout(many, UPDATES_SHOWN, false, NOW);
    expect(told.flat).toHaveLength(UPDATES_SHOWN);
    expect(told.more).toBe(true);
    expect(told.days!.map((d) => d.label).slice(0, 2)).toEqual(["Today", "Yesterday"]);
    expect(told.days!.flatMap((d) => d.posts)).toHaveLength(UPDATES_SHOWN);
    expect(layout(many, 40, false, NOW).more).toBe(false);
    expect(layout(few, UPDATES_SHOWN, true, NOW)).toMatchObject({ more: true });
  });

  it("holds Kit's posts back past the oldest cloud post read while the API has older ones, so none is shown above a later page", () => {
    const cloud = [post({ id: "c1", at: NOW - HOUR }), post({ id: "c2", at: NOW - 3 * HOUR })];
    const kit = kitPosts([{ id: "k1", status: "checked", endedAt: NOW - 2 * HOUR }, { id: "k2", status: "checked", endedAt: NOW - 5 * HOUR }]);
    expect(readable(cloud, true, kit).map((p) => p.id)).toEqual(["c1", "kit:k1", "c2"]);
    expect(readable(cloud, false, kit).map((p) => p.id)).toEqual(["c1", "kit:k1", "c2", "kit:k2"]);
    expect(readable([], false, kit)).toHaveLength(2);
  });

  it("opens what each post came from", () => {
    expect(destinationOf(post())).toEqual({ kind: "job", id: "worker-task-1" });
    expect(destinationOf(post({ kind: "routine.done", member: "pim", opens: { routine: "rt-1" } }))).toEqual({ kind: "routine", key: "pim:rt-1" });
    expect(destinationOf(post({ kind: "kit.done", member: "kit", opens: { lane: "s1" } }))).toEqual({ kind: "lane", id: "s1" });
    expect(destinationOf(post({ kind: "device.new", opens: { page: "people" } }))).toEqual({ kind: "people" });
    expect(destinationOf(post({ kind: "team.paused_long", opens: { page: "team" } }))).toEqual({ kind: "team" });
    expect(destinationOf(post({ kind: "budget.near", opens: { page: "budget" } }))).toEqual({ kind: "activity" });
  });
});

describe("the page's states", () => {
  it("shows two skeleton cards while it loads, and says so to a screen reader", () => {
    const html = draw({ load: { kind: "loading" } });
    expect(html).toContain('data-testid="upd-loading"');
    expect(html.match(/class="skel-row"/g)).toHaveLength(2);
    expect(words(html)).toContain("Loading updates");
  });

  it("is all caught up with nothing to say", () => {
    const html = draw({});
    expect(words(html)).toContain("All caught up. I'll post here when something's worth knowing.");
    expect(html).toMatch(/role="status"[^>]*data-testid="upd-empty"/);
  });

  it("says it could not load the updates, with Try again, and still shows Kit's posts from this Mac", () => {
    const pressed: string[] = [];
    const html = draw({ load: { kind: "unavailable", code: "unavailable", message: "down" }, kit: kitPosts([{ id: "s1", status: "checked", endedAt: NOW - HOUR }]),
      onRetry: () => pressed.push("retry") });
    expect(html).toMatch(/role="alert"[^>]*data-testid="upd-failed"/);
    expect(words(html)).toContain("Couldn't load updates");
    expect(html).toContain('data-testid="upd-retry"');
    expect(words(html)).toContain("Kit finished a coding job.");
    expect(html).not.toContain('data-testid="upd-empty"');
  });

  it("is a list of articles named by member and time, each with one button that opens it", () => {
    const at = new Date(2026, 11, 5, 9, 30);
    const html = draw({ load: { kind: "ready", value: { shop: "pilot:a", posts: [post({ at: at.getTime() })], next: null } } });
    expect(html).toMatch(/<ul class="mfeed-list"[^>]*><li class="mfeed-item"><article[^>]*aria-label="Ton, 09:30"/);
    expect(html).toMatch(/<button type="button" class="mfeed-open"[^>]*>Ton finished a job.<\/button>/);
    // React writes the attribute as dateTime; HTML reads attribute names without case.
    // The instant is the fixture's own in UTC, whatever zone the test runs in; the 09:30 shown is local.
    expect(html.toLowerCase()).toContain(`datetime="${at.toISOString().toLowerCase()}">09:30</time>`);
  });

  it("tells more than twenty by day, with Show older, which stays focusable while it reads", () => {
    const many = Array.from({ length: 25 }, (_, i) => post({ at: NOW - i * 3 * HOUR }));
    const html = draw({ load: { kind: "ready", value: { shop: "pilot:a", posts: many, next: null } }, reading: true });
    expect(html.match(/data-testid="upd-post"/g)).toHaveLength(UPDATES_SHOWN);
    expect(html).toMatch(/<section class="mfeed-day" aria-labelledby="upd-day-[^"]+"><h2 id="upd-day-[^"]+" class="mfeed-day-h">Today<\/h2>/);
    expect(html).toMatch(/<button type="button" class="btn mfeed-older" aria-disabled="true" aria-busy="true"/);
    expect(html).not.toContain('data-testid="upd-older-failed"');
  });

  it("says when an older page could not be read, keeping the posts it has and Show older to try again", () => {
    const many = Array.from({ length: 25 }, (_, i) => post({ at: NOW - i * 3 * HOUR }));
    const html = draw({ load: { kind: "ready", value: { shop: "pilot:a", posts: many, next: "upd-x" } }, olderFailed: true });
    expect(html).toMatch(/role="alert"[^>]*data-testid="upd-older-failed"/);
    expect(html.match(/data-testid="upd-post"/g)).toHaveLength(UPDATES_SHOWN);
    expect(html).toContain('data-testid="upd-older"');
  });

  it("asks once about a helper's new sign-in, with It was me and Sign it out, then rests", () => {
    const device = post({ id: "upd-dev", kind: "device.new", member: "manut", opens: { page: "people" }, params: { helperId: "helper-1" } });
    const value = { shop: "pilot:a", posts: [device], next: null };
    const asking = draw({ load: { kind: "ready", value } });
    expect(words(asking)).toContain("New sign-in: a helper signed in on a new device.");
    expect(asking).toContain('data-testid="upd-me"');
    expect(asking).toContain('data-testid="upd-out"');
    expect(asking).toContain("quiet-card");
    const rested = draw({ load: { kind: "ready", value }, seen: new Set(["upd-dev"]) });
    expect(rested).not.toContain('data-testid="upd-me"');
    expect(words(rested)).toContain("You said this was you.");
  });

  it("keeps It was me per shop on this Mac, and a storage that refuses only asks again", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    rememberItWasMe("pilot:a", "upd-1");
    expect([...itWasMe("pilot:a")]).toEqual(["upd-1"]);
    expect([...itWasMe("pilot:b")]).toEqual([]);
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); } });
    expect(() => rememberItWasMe("pilot:a", "upd-2")).not.toThrow();
    expect([...itWasMe("pilot:a")]).toEqual([]);
  });

  it("reads in every language", () => {
    for (const lang of LANGS) {
      setLang(lang);
      expect(words(draw({})), lang).not.toMatch(/mfeed\./);
    }
  });
});

// Manut's daily summary (item 333b): the owner's switch above the posts with its states, a summary post saying Manut's own words, and
// the one fixed line when the budget stopped it.
describe("the daily summary", () => {
  const SW = { on: false, hour: 8, minute: 0, timeZone: "Asia/Bangkok", language: "en" as const, maxDailySatang: 2 };
  const card = (over: Partial<NonNullable<UpdatesViewProps["summary"]>> = {}) =>
    draw({ summary: { summary: SW, saving: false, failed: false, onSet: () => {}, ...over } });

  it("is not drawn where it is not the person's: no switch means no card", () => {
    expect(draw({})).not.toContain('data-testid="upd-summary"');
  });

  it("is off by default, at 08:00, and says it spends nothing while off and at most what a day costs", () => {
    const html = card();
    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"[^>]*aria-label="Daily summary"/);
    expect(words(html)).toContain("Off: nothing is written or spent. Spends from your AI budget: at most");
    expect(html).toMatch(/<option value="8" selected="">08:00<\/option>/);
    expect(html).not.toContain('role="alert"');
  });

  it("on, says what it spends; saving, holds its controls; failed, says so", () => {
    const on = card({ summary: { ...SW, on: true, hour: 19, minute: 30 } });
    expect(on).toMatch(/role="switch"[^>]*aria-checked="true"/);
    expect(words(on)).not.toContain("Off:");
    expect(on).toMatch(/<option value="19" selected="">19:30<\/option>/);
    const saving = card({ saving: true });
    expect(saving).toContain('aria-busy="true"');
    expect(saving).toMatch(/role="switch"[^>]*disabled=""/);
    expect(saving).toMatch(/<select[^>]*disabled=""/);
    expect(words(card({ failed: true }))).toContain("Couldn't change the daily summary. Try again.");
    expect(words(card({ summary: { ...SW, maxDailySatang: null } }))).toContain("Spends from your AI budget.");
  });

  it("speaks every language the dictionaries have", () => {
    for (const lang of LANGS) {
      setLang(lang);
      expect(words(card({ failed: true })), lang).not.toMatch(/mfeed\.|\{/);
    }
  });

  it("says a summary's own words, and the budget's fixed line", () => {
    const summary = post({ kind: "summary", member: "manut", opens: { page: "team" }, params: { day: "2026-12-04" },
      text: "A calm day: two jobs done." });
    expect(sentence(summary, "Manut")).toBe("A calm day: two jobs done.");
    expect(destinationOf(summary)).toEqual({ kind: "team" });
    const skipped = post({ kind: "summary.skipped", member: "manut", opens: { page: "budget" }, params: { reason: "budget_used" } });
    expect(sentence(skipped, "Manut")).toBe("Skipped today's summary: the AI budget is used up.");
    expect(words(draw({ load: { kind: "ready", value: { shop: "pilot:a", posts: [summary], next: null } } })))
      .toContain("A calm day: two jobs done.");
  });
});
