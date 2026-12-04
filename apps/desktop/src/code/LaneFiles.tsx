import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { t } from "../i18n";
import { Markdown } from "../chat/parts/Markdown";
import { getHost } from "../sessions/host";
import { keyedProps, keyShown, useKeys } from "../app/keyHints";
import { isMacHere } from "../app/keys";
import { openQuickOpen } from "../palette/state";
import { openFileInEditor, useEditorChoice } from "./editor";
import { showFile, loadFiles, forgetFile, toggleFolder, useFiles, type FilesState } from "./fileStore";
import { readFile, type FileSearch } from "./fileRead";
import { FileEditor } from "./FileEditor";
import { FolderTree } from "./FolderTree";
import { PAGE_ROWS } from "./fileTree";
import { FileActions } from "./fileEdit";
import { FileActionDialog } from "./FileActions";

/** A file's view as the shell sent it: the shell masked it before it left (item 205), so it is drawn as it is. */
export function ReadOnlyFile({ file }: { file: NonNullable<FilesState["file"]> }) {
  const safe = readFile(file);
  return <section className="lf-content" aria-label={t("files.readOnly")} data-testid="lane-file-view" data-code-editor>
    <div className="mut">{t("files.readOnly")}</div>
    <div className="mono lf-path">{safe.path}</div>
    {safe.cut && <p role="status" data-testid="lane-file-cut">{t("files.fileCut")}</p>}
    {safe.kind === "binary" ? <p data-testid="lane-file-binary">{t("files.binary")}</p>
      : safe.kind === "image" ? <img className="lf-image" src={safe.content} alt={safe.path} data-testid="lane-file-image" />
      : safe.kind === "markdown" ? <div className="md" data-testid="lane-file-markdown"><Markdown text={safe.content} /></div>
      : <pre className="mono lf-text" data-testid="lane-file-text">{safe.content}</pre>}
  </section>;
}

interface FilesViewProps {
  state: FilesState;
  query: string; onQuery(q: string): void; onSearch(): void;
  search: FileSearch | null; searching: boolean; searchFailed: boolean;
  onPick(path: string): void; onToggle(folder: string, open: boolean): void; onReload(): void; onQuickOpen(): void;
  editor: string | null; onEditor(): void; editorError: string | null;
  onNew?: () => void; renderFile?(file: NonNullable<FilesState["file"]>): ReactNode;
}
function LaneFilesView(p: FilesViewProps) {
  const keys = useKeys();
  const reader = useRef<HTMLDivElement>(null);
  const selectedPath = p.state.file?.path;
  useEffect(() => {
    if (!selectedPath) return;
    reader.current?.scrollIntoView({ block: "start" });
    reader.current?.focus({ preventScroll: true });
  }, [selectedPath]);
  const paths = p.state.files?.paths ?? [];
  // Only a small visible slice of rows is drawn; the shell and Quick open retain the full bounded list.
  const [limit, setLimit] = useState(PAGE_ROWS);
  return <div className="lf" data-testid="lane-files">
    <div className="lf-bar">
      <button type="button" className="st-btn" {...keyedProps(t("files.quickOpen"), keyShown(keys, "quick-open", isMacHere()))} onClick={p.onQuickOpen} data-testid="lane-files-quick">{t("files.quickOpen")}</button>
      <button type="button" className="st-btn" onClick={p.onReload} disabled={p.state.reading}>{t("files.refresh")}</button>
      {p.onNew && <button type="button" className="st-btn" onClick={p.onNew} data-testid="lane-file-new">{t("files.new")}</button>}
    </div>
    <form className="lf-bar" onSubmit={(e) => { e.preventDefault(); p.onSearch(); }}>
      <input className="st-input" aria-label={t("files.find")} placeholder={t("files.findPh")} value={p.query} onChange={(e) => p.onQuery(e.target.value)} maxLength={4096} data-testid="lane-files-query" />
      <button type="submit" className="st-btn" disabled={!p.query.length || p.searching}>{t("files.find")}</button>
    </form>
    {(p.state.reading || p.searching || p.state.opening) && <p role="status">{t("files.loading")}</p>}
    {p.state.failed && <p role="alert">{t("files.unavailable")}</p>}
    {p.searchFailed && <p role="alert">{t("files.searchFailed")}</p>}
    {p.state.files?.cut && <p role="status" data-testid="lane-files-cut">{t("files.listCut")}</p>}
    {p.state.files?.marks === null && <p role="status" className="mut" data-testid="lane-files-marks-unread">{t("files.marksUnread")}</p>}
    {p.state.fileFailed && <p role="alert">{t("files.readFailed")}</p>}
    {p.state.file && <div ref={reader} tabIndex={-1}>
      {p.editor && <button type="button" className="st-btn" onClick={p.onEditor} data-testid="lane-file-editor">{t("editor.open", { name: p.editor })}</button>}
      {p.editorError && <p role="alert">{p.editorError}</p>}
      {p.renderFile ? p.renderFile(p.state.file) : <ReadOnlyFile file={p.state.file} />}
    </div>}
    {p.search ? <>
      {p.search.cut && <p role="status">{t("files.searchCut")}</p>}
      {!p.search.hits.length && <p>{t("files.noMatches")}</p>}
      <ul className="lf-list" aria-label={t("files.find")} data-testid="lane-files-results">{p.search.hits.map((h, i) => <li key={`${h.path}:${h.row}:${i}`}>
        <button type="button" onClick={() => p.onPick(h.path)} className="lf-hit"><span className="mono">{h.path}:{h.row}</span><span>{h.text}</span></button>
      </li>)}</ul>
    </> : <>
      {p.state.files && !paths.length && <p>{t("files.empty")}</p>}
      {p.state.files && !!paths.length && <FolderTree files={p.state.files} open={p.state.open} selected={p.state.selected} limit={limit}
        onToggle={p.onToggle} onPick={p.onPick} onMore={setLimit} />}
    </>}

  </div>;
}

