// Item crfd: CodeRabbit's findings on merged #519 about the practice world's shop controls (src/api/practiceControls.ts). Each is a
// race or a boundary the real API closes, so the practice world has to close it too, or practice would show a removal succeeding
// where the real one refuses. The handler is driven directly with a clock the test moves.
import { describe, expect, it } from "vitest";
import { practiceControls } from "../src/api/practiceControls";
import { PRACTICE_SHOPS } from "../src/api/practiceOwner";
import type { WebShopCall } from "../src/api";

const OWNER = PRACTICE_SHOPS[0]!.id;
const F1 = "We close on the first Monday of every month.";

function world() {
  let at = Date.UTC(2026, 11, 6, 3, 0, 0);
  const handle = practiceControls(PRACTICE_SHOPS, () => at);
  const send = (route: WebShopCall["route"], fields?: Record<string, unknown>) => handle({ shop: OWNER, route, ...(fields ? { fields } : {}) });
  return { send, advance: (ms: number) => void (at += ms) };
}
const body = (a: { body: unknown }) => a.body as Record<string, any>;

/** Steps 1 and 2 of a fact's removal, answering the ask's id. */
async function approved(send: ReturnType<typeof world>["send"], id: string, text: string) {
  const opened = await send("POST /v1/web/memory/removal", { id, text });
  const ask = body(opened).request.id as string;
  await send("POST /v1/web/memory/removal/decision", { approval: ask, seenRevision: 1, approve: true });
  return ask;
}

describe("Remember", () => {
  it("confirms a waiting fact when the owner says the same words, and keeps already_known for a confirmed one", async () => {
    const { send } = world();
    const waiting = await send("POST /v1/web/memory/remember", { text: "Customers like replies that start with their name." });
    expect(waiting.status).toBe(200);
    expect(body(waiting)).toMatchObject({ id: "f3", status: "confirmed" });
    expect(body(await send("GET /v1/web/memory")).facts).toHaveLength(3);
    expect((await send("POST /v1/web/memory/remember", { text: "Customers like replies that start with their name." })).status).toBe(409);
    expect(body(await send("POST /v1/web/memory/remember", { text: F1 })).error).toBe("already_known");
  });

  // Item 364: practice refuses by shop-memory's own rule, as the API does (the numbers are made up).
  it("refuses words that look like a password, a card number or an ID number, keeping nothing", async () => {
    const { send } = world();
    // A copy, since the practice store answers with its own array and facts, which a refused change must not have touched.
    const before = structuredClone(body(await send("GET /v1/web/memory")).facts);
    const tried = [["Card 4111 1111 1111 1111", "looks_like_card_number"], ["ID 1-2345-67890-12-1", "looks_like_id_number"], ["Wifi password: cafe2026", "looks_like_password"]] as const;
    for (const [text, error] of tried) {
      const remembered = await send("POST /v1/web/memory/remember", { text });
      expect([remembered.status, body(remembered)]).toEqual([400, { error }]);
      const corrected = await send("POST /v1/web/memory/correct", { id: "f1", text });
      expect([corrected.status, body(corrected)]).toEqual([400, { error }]);
    }
    expect(body(await send("GET /v1/web/memory")).facts).toEqual(before);
  });
});

