// Item 300b (the owner, 4 Dec 2026): Practice's sample world is a small general business, a five-person design studio with
// clients, an inbox, invoices and a content calendar, so a person who comes from ChatGPT or runs any kind of small business
// sees themselves in it. It is no shop, and none of the first sample's names (Baan Mali, Ran Pa Noi, the candles, the
// parcels, the Shopee orders) is left in anything a person can read in Practice. Ids stay as they are (`practice:ran-pa-noi`).
import { describe, expect, it } from "vitest";
import {
  ACTIVITY_SEED, APPROVAL_SEED, BOT_SEED, CLARIFY_SEED, HISTORY_SEED, INTERVIEW_SEED, JOB_SEED, MEMORY_SEED, NORMAL_ANSWER,
  ROUTINE_SEED,
} from "./seed";
import { HELPED_INTRO, HELPED_REFUSAL, SHOPS_SAID, sampleAsks, sampleShops } from "./shops";
import { MockHost, MockRuntime } from "./index";

/** The first sample's words, and the word "shop" itself, as a whole word in any case. */
const OLD_WORLD = /\bshops?\b|shop['’]s|Baan Mali|Ran Pa Noi|candle|jasmine|parcel|Shopee|Carrier portal|Khun |12\.12|pre-order/i;

const T0 = 1_800_000_000;

/** What a person can read of a value, with the ids and keys left out (a key is not a sentence). */
const SLUG = /^[a-z0-9-]+(\/[a-z0-9-]+)*$/;
const words = (value: unknown) =>
  JSON.stringify(value, (key, v) => {
    if (/^(id|chat|job|qid|bot|who|kind|origins|shop)$/.test(key)) return undefined;
    // An activity item is a readable title ("Daily invoice summary") unless it is a branch-like slug ("kit/client-portal"), so
    // only the slug shape is an identifier and left out.
    if (key === "item" && typeof v === "string" && SLUG.test(v)) return undefined;
    if (key === "item" && typeof v !== "string") return undefined;
    return v;
  });

describe("Practice's sample world is a design studio", () => {
  it("finds the old words where they are, so the checks below mean something", () => {
    for (const s of ["Baan Mali", "your shop", "Khun Ploy", "a jasmine candle", "late parcels"]) expect(OLD_WORLD.test(s), s).toBe(true);
    for (const s of ["a workshop", "Studio website", "Northlight Studio"]) expect(OLD_WORLD.test(s), s).toBe(false);
    // The scan reads a readable activity item and skips a slug, so "Shop orders" as an item would be caught.
    expect(words({ item: "Shop orders" })).toMatch(OLD_WORLD);
    expect(words({ item: "kit/client-portal" })).toBe("{}");
  });

  it("has a team, chats, jobs, an activity log, routines and memory with none of the old words", () => {
    const seeds = { BOT_SEED, HISTORY_SEED, JOB_SEED, ACTIVITY_SEED, ROUTINE_SEED, MEMORY_SEED, APPROVAL_SEED, CLARIFY_SEED, INTERVIEW_SEED, NORMAL_ANSWER };
    for (const [name, value] of Object.entries(seeds)) expect(words(value), name).not.toMatch(OLD_WORLD);
  });

  it("names its helped workspace, its requests and what Manut says there without the old words", () => {
    const asks = sampleAsks("buddy", T0).map((a) => ({ command: a.ev.command, note: a.ev.passed_on?.note ?? "", workspace: a.shop.name }));
    expect(asks.map((a) => a.workspace)).toContain("Noi Photography");
    expect(words({ rows: sampleShops(), HELPED_INTRO, HELPED_REFUSAL, SHOPS_SAID, asks })).not.toMatch(OLD_WORLD);
  });

  it("keeps a money request among the sample asks, so a refund still waits for its owner as before", () => {
    const money = sampleAsks("buddy", T0).filter((a) => a.kind === "money");
    expect(money.length).toBeGreaterThanOrEqual(2);
    expect(money.some((a) => a.shop.role === "owner")).toBe(true);
    expect(money.some((a) => a.shop.role === "helper")).toBe(true);
    for (const a of money) {
      if (a.shop.role === "owner") expect(a.ev.choices, a.ev.command).toEqual(["once", "deny"]);
      // A helper never approves money directly: no choices, and the request can be passed on to the owner.
      else {
        expect(a.ev.choices, a.ev.command).toEqual([]);
        expect(a.ev.pass_on === true || a.ev.passed_on !== undefined, a.ev.command).toBe(true);
      }
    }
  });

  it("serves the sample sign-ins, books and people through the runtime without the old words", async () => {
    const rt = new MockRuntime(new MockHost({ now: () => T0 }));
    await rt.connect();
    const listed = await rt.request("connections.list", {});
    expect(words(listed)).not.toMatch(OLD_WORLD);
    expect(listed.signIns.map((s) => s.site)).toEqual(["Project board", "Accounting portal"]);
    expect(words(await rt.request("people.list", {}))).not.toMatch(OLD_WORLD);
  });
});
