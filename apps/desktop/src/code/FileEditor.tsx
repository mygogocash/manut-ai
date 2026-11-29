import { lazy, Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { t } from "../i18n";
import type { FilesHost, FileView } from "./fileRead";
import { FileActions, FileEditorFlow, type EditState } from "./fileEdit";
import { ReadOnlyFile } from "./LaneFiles";
import { publishFile } from "./fileStore";

const CodeMirrorFile = lazy(() => import("./CodeMirrorFile"));
const held = new Map<string, FileEditorFlow>();
export function fileEditError(code: string): string {
  if (code === "too_large") return t("files.editTooLarge");
  if (code === "path_refused" || code === "not_a_lane") return t("files.writeRefused");
  if (code === "already_exists") return t("files.exists");
  if (code === "untracked") return t("files.untracked");
  if (code === "not_editable") return t("files.notEditable");
  if (code === "write_unsupported") return t("files.writeUnsupported");
  return t("files.writeFailed");
}
export function FileEditorView({ state: s, running, writable, flow, children }: { state: EditState; running: boolean; writable: boolean; flow: FileEditorFlow; children?: ReactNode }) {
  return <section className="lf-edit" data-testid="lane-file-edit">
    {s.error && <p role="alert">{fileEditError(s.error)}</p>}
    {s.editing ? <>
      <div className="lf-path mono">{s.file.path}</div>
      {running && <p role="status" data-testid="lane-file-agent">{t("files.agentEditing")}</p>}
      {s.conflict && <div className="lf-conflict" role="alert" data-testid="lane-file-conflict">
        <p>{t("files.conflict")}</p>
        <div className="lf-bar">
          <button type="button" className="st-btn" disabled={s.busy} onClick={() => flow.keepEditing()}>{t("files.keepEditing")}</button>
          <button type="button" className="st-btn" disabled={s.busy} onClick={() => void flow.loadDisk()}>{t("files.loadDisk")}</button>
          <button type="button" className="st-btn" disabled={s.busy} onClick={() => void flow.save(true)}>{t("files.overwrite")}</button>
        </div>
      </div>}
      {children}
      <div className="lf-bar">
        <button type="button" className="st-btn" disabled={s.busy} data-testid="lane-file-save" onClick={() => void flow.save()}>{t(s.busy ? "files.saving" : "files.save")}</button>
        <button type="button" className="st-btn" disabled={s.busy} onClick={() => flow.close()}>{t("files.closeEdit")}</button>
        <span role="status">{s.saved ? t("files.saved") : s.text !== s.baseline ? t("files.unsaved") : ""}</span>
      </div>
      {s.discarding && <div role="alertdialog" aria-modal="false" aria-label={t("files.discardAsk")}>
        <p>{t("files.discardAsk")}</p>
        <button type="button" className="st-btn" onClick={() => flow.keepDraft()}>{t("files.keepEditing")}</button>
        <button type="button" className="st-btn" onClick={() => flow.discard()}>{t("files.discard")}</button>
      </div>}
    </> : <>
      {s.file.hash && writable ? <button type="button" className="st-btn" data-testid="lane-file-edit-start" onClick={() => flow.begin()}>{t("files.edit")}</button> : <p className="mut">{t("files.notEditable")}</p>}
      <ReadOnlyFile file={s.file} />
    </>}
  </section>;
}
export function FileEditor({ dir, file, host, running, actions }: { dir: string; file: FileView; host: FilesHost; running: boolean; actions: FileActions }) {
  const key = `${dir}\0${file.path}`;
  const [flow] = useState(() => {
    const flow = held.get(key) ?? new FileEditorFlow(dir, file, host, (updated) => publishFile(dir, updated));
    held.set(key, flow);
    return flow;
  });
  const state = useSyncExternalStore(flow.subscribe, flow.get, flow.get);
  useEffect(() => { flow.accept(file); }, [flow, file]);
  useEffect(() => () => { if (!flow.get().editing && !flow.get().busy) held.delete(key); }, [key, flow]);
  return <><div className="lf-bar">
    {host.laneFileRename && <>
      <button type="button" className="st-btn" disabled={state.editing || state.busy} onClick={() => actions.ask("rename", state.file)}>{t("files.rename")}</button>
      <button type="button" className="st-btn" disabled={state.editing || state.busy} onClick={() => actions.ask("move", state.file)}>{t("files.move")}</button>
    </>}
    {host.laneFileRemove && <button type="button" className="st-btn" disabled={state.editing || state.busy} onClick={() => actions.ask("delete", state.file)}>{t("files.delete")}</button>}
  </div><FileEditorView state={state} flow={flow} running={running} writable={!!host.laneFileSave}>
    <Suspense fallback={<p role="status">{t("files.loadingEditor")}</p>}>
      {state.editing && <CodeMirrorFile path={file.path} text={state.text} busy={state.busy} onChange={(text) => flow.change(text)} onSave={() => void flow.save()} />}
    </Suspense>
  </FileEditorView></>;
}
