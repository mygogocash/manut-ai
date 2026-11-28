// Thai in Settings' search (item 167i): the app has no Thai dictionary yet, but a person can type Thai, and a row's words can hold
// it (a shop's name, a bot's name, a path), so Thai text is searched as any other: by the characters, with no word cut and no space
// read. The index is a page of Thai words here, put in the dictionary for this file only.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { DICT, type Key } from "../../i18n";

vi.mock("./entries", () => ({
  SEARCH_PAGE_IDS: ["thai"],
  SEARCH_PAGES: {
    thai: {
      label: "thai.page",
      words: ["thai.note"],
      rows: () => [
        { group: "thai.group", title: "thai.font", hint: "thai.fontHint" },
        { group: "thai.group", title: "thai.size" },
      ],
    },
  },
}));

beforeAll(() => {
  const words: Record<string, string> = {
    "thai.page": "เทอร์มินัล",
    "thai.group": "ตัวอักษร",
    "thai.font": "ฟอนต์ของหน้าต่าง",
    "thai.fontHint": "ใช้ฟอนต์ของเครื่องนี้ ถ้าเว้นว่างจะใช้ของ Manut AI",
    "thai.size": "ขนาด",
    "thai.note": "บันทึกที่ไม่เกี่ยวกับแถว",
  };
  for (const [k, v] of Object.entries(words)) DICT.en[k as Key] = v;
});

describe("Thai text in the search", () => {
  it("finds a row by a Thai word of its name or its note, with no space between the words of the text", async () => {
    const { forgetIndex, rowShown, searchSettings } = await import("./find");
    forgetIndex();
    expect(searchSettings("ฟอนต์").counts).toEqual({ thai: 1 });
    expect(rowShown("thai", "ฟอนต์ของหน้าต่าง", "ฟอนต์")).toBe(true);
    expect(rowShown("thai", "ขนาด", "ฟอนต์")).toBe(false);
    // a word from the middle of the text, as in any language
    expect(searchSettings("ต์ของหน้า").counts).toEqual({ thai: 1 });
    // a word of the note only
    expect(rowShown("thai", "ฟอนต์ของหน้าต่าง", "ถ้าเว้นว่าง")).toBe(true);
  });

  it("holds every word of a Thai query as it does an English one: each must be there, in any order", async () => {
    const { forgetIndex, searchSettings } = await import("./find");
    forgetIndex();
    expect(searchSettings("ใช้ฟอนต์ เครื่องนี้").counts).toEqual({ thai: 1 });
    expect(searchSettings("ฟอนต์ ขนาด").total).toBe(0);
  });

  it("finds the group's heading and the page's name, in Thai, as it does in English", async () => {
    const { forgetIndex, rowShown, searchSettings } = await import("./find");
    forgetIndex();
    expect(rowShown("thai", "ขนาด", "ตัวอักษร")).toBe(true);
    const page = searchSettings("เทอร์มินัล");
    expect(page.whole.has("thai")).toBe(true);
    expect(page.counts.thai).toBe(2);
    // a note's words make the page whole, and one result
    const note = searchSettings("ไม่เกี่ยวกับแถว");
    expect(note.whole.has("thai")).toBe(true);
    expect(note.counts.thai).toBe(1);
  });

  it("marks Thai words where they stand and loses no letter of the text, which may mix Thai with Latin", async () => {
    const { markRuns } = await import("./words");
    const text = "ใช้ฟอนต์ของเครื่องนี้ ถ้าเว้นว่างจะใช้ของ Manut AI";
    const runs = markRuns(text, "ฟอนต์ manut");
    expect(runs.map((r) => r.text).join("")).toBe(text);
    expect(runs.filter((r) => r.mark).map((r) => r.text)).toEqual(["ฟอนต์", "Manut"]);
  });
});