export function LaneFiles({ dir, mark, running = false }: { dir: string | null; mark: string; running?: boolean }) {
  const state = useFiles(dir, mark, true);
  const host = getHost();
  const editor = useEditorChoice(host, dir);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<FileSearch | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const request = useRef(0);
  const actions = useMemo(() => new FileActions(dir ?? "", host, async (path) => {
    if (!dir) return;
    setSearch(null);
    await loadFiles(dir);
    if (path) await showFile(dir, path); else forgetFile(dir);
  }), [dir, host]);
  useEffect(() => () => { request.current++; }, [dir]);
  const editorHost = useMemo(() => ({
    editors: host.editors?.bind(host),
    openInEditor: async (_folder: string, id: string, at?: { path: string }) => {
      if (!dir || !at || !host.laneFileEditor) throw new Error("not a file inside the folder");
      await host.laneFileEditor(dir, at.path, id);
    },
  }), [host, dir]);
  if (!dir) return <p className="mut">{t("files.unavailable")}</p>;
  return <><FileActionDialog flow={actions} /><LaneFilesView state={state} query={query} search={search} searching={searching} searchFailed={searchFailed}
    onNew={host.laneFileNew ? () => actions.ask("new") : undefined}
    renderFile={(file) => <FileEditor key={`${dir}:${file.path}`} dir={dir} file={file} host={host} running={running} actions={actions} />}
    onQuery={(q) => { request.current++; setQuery(q); setSearch(null); setSearching(false); setSearchFailed(false); }}
    onSearch={() => {
      if (!host.laneFindFiles || !query.length) { setSearchFailed(true); return; }
      const token = ++request.current;
      setSearching(true); setSearchFailed(false);
      void host.laneFindFiles(dir, query).then((got) => { if (token === request.current) { setSearch(got); setSearching(false); } }, () => { if (token === request.current) { setSearchFailed(true); setSearching(false); } });
    }}
    onPick={(path) => { setEditorError(null); void showFile(dir, path); }} onToggle={(folder, open) => toggleFolder(dir, folder, open)}
    onReload={() => void loadFiles(dir)} onQuickOpen={() => openQuickOpen()}
    editor={host.laneFileEditor ? editor?.label ?? null : null} editorError={editorError}
    onEditor={() => { if (state.file) void openFileInEditor(editorHost, dir, { path: state.file.path }).catch((e: unknown) => setEditorError(e instanceof Error ? e.message : t("files.readFailed"))); }} /></>;
}
