// A remote lane's files on this desktop (item 278h; docs/multi-machine.md, part 15): the open coding chat's files on the
// machine that does the work, read only, as a local lane's Files shows them (item 149, code/LaneFiles.tsx). The list comes
// with Work and no passkey, each time the person asks; a file opens with the session's passkey, through the one path every
// request a passkey answers takes (the shared client's `openFile`), so macOS's sheet names it ("read files on Studio Mac").
//
// What a machine sends is shown, never run (R13): text and markdown as plain text, so a link in a file is never something
// to press, a picture only as PNG, JPEG or WebP, and nothing of any other file. Saving from afar is item 278i: nothing here
// writes. The list and the file live in the client's memory with the open chat (`OpenChat.files`) and go with it.
import { useMemo, useState, type ReactNode } from "react";
import type { AskNote, FilesView, MacRemote, RemoteFile } from "@manut/machine-client";
import { rankFiles } from "../code/fileRead";
import { t } from "../i18n";

/** How many paths are drawn at a time, as the local list draws them. */
const PAGE = 200;

/** One file from the machine, read only, in the local viewer's frame. */
export function RemoteFileView({ file }: { file: RemoteFile }) {
  return (
    <section className="mcs-file" aria-label={t("files.readOnly")} data-testid="machine-file-view" data-kind={file.kind}>
      <span className="help">{t("files.readOnly")}</span>
      <span className="mcs-file-path">{file.path}</span>
      {file.cut && <p className="mcs-note info" role="status" data-testid="machine-file-cut">{t("machines.files.fileCut")}</p>}
      {file.kind === "binary" ? <p className="help" data-testid="machine-file-binary">{t("files.binary")}</p>
        : file.kind === "image" ? <img src={file.content} alt={file.path} data-testid="machine-file-image" />
        : <pre className="mcs-file-text" tabIndex={0} data-testid="machine-file-text">{file.content}</pre>}
    </section>
  );
}

export function MachineFilesPanel({ remote, files, note }: { remote: MacRemote; files: FilesView | undefined; note(note: AskNote): ReactNode }) {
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
              <RemoteFileView file={files.file} />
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
