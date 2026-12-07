import { describe, expect, it } from "vitest";
import { MOCK_PROJECT } from "./previewHost";
import { MOCK_MOVED, MOCK_MOVED_ROOT } from "./mockMoved";

// Item 300c: the Code page's sample project is Northlight Studio's client portal (a page where a client pays an invoice by
// PromptPay QR), not the first sample's candle shop. This reads what Practice shows of it and fails on a word of the old one.
const OLD_STORY = /baanmali|baan mali|\bshops?\b|SHOP_|pre-?order|shipping|stock sync|Shopee/i;

describe("the Code page's sample project", () => {
  it("is the studio's client portal, named so in its package.json, folder and environment example", () => {
    expect(JSON.parse(MOCK_PROJECT.packageJson ?? "{}").name).toBe("northlight-portal");
    expect(MOCK_MOVED_ROOT).toBe("/home/you/code/northlight-portal");
    expect(MOCK_PROJECT.envExample).toContain("VITE_STUDIO_NAME=Northlight Studio");
    expect(MOCK_PROJECT.envExample).toContain("PROMPTPAY_ID=");
  });

  it("holds none of the first story in what Practice shows of it", () => {
    const shown = JSON.stringify([MOCK_PROJECT, MOCK_MOVED]);
    expect(shown.match(OLD_STORY)?.[0]).toBeUndefined();
  });

  it("keeps its two sides of src/checkout.tsx, so a file that both changed still needs both", () => {
    expect(MOCK_MOVED.both.map((file) => file.path)).toEqual(["src/checkout.tsx"]);
    expect(MOCK_MOVED.both[0]!.theirs ?? "").toContain("vatIncluded");
  });
});
