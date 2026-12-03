// A remote lane's files on the phone (item 278h; docs/multi-machine.md, part 15): the open coding chat's files on the
// machine that does the work, read only, as the browser page has them until an editor here is decided (question 11). The
// list comes with Work and no passkey, each time the person asks; a file opens with the session's passkey, through the one
// path every request a passkey answers takes (the shared client's `openFile`).
//
// What a machine sends is shown, never run (R13): text and markdown as plain text, so a link in a file is never something to
// tap, a picture only as PNG, JPEG or WebP, and nothing of any other file. Nothing here writes, and nothing is kept: the list
// and the file live in the client's memory with the open chat (`OpenChat.files`) and go with it.
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import type { AskNote, FilesView, MacRemote, RemoteFile } from "@manut/machine-client";
import { OWNER_CARD, OWNER_TAP as TAP } from "../../ui/owner";
import type { MacStrings } from "../strings";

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

export function MachineFilesPanel({ m, remote, files, note }: { m: MacStrings; remote: MacRemote; files: FilesView | undefined; note(note: AskNote): ReactNode }) {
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
              <RemoteFileView m={m} file={files.file} />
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
