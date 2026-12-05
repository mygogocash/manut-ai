import { describe, expect, it, vi } from "vitest";
import { APPROVAL_LINK_TTL_MS, type GateShop, type ModelUsage, type PilotGate, type ReplyAction, type Routine, type RoutineRun,
  type RoutinesView, type Shop } from "../src/api";
import { formatBahtFixed } from "../src/format";
import { ageText, failedRunsOf, healthOf, linkEndsAt, waitingOf, waitingRepliesOf } from "../src/ops/console/health";
import {
  buildRows,
  filterRows,
  heldRow,
  nextSort,
  pageOf,
  readingOf,
  sortRows,
  type Reading,
  type Row,
  type ShopReading,
} from "../src/ops/console/rows";

const NOW = Date.parse("2026-12-04T07:00:00Z");

function run(status: RoutineRun["status"], at: string, reason?: string): RoutineRun {
  return { routineId: "r1", instant: at, status, ...(reason ? { reason } : {}), member: "ton", at };
}

function routine(id: string, lastRun: RoutineRun | null): Routine {
  return {
    id, name: `Routine ${id}`, action: "brief", trigger: { kind: "daily", at: "08:00" }, timeZone: "Asia/Bangkok",
    asksFirst: false, member: "ton", when: "Every day at 08:00", paused: false, next: null,
    createdAt: "2026-11-01T00:00:00.000Z", lastRun,
  };
}

function view(overrides: { paused?: boolean; routines?: Routine[] } = {}): RoutinesView {
  return {
    tenant: "t1",
    team: { paused: overrides.paused ?? false, since: overrides.paused ? "2026-12-04T05:00:00.000Z" : null, members: ["nam", "pim", "ton"] },
    routines: overrides.routines ?? [],
  };
}

function action(state: ReplyAction["state"], proposedAt: string): ReplyAction {
  return { taskId: "k", actionId: "a", messageId: "m", replyText: "never drawn", state, proposedAt, approvalUrl: "https://x.test/a" };
}

describe("a shop's state, from what its team's routines say", () => {
  it("is checking, never ok, until a read of its routines has answered", () => {
    expect(healthOf(null)).toEqual({ kind: "checking" });
  });

  it("is ok when no routine's newest run failed, and says how many failed otherwise", () => {
    expect(healthOf(view())).toEqual({ kind: "ok" });
    expect(healthOf(view({ routines: [routine("a", run("done", "2026-12-04T01:00:00.000Z")), routine("b", null)] }))).toEqual({ kind: "ok" });
    expect(healthOf(view({ routines: [routine("a", run("failed", "2026-12-04T01:00:00.000Z")), routine("b", run("failed", "2026-12-04T02:00:00.000Z"))] })))
      .toEqual({ kind: "failed", count: 2 });
  });

  it("counts a failed run only while it is the routine's newest, as the Routines page does", () => {
    // The routine failed once and has run well since, so its newest run is not a failure.
    expect(healthOf(view({ routines: [routine("a", run("done", "2026-12-04T03:00:00.000Z"))] }))).toEqual({ kind: "ok" });
    // Skipped and missed runs are not failures: they are the team being held, which the Routines page shows in its own words.
    expect(healthOf(view({ routines: [routine("a", run("skipped", "2026-12-04T03:00:00.000Z", "routine_paused")), routine("b", run("missed", "2026-12-04T03:00:00.000Z"))] })))
      .toEqual({ kind: "ok" });
  });

  it("says a paused team first, with since when, whatever failed before", () => {
    expect(healthOf(view({ paused: true, routines: [routine("a", run("failed", "2026-12-04T01:00:00.000Z"))] })))
      .toEqual({ kind: "paused", since: "2026-12-04T05:00:00.000Z" });
  });

  it("lists the failed runs newest first, each with its routine, and nothing else", () => {
    const failed = failedRunsOf(view({
      routines: [
        routine("old", run("failed", "2026-12-04T01:00:00.000Z", "messages_unavailable")),
        routine("fine", run("done", "2026-12-04T04:00:00.000Z")),
        routine("new", run("failed", "2026-12-04T02:00:00.000Z")),
        routine("none", null),
      ],
    }));
    expect(failed.map((entry) => entry.routineId)).toEqual(["new", "old"]);
    expect(failed[1]!.run.reason).toBe("messages_unavailable");
  });

  it("does not sort on a time that is not a time", () => {
    const failed = failedRunsOf(view({
      routines: [routine("odd", run("failed", "not a time")), routine("real", run("failed", "2026-12-04T02:00:00.000Z"))],
    }));
    expect(failed.map((entry) => entry.routineId)).toEqual(["real", "odd"]);
  });
});

