import { useEffect, useLayoutEffect, useRef } from "react";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, drawSelection, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { t } from "../i18n";

// Reuse CodeMirror's default token groups with the app's palette, so its light-only default colours stay legible in dark mode.
const sourceHighlight = HighlightStyle.define(defaultHighlightStyle.specs.map((style) => ({ ...style, ...(style.color ? {
  color: style.color === "#940" || style.color === "#404740" ? "var(--muted)" : style.color === "#f00" ? "var(--danger)" : style.color === "#a11" || style.color === "#164" ? "var(--ok)" : "var(--accent)",
} : {}) })));

export function fileLanguage(path: string): Extension {
  const ext = path.split(".").at(-1)?.toLowerCase();
  if (ext && ["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"].includes(ext)) return javascript({ typescript: ["ts", "tsx", "mts", "cts"].includes(ext), jsx: ext === "jsx" || ext === "tsx" });
  if (ext === "json") return json();
  if (ext === "html" || ext === "htm") return html();
  if (ext === "css") return css();
  if (ext === "md" || ext === "markdown") return markdown();
  if (ext === "py") return python();
  if (ext === "rs") return rust();
  return [];
}
export function sourceState(path: string, text: string, extensions: Extension[] = []): EditorState {
  return EditorState.create({ doc: text, extensions: [
    // Use the file's line endings when serializing, so an unchanged CRLF file stays byte-for-byte unchanged.
    EditorState.lineSeparator.of(text.includes("\r\n") ? "\r\n" : text.includes("\r") && !text.includes("\n") ? "\r" : "\n"),
    fileLanguage(path), ...extensions,
  ] });
}
export default function CodeMirrorFile({ path, text, busy, onChange, onSave }: { path: string; text: string; busy: boolean; onChange: (text: string) => void; onSave: () => void }) {
  const parent = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const initial = useRef(text);
  const rebuild = useRef<(text: string) => EditorState>(() => sourceState(path, text));
  const callbacks = useRef({ onChange, onSave, busy });
  useLayoutEffect(() => { callbacks.current = { onChange, onSave, busy }; }, [onChange, onSave, busy]);
  useEffect(() => {
    if (!parent.current) return;
    const extensions: Extension[] = [
      lineNumbers(), history(), drawSelection(), syntaxHighlighting(sourceHighlight),
      keymap.of([{ key: "Mod-s", run: () => { callbacks.current.onSave(); return true; } }, ...defaultKeymap, ...historyKeymap, indentWithTab]),
      EditorState.changeFilter.of(() => !callbacks.current.busy),
      EditorView.contentAttributes.of({ "aria-label": t("files.editSource"), "aria-multiline": "true", role: "textbox", "data-code-editor": "true" }),
      EditorView.updateListener.of((update) => { if (update.docChanged) callbacks.current.onChange(update.state.sliceDoc()); }),
      EditorView.theme({ "&": { color: "var(--ink)", backgroundColor: "var(--bg)", maxHeight: "60vh" }, ".cm-scroller": { overflow: "auto", fontFamily: "var(--mono, monospace)", fontSize: "12px" }, ".cm-content": { minHeight: "200px" }, ".cm-gutters": { backgroundColor: "transparent", color: "var(--muted)", borderRight: "1px solid var(--line)" }, "&.cm-focused": { outline: "2px solid var(--focus)" }, ".cm-cursor": { borderLeftColor: "var(--ink)" }, "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "var(--hov)" } }),
    ];
    rebuild.current = (value) => sourceState(path, value, extensions);
    const editor = new EditorView({ parent: parent.current, state: rebuild.current(initial.current) });
    view.current = editor;
    editor.focus();
    return () => { view.current = null; editor.destroy(); };
    // The editor belongs to this file. External reloads replace its document below without remounting it per keystroke.
  }, [path]);
  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.sliceDoc() !== text) editor.setState(rebuild.current(text));
  }, [path, text]);
  return <div className="lf-cm" data-testid="lane-file-codemirror" ref={parent} aria-busy={busy} />;
}
