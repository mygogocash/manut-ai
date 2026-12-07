// A remote lane's files on this desktop (item 278h; docs/multi-machine.md, part 15): the open coding chat's files on the
// machine that does the work, read only, as a local lane's Files shows them (item 149, code/LaneFiles.tsx). The list comes
// with Work and no passkey, each time the person asks; a file opens with the session's passkey, through the one path every
// request a passkey answers takes (the shared client's `openFile`), so macOS's sheet names it ("read files on Studio Mac").
//
// What a machine sends is shown, never run (R13): text and markdown as plain text, so a link in a file is never something
// to press, a picture only as PNG, JPEG or WebP, and nothing of any other file. The list and the file live in the client's
// memory with the open chat (`OpenChat.files`) and go with it.
//
// Since item 278i a file the machine gave a hash (a whole text the masker left as it was) opens in item 165's editor when this
// device has Work and Terminal, and Save writes at once through the shared client's `saveFile`, with the session's passkey.
// Without Terminal every file opens read only and says why. The edits are the person's own (`RemoteDraft`): they stay, marked
// "Not saved on Studio Mac" with Copy and Discard, after the greyed view's clear, Back or another chat (`MachineDrafts`), and a
// save the link cut says it is not known and offers Look again, never a second send. Nothing here creates, renames, moves or
// deletes a file: those stay at the machine.
import { lazy, Suspense, useMemo, useState, type ReactNode } from "react";
import type { AskNote, FilesView, MacRemote, RemoteDraft, RemoteFile } from "@manut/machine-client";
import { rankFiles } from "../code/fileRead";
import { t } from "../i18n";

const CodeMirrorFile = lazy(() => import("../code/CodeMirrorFile"));

/** Puts the edits on the clipboard, so the person keeps them whatever becomes of the file. A refusal changes nothing. */
function copy(text: string): void {
  void navigator.clipboard?.writeText(text).catch(() => undefined);
}

/** What one draft says of itself: where its save stands, and what Look again found. */
function DraftState({ draft, machine }: { draft: RemoteDraft; machine: string }) {
  if (draft.gone) return <p className="mcs-note info" role="status" data-testid="machine-draft-gone">{t("machines.files.laneGone", { machine })}</p>;
  if (draft.state === "unknown") return <p className="mcs-note warn" role="alert" data-testid="machine-draft-unknown">{t("machines.files.unknown", { machine })}</p>;
  if (draft.state === "looking") return <p className="help" role="status">{t("machines.files.looking")}</p>;
  if (draft.found === "edits") return <p className="mcs-note ok" role="status" data-testid="machine-draft-found" data-found="edits">{t("machines.files.foundEdits", { machine })}</p>;
  if (draft.found === "opened") return <p className="mcs-note info" role="status" data-testid="machine-draft-found" data-found="opened">{t("machines.files.foundOpened", { machine })}</p>;
  return null;
}

/** The open file in item 165's editor: the draft's text, or the file's as read; Save; 165's banner when the file changed on the
 *  machine; and, after a save the link cut, Look again. */
