// Item 300 (the owner, 4 Dec 2026: "please not mentioned about any shop"): the app is for anyone who works with ChatGPT
// and for small and medium businesses of any kind, so no word the person reads in English says "shop". Internal names
// (keys, `{shop}` slots, `shopId`, file names) stay as they are, so the slots are taken out before the words are read.
import { describe, expect, it } from "vitest";
import { DICT, type Key } from "./index";

/** "shop", "shops" or "shop's" as a whole word, any case. "Shopee" and "workshop" are other words. */
const SHOP = /\bshop(?:s|'s|’s)?\b/i;

/** A value as the person reads it: its `{slots}` are filled in at run time, so their names are not words on screen. */
const onScreen = (v: string) => v.replace(/\{\w+\}/g, "");

describe("no English word says shop", () => {
  it("finds the word where it is, so the check below means something", () => {
    for (const s of ["Your shop", "SHOPS", "the shop's name", "the shop’s name"]) expect(SHOP.test(s), s).toBe(true);
    for (const s of ["Shopee", "a workshop", "shopping", "{shop} and you"]) expect(SHOP.test(onScreen(s)), s).toBe(false);
  });

  it("in any value of the English dictionary", () => {
    const found = (Object.keys(DICT.en) as Key[]).filter((k) => SHOP.test(onScreen(DICT.en[k])));
    expect(found.map((k) => `${k}: ${DICT.en[k]}`)).toEqual([]);
  });
});
