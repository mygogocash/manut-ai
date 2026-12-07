// A remote lane's files on the phone (item 278h; docs/multi-machine.md, part 15): the open coding chat's files on the
// machine that does the work. The list comes with Work and no passkey, each time the person asks; a file opens with the
// session's passkey, through the one path every request a passkey answers takes (the shared client's `openFile`).
//
// What a machine sends is shown, never run (R13): text and markdown as plain text, so a link in a file is never something to
// tap, a picture only as PNG, JPEG or WebP, and nothing of any other file.
//
// Since item 278j (question 11, the owner's yes on 6 Dec 2026) a file the machine gave a hash (a whole text the masker left as
// it was) opens in the same CodeMirror 6 the desktop uses (`packages/code-editor`) when this device has Work and Terminal, and
// Save goes through the shared client's `saveFile` with the session's passkey: this page adds no path of its own to the
// machine. The conflict banner and every word are the desktop's (`RemoteFileEditor`, apps/desktop/src/machines/Files.tsx). The
// edits are the person's own (`RemoteDraft`, in the client's memory only): they stay, marked "Not saved on {machine}" with
// Copy and Discard, after the greyed view's clear, Back or another chat (`MachineDrafts`), and a save the link cut says it is
// not known and offers Look again, never a second send. Nothing here creates, renames, moves or deletes a file.
import { lazy, Suspense, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import type { AskNote, FilesView, MacRemote, RemoteDraft, RemoteFile } from "@manut/machine-client";
import type { EditorPalette } from "@manut/code-editor";
import { OWNER_CARD, OWNER_TAP as TAP } from "@manut/ui-kit";
import type { MacStrings } from "../strings/mac";

const CodeMirrorFile = lazy(() => import("@manut/code-editor"));

/** This page's colour names for the editor, which reads the desktop's by default. */
const PALETTE: EditorPalette = { ink: "var(--ink)", bg: "var(--bg)", muted: "var(--mut)", danger: "var(--erri)", ok: "var(--ok)", accent: "var(--blue)", line: "var(--line)", focus: "var(--blue)", hover: "var(--hov)", mono: "var(--aui-font-mono)" };
const BANNER: CSSProperties = { display: "flex", flexDirection: "column", gap: 8, padding: "10px 12px", borderRadius: "var(--rad)", background: "var(--warnbg)" };

/** Puts the edits on the clipboard, so the person keeps them whatever becomes of the file. A refusal changes nothing. */
function copy(text: string): void {
  void navigator.clipboard?.writeText(text).catch(() => undefined);
}

/** What one draft says of itself: where its save stands, and what Look again found. */
function DraftState({ m, draft, machine }: { m: MacStrings; draft: RemoteDraft; machine: string }) {
  const w = m.files;
  if (draft.gone) return <p className="hint" role="status" style={{ margin: 0 }} data-testid="machine-draft-gone">{w.laneGone(machine)}</p>;
  if (draft.state === "unknown") return <p style={{ margin: 0 }} role="alert" data-testid="machine-draft-unknown">{w.unknown(machine)}</p>;
  if (draft.state === "looking") return <p className="hint" role="status" style={{ margin: 0 }}>{w.looking}</p>;
  if (draft.found === "edits") return <p className="hint" role="status" style={{ margin: 0 }} data-testid="machine-draft-found" data-found="edits">{w.foundEdits(machine)}</p>;
  if (draft.found === "opened") return <p className="hint" role="status" style={{ margin: 0 }} data-testid="machine-draft-found" data-found="opened">{w.foundOpened(machine)}</p>;
  return null;
}

/** The open file in the desktop's editor: the draft's text, or the file's as read; Save; the conflict banner when the file
 *  changed on the machine; and, after a save the link cut, Look again. Typing is taken only while a draft is `editing` and
 *  nothing waits, so a save on its way or a banner holds the editor still until the person chooses. */
export function RemoteFileEditor({ m, remote, file, draft, chat, machine }: { m: MacStrings; remote: MacRemote; file: RemoteFile; draft: RemoteDraft | null; chat: string; machine: string }) {
  const w = m.files;
  const view = remote.view;
  const waiting = view.phase !== "paired" || view.operation.busy || !!view.operation.confirm;
  const state = draft?.state ?? "editing";
  const typing = state === "editing" && !draft?.gone && !waiting;
  const text = draft?.text ?? file.content;
  return (
    <section style={COLUMN} aria-label={file.path} data-testid="machine-file-edit" data-state={draft ? state : "clean"}>
      <span style={MONO}>{file.path}</span>
      {draft && <DraftState m={m} draft={draft} machine={machine} />}
      {state === "conflict" && (
        <div style={BANNER} role="alert" data-testid="machine-file-conflict">
          <p style={{ margin: 0 }}>{draft?.found === "changed" ? w.foundChanged(machine) : w.conflict(machine)}</p>
          <div className="chips">
            <button type="button" className="btn" style={TAP} disabled={waiting} onClick={() => remote.keepEditing()} data-testid="machine-file-keep">{w.keepEditing}</button>
            <button type="button" className="btn" style={TAP} disabled={waiting} onClick={() => void remote.loadFromMachine()} data-testid="machine-file-load">{w.load(machine)}</button>
            {draft?.theirs && <button type="button" className="btn" style={TAP} disabled={waiting} onClick={() => void remote.overwriteFile()} data-testid="machine-file-overwrite">{w.overwrite}</button>}
          </div>
        </div>
      )}
      <Suspense fallback={<p className="hint" role="status" style={{ margin: 0 }}>{w.loadingEditor}</p>}>
        <CodeMirrorFile key={`${chat}\u0000${file.path}`} path={file.path} text={text} busy={!typing} label={w.editSource} palette={PALETTE}
          onChange={(next) => { if (typing) remote.editFile(next); }} onSave={() => { if (typing && draft) void remote.saveFile(); }} />
      </Suspense>
      <div className="chips">
        {state === "unknown" ? (
          <button type="button" className="btn" style={TAP} disabled={waiting || !remote.may("file_read")} onClick={() => void remote.lookAgain(file.path)} data-testid="machine-file-look">{w.lookAgain}</button>
        ) : (
          <button type="button" className="btn" style={TAP} disabled={!draft || state !== "editing" || !!draft.gone || waiting} onClick={() => void remote.saveFile()} data-testid="machine-file-save">
            {state === "saving" ? w.saving : w.save}
          </button>
        )}
        {draft && <button type="button" className="btn ghost" style={TAP} onClick={() => copy(draft.text)} data-testid="machine-file-copy">{w.copy}</button>}
        {draft && <button type="button" className="btn ghost" style={TAP} disabled={state === "saving" || state === "looking"} onClick={() => remote.discardDraft(chat, file.path)} data-testid="machine-file-discard">{w.discard}</button>}
      </div>
      {draft && <span className="hint" role="status" data-testid="machine-file-unsaved">{w.notSaved(machine)}</span>}
    </section>
  );
}

/** The person's unsaved edits of files on this machine that are not open in the editor now: after the greyed view's clear,
 *  Back or another chat, each stays with Copy and Discard until the person saves or discards it (part 15). */
export function MachineDrafts({ m, remote, drafts, machine, shown }: { m: MacStrings; remote: MacRemote; drafts: readonly RemoteDraft[]; machine: string; shown: { chat: string; path: string } | null }) {
  const rest = drafts.filter((d) => d.chat !== shown?.chat || d.path !== shown.path);
  if (!rest.length) return null;
  return (
    <section className="box" style={OWNER_CARD} aria-label={m.files.drafts(machine)} data-testid="machine-drafts">
      <h2 style={{ margin: 0, fontSize: 17 }}>{m.files.drafts(machine)}</h2>
      <p className="hint" style={{ margin: 0 }}>{m.files.draftsHelp}</p>
      <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 12 }}>
        {rest.map((draft) => (
          <li key={`${draft.chat}\u0000${draft.path}`} style={COLUMN} data-testid="machine-draft">
            <span style={MONO}>{draft.path}</span>
            <span className="hint" role="status">{m.files.notSaved(machine)}</span>
            <DraftState m={m} draft={draft} machine={machine} />
            <div className="chips">
              <button type="button" className="btn ghost" style={TAP} onClick={() => copy(draft.text)} data-testid="machine-draft-copy">{m.files.copy}</button>
              <button type="button" className="btn ghost" style={TAP} disabled={draft.state === "saving" || draft.state === "looking"} onClick={() => remote.discardDraft(draft.chat, draft.path)} data-testid="machine-draft-discard">{m.files.discard}</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const COLUMN: CSSProperties = { display: "flex", flexDirection: "column", gap: 8 };
/** How many paths are drawn at a time on a phone's screen. */
const PAGE = 100;
const MONO: CSSProperties = { fontFamily: "var(--aui-font-mono)", fontSize: 13, overflowWrap: "anywhere" };
/** A file's text, whole, its line breaks kept, scrolling inside its own box, as an ask's command does (MacTab.tsx). */
const TEXT: CSSProperties = { ...MONO, margin: 0, padding: "12px 14px", borderRadius: "var(--rad)", background: "var(--soft)", whiteSpace: "pre-wrap", maxHeight: "60vh", overflowY: "auto", overscrollBehavior: "contain" };
const NAME: CSSProperties = { ...MONO, display: "block", width: "100%", minHeight: 40, padding: "8px 10px", textAlign: "left", border: 0, borderRadius: "var(--rad)", background: "transparent", color: "inherit" };

/** One file from the machine, read only. */
export function RemoteFileView({ m, file }: { m: MacStrings; file: RemoteFile }) {
  return (
    <section style={COLUMN} aria-label={m.files.readOnly} data-testid="machine-file-view" data-kind={file.kind}>
      <span className="hint">{m.files.readOnly}</span>
      <span style={MONO}>{file.path}</span>
      {file.cut && <p className="hint" role="status" style={{ margin: 0 }} data-testid="machine-file-cut">{m.files.fileCut}</p>}
      {file.kind === "binary" ? <p style={{ margin: 0 }} data-testid="machine-file-binary">{m.files.binary}</p>
        : file.kind === "image" ? <img src={file.content} alt={file.path} style={{ display: "block", alignSelf: "flex-start", maxWidth: "100%", maxHeight: "60vh", objectFit: "contain" }} data-testid="machine-file-image" />
        : <pre style={TEXT} tabIndex={0} data-testid="machine-file-text">{file.content}</pre>}
    </section>
  );
}

export function MachineFilesPanel({ m, remote, files, note, chat = null, machine = m.machine }: { m: MacStrings; remote: MacRemote; files: FilesView | undefined; note(note: AskNote): ReactNode; chat?: string | null; machine?: string }) {
  const [shown, setShown] = useState(false);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const paths = files?.list?.paths;
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    return !paths ? [] : q ? paths.filter((p) => p.toLowerCase().includes(q)) : paths;
  }, [paths, query]);
  if (!remote.may("files_list")) return null;
  const view = remote.view;
  const reading = files?.reading ?? null;
  const locked = reading !== null || view.phase !== "paired" || view.operation.busy || !!view.operation.confirm || !remote.may("file_read");
  const toggle = () => {
    if (shown) {
      // What the file showed goes from memory with the card; the paths stay with the chat until it closes.
      remote.closeFile();
      setShown(false);
      return;
    }
    setShown(true);
    void remote.listFiles();
  };
  return (
    <section className="box" style={OWNER_CARD} aria-label={m.files.title} data-testid="machine-files">
      <h2 style={{ margin: 0, fontSize: 17 }}>{m.files.title}</h2>
      <p className="hint" style={{ margin: 0 }}>{m.files.help}</p>
      <div className="chips">
        <button type="button" className="btn" style={TAP} aria-expanded={shown} onClick={toggle}>{shown ? m.files.close : m.files.open}</button>
        {shown && !files?.file && <button type="button" className="btn" style={TAP} disabled={!!files?.listing} onClick={() => void remote.listFiles()}>{m.files.refresh}</button>}
      </div>
      {shown && (
        <div style={COLUMN}>
          {files?.listing && <p className="hint" role="status" style={{ margin: 0 }}>{m.files.loading}</p>}
          {files?.note && note(files.note)}
          {reading !== null && <p className="hint" role="status" style={{ margin: 0 }} data-testid="machine-file-reading">{m.files.reading}</p>}
          {files?.file ? (
            <>
              <div><button type="button" className="btn" style={TAP} onClick={() => remote.closeFile()}>{m.files.back}</button></div>
              {chat && files.file.hash && remote.may("file_save") ? (
                <RemoteFileEditor m={m} remote={remote} file={files.file} chat={chat} machine={machine} draft={remote.draftOf(chat, files.file.path)} />
              ) : (
                <>
                  {/* Why this file opens read only: a whole text without Terminal, or a file the machine would show masked or cut. */}
                  {files.file.hash ? <p className="hint" style={{ margin: 0 }} data-testid="machine-file-needs-terminal">{m.files.needsTerminal(machine)}</p>
                    : (files.file.kind === "text" || files.file.kind === "markdown") && <p className="hint" style={{ margin: 0 }} data-testid="machine-file-not-editable">{m.files.notEditable}</p>}
                  <RemoteFileView m={m} file={files.file} />
                </>
              )}
            </>
          ) : files?.list && (
            <>
              {files.list.cut && <p className="hint" role="status" style={{ margin: 0 }} data-testid="machine-files-cut">{m.files.cut}</p>}
              {!files.list.paths.length ? <p style={{ margin: 0 }}>{m.files.empty}</p> : (
                <>
                  <label htmlFor="machine-files-find" style={{ fontSize: 13, fontWeight: 600 }}>{m.files.find}</label>
                  <input id="machine-files-find" className="input" value={query} maxLength={4096} onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }} />
                  {!found.length && <p style={{ margin: 0 }}>{m.files.noMatch}</p>}
                  <ul style={{ margin: 0, padding: 0, listStyle: "none" }} aria-label={m.files.title} data-testid="machine-files-list">
                    {found.slice(0, limit).map((path) => (
                      <li key={path}><button type="button" style={NAME} disabled={locked} onClick={() => void remote.openFile(path)}>{path}</button></li>
                    ))}
                  </ul>
                  {found.length > limit && <div><button type="button" className="btn" style={TAP} onClick={() => setLimit((n) => n + PAGE)}>{m.files.more(found.length - limit)}</button></div>}
                </>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
