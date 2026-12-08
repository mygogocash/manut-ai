import { Button } from "@manut/ui-kit";
import { lazy, Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { t } from "../i18n";
import type { FilesHost, FileView } from "./fileRead";
import { FileActions, FileEditorFlow, type EditState } from "./fileEdit";
import { openBuffer, releaseBuffer } from "./editBuffers";
import { ReadOnlyFile } from "./ReadOnlyFile";
import { FileCompare } from "./FileCompare";
import { setAutoSave, useAutoSave, useAutoSaveUnkept, useAutoSaver } from "./autoSave";

const CodeMirrorFile = lazy(() => import("./CodeMirrorFile"));
export function fileEditError(code: string): string {
  if (code === "too_large") return t("files.editTooLarge");
  if (code === "path_refused" || code === "not_a_lane") return t("files.writeRefused");
  if (code === "already_exists") return t("files.exists");
  if (code === "untracked") return t("files.untracked");
  if (code === "not_editable") return t("files.notEditable");
  if (code === "write_unsupported") return t("files.writeUnsupported");
  if (code === "compare_unread") return t("files.compareFailed");
  if (code === "not_comparable") return t("files.notComparable");
  return t("files.writeFailed");
}
/** `autoSave`, `autoUnkept` and `onAutoSave` are the auto save choice (autoSave.ts) and whether it is for this run only: the choice is drawn only
 *  where a place gives `onAutoSave`. They are props, not read here, because this is called as a plain function by its tests and so holds no hooks. */
export function FileEditorView({ state: s, running, writable, flow, children, autoSave = false, autoUnkept = false, onAutoSave }: { state: EditState; running: boolean; writable: boolean; flow: FileEditorFlow; children?: ReactNode; autoSave?: boolean; autoUnkept?: boolean; onAutoSave?: (on: boolean) => void }) {
  return <section className="lf-edit" data-testid="lane-file-edit">
    {s.error && <p role="alert">{fileEditError(s.error)}</p>}
    {s.editing ? <>
      <div className="lf-path mono">{s.file.path}</div>
      {running && <p role="status" data-testid="lane-file-agent">{t("files.agentEditing")}</p>}
      {s.conflict && <div className="lf-conflict" role="alert" data-testid="lane-file-conflict">
        <p>{t("files.conflict")}</p>
        <div className="lf-bar">
          <Button disabled={s.busy} onClick={() => flow.keepEditing()}>{t("files.keepEditing")}</Button>
          <Button disabled={s.busy} onClick={() => void flow.loadDisk()}>{t("files.loadDisk")}</Button>
          <Button disabled={s.busy} onClick={() => void flow.save(true)}>{t("files.overwrite")}</Button>
        </div>
      </div>}
      {/* Beside the banner and not in it: the banner holds the three answers, and this only shows what the file on disk says before one is given. */}
      {s.conflict && <div className="lf-bar">
        <Button disabled={s.busy} testId="lane-file-compare-disk" onClick={() => void flow.compareDisk()}>{t("files.compareDisk")}</Button>
      </div>}
      {children}
      <div className="lf-bar">
        {/* Save is the editor's one action, so the kit's primary; while it saves it says so after a ring and keeps its width and its focus */}
        <Button kind="primary" busy={s.busy} busyLabel={t("files.saving")} testId="lane-file-save" onClick={() => void flow.save()}>{t("files.save")}</Button>
        <Button disabled={s.busy} onClick={() => flow.close()}>{t("files.closeEdit")}</Button>
        <Button disabled={s.busy} testId="lane-file-compare-toggle" onClick={() => s.compare === "saved" ? flow.endCompare() : flow.compareSaved()}>{t(s.compare === "saved" ? "files.compareHide" : "files.compare")}</Button>
        {onAutoSave && <label className="lf-auto" title={t("files.autoSaveHint")}>
          <input type="checkbox" checked={autoSave} onChange={(e) => onAutoSave(e.target.checked)} data-testid="lane-file-autosave" />
          {t("files.autoSave")}
        </label>}
        <span role="status">{s.saved ? t("files.saved") : s.text !== s.baseline ? t("files.unsaved") : ""}</span>
      </div>
      {autoSave && (s.autoPaused
        ? <p role="status" className="mut" data-testid="lane-file-auto-paused">{t("files.autoPaused")}</p>
        : <p className="mut" data-testid="lane-file-auto-hint">{t("files.autoSaveHint")}</p>)}
      {/* The switch shows the choice in force, also where storage refused it, so the person can always turn auto save off; this says that it
          will not be there next time. It is drawn off as well as on: a refused "off" can leave an older "on" in storage. */}
      {onAutoSave && autoUnkept && <p role="status" className="mut" data-testid="lane-file-auto-unkept">{t("files.autoSaveUnkept")}</p>}
      {s.compare && <FileCompare path={s.file.path} title={t(s.compare === "disk" ? "files.compareDiskTitle" : "files.compareSavedTitle")} before={s.compare === "disk" ? s.disk ?? "" : s.baseline} after={s.text} />}
      {s.discarding && <div role="alertdialog" aria-modal="false" aria-label={t("files.discardAsk")}>
        <p>{t("files.discardAsk")}</p>
        <Button onClick={() => flow.keepDraft()}>{t("files.keepEditing")}</Button>
        <Button onClick={() => flow.discard()}>{t("files.discard")}</Button>
      </div>}
    </> : <>
      {/* The Edit button is in the file's toolbar (FileEditor), so this says only why there is none. */}
      {!(s.file.hash && writable) && <p className="mut">{t("files.notEditable")}</p>}
      <ReadOnlyFile file={s.file} />
    </>}
  </section>;
}
/** `lead` is drawn first in the file's toolbar: the Open in the editor button and its error, which the lane's view owns. */
export function FileEditor({ dir, file, host, running, actions, lead }: { dir: string; file: FileView; host: FilesHost; running: boolean; actions: FileActions; lead?: ReactNode }) {
  // The buffer is main's, held by the lane's folder and the file (editBuffers.ts), so an edit outlives this pane and is the same one the
  // lane's second window edits.
  const [flow] = useState(() => openBuffer(dir, file, host));
  const state = useSyncExternalStore(flow.subscribe, flow.get, flow.get);
  const autoSave = useAutoSave();
  const autoUnkept = useAutoSaveUnkept();
  // Auto save belongs to the editor in this window, for as long as it is mounted. It is not part of the buffer, which the lane's second
  // window edits too and which a pane's own extra state change would tell that window about (windows/paneOwner.ts).
  useAutoSaver(flow, autoSave);
  useEffect(() => { flow.accept(file); }, [flow, file]);
  useEffect(() => () => releaseBuffer(dir, file.path, flow), [dir, file.path, flow]);
  return <><div className="lf-toolbar" role="toolbar" aria-label={t("files.toolbar")} data-testid="lane-file-toolbar">
    {lead}
    {host.laneFileRename && <>
      <Button disabled={state.editing || state.busy} onClick={() => actions.ask("rename", state.file)}>{t("files.rename")}</Button>
      <Button disabled={state.editing || state.busy} onClick={() => actions.ask("move", state.file)}>{t("files.move")}</Button>
    </>}
    {host.laneFileRemove && <Button disabled={state.editing || state.busy} onClick={() => actions.ask("delete", state.file)}>{t("files.delete")}</Button>}
    {!state.editing && state.file.hash && host.laneFileSave && <Button testId="lane-file-edit-start" disabled={state.busy} onClick={() => flow.begin()}>{t("files.edit")}</Button>}
  </div><FileEditorView state={state} flow={flow} running={running} writable={!!host.laneFileSave} autoSave={autoSave} autoUnkept={autoUnkept} onAutoSave={setAutoSave}>
    <Suspense fallback={<p role="status">{t("files.loadingEditor")}</p>}>
      {state.editing && <CodeMirrorFile path={file.path} text={state.text} busy={state.busy && !state.autoSaving} onChange={(text) => flow.change(text)} onSave={() => void flow.save()} />}
    </Suspense>
  </FileEditorView></>;
}
