import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, expect, it } from "vitest";
import { markdownRenderer } from "./Markdown";

// Markdown loads its renderer on first use (item rfb3); these tests draw it at once, so it is loaded first.
beforeAll(() => markdownRenderer.load());
import { Markdown } from "./Markdown";
const draw = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));
it("keeps bare URL, email, mailto and xmpp recognition after removing dependency lookbehind", () => {
  for (const [text, href] of [["*https://example.com/path*", "https://example.com/path"], ["*www.example.com*", "http://www.example.com"], ["*me@example.com*", "mailto:me@example.com"], ["*mailto:me@example.com*", "mailto:me@example.com"], ["*xmpp:me@example.com*", "mailto:me@example.com"]]) {
    expect(draw(text!), text).toContain(`href="${href}"`);
  }
  expect(draw("*ahttps://bad.example,http://good.example*")).toContain('href="http://good.example"');
});
it("keeps GFM tables, checked tasks and strikethrough", () => {
  expect(draw("| A | B |\n| - | - |\n| 1 | 2 |")).toContain("<table>");
  expect(draw("- [x] done")).toContain('type="checkbox"');
  expect(draw("~~old~~")).toContain("<del>old</del>");
});
it("keeps the patched autolink transform's prefix rules, including soft breaks and rejected earlier matches", async () => {
  const { createRequire } = await import("node:module");
  const { pathToFileURL } = await import("node:url");
  // Resolve the transitive package from its actual consumer, without making it a new direct desktop dependency.
  const gfm = createRequire(createRequire(import.meta.url).resolve("remark-gfm")).resolve("mdast-util-gfm");
  const entry = createRequire(gfm).resolve("mdast-util-gfm-autolink-literal");
  const { gfmAutolinkLiteralFromMarkdown } = await import(/* @vite-ignore */ pathToFileURL(entry).href);
  const transform = gfmAutolinkLiteralFromMarkdown().transforms[0];
  for (const [text, urls] of [
    ["ahttps://bad.example,http://good.example", ["http://good.example"]],
    ["xwww.example.com", []],
    [".mailto:me@host.test", []],
    ["amailto:me@host.test", ["mailto:me@host.test"]],
    ["mailto:me@host.test", ["mailto:me@host.test"]],
    ["xmpp:me@host.test/resource", ["xmpp:me@host.test/resource"]],
    ["word\nme@host.test", ["mailto:me@host.test"]],
    ["word\nmailto:me@host.test", ["mailto:me@host.test"]],
    ["word\nxmpp:me@host.test", ["xmpp:me@host.test"]],
  ] as const) {
    const tree = { type: "root", children: [{ type: "paragraph", children: [{ type: "text", value: text }] }] };
    transform(tree);
    expect(tree.children[0]!.children.flatMap((child: { type: string; url?: string }) => child.type === "link" ? [child.url] : []), text).toEqual(urls);
  }
});
