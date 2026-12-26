// Unit tests for S4 dispute reminders, sleep-wake coalescing, workspace isolation, helper refusal, and zero network calls (item 390).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { HOUR_MS, parseBangkokTime } from "./deadlines";
import { MockDisputesHost } from "./host";
import { DisputeReminderEngine, formatReminderWords, planCaseReminder, type ReminderNotifier } from "./reminders";
import type { DisputeCaseInput } from "./types";

function sampleInput(over: Partial<DisputeCaseInput> = {}): DisputeCaseInput {
  return {
    marketplace: "shopee",
    step: "shopee_return_decision",
    orderNumber: "SHP-SECRET-998877",
    reason: "wrong_item",
    requestAt: "2026-12-26T09:00",
    returnSentAt: null,
    returnArrivedAt: "2026-12-26T10:00",
    staffAskedAt: null,
    manualDeadline: null,
    outcome: "open",
    amountSatang: 50_000,
    notes: "Canary buyer Somchai 089-555-0199",
    ...over,
  };
}

describe("dispute reminders and sleep-wake behavior", () => {
  beforeEach(() => setLang("en"));
  afterEach(() => vi.unstubAllGlobals());

  it("reminds once at creation, once at 24h left, and once at 6h left, never repeating and never leaking order number", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("S4 must make zero network requests");
    });
    vi.stubGlobal("fetch", fetchSpy);

    const host = new MockDisputesHost({});
    await host.save("ws-1", "owner", sampleInput());
    // Effective deadline: 2026-12-28 10:00 Bangkok.
    const deadlineMs = parseBangkokTime("2026-12-28T10:00")!;
    let clock = deadlineMs - 40 * HOUR_MS; // 40h left

    const delivered: { title: string; body: string; buckets: readonly string[] }[] = [];
    const notifier: ReminderNotifier = {
      async send(plan, words) {
        delivered.push({ title: words.title, body: words.body, buckets: plan.bucketsToMark });
        return true;
      },
    };
    const engine = new DisputeReminderEngine({
      host: () => host,
      notifier,
      now: () => clock,
      getScope: () => ({ workspace: "ws-1", owner: true }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });

    // 1. At 40h left: reminds at once ("now").
    expect(await engine.checkOnce()).toBe(1);
    expect(delivered).toHaveLength(1);
    expect(delivered[0].buckets).toEqual(["now"]);
    expect(delivered[0].title).toContain("Shopee");
    expect(delivered[0].body).toContain("Shopee");
    expect(delivered[0].title).not.toContain("SHP-SECRET-998877");
    expect(delivered[0].body).not.toContain("SHP-SECRET-998877");
    expect(delivered[0].body).not.toContain("Somchai");
    expect(delivered[0].body).not.toContain("089-555-0199");

    // Repeating at 39h left does nothing (idempotent second delivery).
    clock = deadlineMs - 39 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(0);
    expect(delivered).toHaveLength(1);

    // 2. At 23h left: reminds once for 24h bucket.
    clock = deadlineMs - 23 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(1);
    expect(delivered).toHaveLength(2);
    expect(delivered[1].buckets).toEqual(["24h"]);
    expect(delivered[1].body).toContain("23h");

    // Another tick at 20h left does nothing.
    clock = deadlineMs - 20 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(0);

    // 3. At 5h left: reminds once for 6h bucket.
    clock = deadlineMs - 5 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(1);
    expect(delivered).toHaveLength(3);
    expect(delivered[2].buckets).toEqual(["6h"]);
    expect(delivered[2].body).toContain("5h");

    // Another tick at 1h left or past due does nothing (all 3 buckets already delivered for this deadline).
    clock = deadlineMs - 1 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(0);
    clock = deadlineMs + 2 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("coalesces missed reminders when the computer was asleep into ONE reminder with the true time left, not a queue", async () => {
    const host = new MockDisputesHost({});
    await host.save("ws-1", "owner", sampleInput({ marketplace: "tiktok_shop", step: "tiktok_return_decision" }));
    const deadlineMs = parseBangkokTime("2026-12-28T10:00")!;
    let clock = deadlineMs - 36 * HOUR_MS; // 36h left

    const delivered: { title: string; body: string; buckets: readonly string[] }[] = [];
    const engine = new DisputeReminderEngine({
      host: () => host,
      notifier: {
        async send(plan, words) {
          delivered.push({ title: words.title, body: words.body, buckets: plan.bucketsToMark });
          return true;
        },
      },
      now: () => clock,
      getScope: () => ({ workspace: "ws-1", owner: true }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });

    // Initial "now" reminder sent at 36h left.
    expect(await engine.checkOnce()).toBe(1);
    expect(delivered).toHaveLength(1);

    // Computer sleeps for 32 hours — wakes with only 4 hours left (slept through BOTH 24h and 6h thresholds!).
    clock = deadlineMs - 4 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(1);
    expect(delivered).toHaveLength(2);
    expect(delivered[1].buckets).toEqual(["24h", "6h"]);
    expect(delivered[1].body).toContain("TikTok Shop");
    expect(delivered[1].body).toContain("4h");

    // Next tick right after waking delivers nothing else (no queue).
    expect(await engine.checkOnce()).toBe(0);
    expect(delivered).toHaveLength(2);
  });

  it("shows one past-due reminder with true overdue time if the computer slept past the deadline", async () => {
    const host = new MockDisputesHost({});
    await host.save("ws-1", "owner", sampleInput({ marketplace: "lazada", step: "lazada_return_decision" }));
    const deadlineMs = parseBangkokTime("2026-12-28T10:00")!;
    let clock = deadlineMs - 30 * HOUR_MS;

    const delivered: { body: string }[] = [];
    const engine = new DisputeReminderEngine({
      host: () => host,
      notifier: {
        async send(_plan, words) {
          delivered.push({ body: words.body });
          return true;
        },
      },
      now: () => clock,
      getScope: () => ({ workspace: "ws-1", owner: true }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });

    await engine.checkOnce();
    // Slept 32 hours -> woke 2 hours past the deadline.
    clock = deadlineMs + 2 * HOUR_MS;
    expect(await engine.checkOnce()).toBe(1);
    expect(delivered).toHaveLength(2);
    expect(delivered[1].body).toContain("Lazada");
    expect(delivered[1].body).toContain("2h");
    expect(delivered[1].body).toContain("passed");
  });

  it("resets reminders when a case's deadline is changed and skips unknown or closed cases", async () => {
    const host = new MockDisputesHost({});
    const saved = await host.save("ws-1", "owner", sampleInput());
    const d1 = parseBangkokTime("2026-12-28T10:00")!;
    let clock = d1 - 2 * HOUR_MS;

    const delivered: string[] = [];
    const engine = new DisputeReminderEngine({
      host: () => host,
      notifier: {
        async send(plan) {
          delivered.push(plan.deadlineIso);
          return true;
        },
      },
      now: () => clock,
      getScope: () => ({ workspace: "ws-1", owner: true }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });

    // Sends once for d1 (marks now, 24h, 6h).
    expect(await engine.checkOnce()).toBe(1);
    expect(await engine.checkOnce()).toBe(0);

    // Owner updates manual deadline to a new deadline d2 -> fresh reminder fires for d2.
    await host.save("ws-1", "owner", sampleInput({ id: saved.id, manualDeadline: "2026-12-30T15:00" }));
    expect(await engine.checkOnce()).toBe(1);
    expect(delivered).toHaveLength(2);
    expect(delivered[1]).not.toBe(delivered[0]);

    // Closing the case stops reminders immediately.
    const closed = await host.save("ws-1", "owner", sampleInput({ id: saved.id, outcome: "won", manualDeadline: "2026-12-31T15:00" }));
    expect(planCaseReminder(closed, clock)).toBeNull();
    expect(await engine.checkOnce()).toBe(0);

    // Unknown deadline produces no reminder.
    const unknown = await host.save(
      "ws-1",
      "owner",
      sampleInput({ step: "shopee_answer_request", returnArrivedAt: null, manualDeadline: null }),
    );
    expect(planCaseReminder(unknown, clock)).toBeNull();
  });

  it("refuses helper sessions and isolates workspaces completely", async () => {
    const host = new MockDisputesHost({});
    await host.save("ws-a", "owner", sampleInput({ orderNumber: "ORD-A" }));
    await host.save("ws-b", "owner", sampleInput({ orderNumber: "ORD-B" }));

    const listA = await host.list("ws-a", "owner");
    const listB = await host.list("ws-b", "owner");
    expect(listA.cases.map((c) => c.orderNumber)).toEqual(["ORD-A"]);
    expect(listB.cases.map((c) => c.orderNumber)).toEqual(["ORD-B"]);

    await expect(host.list("ws-a", "helper")).rejects.toThrow("owner_only");
    await expect(host.save("ws-a", "helper", sampleInput())).rejects.toThrow("owner_only");
    await expect(host.delete("ws-a", "helper", listA.cases[0].id)).rejects.toThrow("owner_only");

    // Reminder engine skips helper scope without reading or sending anything.
    const sendSpy = vi.fn(async () => true);
    const engine = new DisputeReminderEngine({
      host: () => host,
      notifier: { send: sendSpy },
      now: () => parseBangkokTime("2026-12-27T10:00")!,
      getScope: () => ({ workspace: "ws-a", owner: false }),
      onOpenCase: () => {},
      onCasesUpdated: () => {},
    });
    expect(await engine.checkOnce()).toBe(0);
    expect(sendSpy).not.toHaveBeenCalled();

    // Format words in Thai too: no polite particles and no order number.
    setLang("th");
    const th = formatReminderWords({ marketplace: "shopee", remainingMs: 5 * HOUR_MS });
    expect(th.title).toContain("Shopee");
    expect(th.body).toContain("5 ชม.");
    expect(th.body).not.toMatch(/ค่ะ|คะ|ครับ/);
  });
});
