import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROSTER,
  PRACTICE_DAYS,
  decide,
  memberPowerStates,
  newConnection,
  offeredChoices,
  offeredNow,
  withChoice,
} from "@manut/member-grants";
import {
  CUSTOM_MEMBER_JOB_KINDS,
  canCustomMemberWork,
  capabilitiesForJobKind,
  customJobMatchOrder,
  customJobSeedFor,
  isCustomMemberJobKind,
  jobLabelIdFor,
  primaryCapabilityForJobKind,
  rosterMemberForCustom,
  rosterWithCustomMembers,
  writeCapabilityIdsForJobKind,
} from "../src";

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 10, 1, 9, 0);
const LATER = T0 + (PRACTICE_DAYS + 1) * DAY;

describe("custom members grounded in shop-jobs register (item 386b)", () => {
  it("grounds every custom job kind strictly in DEFAULT_ROSTER capabilities and excludes books_sheet", () => {
    expect(CUSTOM_MEMBER_JOB_KINDS).toEqual(["reply", "post", "page", "price_sheet", "daily_summary"]);
    expect(isCustomMemberJobKind("books_sheet")).toBe(false);
    expect(isCustomMemberJobKind("pay_bills")).toBe(false);
    expect(isCustomMemberJobKind("draw_picture")).toBe(false);
    expect(jobLabelIdFor("price_sheet")).toBe("prices");
    expect(jobLabelIdFor("daily_summary")).toBe("summary");
    expect(jobLabelIdFor("books_sheet")).toBe("books");
    expect(jobLabelIdFor("unknown")).toBeNull();
    expect(customJobMatchOrder()).toEqual(["price_sheet", "daily_summary", "page", "post", "reply"]);

    const rosterCapIds = new Set(DEFAULT_ROSTER.flatMap((m) => m.capabilities.map((c) => c.id)));
    for (const kind of CUSTOM_MEMBER_JOB_KINDS) {
      const caps = capabilitiesForJobKind(kind);
      expect(caps.length).toBeGreaterThan(0);
      expect(rosterCapIds.has(primaryCapabilityForJobKind(kind))).toBe(true);
      expect(customJobSeedFor(kind)).toBeDefined();
      expect(writeCapabilityIdsForJobKind(kind)).toEqual(customJobSeedFor(kind)!.writeCapabilities);
      for (const cap of caps) {
        expect(rosterCapIds.has(cap.id), `${kind}.${cap.id}`).toBe(true);
        if (cap.access === "write") {
          expect(offeredChoices(cap)).toEqual(["ask", "never"]);
          expect(offeredNow(cap, "allowed")).toBe(false);
          expect(offeredNow(cap, "ask")).toBe(true);
          expect(offeredNow(cap, "never")).toBe(true);
        } else {
          expect(offeredChoices(cap)).toEqual([]);
          expect(offeredNow(cap, "ask")).toBe(false);
          expect(offeredNow(cap, "never")).toBe(false);
        }
      }
    }
  });

  it("gives talk-only custom members empty capabilities and never shadows built-in roster members", () => {
    expect(canCustomMemberWork({ jobKind: "reply" })).toBe(true);
    expect(canCustomMemberWork({ jobKind: undefined })).toBe(false);
    expect(canCustomMemberWork({ jobKind: null })).toBe(false);
    expect(canCustomMemberWork(null)).toBe(false);

    const talkOnly = rosterMemberForCustom({ id: "ch-talk-1" });
    expect(talkOnly.capabilities).toEqual([]);

    const roster = rosterWithCustomMembers([
      { id: "ch-mali-1", jobKind: "reply" },
      { id: "ch-talk-1" },
      // Attempt to shadow a built-in member is ignored fail-closed.
      { id: "nam", jobKind: "post" },
      // Duplicate custom id is ignored.
      { id: "ch-mali-1", jobKind: "daily_summary" },
    ]);

    expect(roster.find((m) => m.id === "nam")).toEqual(DEFAULT_ROSTER.find((m) => m.id === "nam"));
    expect(roster.find((m) => m.id === "ch-mali-1")?.capabilities.map((c) => c.id)).toEqual([
      "read_orders",
      "order_status",
      "reply_customers",
    ]);
    expect(roster.find((m) => m.id === "ch-talk-1")?.capabilities).toEqual([]);

    // Decide enforces custom member write powers strictly as ask or never, never allowed.
    expect(decide("ch-mali-1", "reply_customers", newConnection(T0), LATER, roster)).toEqual({
      answer: "ask",
      kind: "reply",
    });
    expect(
      decide("ch-mali-1", "reply_customers", newConnection(T0), LATER, roster, { never: ["reply_customers"] }),
    ).toEqual({
      answer: "refused",
      reason: "never",
    });

    // Updating powers via withChoice rejects "allowed" and read toggles on custom members.
    expect(withChoice(undefined, "ch-mali-1", "reply_customers", "allowed", roster)).toEqual({
      ok: false,
      reason: "not_offered",
    });
    expect(withChoice(undefined, "ch-mali-1", "read_orders", "never", roster)).toEqual({
      ok: false,
      reason: "not_offered",
    });
    expect(withChoice(undefined, "ch-mali-1", "reply_customers", "never", roster)).toEqual({
      ok: true,
      choices: { never: ["reply_customers"] },
    });

    const states = memberPowerStates("ch-mali-1", { never: ["reply_customers"] }, roster);
    expect(states.map((s) => [s.capability.id, s.answer, s.hasControl, s.choices])).toEqual([
      ["read_orders", "allowed", false, []],
      ["order_status", "allowed", false, []],
      ["reply_customers", "never", true, ["ask", "never"]],
    ]);
  });
});
