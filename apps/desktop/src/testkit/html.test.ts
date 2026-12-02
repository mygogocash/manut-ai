import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { withoutComments, withoutTags } from "./html";

// The two readers the tests of drawn components use (item 203). The hostile strings are the ones a one-pass regular expression
// gets wrong: a tag or comment cut in two by another, one that never closes, and a comment that holds a `>` or a line break.
const HOSTILE = ["<scr<b>ipt>x", "<<script>script>x", "<script src=x", "a<!-- b", "<!<!-- a -->-- b -->c", "<!<!<!-- a -->-- b -->-- c -->d", "<!--<!-- a -->-->e"];

describe("withoutTags", () => {
  it("takes out every tag and comment and keeps the words between them", () => {
    expect(withoutTags('<p class="a">one <b>two</b><!-- -->three</p>')).toBe("one twothree");
    expect(withoutTags("")).toBe("");
    expect(withoutTags("no markup at all")).toBe("no markup at all");
  });

  it("puts the gap where each tag was, so words that stood in different tags stay apart", () => {
    expect(withoutTags("<p>one</p><p>two</p>", " ")).toBe(" one  two ");
    expect(withoutTags("<li>one</li><li>two</li>", " ").replace(/\s+/g, " ").trim()).toBe("one two");
  });

  it("ends a comment at its own `-->`, so a `>` or a line break inside it does not end it early", () => {
    expect(withoutTags("a<!-- b > c\nd -->e")).toBe("ae");
  });

  it("leaves no `<` in what it returns, whatever the text is made of", () => {
    for (const html of HOSTILE) expect(withoutTags(html), html).not.toContain("<");
    expect(withoutTags("<scr<b>ipt>x")).toBe("ipt>x");
    expect(withoutTags("<script src=x")).toBe("");
  });

  it("reads what react-dom writes: the words of a row whose text nodes it separates with comments", () => {
    const html = renderToString(createElement("p", { className: "row" }, "cart.ts", ":L", 12, " ", createElement("b", null, "kept")));
    expect(html).toContain("<!-- -->");
    expect(withoutTags(html)).toBe("cart.ts:L12 kept");
  });
});

describe("withoutComments", () => {
  it("takes out comments, one that spans lines too, and keeps the tags and words around them", () => {
    expect(withoutComments("<p>a<!-- x -->b<!-- y\nz -->c</p>")).toBe("<p>abc</p>");
    expect(withoutComments("<!---->empty")).toBe("empty");
    expect(withoutComments("")).toBe("");
    expect(withoutComments("no comment at all <b>here</b>")).toBe("no comment at all <b>here</b>");
  });

  it("lets a comment that never closes run to the end", () => {
    expect(withoutComments("a<!-- b")).toBe("a");
  });

  it("leaves no `<!--` in what it returns, even when one comment cuts another in two", () => {
    for (const text of HOSTILE) expect(withoutComments(text), text).not.toContain("<!--");
    expect(withoutComments("<!<!-- a -->-- b -->c")).toBe("c");
    expect(withoutComments("<!<!<!-- a -->-- b -->-- c -->d")).toBe("d");
  });

  it("makes the text of a row whole again that react-dom split with comments, and keeps its markup", () => {
    const html = renderToString(createElement("p", null, "cart.ts", ":L", 12));
    expect(html).not.toContain("cart.ts:L12");
    expect(withoutComments(html)).toBe("<p>cart.ts:L12</p>");
  });
});