describe("Forget", () => {
  it("records the words the owner was shown when a correction lands while the ask opens", async () => {
    const { send } = world();
    const opening = send("POST /v1/web/memory/removal", { id: "f1", text: F1 });
    await send("POST /v1/web/memory/correct", { id: "f1", text: "We close on the second Monday." });
    const ask = body(await opening).request.id as string;
    await send("POST /v1/web/memory/removal/decision", { approval: ask, seenRevision: 1, approve: true });
    const got = await send("POST /v1/web/memory/forget", { id: "f1", approval: ask });
    expect(got).toEqual({ status: 409, body: { error: "fact_changed" } });
    expect(body(await send("GET /v1/web/memory")).facts.map((f: { id: string }) => f.id)).toContain("f1");
  });

  it("refuses a forget after its approval ran out, even though it was decided in time", async () => {
    const { send, advance } = world();
    const ask = await approved(send, "f1", F1);
    advance(10 * 60_000 + 1);
    expect(await send("POST /v1/web/memory/forget", { id: "f1", approval: ask })).toEqual({ status: 410, body: { error: "approval_expired" } });
    expect(body(await send("GET /v1/web/memory")).facts.map((f: { id: string }) => f.id)).toContain("f1");
  });

  it("forgets before the deadline", async () => {
    const { send, advance } = world();
    const ask = await approved(send, "f1", F1);
    advance(9 * 60_000);
    expect((await send("POST /v1/web/memory/forget", { id: "f1", approval: ask })).status).toBe(200);
  });

  it("does not bring a fact back when two forgets overlap", async () => {
    const { send } = world();
    const one = await approved(send, "f1", F1);
    const two = await approved(send, "f2", "Free delivery above 500 baht inside Chiang Mai.");
    const [a, b] = await Promise.all([
      send("POST /v1/web/memory/forget", { id: "f1", approval: one }),
      send("POST /v1/web/memory/forget", { id: "f2", approval: two }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(body(await send("GET /v1/web/memory")).facts.map((f: { id: string }) => f.id)).toEqual(["f3"]);
    expect(body(await send("GET /v1/web/memory")).forgottenCount).toBe(2);
  });
});

describe("A routine's removal", () => {
  async function asked(send: ReturnType<typeof world>["send"], routineId = "practice-rt-books", name = "Monthly books") {
    const opened = await send("POST /v1/web/routines/removal", { routineId, name });
    return body(opened).request.id as string;
  }

  it("is refused without an approval, as the API refuses it, and removes nothing", async () => {
    const { send } = world();
    expect((await send("POST /v1/web/routines/remove", { routineId: "practice-rt-books" })).status).toBe(404);
    const ask = await asked(send);
    expect(await send("POST /v1/web/routines/remove", { routineId: "practice-rt-books", approval: ask })).toEqual({ status: 409, body: { error: "approval_required" } });
    expect(body(await send("GET /v1/web/routines")).routines).toHaveLength(3);
  });

  it("names the routine the owner was shown, and refuses other words", async () => {
    const { send } = world();
    expect(await send("POST /v1/web/routines/removal", { routineId: "practice-rt-books", name: "Other" })).toEqual({ status: 409, body: { error: "routine_changed" } });
    expect(await send("POST /v1/web/routines/removal", { routineId: "nope", name: "x" })).toEqual({ status: 404, body: { error: "not_found" } });
  });

  it("removes with the owner's yes once, and only for the routine the ask names", async () => {
    const { send } = world();
    const ask = await asked(send);
    await send("POST /v1/web/routines/removal/decision", { approval: ask, seenRevision: 1, approve: true });
    expect(await send("POST /v1/web/routines/remove", { routineId: "practice-rt-brief", approval: ask })).toEqual({ status: 409, body: { error: "approval_mismatch" } });
    expect(await send("POST /v1/web/routines/remove", { routineId: "practice-rt-books", approval: ask })).toEqual({ status: 200, body: { removed: "practice-rt-books" } });
    expect(body(await send("GET /v1/web/routines")).routines.map((r: { id: string }) => r.id)).toEqual(["practice-rt-brief", "practice-rt-night"]);
    expect((await send("POST /v1/web/routines/remove", { routineId: "practice-rt-books", approval: ask })).status).toBe(404);
  });

  it("is refused after Keep, and after the approval ran out", async () => {
    const { send, advance } = world();
    const kept = await asked(send);
    await send("POST /v1/web/routines/removal/decision", { approval: kept, seenRevision: 1, approve: false });
    expect(await send("POST /v1/web/routines/remove", { routineId: "practice-rt-books", approval: kept })).toEqual({ status: 409, body: { error: "approval_declined" } });
    const late = await asked(send, "practice-rt-brief", "Morning summary");
    await send("POST /v1/web/routines/removal/decision", { approval: late, seenRevision: 1, approve: true });
    advance(10 * 60_000 + 1);
    expect(await send("POST /v1/web/routines/remove", { routineId: "practice-rt-brief", approval: late })).toEqual({ status: 410, body: { error: "approval_expired" } });
    expect(body(await send("GET /v1/web/routines")).routines).toHaveLength(3);
  });
});
