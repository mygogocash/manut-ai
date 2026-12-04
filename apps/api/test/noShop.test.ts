// Item 300b (the owner, 4 Dec 2026: "never say shop to a person"): Manut AI is for anyone who works with AI and for
// businesses of any kind, so no sentence the API can put in front of a person says "shop". What a person reads reaches a
// screen in three ways: the sign-in email, the words of a request they are asked to approve, and the cards and briefs on
// LINE. Internal names (`shopId`, `shop_unavailable`, `/v1/shops`, `shop.created`) stay, so a text with no space in it
// (a key, a path, a code) is not read, and comments are cut out first.
import { describe, expect, it } from "vitest";
import { codeEmail } from "../src/email-code";
import { morningBriefMessage, ownerCardMessage } from "../src/owner-line-messages";

/** "shop", "shops" or "shop's" as a whole word, any case. "Shopee" and "workshop" are other words. */
const SHOP = /\bshop(?:s|'s|’s)?\b/i;

/** A token with a slash or an underscore is a route, a path or a code, not a word. */
const INTERNAL = /\S*[/_]\S*/g;

/** Every source file of the API, as text. */
const SOURCES = import.meta.glob("../src/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** The prose in a source file: its string and template literals with a space in them, comments removed first. */
function prose(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  const literals = code.match(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g) ?? [];
  // A template's `${...}` holds code, not words, so it is taken out before the words are read.
  return literals.map((l) => l.slice(1, -1).replace(/\$\{[^}]*\}/g, "")).filter((text) => /\s/.test(text));
}

describe("no sentence the API can show says shop", () => {
  it("finds the word where it is, so the checks below mean something", () => {
    for (const s of ["Change a shop setting", "SHOPS", "the shop's name", "the shop’s name"]) expect(SHOP.test(s), s).toBe(true);
    for (const s of ["Shopee Seller Centre", "a workshop", "shop_unavailable", "GET /v1/admin/pilot/shops"]) {
      expect(SHOP.test(prose(`const x = "${s} and more";`).join(" ").replace(INTERNAL, "")), s).toBe(false);
    }
    // Single-quoted text is prose too, so a label written that way cannot slip past.
    expect(prose("const label = 'Your shop here';")).toEqual(["Your shop here"]);
  });

  it("reads every source file, so a new one is covered too", () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(50);
    expect(Object.keys(SOURCES).some((path) => path.endsWith("/browser-writes.ts"))).toBe(true);
  });

  it("in any sentence in the source: the words of a request, an email, a card", () => {
    const found = Object.entries(SOURCES).flatMap(([path, source]) =>
      prose(source).filter((text) => SHOP.test(text.replace(INTERNAL, ""))).map((text) => `${path}: ${text}`));
    expect(found).toEqual([]);
  });

  it("in the sign-in email a person is sent", () => {
    const email = codeEmail("person@example.com", "123456", "key");
    expect(`${email.subject}\n${email.text}`).not.toMatch(SHOP);
  });

  it("in the card and the morning brief on LINE", () => {
    const card = ownerCardMessage({ shopName: "Northlight Studio", customerName: "Ploy", customerMessage: "Hi",
      replyText: "Hello", approvalUrl: "https://example.com/a" });
    const brief = morningBriefMessage({ shopName: "Northlight Studio",
      counts: { messages: 2, repliesSent: 1, repliesWaiting: 1, payments: 0 }, waitingUrl: "https://example.com/w" });
    expect(JSON.stringify([card, brief]).replace(/Northlight Studio/g, "")).not.toMatch(SHOP);
  });
});
