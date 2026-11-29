import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ReadOnlyFile } from "./LaneFiles";
import type { FileView } from "./fileRead";
const draw = (over: Partial<FileView>) => renderToStaticMarkup(createElement(ReadOnlyFile, { file: { path: "a.txt", kind: "text", content: "plain", cut: false, ...over } }));
it("shows a masked, capped read-only file and no writable editor", () => {
  const key = "sk-FAKE0000000000000000TEST";
  const out = draw({ content: `token=${key}`, cut: true });
  expect(out).not.toContain(key);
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
