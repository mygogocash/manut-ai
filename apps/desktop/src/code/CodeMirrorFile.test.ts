import { expect, it } from "vitest";
import { sourceState } from "./CodeMirrorFile";
import { syntaxTree } from "@codemirror/language";
it("selects the used language parsers and keeps plain files editable", () => {
  for (const [name, source] of [["a.tsx", "const a: number = 1"], ["a.js", "let a = 1"], ["a.json", '{"a":1}'], ["a.html", "<h1>Hello</h1>"], ["a.css", "a { color: red }"], ["a.md", "# Title"], ["a.py", "a = 1"], ["a.rs", "fn main() {}"]]) {
    const state = sourceState(name!, source!);
    expect(syntaxTree(state).length).toBe(source!.length);
    expect(state.sliceDoc()).toBe(source);
  }
  expect(sourceState("unknown.txt", "plain text").sliceDoc()).toBe("plain text");
});
it("preserves UTF-8 words and the file's line endings on an unchanged save", () => {
  for (const text of ["one\r\ntwo\r\n", "one\ntwo\n", "one\rtwo\r", "文\n한글\n"]) expect(sourceState("a.txt", text).sliceDoc()).toBe(text);
});