describe("the replies waiting for their owner, by age", () => {
  it("counts only the proposed ones, and gives the oldest one's age, never a word of any reply", () => {
    const waiting = waitingOf([
      action("proposed", "2026-12-04T05:00:00.000Z"),
      action("proposed", "2026-12-04T06:30:00.000Z"),
      action("approved", "2026-12-03T05:00:00.000Z"),
      action("expired", "2026-12-02T05:00:00.000Z"),
    ], NOW);
    expect(waiting).toEqual({ count: 2, oldestMs: 2 * 60 * 60 * 1000 });
    expect(JSON.stringify(waiting)).not.toContain("never drawn");
  });

  it("is none when nothing waits, and an age never below nothing when a clock is behind", () => {
    expect(waitingOf([], NOW)).toEqual({ count: 0, oldestMs: null });
    expect(waitingOf([action("approved", "2026-12-04T05:00:00.000Z")], NOW)).toEqual({ count: 0, oldestMs: null });
    expect(waitingOf([action("proposed", "2026-12-04T08:00:00.000Z")], NOW)).toEqual({ count: 1, oldestMs: 0 });
  });

  it("goes by the state the API answered, not by the page's clock, which may be wrong", () => {
    // Proposed at 07:00 on 3 December, so by NOW's clock its link has just run out. The API tells that by its own clock at the read,
    // and answered it as proposed: it is counted, and a page whose clock is a day ahead does not hide the ones that wait.
    const lastDay = action("proposed", "2026-12-03T07:00:00.000Z");
    expect(waitingOf([lastDay], NOW)).toEqual({ count: 1, oldestMs: 24 * 60 * 60 * 1000 });
    expect(waitingOf([action("proposed", "2026-12-04T06:00:00.000Z")], NOW + 48 * 60 * 60 * 1000).count).toBe(1);
    expect(waitingOf([action("expired", "2026-12-03T06:00:00.000Z")], NOW)).toEqual({ count: 0, oldestMs: null });
  });

  it("lists the replies still waiting, oldest first, the same ones it counts and the very same objects", () => {
    const newer = action("proposed", "2026-12-04T06:30:00.000Z");
    const older = action("proposed", "2026-12-04T05:00:00.000Z");
    const expired = action("expired", "2026-12-03T06:59:00.000Z");
    const decided = action("approved", "2026-12-04T04:00:00.000Z");
    const given = [newer, decided, older, expired];
    const waiting = waitingRepliesOf(given);
    expect(waiting).toEqual([older, newer]);
    expect(waiting[0]).toBe(older);
    expect(waiting[1]).toBe(newer);
    expect(waitingOf(given, NOW).count).toBe(waiting.length);
    // The list it was given is left in the API's order.
    expect(given).toEqual([newer, decided, older, expired]);
    expect(waitingRepliesOf([])).toEqual([]);
  });

  it("says a reply's link stops working 24 hours after it was proposed, as the API's links do", () => {
    expect(APPROVAL_LINK_TTL_MS).toBe(24 * 60 * 60 * 1000);
    expect(linkEndsAt("2026-12-04T05:00:00.000Z")).toBe("2026-12-05T05:00:00.000Z");
    expect(linkEndsAt("2026-12-31T23:30:00.000Z")).toBe("2027-01-01T23:30:00.000Z");
  });

  it("writes an age the way the canvas does", () => {
    expect(ageText(0)).toBe("under 1 min");
    expect(ageText(59_000)).toBe("under 1 min");
    expect(ageText(40 * 60_000)).toBe("40 min");
    expect(ageText(5 * 60 * 60_000)).toBe("5 h");
    expect(ageText(47 * 60 * 60_000)).toBe("47 h");
    expect(ageText(72 * 60 * 60_000)).toBe("3 d");
    expect(ageText(-5)).toBe("under 1 min");
  });
});

