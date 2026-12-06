// Open on that machine, in an editor there (item 278k; docs/multi-machine.md, part 15): a coding chat's lane, or a project the
// machine listed, opened in one of item 107's editors on the machine's own screen, for a person who is at that machine or can see
// its screen. It is offered only with Work and Terminal, and only with the editors the machine's `status` says it has; each
// opening asks for Touch ID or the password through the one path every passkey request takes (the shared client's
// `openInEditor`), and macOS's sheet names it ("open a folder in an editor on Studio Mac"). Nothing opens on this desktop.
//
// A refusal and a closed sheet's Confirm are the operation's, which the chat (`OperationNote`) and the machine's row on the
// Machines page (`OperationFeedback`) already show; this card says only where it opened.
import { useState } from "react";
import { REMOTE_EDITOR_NAMES, type RemoteEditorId } from "@manut/remote-channel";
import type { MacRemote } from "@manut/machine-client";
import { t } from "../i18n";

/** `chat` opens that coding chat's lane; without it the person picks one of the machine's projects. */
export function MachineEditorPanel({ remote, name, chat }: { remote: MacRemote; name: string; chat?: string }) {
  const [editor, setEditor] = useState<RemoteEditorId | "">("");
  const [project, setProject] = useState("");
  const [opened, setOpened] = useState<RemoteEditorId | null>(null);
  const view = remote.view;
  const editors = remote.editors();
  if (view.phase !== "paired" || !editors.length) return null;
  // The person's pick while the machine still has it; otherwise the first it names, in 107's order.
  const chosen = editor !== "" && editors.includes(editor) ? editor : editors[0]!;
  const projects = view.projects;
  const target = chat !== undefined ? { chat } : projects.some((p) => p.id === project) ? { project } : projects[0] ? { project: projects[0].id } : null;
  const busy = view.operation.busy || !!view.operation.confirm;
  const title = t("machines.editor.title", { machine: name });
  return (
    <section className="rm-card mcs-form" aria-label={title} data-testid="machine-editor">
      <p>{title}</p>
      <span className="help">{t("machines.editor.help", { machine: name })}</span>
      <form className="mcs-acts" onSubmit={(e) => {
        e.preventDefault();
        if (!target) return;
        setOpened(null);
        void remote.openInEditor(target, chosen).then((answer) => setOpened(answer?.t === "done" ? chosen : null));
      }}>
        {chat === undefined && (
          <label>{t("machines.editor.project")} <select className="input" value={target && "project" in target ? target.project : ""} onChange={(e) => setProject(e.target.value)} disabled={busy || !projects.length} data-testid="machine-editor-project">
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
        )}
        <label>{t("machines.editor.editor")} <select className="input" value={chosen} onChange={(e) => setEditor(e.target.value as RemoteEditorId)} disabled={busy} data-testid="machine-editor-pick">
          {editors.map((id) => <option key={id} value={id}>{REMOTE_EDITOR_NAMES[id]}</option>)}
        </select></label>
        <button type="submit" className="btn" disabled={busy || !target} data-testid="machine-editor-open">{t("machines.editor.open")}</button>
      </form>
      {opened && <p className="mcs-note ok" role="status" data-testid="machine-editor-opened">{t("machines.editor.opened", { editor: REMOTE_EDITOR_NAMES[opened], machine: name })}</p>}
    </section>
  );
}
