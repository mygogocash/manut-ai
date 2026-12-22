import { Button } from "@manut/ui-kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { t } from "../i18n";
import { getHost } from "../sessions/host";
import { keyedProps, keyShown, useKeys } from "../app/keyHints";
import { isMacHere } from "../app/keys";
import { openQuickOpen } from "../palette/state";
import { Icon } from "../ui";
import { openFileInEditor, useEditorChoice } from "./editor";
import { showFile, loadFiles, forgetFile, toggleFolder, useFiles, keepFileTab, renameFileTab, dropFileTab, filesState, type FilesState } from "./fileStore";
import type { FileSearch } from "./fileRead";
import { FileEditor } from "./FileEditor";
import { FileTabs } from "./FileTabs";
import { FolderTree } from "./FolderTree";
import { PAGE_ROWS } from "./fileTree";
import { DOUBLE_CLICK_MS, FILES_TREE_PX, isFolded } from "./filesLayout";
import { FileActions } from "./fileEdit";
import { FileActionDialog } from "./FileActions";
import { setLaneFileActionHold } from "./laneViewHold";
import { ReadOnlyFile } from "./ReadOnlyFile";
import { neighbourOf } from "./tabRules";
import "./filesplit.css";

export { ReadOnlyFile } from "./ReadOnlyFile";