export function RemoteFileEditor({ remote, file, draft, chat, machine }: { remote: MacRemote; file: RemoteFile; draft: RemoteDraft | null; chat: string; machine: string }) {
  const view = remote.view;
  const waiting = view.phase !== "paired" || view.operation.busy || !!view.operation.confirm;
  const state = draft?.state ?? "editing";
  const typing = state === "editing" && !draft?.gone && !waiting;
  const text = draft?.text ?? file.content;
  return (
    <section className="mcs-file mcs-edit" aria-label={file.path} data-testid="machine-file-edit" data-state={draft ? state : "clean"}>
      <span className="mcs-file-path">{file.path}</span>
      {draft && <DraftState draft={draft} machine={machine} />}
      {state === "conflict" && (
        <div className="mcs-conflict" role="alert" data-testid="machine-file-conflict">
          <p>{t(draft?.found === "changed" ? "machines.files.foundChanged" : "machines.files.conflict", { machine })}</p>
          <div className="mcs-acts">
            <button type="button" className="btn ghost" disabled={waiting} onClick={() => remote.keepEditing()} data-testid="machine-file-keep">{t("files.keepEditing")}</button>
            <button type="button" className="btn ghost" disabled={waiting} onClick={() => void remote.loadFromMachine()} data-testid="machine-file-load">{t("machines.files.load", { machine })}</button>
            {draft?.theirs && <button type="button" className="btn" disabled={waiting} onClick={() => void remote.overwriteFile()} data-testid="machine-file-overwrite">{t("files.overwrite")}</button>}
          </div>
        </div>
      )}
      <Suspense fallback={<p role="status">{t("files.loadingEditor")}</p>}>
        <CodeMirrorFile key={`${chat}\u0000${file.path}`} path={file.path} text={text} busy={!typing} onChange={(next) => { if (typing) remote.editFile(next); }} onSave={() => { if (typing && draft) void remote.saveFile(); }} />
      </Suspense>
      <div className="mcs-acts">
        {state === "unknown" ? (
          <button type="button" className="btn" disabled={waiting || !remote.may("file_read")} onClick={() => void remote.lookAgain(file.path)} data-testid="machine-file-look">{t("machines.files.lookAgain")}</button>
        ) : (
          <button type="button" className="btn" disabled={!draft || state !== "editing" || !!draft.gone || waiting} onClick={() => void remote.saveFile()} data-testid="machine-file-save">
            {t(state === "saving" ? "files.saving" : "files.save")}
          </button>
        )}
        {draft && <button type="button" className="btn ghost" onClick={() => copy(draft.text)} data-testid="machine-file-copy">{t("machines.files.copy")}</button>}
        {draft && <button type="button" className="btn ghost" disabled={state === "saving" || state === "looking"} onClick={() => remote.discardDraft(chat, file.path)} data-testid="machine-file-discard">{t("files.discard")}</button>}
        {draft && <span role="status" data-testid="machine-file-unsaved">{t("machines.files.notSaved", { machine })}</span>}
      </div>
    </section>
  );
}

/** The person's unsaved edits of files on this machine that are not open in the editor now: after the greyed view's clear,
 *  Back or another chat, each stays with Copy and Discard until the person saves or discards it (part 15). */
