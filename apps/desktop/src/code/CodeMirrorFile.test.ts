import { beforeEach, expect, it } from "vitest";
import { sourceState } from "./CodeMirrorFile";
import { syntaxTree } from "@codemirror/language";
import { languageLoadersForTest, languagePackFor, loadLanguage, loadedLanguage, resetLanguagesForTest } from "@manut/code-editor";

beforeEach(() => resetLanguagesForTest());

it("picks the pack each file kind needs, and none for an unknown kind", () => {
  expect(["a.tsx", "a.mjs", "a.CTS"].map(languagePackFor)).toEqual(["javascript", "javascript", "javascript"]);
  expect(["a.json", "a.htm", "a.css", "a.md", "a.markdown", "a.py", "a.rs"].map(languagePackFor)).toEqual(["json", "html", "css", "markdown", "markdown", "python", "rust"]);
  expect(["unknown.txt", "Makefile", "a."].map(languagePackFor)).toEqual([null, null, null]);
});

it("loads a pack on demand and highlights each used kind once it has loaded", async () => {
  expect(loadedLanguage("a.py")).toBeNull();
  for (const [name, source] of [["a.tsx", "const a: number = 1"], ["a.js", "let a = 1"], ["a.json", '{"a":1}'], ["a.html", "<h1>Hello</h1>"], ["a.css", "a { color: red }"], ["a.md", "# Title"], ["a.py", "a = 1"], ["a.rs", "fn main() {}"]]) {
    // Before the pack has loaded the file is plain text, so nothing is parsed yet (a.tsx and a.js share a pack, so start cold each time).
    resetLanguagesForTest();
    const cold = sourceState(name!, source!);
    expect(cold.sliceDoc()).toBe(source);
    expect(syntaxTree(cold).length).toBe(0);
    expect(await loadLanguage(name!)).not.toBeNull();
    const state = sourceState(name!, source!);
    expect(syntaxTree(state).length).toBe(source!.length);
    expect(state.sliceDoc()).toBe(source);
  }
  expect(await loadLanguage("unknown.txt")).toBeNull();
  expect(sourceState("unknown.txt", "plain text").sliceDoc()).toBe("plain text");
});

it("shares one load between callers and keeps the pack for the next file of its kind", async () => {
  let calls = 0;
  const real = languageLoadersForTest.rust;
  languageLoadersForTest.rust = () => { calls += 1; return real(); };
  try {
    await Promise.all([loadLanguage("a.rs"), loadLanguage("b.rs")]);
    expect(calls).toBe(1);
    expect(loadedLanguage("c.rs")).not.toBeNull();
    await loadLanguage("d.rs");
    expect(calls).toBe(1);
  } finally { languageLoadersForTest.rust = real; }
});

it("forgets a failed load so the next file of that kind tries again", async () => {
  const real = languageLoadersForTest.python;
  languageLoadersForTest.python = () => Promise.reject(new Error("chunk failed"));
  try {
    await expect(loadLanguage("a.py")).rejects.toThrow("chunk failed");
    expect(loadedLanguage("a.py")).toBeNull();
    expect(sourceState("a.py", "a = 1").sliceDoc()).toBe("a = 1");
  } finally { languageLoadersForTest.python = real; }
  expect(await loadLanguage("a.py")).not.toBeNull();
});

it("preserves UTF-8 words and the file's line endings on an unchanged save", () => {
  for (const text of ["one\r\ntwo\r\n", "one\ntwo\n", "one\rtwo\r", "文\n한글\n"]) expect(sourceState("a.txt", text).sliceDoc()).toBe(text);
});
