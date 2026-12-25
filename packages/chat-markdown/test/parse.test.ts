import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, safeHref } from "../src/parse";

describe("parseMarkdown", () => {
  it("parses headings, paragraphs, blockquotes, rules, lists, and GFM tables", () => {
    const src = [
      "# Heading",
      "",
      "Hello **world** and *team* and ~~old~~.",
      "",
      "> quoted note",
      "",
      "- [x] Done",
      "- [ ] Todo",
      "",
      "| Item | Price |",
      "| :--- | ---: |",
      "| Tea | 45 |",
      "",
      "---",
    ].join("\n");
    const blocks = parseMarkdown(src);
    expect(blocks.map((b) => b.kind)).toEqual(["heading", "paragraph", "blockquote", "list", "table", "hr"]);
    const table = blocks[4];
    expect(table?.kind).toBe("table");
    if (table?.kind === "table") {
      expect(table.alignments).toEqual(["left", "right"]);
      expect(table.rows).toHaveLength(1);
    }
  });

  it("handles unclosed streaming code fences without throwing", () => {
    const blocks = parseMarkdown("```ts\nconst x = 1;");
    expect(blocks).toEqual([{ kind: "code", lang: "ts", code: "const x = 1;", closed: false }]);
  });

  it("rejects unsafe link schemes and preserves plain label text", () => {
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeHref("https://manut.xyz")).toBe("https://manut.xyz");
    const nodes = parseInline("[click](javascript:alert(1)) and <script>x</script>");
    expect(nodes.some((n) => n.kind === "link")).toBe(false);
    expect(nodes.some((n) => n.kind === "text" && n.text.includes("<script>"))).toBe(true);
  });

  it("marks Hangul emphasis to avoid synthetic italics", () => {
    const nodes = parseInline("*안녕하세요*");
    expect(nodes).toEqual([{ kind: "em", children: [{ kind: "text", text: "안녕하세요" }], hangul: true }]);
  });

  it("caps nested blockquote recursion depth without overflowing the stack", () => {
    const deep = `${"> ".repeat(500)}deep note`;
    const blocks = parseMarkdown(deep);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.kind).toBe("blockquote");
    let cur = blocks[0];
    let depth = 0;
    while (cur?.kind === "blockquote") {
      depth += 1;
      cur = cur.blocks[0];
    }
    expect(depth).toBe(9);
    expect(cur?.kind).toBe("paragraph");
  });
});
