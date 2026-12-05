import { Button } from "@manut/ui-kit";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { t } from "../i18n";
import { FileActions, type ActionState } from "./fileEdit";
import { fileEditError } from "./FileEditor";

export function FileActionView({ state: s, flow }: { state: ActionState; flow: FileActions }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    // Delete defaults to Cancel, so opening the question cannot turn a second Enter into a deletion.
    ref.current?.querySelector<HTMLElement>(s.kind === "delete" ? "[data-cancel]" : "input")?.focus();
    return () => { if (back && document.contains(back)) back.focus(); };
  }, [s.kind]);
  const label = t(s.kind === "new" ? "files.new" : s.kind === "rename" ? "files.rename" : s.kind === "move" ? "files.move" : "files.delete");
  return <div ref={ref} className="lf-action" role={s.kind === "delete" ? "alertdialog" : "dialog"} aria-modal="false" aria-label={label} data-testid="lane-file-action" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); flow.cancel(); } }}>
    <form onSubmit={(e) => { e.preventDefault(); if (s.kind !== "delete") void flow.confirm(); }}>
      {s.kind === "delete" ? <>
        <p>{t("files.deleteAsk", { path: s.path })}</p>
        {!s.tracked && <p data-testid="lane-file-untracked">{t("files.untracked")}</p>}
      </> : <label>{t(s.kind === "rename" ? "files.newName" : "files.relativePath")}
        <input className="st-input" value={s.to} maxLength={4096} disabled={s.busy} onChange={(e) => flow.target(e.target.value)} data-testid="lane-file-target" />
      </label>}
      {s.error && <p role="alert">{fileEditError(s.error)}</p>}
      <div className="lf-bar">
        <Button disabled={s.busy} data-cancel onClick={() => flow.cancel()}>{t("files.cancel")}</Button>
        {/* the kit's danger is for deleting only, and this is the press that deletes, after the question above it */}
        <Button kind={s.kind === "delete" ? "danger" : "primary"} type={s.kind === "delete" ? "button" : "submit"} disabled={s.busy || (s.kind !== "delete" && !s.to)} testId="lane-file-confirm" onClick={s.kind === "delete" ? () => void flow.confirm() : undefined}>{label}</Button>
      </div>
    </form>
  </div>;
}
export function FileActionDialog({ flow }: { flow: FileActions }) {
  const state = useSyncExternalStore(flow.subscribe, flow.get, flow.get);
  return state ? <FileActionView key={`${state.kind}:${state.path}`} state={state} flow={flow} /> : null;
}