describe("baht with two decimals, from satang", () => {
  it("always shows two decimals, so a column of figures lines up", () => {
    expect(formatBahtFixed(120400)).toBe("฿1,204.00");
    expect(formatBahtFixed(41250)).toBe("฿412.50");
    expect(formatBahtFixed(8800)).toBe("฿88.00");
    expect(formatBahtFixed(0)).toBe("฿0.00");
    expect(formatBahtFixed(5)).toBe("฿0.05");
  });

  it("shows a dash for a figure that is not a number, as the plain form does", () => {
    expect(formatBahtFixed(Number.NaN)).toBe("฿–");
  });
});

const SHOPS: Shop[] = [
  { tenant: "t1", name: "Northlight Studio", ownerName: "Fon", consent: true },
  { tenant: "t2", name: "Willow Tutoring", ownerName: "Dao", consent: false },
  { tenant: "t3", name: "ร้านกาแฟฝ้าย", ownerName: "Ploy", consent: true, selfServe: true },
];

function gateShop(tenant: string, overrides: Partial<GateShop>): GateShop {
  return { tenant, name: tenant, trialStartedAt: null, day: null, trialEnded: false, paid: false, paidSatang: 0, activeOnDay14: "not_yet", ...overrides };
}

const GATE: PilotGate = {
  asOf: "2026-12-04T07:00:00.000Z",
  rules: { trialDays: 14, priceSatang: 49900, activeWindowDays: 7 },
  shops: [
    gateShop("t1", { day: 5, trialStartedAt: "2026-11-30T00:00:00.000Z" }),
    gateShop("t2", { paid: true, paidAt: "2026-11-20T03:00:00.000Z", paidSatang: 49900, day: 20, trialEnded: true }),
    gateShop("t3", { selfServe: true }),
  ],
  cohort: { counted: 0, paid: { count: 0, percent: null, thresholdPercent: 25, met: false },
    active: { count: 0, percent: null, thresholdPercent: 50, met: false }, status: "not_enough_data" },
};

function usage(spent: number, cap: number, counts = 1): ModelUsage {
  return { tenant: "t", month: "2026-12", capSatang: cap, capSource: "default", capOverride: null, spentSatang: spent,
    spentMillisatang: spent * 1000, heldSatang: 0, heldMillisatang: 0, remainingSatang: cap - spent,
    counts: { ok: counts, failed: 0, unreadable: 0, abandoned: 0, refused: 0 }, tokens: { input: 0, output: 0 } };
}

const ok = <T,>(value: T): Reading<T> => ({ status: "ok", value, at: NOW });
const pending: Reading<never> = { status: "pending" };
const failed: Reading<never> = { status: "failed", error: new Error("no") };

const gateOk: Reading<PilotGate> = ok(GATE);

function readings(entries: Record<string, ShopReading>): Map<string, ShopReading> {
  return new Map(Object.entries(entries));
}

