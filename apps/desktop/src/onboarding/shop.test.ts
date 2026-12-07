// The shop profile the first-run setup keeps on this computer: how a saved copy is read back, how places are picked,
// and how the account row names the person and the shop.
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { accountLabel, CHANNELS, cleanShop, DOES, EMPTY_SHOP, initialOf, keepMain, NAME_LIMIT, parseShop, SHOP_LIMITS, toggleIn, togglePlace } from "./shop";

const FON = { person: "Fon", shop: "Northlight Studio", sells: "Scented candles and soap", does: ["products", "food"], places: ["line", "shopee"], main: "line" };

describe("a saved shop profile", () => {
  it("reads back what was saved", () => {
    expect(parseShop(JSON.stringify(FON))).toEqual(FON);
  });

  it("is empty when nothing was saved or what was saved cannot be read", () => {
    for (const raw of [null, undefined, "", "{", "null", "[]", '"Northlight Studio"', "42"]) expect(parseShop(raw), String(raw)).toEqual(EMPTY_SHOP);
  });

  it("keeps words without the spaces around them or the runs of spaces inside them", () => {
    const p = cleanShop({ person: "  Fon ", shop: "Northlight \t  Studio\n", sells: "  candles   and soap  " });
    expect(p).toMatchObject({ person: "Fon", shop: "Northlight Studio", sells: "candles and soap" });
  });

  it("drops what is not text, and never keeps more than each field's limit, cutting between characters", () => {
    expect(cleanShop({ person: 7, shop: null, sells: ["x"] })).toEqual(EMPTY_SHOP);
    const long = cleanShop({ shop: "ก".repeat(SHOP_LIMITS.shop + 5), person: "🙂".repeat(SHOP_LIMITS.person + 1) });
    expect(Array.from(long.shop)).toHaveLength(SHOP_LIMITS.shop);
    // an emoji is two UTF-16 units: a cut by units would leave half of one behind
    expect(Array.from(long.person)).toHaveLength(SHOP_LIMITS.person);
    expect(long.person).toBe("🙂".repeat(SHOP_LIMITS.person));
  });

  it("keeps known places once each, in the canvas's order, and a main channel only when it is one of them", () => {
    expect(cleanShop({ places: ["shopee", "tiktok", "line", "shopee", 3] }).places).toEqual(["line", "shopee"]);
    expect(cleanShop({ places: ["line"], main: "line" }).main).toBe("line");
    expect(cleanShop({ places: ["line"], main: "lazada" }).main).toBeNull();
    expect(cleanShop({ places: "line", main: "line" })).toMatchObject({ places: [], main: null });
  });
});

describe("where the shop sells", () => {
  it("offers the places people write from, in the flow's order, ending with in person", () => {
    expect(CHANNELS).toEqual(["line", "facebook", "instagram", "shopee", "lazada", "inperson"]);
  });

  it("adds a place in the canvas's order whatever order it was picked in, and a second press takes it out", () => {
    let places = togglePlace([], "instagram");
    places = togglePlace(places, "line");
    places = togglePlace(places, "shopee");
    expect(places).toEqual(["line", "instagram", "shopee"]);
    expect(togglePlace(places, "shopee")).toEqual(["line", "instagram"]);
  });

  it("keeps the main channel only while it is still one of the places", () => {
    expect(keepMain(["line", "shopee"], "shopee")).toBe("shopee");
    expect(keepMain(["line"], "shopee")).toBeNull();
    expect(keepMain(["line"], null)).toBeNull();
  });
});

describe("the account row's words", () => {
  afterEach(() => setLang("en"));

  it("names the person and the shop as the canvas does, and says You for what it was not told", () => {
    setLang("en");
    expect(accountLabel({ person: "Fon", shop: "Northlight Studio" })).toEqual({ name: "Fon, Northlight Studio", initial: "F" });
    expect(accountLabel({ person: "", shop: "Northlight Studio" })).toEqual({ name: "You, Northlight Studio", initial: "Y" });
    expect(accountLabel({ person: "Fon", shop: "" })).toEqual({ name: "Fon", initial: "F" });
    expect(accountLabel(EMPTY_SHOP)).toEqual({ name: "You", initial: "Y" });
    // what is only spaces was not said
    expect(accountLabel({ person: "  ", shop: " " })).toEqual({ name: "You", initial: "Y" });
  });

  it("joins the two in each language's own way", () => {
    setLang("ja");
    expect(accountLabel({ person: "Fon", shop: "Northlight Studio" }).name).toBe("Fon、Northlight Studio");
    setLang("ko");
    expect(accountLabel({ person: "", shop: "Northlight Studio" }).name).toBe("나, Northlight Studio");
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

describe("what the person does, and the workspace's name (item 329)", () => {
  it("keeps the chosen kinds once each in the chips' order, and drops what is not one", () => {
    expect(cleanShop({ does: ["food", "dancing", "products", "food", 4] }).does).toEqual(["products", "food"]);
    expect(cleanShop({ does: "food" }).does).toEqual([]);
    // a copy kept before the chips existed has none
    expect(parseShop(JSON.stringify({ shop: "Northlight Studio", places: ["line"] })).does).toEqual([]);
  });

  it("adds a pick in the order of the list whatever order it came in, and a second press takes it out", () => {
    let does = toggleIn(DOES, [], "other");
    does = toggleIn(DOES, does, "products");
    expect(does).toEqual(["products", "other"]);
    expect(toggleIn(DOES, does, "other")).toEqual(["products"]);
  });

  it("holds a name to forty characters, as the flow says, counted as a person sees them", () => {
    expect(NAME_LIMIT).toBe(40);
    expect(SHOP_LIMITS.shop).toBe(40);
    expect(Array.from(cleanShop({ shop: "🙂".repeat(45) }).shop)).toHaveLength(40);
    // a name saved before the limit was 40 is cut when it is read back
    expect(Array.from(parseShop(JSON.stringify({ shop: "ก".repeat(60) })).shop)).toHaveLength(40);
  });
});
