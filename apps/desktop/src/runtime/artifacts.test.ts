// The limits an artifact link's page keeps, said once beside the protocol (artifacts.ts) and checked before anything is asked or sent:
// which files can be one, the title a file's name gives, and the sizes the API and the shell's request command take.
import { describe, expect, it } from "vitest";
import { kindOfFile, MAX_ARTIFACT_BYTES, MAX_REQUEST_BYTES, MAX_SOURCE_MADE, MAX_TITLE, shareBody, shareRefusal, sourceOk, titleOfFile, titleOk, utf8Bytes } from "./artifacts";

describe("a file as a page", () => {
  it("is HTML or Markdown by its extension, whatever its case, and nothing else", () => {
    expect(["menu.html", "MENU.HTM", "a.b.html"].map(kindOfFile)).toEqual(["html", "html", "html"]);
    expect(["notes.md", "Notes.Markdown"].map(kindOfFile)).toEqual(["markdown", "markdown"]);
    expect(["photo.png", "page.html.txt", "html", "README", "script.js"].map(kindOfFile)).toEqual([null, null, null, null, null]);
  });

  it("is titled by its name without the extension, on one line and at most MAX_TITLE long", () => {
    expect(titleOfFile("Opening hours.md")).toBe("Opening hours");
    expect(titleOfFile("/Users/fon/Desktop/menu.html")).toBe("menu");
    expect(titleOfFile("two\nlines.md")).toBe("two lines");
    expect(titleOfFile(`${"x".repeat(200)}.md`)).toHaveLength(MAX_TITLE);
    expect(titleOfFile(".md")).toBe("");
  });

  it("refuses what the API would refuse, before anything is asked", () => {
    const page = { title: "Menu", kind: "html" as const, text: "<h1>Menu</h1>" };
    expect(shareRefusal(page)).toBeNull();
    expect(shareRefusal({ ...page, title: " " })).toBe("invalid_title");
    expect(titleOk("a\u2028b")).toBe(false);
    expect(shareRefusal({ ...page, kind: "pdf" as never })).toBe("invalid_kind");
    expect(shareRefusal({ ...page, text: "" })).toBe("invalid_text");
    // Thai counts three bytes to a letter, as the API stores it
    expect(shareRefusal({ ...page, text: "ก".repeat(Math.floor(MAX_ARTIFACT_BYTES / 3) + 1) })).toBe("too_large");
    expect(shareRefusal({ ...page, text: "a".repeat(MAX_ARTIFACT_BYTES) })).toBeNull();
    // a page of control characters escapes to six bytes each, past what the shell sends, so it is refused here too
    const control = "\u0001".repeat(MAX_ARTIFACT_BYTES / 2);
    expect(utf8Bytes(JSON.stringify(shareBody({ ...page, text: control }))) > MAX_REQUEST_BYTES).toBe(true);
    expect(shareRefusal({ ...page, text: control })).toBe("too_large");
  });

  it("sends exactly the fields the API reads, the title trimmed", () => {
    expect(shareBody({ title: "  Menu ", kind: "markdown", text: "# Menu" })).toEqual({ title: "Menu", kind: "markdown", text: "# Menu" });
  });
});

describe("a page's source (item 1132a)", () => {
  const page = { title: "Menu", kind: "html" as const, text: "<h1>Menu</h1>" };

  it("goes as the item's id and its version in whole milliseconds, those two fields alone, and not at all when there is none", () => {
    const source = { made: "task-9:draft", at: 1_766_300_000.123 };
    expect(shareBody({ ...page, source })).toEqual({ ...page, source: { made: "task-9:draft", at: 1_766_300_000_123 } });
    // A time in seconds that is not a whole millisecond is sent as the nearest one, as the made list's cursor counts it.
    expect(shareBody({ ...page, source: { made: "a", at: 0.0004 } }).source).toEqual({ made: "a", at: 0 });
    // Nothing else a caller put beside the two fields is sent.
    expect(shareBody({ ...page, source: { ...source, title: "x" } as never }).source).toEqual({ made: "task-9:draft", at: 1_766_300_000_123 });
    expect(Object.hasOwn(shareBody(page), "source")).toBe(false);
  });

  it("is one the API takes, or the page is refused before anything is asked", () => {
    expect(shareRefusal({ ...page, source: { made: "x".repeat(MAX_SOURCE_MADE), at: 0 } })).toBeNull();
    expect(shareRefusal({ ...page, source: { made: "made-mj9x2k1ab-001-0a1b2c3d", at: Number.MAX_SAFE_INTEGER / 1000 } })).toBeNull();
    for (const source of [
      { made: "", at: 1 }, { made: "x".repeat(MAX_SOURCE_MADE + 1), at: 1 }, { made: "a b", at: 1 }, { made: "a/b", at: 1 },
      { made: "ก", at: 1 }, { made: 7, at: 1 }, { made: "a", at: -0.001 }, { made: "a", at: Number.NaN },
      { made: "a", at: Number.POSITIVE_INFINITY }, { made: "a", at: (Number.MAX_SAFE_INTEGER + 2) / 1000 }, { made: "a", at: "1" },
      { made: "a" }, null, "a", [], Object.assign([], { made: "a", at: 1 }),
    ]) {
      expect(sourceOk(source), JSON.stringify(source)).toBe(false);
      expect(shareRefusal({ ...page, source: source as never }), JSON.stringify(source)).toBe("invalid_source");
    }
  });
});