describe("a row's four facts, from the shop list, the gate and each shop's reads", () => {
  it("tells the plan from the gate, the spend from the meter and the state from the routines", () => {
    const rows = buildRows(SHOPS, gateOk, readings({
      t1: { usage: ok(usage(41250, 100000)), routines: ok(view()) },
      t2: { usage: ok(usage(120400, 200000)), routines: ok(view({ routines: [routine("a", run("failed", "2026-12-04T01:00:00.000Z"))] })) },
      t3: { usage: ok(usage(8800, 100000)), routines: ok(view({ paused: true })) },
    }));
    expect(rows.map((row) => row.name)).toEqual(["Northlight Studio", "Willow Tutoring", "ร้านกาแฟฝ้าย"]);
    expect(rows[0]!.plan).toEqual({ kind: "trial", day: 5, days: 14, paidSatang: 0, priceSatang: 49900 });
    expect(rows[1]!.plan).toEqual({ kind: "paid", at: "2026-11-20T03:00:00.000Z" });
    expect(rows[2]!.plan).toEqual({ kind: "not_started" });
    expect(rows[0]!.spend).toEqual({ kind: "ok", spentSatang: 41250, capSatang: 100000, level: "ok" });
    expect(rows[1]!.spend).toMatchObject({ kind: "ok", spentSatang: 120400, level: "half" });
    expect(rows.map((row) => row.state)).toEqual([{ kind: "ok" }, { kind: "failed", count: 1 }, { kind: "paused", since: "2026-12-04T05:00:00.000Z" }]);
    expect(rows.map((row) => row.selfServe)).toEqual([false, false, true]);
  });

  it("says a trial that ended unpaid, and how much of the price has come in", () => {
    const gate = ok<PilotGate>({ ...GATE, shops: [gateShop("t1", { day: 16, trialEnded: true, paidSatang: 20000 })] });
    const [row] = buildRows([SHOPS[0]!], gate, readings({}));
    expect(row!.plan).toEqual({ kind: "ended", day: 16, paidSatang: 20000, priceSatang: 49900 });
  });

  it("shows nothing as read before a read has answered: spend is pending and state is checking, never zero and never ok", () => {
    const rows = buildRows(SHOPS, pending, readings({}));
    for (const row of rows) {
      expect(row.plan).toEqual({ kind: "pending" });
      expect(row.spend).toEqual({ kind: "pending" });
      expect(row.state).toEqual({ kind: "checking" });
    }
  });

  it("calls a part that failed unreadable, and a state whose read failed is still checking, never ok", () => {
    const rows = buildRows(SHOPS, failed, readings({ t1: { usage: failed, routines: failed } }));
    expect(rows[0]!.plan).toEqual({ kind: "unreadable" });
    expect(rows[0]!.spend).toEqual({ kind: "unreadable" });
    expect(rows[0]!.state).toEqual({ kind: "checking" });
  });

  it("calls a shop the gate does not list unreadable rather than giving it a plan", () => {
    const gate = ok<PilotGate>({ ...GATE, shops: [GATE.shops[0]!] });
    const rows = buildRows(SHOPS, gate, readings({}));
    expect(rows[0]!.plan.kind).toBe("trial");
    expect(rows[1]!.plan).toEqual({ kind: "unreadable" });
  });

  it("does not draw an amount that is not whole satang as money", () => {
    const rows = buildRows([SHOPS[0]!, SHOPS[1]!, SHOPS[2]!], gateOk, readings({
      t1: { usage: ok(usage(12.5, 100000)), routines: pending },
      t2: { usage: ok(usage(-5, 100000)), routines: pending },
      t3: { usage: ok(usage(5, Number.NaN)), routines: pending },
    }));
    expect(rows.map((row) => row.spend)).toEqual([{ kind: "unreadable" }, { kind: "unreadable" }, { kind: "unreadable" }]);
  });

  it("carries nothing that could be a message or a customer's name", () => {
    const rows = buildRows(SHOPS, gateOk, readings({ t1: { usage: ok(usage(1, 2)), routines: ok(view()) } }));
    const text = JSON.stringify(rows);
    expect(text).not.toContain("Fon");
    expect(text).not.toContain("Dao");
    expect(Object.keys(rows[0]!).sort()).toEqual(["name", "plan", "selfServe", "spend", "state", "tenant"]);
  });
});

describe("a row as a page that cannot read draws it", () => {
  it("calls a plan and a spend that were never read unreadable, and leaves what was read, and what failed, as it was", () => {
    const rows = buildRows(SHOPS, gateOk, readings({
      t1: { usage: ok(usage(41250, 100000)), routines: ok(view()) },
      t2: { usage: failed, routines: failed },
    }));
    // t1 was read; t2's spend failed; t3 has no reading at all, so its spend is on its way as far as the rows can tell.
    expect(rows[2]!.spend).toEqual({ kind: "pending" });
    expect(heldRow(rows[0]!)).toEqual(rows[0]);
    expect(heldRow(rows[1]!)).toEqual(rows[1]);
    expect(heldRow(rows[2]!)).toEqual({ ...rows[2], spend: { kind: "unreadable" } });
    const unread = buildRows(SHOPS, pending, readings({}));
    for (const row of unread) {
      expect(heldRow(row)).toMatchObject({ plan: { kind: "unreadable" }, spend: { kind: "unreadable" } });
    }
  });

  it("keeps a state that is not known as Checking…, which is never ok, and does not change the row it was given", () => {
    const [row] = buildRows([SHOPS[0]!], pending, readings({}));
    const held = heldRow(row!);
    expect(held.state).toEqual({ kind: "checking" });
    expect(row!.plan).toEqual({ kind: "pending" });
    expect(row!.spend).toEqual({ kind: "pending" });
    expect(held).not.toBe(row);
  });
});

