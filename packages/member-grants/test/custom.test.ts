import { describe, expect, it } from "vitest";
import {
  CUSTOM_MEMBER_JOB_KINDS,
  DEFAULT_ROSTER,
  MAX_NEVER_POWERS,
  canCustomMemberWork,
  capabilitiesForJobKind,
  decide,
  isCustomMemberJobKind,
  memberPowerStates,
  mergeCharacterPowersToNever,
  newConnection,
  offeredChoices,
  offeredNow,
  parseStoredMemberChoices,
  parseWriteChoice,
  PRACTICE_DAYS,
  primaryCapabilityForJobKind,
  rosterMemberForCustom,
  rosterWithCustomMembers,
  withChoice,
  writeCapabilityIdsForJobKind,
} from "../src";

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 10, 1, 9, 0);
const LATER = T0 + (PRACTICE_DAYS + 1) * DAY;

describe("custom members and fail-closed power parsing (item 386b)", () => {
  it("grounds every custom job kind strictly in DEFAULT_ROSTER capabilities and excludes books_sheet", () => {
    expect(CUSTOM_MEMBER_JOB_KINDS).toEqual(["reply", "post", "page", "price_sheet", "daily_summary"]);
    expect(isCustomMemberJobKind("books_sheet")).toBe(false);
    expect(isCustomMemberJobKind("pay_bills")).toBe(false);
    expect(isCustomMemberJobKind("draw_picture")).toBe(false);

    const rosterCapIds = new Set(DEFAULT_ROSTER.flatMap((m) => m.capabilities.map((c) => c.id)));
    for (const kind of CUSTOM_MEMBER_JOB_KINDS) {
      const caps = capabilitiesForJobKind(kind);
      expect(caps.length).toBeGreaterThan(0);
      expect(rosterCapIds.has(primaryCapabilityForJobKind(kind))).toBe(true);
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

  it("parses write choices and stored MemberChoices strictly fail-closed", () => {
    expect(parseWriteChoice("ask")).toBe("ask");
    expect(parseWriteChoice("never")).toBe("never");
    for (const bad of ["allowed", "auto", "asks_first", "yes", true, null, undefined, 1, {}]) {
      expect(parseWriteChoice(bad), String(bad)).toBeNull();
    }

    expect(parseStoredMemberChoices(undefined)).toEqual({ ok: true, choices: { never: [] } });
    expect(parseStoredMemberChoices({ never: ["reply_customers", "reply_customers"] })).toEqual({
      ok: true,
      choices: { never: ["reply_customers"] },
    });

    const malformed: unknown[] = [
      null,
      "never",
      [],
      {},
      { never: [], allowed: ["reply_customers"] },
      { never: "reply_customers" },
      { never: [123] },
      { never: [""] },
      { never: Array.from({ length: MAX_NEVER_POWERS + 1 }, (_, i) => `cap_${i}`) },
    ];
    for (const raw of malformed) {
      expect(parseStoredMemberChoices(raw), JSON.stringify(raw)).toEqual({ ok: false });
    }
  });

  it("merges structured custom member power flags fail-closed into never capability sets", () => {
    const replyCaps = capabilitiesForJobKind("reply");
    expect(writeCapabilityIdsForJobKind("reply")).toEqual(["reply_customers"]);
    expect(
      mergeCharacterPowersToNever(replyCaps, { externalWrites: "ask", shellCommands: "never", spendMoney: "never" }),
    ).toEqual([]);
    expect(
      mergeCharacterPowersToNever(replyCaps, { externalWrites: "never", shellCommands: "never", spendMoney: "never" }),
    ).toEqual(["reply_customers"]);
    // Even if a caller smuggled "allowed" past TypeScript, fail closed to never.
    expect(
      mergeCharacterPowersToNever(replyCaps, {
        externalWrites: "allowed" as unknown as "ask",
        shellCommands: "never",
        spendMoney: "never",
      }),
    ).toEqual(["reply_customers"]);
    // Extra per-capability never overrides also hold, while read caps are ignored.
    expect(
      mergeCharacterPowersToNever(
        replyCaps,
        { externalWrites: "ask", shellCommands: "never", spendMoney: "never" },
        ["read_orders", "reply_customers"],
      ),
    ).toEqual(["reply_customers"]);
  });
});
