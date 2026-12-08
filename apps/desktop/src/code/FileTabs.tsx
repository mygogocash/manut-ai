// The row of tabs of the files opened in a lane (item 352). Which tab opens, replaces or closes is decided in tabRules.ts and fileStore.ts; this
// draws them, and carries the one question a tab with unsaved edits asks before it closes. A tab never drops an edit: a close goes through
// `closeFileTab`, which refuses a tab with edits unless the person has saved or given them up here.
import { Button } from "@manut/ui-kit";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { t } from "../i18n";
import { Icon } from "../ui";
import { autoSaveOn } from "./autoSave";
import { heldBuffer, isDirty, onBuffersChange, releaseBuffer } from "./editBuffers";
import { closeFileTab, isUnsaved, keepFileTab } from "./fileStore";
import type { FileTab } from "./tabRules";
import { getHost } from "../sessions/host";

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const noop = () => () => {};

/** Whether `path` of the lane's folder has edits not saved, and whether it is being edited at all, read live: the buffer may not exist yet
 *  when the tab is drawn (it is made when the editor mounts), so the buffer itself is a store too. */
export function useBufferState(dir: string, path: string): { dirty: boolean; editing: boolean } {
  const flow = useSyncExternalStore(onBuffersChange, () => heldBuffer(dir, path), () => undefined);
  const dirty = useSyncExternalStore(flow ? flow.subscribe : noop, () => isDirty(flow), () => false);
  const editing = useSyncExternalStore(flow ? flow.subscribe : noop, () => !!flow?.get().editing, () => false);
  return { dirty, editing };
}

function Tab({ dir, tab, active, onOpen, onClose, hold, onKey }: {
  dir: string; tab: FileTab; active: boolean; onOpen(path: string): void; onClose(path: string): void;
  hold(path: string, el: HTMLElement | null): void; onKey(e: React.KeyboardEvent, path: string): void;
}) {
  const { dirty, editing } = useBufferState(dir, tab.path);
  // An edit keeps a preview tab, as in VS Code: the next single click must not replace a file with words in it.
  useEffect(() => { if (tab.preview && (dirty || editing)) keepFileTab(dir, tab.path); }, [dir, tab.path, tab.preview, dirty, editing]);
  const name = nameOf(tab.path);
  return <div role="presentation" className="lf-tab" data-active={active || undefined} data-preview={tab.preview || undefined} data-dirty={dirty || undefined} data-testid="lane-file-tab" data-path={tab.path}>
    <button type="button" role="tab" aria-selected={active} tabIndex={active ? 0 : -1} ref={(el) => hold(tab.path, el)}
      className="lf-tab-title" title={tab.preview ? t("files.tabPreview", { name: tab.path }) : tab.path}
      onClick={() => onOpen(tab.path)} onDoubleClick={() => keepFileTab(dir, tab.path)} onKeyDown={(e) => onKey(e, tab.path)}>
      <span className={`mono${tab.preview ? " lf-tab-preview" : ""}`}>{name}</span>
      {dirty && <><span className="lf-tab-dot" aria-hidden="true" data-testid="lane-file-tab-dot" /><span className="vh">{t("files.tabUnsaved", { name })}</span></>}
    </button>
    <button type="button" className="lf-tab-x" tabIndex={-1} aria-label={t("files.tabClose", { name })} title={t("files.tabClose", { name })}
      data-testid="lane-file-tab-close" onClick={() => onClose(tab.path)}><Icon name="x" size={12} /></button>
  </div>;
}