describe("a screen's own read, as a reading", () => {
  it("is pending until a read has answered, with no data and no error", () => {
    expect(readingOf({ data: null, error: null, loadedAt: null })).toEqual({ status: "pending" });
  });

  it("is ok with the time of the read once data has come in", () => {
    expect(readingOf({ data: "a", error: null, loadedAt: 1234 })).toEqual({ status: "ok", value: "a", at: 1234 });
  });

  it("is failed when the newest read failed, even though an earlier one left data: old figures are never drawn as the newest", () => {
    const error = new Error("down");
    expect(readingOf({ data: "a", error, loadedAt: 1234 })).toEqual({ status: "failed", error });
    expect(readingOf({ data: null, error, loadedAt: null })).toEqual({ status: "failed", error });
  });

  it("keeps data that has no time as read at 0, so it is never later than a real read", () => {
    expect(readingOf({ data: "a", error: null, loadedAt: null })).toEqual({ status: "ok", value: "a", at: 0 });
  });
});

function sampleRows(): Row[] {
  return buildRows(SHOPS, gateOk, readings({
    t1: { usage: ok(usage(41250, 100000)), routines: ok(view()) },
    t2: { usage: ok(usage(120400, 200000)), routines: ok(view({ routines: [routine("a", run("failed", "2026-12-04T01:00:00.000Z"))] })) },
    t3: { usage: pending, routines: ok(view({ paused: true })) },
  }));
}

describe("searching the shops by name", () => {
  it("keeps every row for nothing typed, or for spaces only", () => {
    expect(filterRows(sampleRows(), "")).toHaveLength(3);
    expect(filterRows(sampleRows(), "   ")).toHaveLength(3);
  });

  it("finds a name by any part of it, in any case, and ignores the spaces around what was typed", () => {
    expect(filterRows(sampleRows(), " WILLOW ").map((row) => row.name)).toEqual(["Willow Tutoring"]);
    expect(filterRows(sampleRows(), "i").map((row) => row.name)).toEqual(["Northlight Studio", "Willow Tutoring"]);
    expect(filterRows(sampleRows(), "กาแฟ").map((row) => row.name)).toEqual(["ร้านกาแฟฝ้าย"]);
  });

  it("finds a name the same way whatever casing locale the browser has, so a browser set to Turkish finds \"Willow Tutoring\" by \"WILLOW\" too", () => {
    // `toLocaleLowerCase()` with no locale follows the browser's, and in Turkish an "I" becomes a dotless "ı": "WILLOW" would be "wıllow"
    // and find nothing. A test cannot change the locale it runs in, so the method is made to do what it does in a browser set to Turkish.
    const lower = String.prototype.toLocaleLowerCase;
    const turkish = vi.spyOn(String.prototype, "toLocaleLowerCase").mockImplementation(function (this: string) {
      return lower.call(this, "tr");
    });
    try {
      expect(filterRows(sampleRows(), "WILLOW").map((row) => row.name)).toEqual(["Willow Tutoring"]);
      expect(filterRows(sampleRows(), "willow").map((row) => row.name)).toEqual(["Willow Tutoring"]);
    } finally {
      turkish.mockRestore();
    }
  });

  it("finds nothing for a name no shop has, and searches no owner's name", () => {
    expect(filterRows(sampleRows(), "xyz")).toEqual([]);
    expect(filterRows(sampleRows(), "Fon")).toEqual([]);
  });
});

