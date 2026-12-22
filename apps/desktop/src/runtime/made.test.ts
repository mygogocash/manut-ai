// What the team made (item 237q, made.ts): a page at a time with a named limit, Copy as the item shows, and the exact page the
// publish ask would show for an item.
import { describe, expect, it } from "vitest";
import { MAX_TITLE, shareRefusal } from "./artifacts";
import { copyText, downloadOf, MADE_PAGE, madeNameRefusal, markdownTable, pageOf, sharePlanOf, type MadeItem } from "./made";

const item = (n: number, over: Partial<MadeItem> = {}): MadeItem => ({
  id: `i${String(n).padStart(4, "0")}`, kind: "post", title: `Item ${n}`, who: "pim", at: 10_000 - n, status: "draft",
  body: { format: "text", text: `words ${n}` }, chat: { bot: "pim", job: `j${n}` }, ...over,
});

describe("a page of what the team made", () => {
  it("names the collection a page was cut from, and a changed draft, an added item or a removed one gives another name (CodeRabbit on #863)", () => {
    const a = item(1);
    const b = item(2);
    const base = pageOf([a, b], null).stamp;
    expect(pageOf([b, a], null).stamp).toBe(base);
    expect(pageOf([a, b], "i1").stamp).toBe(base);
    expect(pageOf([{ ...a, at: a.at + 1 }, b], null).stamp).not.toBe(base);
    expect(pageOf([a, b, item(3)], null).stamp).not.toBe(base);
    expect(pageOf([a], null).stamp).not.toBe(base);
  });

  it("answers MADE_PAGE items newest first and where to read next, and the rest after that, ending with null", () => {
    const all = Array.from({ length: MADE_PAGE + 1 }, (_, i) => item(i)).reverse();
    const first = pageOf(all, null);
    expect(first.items).toHaveLength(MADE_PAGE);
    expect(first.items[0].id).toBe("i0000");
    expect(first.next).toBe(first.items[MADE_PAGE - 1].id);
    const second = pageOf(all, first.next);
    expect(second.items.map((i) => i.id)).toEqual([`i00${MADE_PAGE}`]);
    expect(second.next).toBeNull();
  });

  it("says there is no next page when the list is exactly MADE_PAGE long", () => {
    expect(pageOf(Array.from({ length: MADE_PAGE }, (_, i) => item(i)), null).next).toBeNull();
  });

  it("keeps one order for two items made in the same second, and starts again for a cursor that names nothing", () => {
    const a = item(1, { id: "b", at: 5 });
    const b = item(2, { id: "a", at: 5 });
    expect(pageOf([a, b], null).items.map((i) => i.id)).toEqual(["a", "b"]);
    expect(pageOf([a, b], "gone").items.map((i) => i.id)).toEqual(["a", "b"]);
  });
});

describe("Copy", () => {
  it("copies the words as shown, a sheet as tab-separated rows, and nothing for an item still being made", () => {
    expect(copyText(item(1))).toBe("words 1");
    expect(copyText({ body: { format: "rows", rows: [["A", "B"], ["1\t2", "x\ny"]] } })).toBe("A\tB\n1 2\tx y");
    expect(copyText({ body: null })).toBeNull();
  });
});

