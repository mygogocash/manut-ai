import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROSTER,
  MAX_NEVER_POWERS,
  mergeCharacterPowersToNever,
  parseStoredMemberChoices,
  parseWriteChoice,
} from "../src";

describe("fail-closed power parsing and merging (item 386b)", () => {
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
    const replyCaps = DEFAULT_ROSTER.find((m) => m.id === "nam")!.capabilities.filter((c) =>
      ["read_orders", "order_status", "reply_customers"].includes(c.id),
    );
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