export function MachineDrafts({ remote, drafts, machine, shown }: { remote: MacRemote; drafts: readonly RemoteDraft[]; machine: string; shown: { chat: string; path: string } | null }) {
  const rest = drafts.filter((d) => d.chat !== shown?.chat || d.path !== shown.path);
  if (!rest.length) return null;
  return (
    <section className="mcs-form" aria-label={t("machines.files.drafts", { machine })} data-testid="machine-drafts">
      <p className="help">{t("machines.files.draftsHelp")}</p>
      <ul className="mcs-files-list">
        {rest.map((draft) => (
          <li key={`${draft.chat}\u0000${draft.path}`} className="mcs-draft" data-testid="machine-draft">
            <div className="mcs-draft-head">
              <span className="mcs-file-path">{draft.path}</span>
              <span className="help" role="status">{t("machines.files.notSaved", { machine })}</span>
            </div>
            <DraftState draft={draft} machine={machine} />
            <div className="mcs-acts">
              <button type="button" className="btn ghost" onClick={() => copy(draft.text)} data-testid="machine-draft-copy">{t("machines.files.copy")}</button>
              <button type="button" className="btn ghost" disabled={draft.state === "saving" || draft.state === "looking"} onClick={() => remote.discardDraft(draft.chat, draft.path)} data-testid="machine-draft-discard">{t("files.discard")}</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** How many paths are drawn at a time, as the local list draws them. */
const PAGE = 200;

/** Defense-in-depth image allowlist matching `@manut/machine-client` (R13): only base64 PNG, JPEG, or WebP data URLs may enter `<img src>`. */
const SAFE_IMAGE_DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

/** One file from the machine, read only, in the local viewer's frame. */
export function RemoteFileView({ file }: { file: RemoteFile }) {
  const safeImage = file.kind === "image" && SAFE_IMAGE_DATA_URL.test(file.content);
  return (
    <section className="mcs-file" aria-label={t("files.readOnly")} data-testid="machine-file-view" data-kind={file.kind}>
      <span className="help">{t("files.readOnly")}</span>
      <span className="mcs-file-path">{file.path}</span>
      {file.cut && <p className="mcs-note info" role="status" data-testid="machine-file-cut">{t("machines.files.fileCut")}</p>}
      {file.kind === "binary" || (file.kind === "image" && !safeImage) ? <p className="help" data-testid="machine-file-binary">{t("files.binary")}</p>
        : safeImage ? <img src={file.content} alt={file.path} data-testid="machine-file-image" />
        : <pre className="mcs-file-text" tabIndex={0} data-testid="machine-file-text">{file.content}</pre>}
    </section>
  );
}

export function MachineFilesPanel({ remote, files, note, chat = null, machine = t("machines.aMachine") }: { remote: MacRemote; files: FilesView | undefined; note(note: AskNote): ReactNode; chat?: string | null; machine?: string }) {
  const [shown, setShown] = useState(false);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const paths = files?.list?.paths;
  const found = useMemo(() => (!paths ? [] : query.trim() ? rankFiles(paths, query.trim()) : paths), [paths, query]);
  if (!remote.may("files_list")) return null;
  const view = remote.view;
  const reading = files?.reading ?? null;
  const locked = reading !== null || view.phase !== "paired" || view.operation.busy || !!view.operation.confirm || !remote.may("file_read");
  const toggle = () => {
    if (shown) {
      // What the file showed goes from memory with the panel; the paths stay with the chat until it closes.
      remote.closeFile();
      setShown(false);
      return;
    }
    setShown(true);
    void remote.listFiles();
  };
  return (
    <section className="mcs-form" aria-label={t("machines.files.title")} data-testid="machine-files">
      <div className="mcs-acts">
        <button type="button" className="btn" aria-expanded={shown} onClick={toggle} data-testid="machine-files-toggle">
          {t(shown ? "machines.files.close" : "machines.files.open")}
        </button>
        {shown && !files?.file && (
          <button type="button" className="btn ghost" disabled={!!files?.listing} onClick={() => void remote.listFiles()} data-testid="machine-files-refresh">
            {t("files.refresh")}
          </button>
        )}
      </div>
      {shown && (
        <>
          <p className="help">{t("machines.files.help")}</p>
          {files?.listing && <p className="help" role="status">{t("files.loading")}</p>}
          {files?.note && note(files.note)}
          {reading !== null && <p className="help" role="status" data-testid="machine-file-reading">{t("machines.files.reading", { path: reading })}</p>}
          {files?.file ? (
            <>
              <div className="mcs-acts">
                <button type="button" className="btn ghost" onClick={() => remote.closeFile()} data-testid="machine-file-back">{t("machines.files.back")}</button>
              </div>
              {chat && files.file.hash && remote.may("file_save") ? (
                <RemoteFileEditor remote={remote} file={files.file} chat={chat} machine={machine} draft={remote.draftOf(chat, files.file.path)} />
              ) : (
                <>
                  {/* Why this file opens read only: a whole text without Terminal, or a file the machine would show masked or cut. */}
                  {files.file.hash ? <p className="help" data-testid="machine-file-needs-terminal">{t("machines.files.needsTerminal", { machine })}</p>
                    : (files.file.kind === "text" || files.file.kind === "markdown") && <p className="help" data-testid="machine-file-not-editable">{t("files.notEditable")}</p>}
                  <RemoteFileView file={files.file} />
                </>
              )}
            </>
          ) : files?.list && (
            <>
              {files.list.cut && <p className="mcs-note info" role="status" data-testid="machine-files-cut">{t("machines.files.listCut")}</p>}
              {!files.list.paths.length ? <p className="help">{t("files.empty")}</p> : (
                <>
                  <label htmlFor="machine-files-find" className="mcs-q">{t("machines.files.find")}</label>
                  <input id="machine-files-find" className="input" value={query} maxLength={4096} onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }} data-testid="machine-files-find" />
                  {!found.length && <p className="help">{t("machines.files.noMatch")}</p>}
                  <ul className="mcs-files-list" aria-label={t("machines.files.title")} data-testid="machine-files-list">
                    {found.slice(0, limit).map((path) => (
                      <li key={path}>
                        <button type="button" className="mcs-file-name" disabled={locked} onClick={() => void remote.openFile(path)}>{path}</button>
                      </li>
                    ))}
                  </ul>
                  {found.length > limit && <button type="button" className="btn ghost" onClick={() => setLimit((n) => n + PAGE)}>{t("files.more", { n: found.length - limit })}</button>}
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