describe("sorting by a column", () => {
  it("gives the rows as they came when there is no sort", () => {
    expect(sortRows(sampleRows(), null).map((row) => row.tenant)).toEqual(["t1", "t2", "t3"]);
  });

  it("orders by shop name, Thai names among them, and reverses it", () => {
    const rows = sampleRows();
    const ascending = sortRows(rows, { column: "shop", direction: "ascending" }).map((row) => row.name);
    // Where Thai falls among Latin names is the collation's own rule, so only the order within each script is pinned.
    expect(ascending.filter((name) => /^[A-Za-z]/.test(name))).toEqual(["Northlight Studio", "Willow Tutoring"]);
    expect(ascending).toHaveLength(3);
    expect(sortRows(rows, { column: "shop", direction: "descending" }).map((row) => row.name)).toEqual([...ascending].reverse());
  });

  it("orders by spend, with a spend not read last in both directions", () => {
    const rows = sampleRows();
    expect(sortRows(rows, { column: "month", direction: "ascending" }).map((row) => row.tenant)).toEqual(["t1", "t2", "t3"]);
    expect(sortRows(rows, { column: "month", direction: "descending" }).map((row) => row.tenant)).toEqual(["t2", "t1", "t3"]);
  });

  it("orders by state with what needs a person first, then paused, then ok", () => {
    const rows = sampleRows();
    expect(sortRows(rows, { column: "state", direction: "ascending" }).map((row) => row.tenant)).toEqual(["t2", "t3", "t1"]);
    expect(sortRows(rows, { column: "state", direction: "descending" }).map((row) => row.tenant)).toEqual(["t1", "t3", "t2"]);
  });

  it("orders by how far along the plan is: not started, the trial's days, then paid", () => {
    const rows = sampleRows();
    expect(sortRows(rows, { column: "plan", direction: "ascending" }).map((row) => row.tenant)).toEqual(["t3", "t1", "t2"]);
  });

  it("keeps rows with equal values in the order they came", () => {
    const same = buildRows(SHOPS, gateOk, readings({
      t1: { usage: ok(usage(100, 1000)), routines: ok(view()) },
      t2: { usage: ok(usage(100, 1000)), routines: ok(view()) },
      t3: { usage: ok(usage(100, 1000)), routines: ok(view()) },
    }));
    expect(sortRows(same, { column: "month", direction: "descending" }).map((row) => row.tenant)).toEqual(["t1", "t2", "t3"]);
  });

  it("does not change the rows it was given", () => {
    const rows = sampleRows();
    sortRows(rows, { column: "month", direction: "descending" });
    expect(rows.map((row) => row.tenant)).toEqual(["t1", "t2", "t3"]);
  });

  it("goes from ascending to descending to no sort on each press of one header, and starts again on another", () => {
    const first = nextSort(null, "shop");
    expect(first).toEqual({ column: "shop", direction: "ascending" });
    const second = nextSort(first, "shop");
    expect(second).toEqual({ column: "shop", direction: "descending" });
    expect(nextSort(second, "shop")).toBeNull();
    expect(nextSort(second, "month")).toEqual({ column: "month", direction: "ascending" });
  });
});

describe("paging a long table by fifty", () => {
  const items = Array.from({ length: 612 }, (_, i) => i + 1);

  it("gives the first fifty, with where they are in the whole", () => {
    const first = pageOf(items, 1);
    expect(first.items).toHaveLength(50);
    expect(first.items[0]).toBe(1);
    expect(first).toMatchObject({ page: 1, pageCount: 13, from: 1, to: 50, total: 612 });
  });

  it("gives a last page with what is left", () => {
    const last = pageOf(items, 13);
    expect(last.items).toHaveLength(12);
    expect(last).toMatchObject({ page: 13, from: 601, to: 612 });
  });

  it("holds a page past the end to the last, and one before the first to the first", () => {
    expect(pageOf(items, 99).page).toBe(13);
    expect(pageOf(items, 0).page).toBe(1);
    expect(pageOf(items, -3).page).toBe(1);
    expect(pageOf(items, Number.NaN).page).toBe(1);
  });

  it("is one empty page, from 0 to 0, when there is nothing", () => {
    expect(pageOf([], 1)).toEqual({ items: [], page: 1, pageCount: 1, from: 0, to: 0, total: 0 });
  });
});
