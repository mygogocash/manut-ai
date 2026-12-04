import { describe, expect, it } from "vitest";
import { createFakeApi } from "../src/api/fake";
import { PRACTICE_SHOPS, practiceOwner } from "../src/api/practiceOwner";

// Item 300c: the web app's practice world tells Northlight Studio's story (the same sample business as the desktop's
// Practice, item 300b). This reads everything a person can read in it and fails on a word of the first sample (a candle
// shop in Chiang Mai), so that story cannot come back.
const OLD_STORY = /Baan Mali|Khao Soi|Sabai |Shopee|candle|jasmine|parcel|Khun |sales chat|เทียน|พัสดุ|ของขวัญ|ร้านเทียน/i;

describe("the web app's practice world", () => {
  it("is Northlight Studio and Noi Photography, as the desktop's Practice is", () => {
    expect(PRACTICE_SHOPS.map((shop) => shop.name)).toEqual(["Northlight Studio", "Noi Photography"]);
  });

  it("holds nothing of the first story in its messages, replies, drafts, memory, routines, people or sign-ins", async () => {
    const api = createFakeApi({ now: () => Date.parse("2026-11-23T03:00:00Z"), settleMs: 3000, webOrigin: "https://web.test" });
    const everything: unknown[] = [await api.listShops()];
    for (const shop of await api.listShops()) {
      everything.push(
        await api.listMessages(shop.tenant), await api.getMemory(shop.tenant), await api.getPeople(shop.tenant),
        await api.listSignIns(shop.tenant), await api.listWorkerJobs(shop.tenant),
      );
    }
    const text = JSON.stringify(everything);
    // The check must be reading something: Northlight's own messages are in it.
    expect(text).toContain("Northlight Studio");
    expect(text.match(OLD_STORY)?.[0]).toBeUndefined();
  });

  it("asks the practice owner's own approvals in the studio's words, still as requests with exact words", async () => {
    const owner = await practiceOwner(() => Date.parse("2026-11-23T03:00:00Z"));
    for (const shop of PRACTICE_SHOPS) {
      const answer = await owner.approvals(shop.id, "open");
      expect(JSON.stringify(answer)).toContain("practice-");
      const text = JSON.stringify(answer);
      expect(text.match(OLD_STORY)?.[0], shop.name).toBeUndefined();
    }
  });
});