describe("the page Share… asks to publish", () => {
  it("is a post's words as Markdown, a page's HTML as HTML, and a sheet as a Markdown table, for the workspace given", () => {
    expect(sharePlanOf(item(1), "ws-a")).toEqual({ shop: "ws-a", title: "Item 1", kind: "markdown", text: "words 1", bytes: 7,
      source: { made: "i0001", at: 9_999 } });
    expect(sharePlanOf(item(2, { body: { format: "html", text: "<h1>Hi</h1>" } }), "ws-a")?.kind).toBe("html");
    const sheet = sharePlanOf(item(3, { body: { format: "rows", rows: [["Name", "Price"], ["Tea", "40"]] } }), "ws-a");
    expect(sheet?.text).toBe("| Name | Price |\n| --- | --- |\n| Tea | 40 |");
    expect(sharePlanOf(item(4, { body: null }), "ws-a")).toBeNull();
  });

  it("escapes a cell's pipe and line breaks, and pads a short row, so a cell stays one cell", () => {
    expect(markdownTable([["a|b", "c"], ["d\ne"]])).toBe("| a\\|b | c |\n| --- | --- |\n| d e |  |");
  });

  it("cuts a long title to one the API takes", () => {
    const plan = sharePlanOf(item(5, { title: "x".repeat(MAX_TITLE + 1) }), "ws-a");
    expect(plan?.title).toHaveLength(MAX_TITLE);
    expect(plan && shareRefusal(plan)).toBeNull();
  });

  it("names the item and the version shown as its source, which the API takes (item 1132a)", () => {
    // A task's draft and a kept item, each with the time the item last changed, in seconds, as the made list holds them.
    for (const [id, at] of [["task-9:draft", 1_766_300_000.123], ["made-mj9x2k1ab-001-0a1b2c3d", 1_766_300_000]] as const) {
      const plan = sharePlanOf(item(6, { id, at, body: { format: "html", text: "<h1>Hi</h1>" } }), "ws-a");
      expect(plan?.source).toEqual({ made: id, at });
      expect(plan && shareRefusal(plan)).toBeNull();
    }
    // The same item changed since is another version, and that is the version asked about.
    expect(sharePlanOf(item(6, { at: 1_766_300_060 }), "ws-a")?.source).toEqual({ made: "i0006", at: 1_766_300_060 });
  });

  it("shares an item the API could not name as a page with no source, as before item 1132a, rather than refusing it", () => {
    // An id past the made list's rule (too long, or a character it never mints) or a time that is no time.
    for (const [id, at] of [["t".repeat(195) + ":draft", 1_766_300_000], ["task 9:draft", 1_766_300_000], ["i0007", Number.NaN],
      ["i0007", -1]] as const) {
      const plan = sharePlanOf(item(7, { id, at }), "ws-a");
      expect(plan, id).toEqual({ shop: "ws-a", title: "Item 7", kind: "markdown", text: "words 7", bytes: 7 });
      expect(plan && Object.hasOwn(plan, "source"), id).toBe(false);
      expect(plan && shareRefusal(plan), id).toBeNull();
    }
  });
});

describe("an item's name and its download (item 237q2)", () => {
  it("takes a name by the API's one rule: 1 to MAX_TITLE characters once trimmed, on one line", () => {
    expect(madeNameRefusal("Menu")).toBeNull();
    expect(madeNameRefusal("  Menu  ")).toBeNull();
    expect(madeNameRefusal("a".repeat(MAX_TITLE))).toBeNull();
    expect(madeNameRefusal("a".repeat(MAX_TITLE + 1))).toBe("too_long");
    expect(madeNameRefusal("")).toBe("empty");
    expect(madeNameRefusal("   ")).toBe("empty");
    expect(madeNameRefusal("two\nlines")).toBe("control");
    expect(madeNameRefusal("tab\there")).toBe("control");
    expect(madeNameRefusal(`a${String.fromCharCode(0x2028)}b`)).toBe("control");
  });

  it("downloads exactly what Copy gives, of the kind it holds, under a name that is never a path", () => {
    const sheet = item(1, { kind: "sheet", title: "../Prices: June?", body: { format: "rows", rows: [["a", "b\tc"]] } });
    expect(downloadOf(sheet)).toEqual({ name: ".. Prices June", ext: "tsv", text: copyText(sheet) });
    expect(downloadOf(item(2, { body: { format: "html", text: "<p>x</p>" } }))).toMatchObject({ ext: "html", text: "<p>x</p>" });
    expect(downloadOf(item(3, { body: { format: "markdown", text: "# x" } }))).toMatchObject({ ext: "md" });
    expect(downloadOf(item(4))).toMatchObject({ ext: "txt", text: "words 4", name: "Item 4" });
    expect(downloadOf(item(5, { title: "///" }))?.name).toBe("manut");
    expect(downloadOf(item(6, { body: null }))).toBeNull();
  });
});
