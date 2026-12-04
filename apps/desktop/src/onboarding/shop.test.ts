// The profile the first-run setup keeps on this computer: how a saved copy is read back, how an earlier version's copy
// (what a shop sold and where) is read into the new fields once, which members' templates fit which kinds of work, and
// how the account row names the person and their work.
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { accountLabel, cleanShop, EMPTY_SHOP, initialOf, KINDS, migratedShop, parseShop, SHOP_LIMITS, templatesFor, toggleIn } from "./shop";

const FON = { person: "Fon", shop: "Bright Studio", does: "Brand design", role: "Owner", kinds: ["writing", "customers"], members: ["nam"] };

describe("a saved profile", () => {
  it("reads back what was saved", () => {
    expect(parseShop(JSON.stringify(FON))).toEqual(FON);
  });

  it("is empty when nothing was saved or what was saved cannot be read", () => {
    for (const raw of [null, undefined, "", "{", "null", "[]", '"Baan Mali"', "42"]) expect(parseShop(raw), String(raw)).toEqual(EMPTY_SHOP);
  });

  it("keeps words without the spaces around them or the runs of spaces inside them", () => {
    const p = cleanShop({ person: "  Fon ", shop: "Bright \t  Studio\n", does: "  logos   and sites  ", role: " Owner " });
    expect(p).toMatchObject({ person: "Fon", shop: "Bright Studio", does: "logos and sites", role: "Owner" });
  });

  it("drops what is not text, and never keeps more than each field's limit, cutting between characters", () => {
    expect(cleanShop({ person: 7, shop: null, does: ["x"], role: {} })).toEqual(EMPTY_SHOP);
    const long = cleanShop({ shop: "ก".repeat(SHOP_LIMITS.shop + 5), person: "🙂".repeat(SHOP_LIMITS.person + 1) });
    expect(Array.from(long.shop)).toHaveLength(SHOP_LIMITS.shop);
    // an emoji is two UTF-16 units: a cut by units would leave half of one behind
    expect(long.person).toBe("🙂".repeat(SHOP_LIMITS.person));
  });

  it("keeps known kinds and members once each, in their own order", () => {
    expect(cleanShop({ kinds: ["coding", "cooking", "writing", "coding", 3] }).kinds).toEqual(["writing", "coding"]);
    expect(cleanShop({ kinds: [], members: ["ton", "kit", "buddy", "nam", "nam"] }).members).toEqual(["nam", "ton"]);
    expect(cleanShop({ kinds: "writing", members: "nam" })).toMatchObject({ kinds: [], members: [] });
  });
});

describe("an earlier version's copy", () => {
  it("turns what was sold and where into the line of what the person does, and the places into kinds of work", () => {
    const old = { person: "Fon", shop: "Baan Mali", sells: "Scented candles", places: ["shopee", "line", "facebook"], main: "line" };
    expect(cleanShop(old)).toEqual({ ...EMPTY_SHOP, person: "Fon", shop: "Baan Mali", does: "Scented candles (LINE, Shopee, Facebook)", kinds: ["customers", "marketing"] });
  });

  it("keeps whichever half it has", () => {
    expect(cleanShop({ shop: "Baan Mali", sells: "Candles", places: [], main: null })).toMatchObject({ does: "Candles", kinds: [] });
    expect(cleanShop({ shop: "Baan Mali", sells: "", places: ["lazada"], main: null })).toMatchObject({ does: "Lazada", kinds: ["customers"] });
    expect(cleanShop({ shop: "Baan Mali", sells: "", places: [], main: null })).toEqual({ ...EMPTY_SHOP, shop: "Baan Mali" });
  });

  it("is read the new way once it has a new field, so a person who cleared what they do does not get the old line back", () => {
    expect(cleanShop({ shop: "Baan Mali", sells: "Candles", does: "" }).does).toBe("");
  });

  it("is rewritten in the new shape once, and a copy already in it is left alone", () => {
    const old = JSON.stringify({ person: "Fon", shop: "Baan Mali", sells: "Candles", places: ["line"], main: "line" });
    const next = migratedShop(old);
    expect(JSON.parse(next!)).toEqual({ ...EMPTY_SHOP, person: "Fon", shop: "Baan Mali", does: "Candles (LINE)", kinds: ["customers"] });
    expect(migratedShop(next)).toBeNull();
    for (const raw of [null, "", "{", "[]", "42"]) expect(migratedShop(raw), String(raw)).toBeNull();
  });
});

describe("the kinds of work and the members that fit them", () => {
  it("offers seven kinds, writing first", () => {
    expect(KINDS).toEqual(["writing", "research", "documents", "customers", "marketing", "planning", "coding"]);
  });

  it("adds a pick in the list's order whatever order it came in, and a second press takes it out", () => {
    let kinds = toggleIn(KINDS, [], "coding");
    kinds = toggleIn(KINDS, kinds, "writing");
    expect(kinds).toEqual(["writing", "coding"]);
    expect(toggleIn(KINDS, kinds, "writing")).toEqual(["coding"]);
  });

  it("offers Nam for customers' messages, Pim for posts and writing, Ton for documents, and nobody for Buddy's own work", () => {
    expect(templatesFor(["customers"])).toEqual(["nam"]);
    expect(templatesFor(["marketing"])).toEqual(["pim"]);
    expect(templatesFor(["writing"])).toEqual(["pim"]);
    expect(templatesFor(["documents"])).toEqual(["ton"]);
    expect(templatesFor(["documents", "customers", "writing"])).toEqual(["nam", "pim", "ton"]);
    expect(templatesFor(["research", "planning", "coding"])).toEqual([]);
    expect(templatesFor([])).toEqual([]);
  });
});

describe("the account row's words", () => {
  afterEach(() => setLang("en"));

  it("names the person and their work as the canvas does, and says You for what it was not told", () => {
    setLang("en");
    expect(accountLabel({ person: "Fon", shop: "Baan Mali" })).toEqual({ name: "Fon, Baan Mali", initial: "F" });
    expect(accountLabel({ person: "", shop: "Baan Mali" })).toEqual({ name: "You, Baan Mali", initial: "Y" });
    expect(accountLabel({ person: "Fon", shop: "" })).toEqual({ name: "Fon", initial: "F" });
    expect(accountLabel(EMPTY_SHOP)).toEqual({ name: "You", initial: "Y" });
    expect(accountLabel({ person: "  ", shop: " " })).toEqual({ name: "You", initial: "Y" });
  });

  it("joins the two in each language's own way", () => {
    setLang("ja");
    expect(accountLabel({ person: "Fon", shop: "Baan Mali" }).name).toBe("Fon、Baan Mali");
    setLang("ko");
    expect(accountLabel({ person: "", shop: "Baan Mali" }).name).toBe("나, Baan Mali");
  });

  it("takes a name's first letter as its initial, a capital where the script has one", () => {
    expect(initialOf("fon")).toBe("F");
    expect(initialOf("Mint")).toBe("M");
    expect(initialOf("ฝน")).toBe("ฝ");
    // a Thai name that starts with a vowel written before its consonant takes the consonant, as Thai initials do
    expect(initialOf("เฟิร์น")).toBe("ฟ");
    expect(initialOf("ใบเตย")).toBe("บ");
    expect(initialOf("")).toBe("");
  });
});
