// @vitest-environment jsdom
// The editor on screen (item rfb7): the text is there at once and plain, the highlighting comes in when the language pack has
// loaded without moving the cursor, a pack that fails leaves the file editable, and a late pack for a closed file changes nothing.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorView } from "@manut/code-editor";
import { syntaxTree } from "@codemirror/language";
import { afterEach, beforeEach, expect, it } from "vitest";
import CodeMirrorFile from "./CodeMirrorFile";
import { languageLoadersForTest, resetLanguagesForTest } from "@manut/code-editor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const realLoaders = { ...languageLoadersForTest };
const noop = () => undefined;
const editor = () => EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
const mount = (path: string, text: string, onChange: (t: string) => void = noop) => act(async () => {
  root.render(<CodeMirrorFile path={path} text={text} busy={false} onChange={onChange} onSave={noop} />);
});

beforeEach(() => {
  resetLanguagesForTest();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Object.assign(languageLoadersForTest, realLoaders);
});

it("shows the text plain at once and highlights it when the pack arrives, keeping the cursor", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  languageLoadersForTest.rust = async () => { await gate; return realLoaders.rust(); };
  await mount("a.rs", "fn main() {}");
  const view = editor();
  expect(view.state.sliceDoc()).toBe("fn main() {}");
  expect(syntaxTree(view.state).length).toBe(0);
  act(() => view.dispatch({ selection: { anchor: 5 } }));
  await act(async () => { release(); await gate; });
  await act(async () => { await realLoaders.rust(); });
  expect(syntaxTree(editor().state).length).toBe(12);
  expect(editor()).toBe(view);
  expect(view.state.selection.main.anchor).toBe(5);
});

it("leaves the file readable and editable as plain text when the pack fails", async () => {
  languageLoadersForTest.rust = () => Promise.reject(new Error("chunk failed"));
  const seen: string[] = [];
  await mount("a.rs", "fn main() {}", (t) => seen.push(t));
  await act(async () => { await Promise.resolve(); });
  const view = editor();
  expect(syntaxTree(view.state).length).toBe(0);
  act(() => view.dispatch({ changes: { from: 0, insert: "// " } }));
  expect(seen).toEqual(["// fn main() {}"]);
});

it("drops a pack that arrives after the file was closed", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  languageLoadersForTest.python = async () => { await gate; return realLoaders.python(); };
  await mount("a.py", "a = 1");
  const view = editor();
  await act(async () => { root.render(<div />); });
  await act(async () => { release(); await gate; await realLoaders.python(); });
  expect(host.querySelector(".cm-editor")).toBeNull();
  expect(view.state.sliceDoc()).toBe("a = 1");
});

it("does not rebuild a loaded editor on each keystroke, and switches between loaded kinds at once", async () => {
  await mount("a.rs", "fn main() {}");
  await act(async () => { await realLoaders.rust(); });
  const view = editor();
  const parsed = syntaxTree(view.state);
  // The host echoes each change back as the new text; the same editor must carry on, not be replaced by a fresh state.
  let text = "fn main() {}";
  const echo = (t: string) => { text = t; };
  await mount("a.rs", text, echo);
  act(() => view.dispatch({ changes: { from: 12, insert: "!" } }));
  await mount("a.rs", text, echo);
  expect(editor()).toBe(view);
  expect(syntaxTree(view.state).length).toBe(13);
  expect(parsed.length).toBe(12);
  // A second file of the same kind starts highlighted without waiting for any load.
  await mount("b.rs", "fn two() {}");
  expect(syntaxTree(editor().state).length).toBe(11);
});