/** `leading` is drawn before the tabs, for the button that opens the folded tree. */
export function FileTabs({ dir, tabs, selected, leading, onOpen }: { dir: string; tabs: readonly FileTab[]; selected: string | null; leading?: ReactNode; onOpen(path: string): void }) {
  // The tab the question is about, and the answer's failure. Both are about one lane's folder, so a switch of lane clears them.
  const [asking, setAsking] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const held = useRef(new Map<string, HTMLElement>());
  const hold = (path: string, el: HTMLElement | null) => { if (el) held.current.set(path, el); else held.current.delete(path); };
  // A close that waited (an auto save) is dropped when the lane changed or the row went away meanwhile.
  const generation = useRef(0);
  useEffect(() => { const g = generation; setAsking(null); setFailed(null); return () => { g.current++; }; }, [dir]);
  const focusAfter = useRef<string | null>(null);
  useEffect(() => {
    const want = focusAfter.current;
    if (want === null) return;
    focusAfter.current = null;
    (held.current.get(want) ?? held.current.get(selected ?? "") ?? [...held.current.values()][0])?.focus();
  });

  const close = async (path: string) => {
    setFailed(null);
    const gen = ++generation.current;
    if (isUnsaved(dir, path) && autoSaveOn()) {
      // Auto save is the person's own choice to have drafts written, so closing writes the draft first and asks only when that did not work.
      await heldBuffer(dir, path)?.autoSave();
      if (gen !== generation.current) return;
    }
    if (closeFileTab(dir, path, false, getHost())) { focusAfter.current = selected ?? ""; return; }
    setAsking(path);
  };
  const answer = async (path: string, how: "save" | "discard" | "cancel") => {
    const flow = heldBuffer(dir, path);
    const gen = ++generation.current;
    if (how === "cancel" || !flow) { setAsking(null); focusAfter.current = path; return; }
    if (how === "discard") {
      flow.discard();
      closeFileTab(dir, path, true, getHost());
      releaseBuffer(dir, path, flow);
      setAsking(null); focusAfter.current = selected ?? "";
      return;
    }
    await flow.save();
    if (gen !== generation.current) return;
    setAsking(null);
    if (closeFileTab(dir, path, false, getHost())) focusAfter.current = selected ?? "";
    else { setFailed(path); focusAfter.current = path; }
  };
  const onKey = (e: React.KeyboardEvent, path: string) => {
    const at = tabs.findIndex((x) => x.path === path);
    const go = (i: number) => { const to = tabs[(i + tabs.length) % tabs.length]; if (to) { e.preventDefault(); held.current.get(to.path)?.focus(); } };
    if (e.key === "ArrowRight") go(at + 1);
    else if (e.key === "ArrowLeft") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(tabs.length - 1);
    else if (e.key === "Delete") { e.preventDefault(); void close(path); }
  };
  return <div className="lf-tabrow" data-testid="lane-file-tabrow">
    {leading}
    <div role="tablist" aria-label={t("files.tabs")} className="lf-tabs">
      {tabs.map((tab) => <Tab key={tab.path} dir={dir} tab={tab} active={tab.path === selected} hold={hold} onKey={onKey}
        onOpen={onOpen} onClose={(p) => void close(p)} />)}
    </div>
    {asking && <CloseAsk path={asking} onAnswer={(how) => void answer(asking, how)} />}
    {failed && <p role="alert" className="lf-tab-failed">{t("files.closeSaveFailed", { name: nameOf(failed) })}</p>}
  </div>;
}

/** The question a tab with unsaved edits asks. It is not modal (the file stays readable), Save has the focus, and Escape is Cancel. */
function CloseAsk({ path, onAnswer }: { path: string; onAnswer(how: "save" | "discard" | "cancel"): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("[data-first]")?.focus(); }, []);
  return <div ref={ref} role="alertdialog" aria-modal="false" aria-label={t("files.closeAsk", { name: nameOf(path) })} className="lf-closeask" data-testid="lane-file-tab-ask"
    onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onAnswer("cancel"); } }}>
    <p>{t("files.closeAsk", { name: nameOf(path) })}</p>
    <div className="lf-bar">
      <Button kind="primary" data-first testId="lane-file-tab-ask-save" onClick={() => onAnswer("save")}>{t("files.closeSave")}</Button>
      <Button testId="lane-file-tab-ask-discard" onClick={() => onAnswer("discard")}>{t("files.discard")}</Button>
      <Button testId="lane-file-tab-ask-cancel" onClick={() => onAnswer("cancel")}>{t("files.cancel")}</Button>
    </div>
  </div>;
}
