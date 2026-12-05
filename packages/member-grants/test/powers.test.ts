import { describe, expect, it } from "vitest";
import { DEFAULT_ROSTER, PRACTICE_DAYS, decide, mayChoose, newConnection, powersOf, standingAnswer, type Capability } from "../src";

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 10, 1, 9, 0);
// long after practice mode, so a write is not turned into a draft
const LATER = T0 + (PRACTICE_DAYS + 1) * DAY;

describe("a member's powers", () => {
  it("are the capabilities the roster lists for it, in order, and none for a member it does not have", () => {
    expect(powersOf("pim").map((c) => c.id)).toEqual(["draft_posts", "publish_posts"]);
    expect(powersOf("nobody")).toEqual([]);
  });

  it("stand as the rules answer them: a read is allowed and a write asks first, for every member of the roster", () => {
    for (const m of DEFAULT_ROSTER) {
      for (const c of m.capabilities) {
        const answer = decide(m.id, c.id, newConnection(T0), LATER).answer;
        expect(standingAnswer(c), `${m.id}.${c.id}`).toBe(answer);
      }
    }
  });

  it("can never be set to allowed for a write, which is why money and public posts always ask", () => {
    const writes = DEFAULT_ROSTER.flatMap((m) => m.capabilities).filter((c): c is Extract<Capability, { access: "write" }> => c.access === "write");
    expect(writes.length).toBeGreaterThan(0);
    for (const c of writes) {
      expect(mayChoose(c, "allowed"), c.id).toBe(false);
      expect(mayChoose(c, "ask"), c.id).toBe(true);
      expect(mayChoose(c, "never"), c.id).toBe(true);
    }
    // the two the flow names
    expect(writes.filter((c) => c.kind === "money" || c.kind === "public_post").every((c) => !mayChoose(c, "allowed"))).toBe(true);
  });

  it("can be allowed, asked about or never done for a read, which only makes or checks something inside the app", () => {
    const reads = DEFAULT_ROSTER.flatMap((m) => m.capabilities).filter((c) => c.access === "read");
    for (const c of reads) for (const answer of ["allowed", "ask", "never"] as const) expect(mayChoose(c, answer), `${c.id} ${answer}`).toBe(true);
  });
});
