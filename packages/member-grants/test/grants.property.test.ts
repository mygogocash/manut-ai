import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { APPROVAL_KINDS } from "@manut/approval-core";
import { propertyOptions } from "../../../test/property-options";
import { KIT_ACTIONS, KIT_LEVELS, decide, kitDecide, kitLevelOf, newConnection, type Roster } from "../src";

const time = fc.integer({ min: 0, max: 2_000_000_000_000 });
const text = fc.string({ unit: "binary", minLength: 1, maxLength: 50 });
const action = fc.constantFrom(...KIT_ACTIONS);
const level = fc.constantFrom(...KIT_LEVELS);
const changed = ["edit", "change", "install", "delete", "push", "live", "unknown"] as const;

describe("grants never widen through data or kept rules", () => {
  it("every generated write asks or drafts, even when roster data claims it is allowed", () => {
    fc.assert(fc.property(text, text, fc.constantFrom(...APPROVAL_KINDS), fc.boolean(), time, (member, capability, kind, needsConnection, now) => {
      const advertised = { id: capability, access: "write" as const, kind, needsConnection, allowed: true };
      const roster: Roster = [{ id: member, capabilities: [advertised] }];
      const result = decide(member, capability, newConnection(now), now, roster);
      expect(result).toEqual({ answer: needsConnection ? "draft_only" : "ask", kind });
    }), propertyOptions);
  });

  it("unknown approval kinds never acquire a grant", () => {
    fc.assert(fc.property(text.filter((s) => !(APPROVAL_KINDS as readonly string[]).includes(s)), time, (kind, now) => {
      const roster = [{ id: "nam", capabilities: [{ id: "job", access: "write", kind, needsConnection: false }] }] as unknown as Roster;
      expect(decide("nam", "job", null, now, roster)).toEqual({ answer: "refused", reason: "unknown_kind" });
    }), propertyOptions);
  });

  it("moving a job to another member never grants it to the old one", () => {
    fc.assert(fc.property(text.filter((s) => s !== "kit"), time, (owner, now) => {
      const roster: Roster = [{ id: "kit", capabilities: [] }, { id: owner, capabilities: [{ id: "run_command", access: "write", kind: "command", needsConnection: true }] }];
      for (const stop of KIT_LEVELS) {
        expect(kitDecide({ action: "push", outside: false, alwaysAllowed: true }, stop, newConnection(now, 0), now, roster)).toEqual({ answer: "not_my_job", member: owner });
      }
    }), propertyOptions);
  });

  it("outside steps stay blocked at every dial position, with any kept rule", () => {
    fc.assert(fc.property(action, level, fc.boolean(), time, (step, stop, alwaysAllowed, now) => {
      expect(kitDecide({ action: step, outside: true, alwaysAllowed }, stop, newConnection(now, 0), now)).toEqual({ answer: "blocked", reason: "outside_project" });
    }), propertyOptions);
  });

  it("secret-bearing writes never go alone or gain an Always rule", () => {
    fc.assert(fc.property(fc.constantFrom(...changed), level, fc.boolean(), time, (step, stop, alwaysAllowed, now) => {
      expect(kitDecide({ action: step, outside: false, holdsSecret: true, alwaysAllowed }, stop, newConnection(now, 0), now)).toEqual({ answer: "ask", kind: "command", mayAlwaysAllow: false });
    }), propertyOptions);
  });

  it("live and unreadable actions always ask even if a roster calls Kit's job a read", () => {
    fc.assert(fc.property(fc.constantFrom("live", "unknown"), level, time, (step, stop, now) => {
      const roster: Roster = [{ id: "kit", capabilities: [{ id: "run_command", access: "read", needsConnection: true }] }];
      expect(kitDecide({ action: step, outside: false, alwaysAllowed: true }, stop, newConnection(now, 0), now, roster)).toEqual({ answer: "ask", kind: "command", mayAlwaysAllow: false });
    }), propertyOptions);
  });

  it("practice cannot be widened by a dial position or saved rule", () => {
    fc.assert(fc.property(fc.constantFrom(...changed), level, time, fc.integer({ min: 0, max: 259_199_999 }), (step, stop, connectedAt, elapsed) => {
      expect(kitDecide({ action: step, outside: false, alwaysAllowed: true }, stop, newConnection(connectedAt), connectedAt + elapsed)).toEqual({ answer: "draft_only", kind: "command" });
    }), propertyOptions);
  });

  it("removing a connection never grants an action", () => {
    fc.assert(fc.property(action, level, time, (step, stop, now) => {
      expect(kitDecide({ action: step, outside: false, alwaysAllowed: true }, stop, { ...newConnection(now, 0), connected: false }, now)).toEqual({ answer: "not_connected" });
    }), propertyOptions);
  });

  it("unknown persisted dial values always fall back to the lowest position", () => {
    fc.assert(fc.property(fc.jsonValue().filter((value) => !(KIT_LEVELS as readonly unknown[]).includes(value)), (value) => {
      expect(kitLevelOf(value)).toBe("asks_every_time");
    }), propertyOptions);
  });
});