interface FilesViewProps {
  dir: string;
  state: FilesState;
  query: string; onQuery(q: string): void; onSearch(): void; onBack(): void;
  search: FileSearch | null; searching: boolean; searchFailed: boolean;
  /** A single click: opens the file in the preview tab. */
  onPick(path: string): void;
  /** A double click: opens the file in a tab that stays. */
  onKeep(path: string): void;
  /** A click on a tab's title. */
  onTab(path: string): void;
  onToggle(folder: string, open: boolean): void; onReload(): void; onQuickOpen(): void;
  editor: string | null; onEditor(): void; editorError: string | null;
  onNew?: () => void; renderFile?(file: NonNullable<FilesState["file"]>, lead: ReactNode): ReactNode;
}
function LaneFilesView(p: FilesViewProps) {
  const keys = useKeys();
  const root = useRef<HTMLDivElement>(null);
  const reader = useRef<HTMLDivElement>(null);
  const treeCol = useRef<HTMLElement>(null);
  const foldButton = useRef<HTMLButtonElement>(null);
  // The view's own width, measured on the view and not on the window: a pane that is narrow in a wide window folds its tree.
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver((entries) => { const last = entries[entries.length - 1]; if (last) setWidth(last.contentRect.width); });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const folded = isFolded(width);
  const [treeOpen, setTreeOpen] = useState(false);
  useEffect(() => { if (!folded) setTreeOpen(false); }, [folded]);
  const showTree = !folded || treeOpen;
  // The tree that opens over the file takes the focus, so its keys and Escape work at once.
  useEffect(() => {
    if (folded && treeOpen) treeCol.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"], input')?.focus();
  }, [folded, treeOpen]);
  // A file picked while the tree is folded over the file closes the tree and puts the focus in the file; Escape closes it and gives the focus back to its button.
  const wantReader = useRef(false);
  const filePath = p.state.file?.path;
  useEffect(() => {
    if (!filePath) return;
    const at = document.activeElement;
    if (wantReader.current || !at || at === document.body || !treeCol.current?.contains(at)) reader.current?.focus({ preventScroll: true });
    wantReader.current = false;
  }, [filePath]);
  // A click opens a preview at once, but the folded tree stays for the time a double click takes, so the second click reaches the row and
  // keeps the tab. The tree closes then, or at once on the double click. Unmounting the row on the first click lost every double click.
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopTimer = () => { if (closeTimer.current !== null) { clearTimeout(closeTimer.current); closeTimer.current = null; } };
  useEffect(() => stopTimer, []);
  // The file takes the focus before the row that holds it goes; a file still opening takes it when it has loaded (`wantReader`).
  const foldAway = () => { stopTimer(); wantReader.current = true; reader.current?.focus({ preventScroll: true }); setTreeOpen(false); };
  const choose = (open: (path: string) => void, keep: boolean) => (path: string) => {
    open(path);
    if (!folded) return;
    stopTimer();
    if (keep) foldAway(); else closeTimer.current = setTimeout(foldAway, DOUBLE_CLICK_MS);
  };
  const query = useRef<HTMLInputElement>(null);
  // Back to the files removes the button, or the result, that holds the focus, so the query field (which stays) takes it first.
  const back = () => { query.current?.focus(); p.onBack(); };
  const onColumnKey = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape") return;
    if (p.search) { e.stopPropagation(); back(); return; }
    if (folded && treeOpen) { e.stopPropagation(); stopTimer(); setTreeOpen(false); foldButton.current?.focus(); }
  };
  // The folded tree is an overlay that is not modal: Tab out of it would land on the tabs and toolbar it covers, which cannot be seen, so
  // the tree closes when the focus goes anywhere but the tree or its own button (which sits just before the tabs). Watched as focus
  // arrives, so a window that merely lost the focus, or a control removed under it, leaves the tree as it is.
  useEffect(() => {
    if (!folded || !treeOpen) return;
    const arrived = (e: FocusEvent) => {
      const to = e.target as Node | null;
      if (!to || treeCol.current?.contains(to) || to === foldButton.current || to === document.body) return;
      stopTimer(); setTreeOpen(false);
    };
    document.addEventListener("focusin", arrived);
    return () => document.removeEventListener("focusin", arrived);
  }, [folded, treeOpen]);
  const paths = p.state.files?.paths ?? [];
  // Only a small visible slice of rows is drawn; the shell and Quick open retain the full bounded list.
  const [limit, setLimit] = useState(PAGE_ROWS);
  const lead = <>
    {p.editor && <Button onClick={p.onEditor} testId="lane-file-editor">{t("editor.open", { name: p.editor })}</Button>}
    {p.editorError && <p role="alert">{p.editorError}</p>}
  </>;
  return <div className="lf lf-split" data-testid="lane-files" ref={root} data-folded={folded || undefined} style={{ "--lf-tree-w": `${FILES_TREE_PX}px` } as React.CSSProperties}>
    {showTree && <aside className="lf-tree" ref={treeCol} id="lane-files-tree" aria-label={t("files.listLabel")} data-testid="lane-files-tree" onKeyDown={onColumnKey}>
      <div className="lf-head">
        <Button kind="icon" label={t("files.quickOpen")} {...keyedProps(t("files.quickOpen"), keyShown(keys, "quick-open", isMacHere()))} onClick={p.onQuickOpen} testId="lane-files-quick"><Icon name="search" size={14} /></Button>
        <Button kind="icon" label={t("files.refresh")} onClick={p.onReload} disabled={p.state.reading} testId="lane-files-refresh"><Icon name="rotate-cw" size={14} /></Button>
        {p.onNew && <Button kind="icon" label={t("files.new")} onClick={p.onNew} testId="lane-file-new"><Icon name="file-plus" size={14} /></Button>}
      </div>
      <form className="lf-bar" onSubmit={(e) => { e.preventDefault(); p.onSearch(); }}>
        <input className="st-input" aria-label={t("files.find")} placeholder={t("files.findPh")} value={p.query} onChange={(e) => p.onQuery(e.target.value)} maxLength={4096} ref={query} data-testid="lane-files-query" />
        <Button type="submit" disabled={!p.query.length || p.searching}>{t("files.find")}</Button>
      </form>
      {(p.state.reading || p.searching || p.state.opening) && <p role="status">{t("files.loading")}</p>}
      {p.state.failed && <p role="alert">{t("files.unavailable")}</p>}
      {p.searchFailed && <p role="alert">{t("files.searchFailed")}</p>}
      {p.state.files?.cut && <p role="status" data-testid="lane-files-cut">{t("files.listCut")}</p>}
      {p.state.files?.marks === null && <p role="status" className="mut" data-testid="lane-files-marks-unread">{t("files.marksUnread")}</p>}
      {p.search ? <>
        <Button kind="quiet" onClick={back} testId="lane-files-back">{t("files.treeBack")}</Button>
        {p.search.cut && <p role="status">{t("files.searchCut")}</p>}
        {!p.search.hits.length && <p>{t("files.noMatches")}</p>}
        <ul className="lf-list" aria-label={t("files.find")} data-testid="lane-files-results">{p.search.hits.map((h, i) => <li key={`${h.path}:${h.row}:${i}`}>
          <button type="button" onClick={() => choose(p.onPick, false)(h.path)} className="lf-hit"><span className="mono">{h.path}:{h.row}</span><span>{h.text}</span></button>
        </li>)}</ul>
      </> : <>
        {p.state.files && !paths.length && <p>{t("files.empty")}</p>}
        {p.state.files && !!paths.length && <FolderTree files={p.state.files} open={p.state.open} selected={p.state.selected} limit={limit}
          onToggle={p.onToggle} onPick={choose(p.onPick, false)} onKeep={choose(p.onKeep, true)} onMore={setLimit} />}
      </>}
    </aside>}
    <section className="lf-main" data-testid="lane-files-main">
      <FileTabs dir={p.dir} tabs={p.state.tabs} selected={p.state.selected} onOpen={p.onTab}
        leading={folded ? <button type="button" ref={foldButton} className="k-btn lf-fold" aria-expanded={treeOpen} aria-controls="lane-files-tree" data-testid="lane-files-fold"
          onClick={() => setTreeOpen((o) => !o)}><Icon name="panel-left" size={14} /><span>{t("files.treeShow")}</span></button> : null} />
      {p.state.fileFailed && <p role="alert">{t("files.readFailed")}</p>}
      {p.state.file
        ? <div ref={reader} tabIndex={-1} className="lf-file">{p.renderFile ? p.renderFile(p.state.file, lead) : <><div className="lf-toolbar">{lead}</div><ReadOnlyFile file={p.state.file} /></>}</div>
        : !p.state.opening && !p.state.fileFailed && <p className="mut" data-testid="lane-files-none">{t("files.noFileOpen")}</p>}
    </section>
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
  const actions = useMemo(() => new FileActions(dir ?? "", host, async (path, from) => {
    if (!dir) return;
    setSearch(null);
    await loadFiles(dir);
    if (from?.kind === "delete") {
      // The file is gone, so its tab goes with it; the open file moves to the tab beside it, or the view is left empty.
      const was = filesState(dir);
      const next = was.selected === from.path ? neighbourOf(was.tabs, from.path) : null;
      dropFileTab(dir, from.path);
      if (was.selected === from.path) { if (next) await showFile(dir, next, host, "keep"); else forgetFile(dir); }
      return;
    }
    // A renamed or moved file keeps its tab, under its new name.
    if (from && path) renameFileTab(dir, from.path, path);
    if (path) await showFile(dir, path, host, "keep"); else forgetFile(dir);
  }), [dir, host]);
  const actionState = useSyncExternalStore(actions.subscribe, actions.get, actions.get);
  const fileActionActive = actionState !== null;
  useEffect(() => {
    if (!dir || !fileActionActive) return;
    setLaneFileActionHold(dir, true);
    return () => setLaneFileActionHold(dir, false);
  }, [dir, fileActionActive]);
  useEffect(() => () => { request.current++; }, [dir]);
  const editorHost = useMemo(() => ({
    editors: host.editors?.bind(host),
    openInEditor: async (_folder: string, id: string, at?: { path: string }) => {
      if (!dir || !at || !host.laneFileEditor) throw new Error("not a file inside the folder");
      await host.laneFileEditor(dir, at.path, id);
    },
  }), [host, dir]);
  if (!dir) return <p className="mut">{t("files.unavailable")}</p>;
  return <><FileActionDialog flow={actions} /><LaneFilesView dir={dir} state={state} query={query} search={search} searching={searching} searchFailed={searchFailed}
    onNew={host.laneFileNew ? () => actions.ask("new") : undefined}
    renderFile={(file, lead) => <FileEditor key={`${dir}:${file.path}`} dir={dir} file={file} host={host} running={running} actions={actions} lead={lead} />}
    onQuery={(q) => { request.current++; setQuery(q); setSearch(null); setSearching(false); setSearchFailed(false); }}
    onBack={() => { request.current++; setSearch(null); setSearching(false); setSearchFailed(false); }}
    onSearch={() => {
      if (!host.laneFindFiles || !query.length) { setSearchFailed(true); return; }
      const token = ++request.current;
      setSearching(true); setSearchFailed(false);
      void host.laneFindFiles(dir, query).then((got) => { if (token === request.current) { setSearch(got); setSearching(false); } }, () => { if (token === request.current) { setSearchFailed(true); setSearching(false); } });
    }}
    onPick={(path) => { setEditorError(null); void showFile(dir, path, host, "preview"); }}
    onKeep={(path) => { setEditorError(null); void showFile(dir, path, host, "keep"); }}
    onTab={(path) => {
      setEditorError(null);
      // The tab's own title is a click on a file already open: it keeps the tab, and a different tab is opened as a kept one.
      if (filesState(dir).selected === path) keepFileTab(dir, path); else void showFile(dir, path, host, "keep");
    }}
    onToggle={(folder, open) => toggleFolder(dir, folder, open)}
    onReload={() => void loadFiles(dir)} onQuickOpen={() => openQuickOpen()}
    editor={host.laneFileEditor ? editor?.label ?? null : null} editorError={editorError}
    onEditor={() => { if (state.file) void openFileInEditor(editorHost, dir, { path: state.file.path }).catch((e: unknown) => setEditorError(e instanceof Error ? e.message : t("files.readFailed"))); }} /></>;
}
