import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, expect, it } from "vitest";
import { markdownRenderer } from "../chat/parts/Markdown";

// Markdown loads its renderer on first use (item rfb3); these tests draw it at once, so it is loaded first.
beforeAll(() => markdownRenderer.load());
import { ReadOnlyFile } from "./LaneFiles";
import type { FileView } from "./fileRead";
const draw = (over: Partial<FileView>) => renderToStaticMarkup(createElement(ReadOnlyFile, { file: { path: "a.txt", kind: "text", content: "plain", cut: false, ...over } }));
it("shows the shell's masked, capped read-only file as it came, and no writable editor", () => {
  // the shell masked the key before the view left it (item 205); the page draws the view as it is
  const out = draw({ content: "token=••••\nport: 1", cut: true });
  expect(out).toContain("token=••••\nport: 1");
  expect(out).toContain("lane-file-cut");
  expect(out).toContain("Read only");
  expect(out).toContain("lane-file-text");
  for (const tag of ["<textarea", "contenteditable", "<input"]) expect(out).not.toContain(tag);
});
it("draws Markdown with the app's renderer, raster images and a name alone for binary", () => {
  const md = draw({ path: "README.md", kind: "markdown", content: "# Hello\n\n**world**" });
  expect(md).toContain("<h1>Hello</h1>"); expect(md).toContain("<strong>world</strong>");
  const img = draw({ path: "logo.png", kind: "image", content: "data:image/png;base64,iVBORw0KGgo=" });
  expect(img).toContain('<img'); expect(img).toContain('alt="logo.png"');
  const binary = draw({ path: "logo.bin", kind: "binary", content: "do not draw" });
  expect(binary).toContain("logo.bin"); expect(binary).toContain("Binary file"); expect(binary).not.toContain("do not draw");
});
