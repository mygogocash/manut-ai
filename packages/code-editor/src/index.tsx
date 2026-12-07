// The app's one CodeMirror 6 editor (item 165 on the desktop, lifted here by item 278j so the browser page edits a remote
// lane's file with the very same editor and the same pinned versions). The host gives the editor's spoken label and, where its
// stylesheet names colours differently, the names of the variables to read; nothing here knows a dictionary or a theme.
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

/** The CSS variables the editor reads, each a full `var(...)` expression. The defaults are the desktop's names. */
export interface EditorPalette {
  readonly ink: string;
  readonly bg: string;
  readonly muted: string;
  readonly danger: string;
  readonly ok: string;
  readonly accent: string;
  readonly line: string;
  readonly focus: string;
  readonly hover: string;
  readonly mono: string;
}
export const DESKTOP_PALETTE: EditorPalette = {
  ink: "var(--ink)", bg: "var(--bg)", muted: "var(--muted)", danger: "var(--danger)", ok: "var(--ok)", accent: "var(--accent)",
  line: "var(--line)", focus: "var(--focus)", hover: "var(--hov)", mono: "var(--mono, monospace)",
};

// Reuse CodeMirror's default token groups with the app's palette, so its light-only default colours stay legible in dark mode.
function highlight(p: EditorPalette): HighlightStyle {
  return HighlightStyle.define(defaultHighlightStyle.specs.map((style) => ({ ...style, ...(style.color ? {
    color: style.color === "#940" || style.color === "#404740" ? p.muted : style.color === "#f00" ? p.danger : style.color === "#a11" || style.color === "#164" ? p.ok : p.accent,
  } : {}) })));
}

function fileLanguage(path: string): Extension {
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
export interface CodeEditorProps {
  path: string;
  text: string;
  busy: boolean;
  /** The editor's spoken label (the host's "File source"). */
  label: string;
  onChange: (text: string) => void;
  onSave: () => void;
  palette?: EditorPalette;
}
export default function CodeMirrorFile({ path, text, busy, label, onChange, onSave, palette = DESKTOP_PALETTE }: CodeEditorProps) {
  const parent = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const initial = useRef(text);
  const rebuild = useRef<(text: string) => EditorState>(() => sourceState(path, text));
  const callbacks = useRef({ onChange, onSave, busy });
  useLayoutEffect(() => { callbacks.current = { onChange, onSave, busy }; }, [onChange, onSave, busy]);
  useEffect(() => {
    if (!parent.current) return;
    const extensions: Extension[] = [
      lineNumbers(), history(), drawSelection(), syntaxHighlighting(highlight(palette)),
      keymap.of([{ key: "Mod-s", run: () => { callbacks.current.onSave(); return true; } }, ...defaultKeymap, ...historyKeymap, indentWithTab]),
      EditorState.changeFilter.of(() => !callbacks.current.busy),
      EditorView.contentAttributes.of({ "aria-label": label, "aria-multiline": "true", role: "textbox", "data-code-editor": "true" }),
      EditorView.updateListener.of((update) => { if (update.docChanged) callbacks.current.onChange(update.state.sliceDoc()); }),
      EditorView.theme({ "&": { color: palette.ink, backgroundColor: palette.bg, maxHeight: "60vh" }, ".cm-scroller": { overflow: "auto", fontFamily: palette.mono, fontSize: "12px" }, ".cm-content": { minHeight: "200px" }, ".cm-gutters": { backgroundColor: "transparent", color: palette.muted, borderRight: `1px solid ${palette.line}` }, "&.cm-focused": { outline: `2px solid ${palette.focus}` }, ".cm-cursor": { borderLeftColor: palette.ink }, "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: palette.hover } }),
    ];
    rebuild.current = (value) => sourceState(path, value, extensions);
    const editor = new EditorView({ parent: parent.current, state: rebuild.current(initial.current) });
    view.current = editor;
    editor.focus();
    return () => { view.current = null; editor.destroy(); };
    // The editor belongs to this file. External reloads replace its document below without remounting it per keystroke.
  }, [path, label, palette]);
  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.sliceDoc() !== text) editor.setState(rebuild.current(text));
  }, [path, text]);
  return <div className="lf-cm" data-testid="lane-file-codemirror" ref={parent} aria-busy={busy} />;
}
