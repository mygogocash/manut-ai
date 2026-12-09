// Open on that machine, in an editor there (items 278o and 278p; the desktop's card is item 278k's,
// apps/desktop/src/machines/Editor.tsx): either an open coding chat's lane or a project the machine listed, opened in one of
// item 107's editors on the machine's own screen. It is offered only with Work and Terminal and only with the editors the
// machine's `status` names (the shared client's `editors`), and in project mode only while the machine lists at least one
// project; each opening asks for the passkey through the one path every passkey request takes (`openInEditor`), with no second
// way round. No folder, path or flag is built here: the card names the chat or listed project id and an id of the fixed list,
// and the machine maps that target to its own folder (never home).
//
// A refusal and a closed sheet are the operation's, which the page already shows (`OperationNote`); this card says only where
// it opened, and says it only for the opening whose answer is the latest and still matches the shown target and editor.
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { REMOTE_EDITOR_NAMES, type RemoteEditorId } from "@manut/remote-channel";
import type { MacRemote } from "@manut/machine-client";
import { OWNER_CARD, OWNER_TAP as TAP } from "@manut/ui-kit";
import type { MacStrings } from "../strings/mac";

const COLUMN: CSSProperties = { display: "flex", flexDirection: "column", gap: 8, minWidth: 0 };
// WebKit ignores `min-height` on native menulist selects; an explicit floor height keeps phone tap targets at least 44px.
const PICK: CSSProperties = { ...TAP, height: "max(44px, 2.75em)", maxWidth: "100%" };

/** `chat` opens that coding chat's lane; without it the person picks one of the machine's listed projects. */
export function MachineEditorPanel({ m, remote, name, chat }: { m: MacStrings; remote: MacRemote; name: string; chat?: string }) {
  const [editor, setEditor] = useState<RemoteEditorId | "">("");
  const [project, setProject] = useState("");
  const [opened, setOpened] = useState<{ editor: RemoteEditorId; target: string } | null>(null);
  const projectId = useId();
  const editorId = useId();
  // A late answer changes nothing: each opening takes a number before it waits, and only the latest may say "Opened".
  const turn = useRef(0);
  const inFlight = useRef<{ editor: RemoteEditorId; target: string } | null>(null);
  const card = useRef<HTMLElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  // When an opening finishes before React commits `busy: false`, remember to return focus to Open once it is enabled again.
  const returnFocus = useRef(false);
  // Where the card sits and whether focus was inside it, so that when the editor or project list empties (or the pairing
  // ends) and the card goes, focus moves to an enabled control beside it and not to the page's top.
  const home = useRef<HTMLElement | null>(null);
  const hadFocus = useRef(false);
  const droppedOpening = useRef(false);
  // Switching machines without remounting drops the prior machine's project and editor choices.
  useEffect(() => {
    setProject("");
    setEditor("");
  }, [remote]);
  // Unmounting or switching to another machine or chat invalidates any opening still waiting for a passkey or answer.
  // A layout effect, so the recovery flag is set before the focus effect below reads it in this same commit. When an opening
  // is dropped but the card stays (the new machine lists the same project and editor), its Open button was disabled under
  // the person's focus and A's answer will now be ignored, so recovery is scheduled here; the focus effect still acts only
  // if focus is on the card or lost, and it clears the flag at once when the card is not shown.
  useLayoutEffect(() => {
    setOpened(null);
    // Keep a recovery the invalidation effect already scheduled: a machine switch with no opening pending must not clear it.
    returnFocus.current = returnFocus.current || droppedOpening.current;
    droppedOpening.current = false;
    inFlight.current = null;
    return () => {
      // The cleanup runs before the next body, so it is where an opening still pending is seen.
      droppedOpening.current = inFlight.current !== null;
      turn.current += 1;
      inFlight.current = null;
    };
  }, [remote, chat]);
  const view = remote.view;
  const editors = remote.editors();
  const projects = view.phase === "paired" ? (view.projects ?? []) : [];
  const shown = view.phase === "paired" && editors.length > 0 && (chat !== undefined ? chat.startsWith("agent:") : projects.length > 0);
  const busy = view.phase !== "paired" || view.operation.busy || !!view.operation.confirm;
  // The person's pick while the machine still names it; otherwise the first listed, in the machine's order.
  const chosen: RemoteEditorId | null = editors.length > 0 ? (editor !== "" && editors.includes(editor) ? editor : editors[0]!) : null;
  const chosenProject = chat === undefined && projects.length > 0 ? (projects.some((p) => p.id === project) ? project : projects[0]!.id) : "";
  const targetKey = chat !== undefined ? `chat:${chat}` : chosenProject ? `project:${chosenProject}` : "";
  // An empty list is "being read again" (a reconnect or a refresh blanks it before the answer lands), not "the machine dropped
  // it", so a pick is cleared only when the machine lists others and not this one. `chosen` already falls back to the first
  // listed while the pick is absent, and the pick returns with the list.
  const projectGone = chat === undefined && project !== "" && projects.length > 0 && !projects.some((p) => p.id === project);
  const editorGone = editor !== "" && editors.length > 0 && !editors.includes(editor);
  const openedGone = opened !== null && (!shown || opened.target !== targetKey || opened.editor !== chosen);
  const editorsKey = JSON.stringify(editors);
  const projectsKey = JSON.stringify(projects.map((p) => p.id));
  // Clear vanished picks, stale Opened text, and any pending opening whose target or editor disappeared so restoring that
  // project or editor later never re-selects it or resurrects an older confirmation without a fresh opening.
  useLayoutEffect(() => {
    const pending = inFlight.current;
    const editorSet = new Set(JSON.parse(editorsKey) as string[]);
    const projectSet = new Set(JSON.parse(projectsKey) as string[]);
    const pendingGone = pending !== null && (
      !shown
      || !editorSet.has(pending.editor)
      || (pending.target.startsWith("project:") && !projectSet.has(pending.target.slice("project:".length)))
    );
    if (pendingGone) {
      turn.current += 1;
      inFlight.current = null;
      // The stale confirmation is suppressed, but the card is still here and its Open button was disabled under the
      // person's focus, so focus recovery stays pending (the next effect only acts if focus is still on the card or lost).
      returnFocus.current = shown;
    }
    if (projectGone) setProject("");
    if (editorGone) setEditor("");
    if (openedGone) setOpened(null);
  }, [shown, editorsKey, projectsKey, projectGone, editorGone, openedGone]);
  useLayoutEffect(() => {
    if (shown) {
      home.current = card.current?.parentElement ?? null;
      if (returnFocus.current && !busy) {
        returnFocus.current = false;
        const active = document.activeElement;
        if (!active || active === document.body || active === card.current) openButton.current?.focus();
      }
      return;
    }
    returnFocus.current = false;
    if (!hadFocus.current) return;
    hadFocus.current = false;
    const parent = home.current;
    const active = document.activeElement;
    if (!parent || (active && active !== document.body && active.isConnected)) return;
    const next = parent.querySelector<HTMLElement>("button:not(:disabled), textarea:not(:disabled), input:not(:disabled), select:not(:disabled), a[href]");
    if (next) next.focus();
    else {
      parent.tabIndex = -1;
      parent.focus();
    }
  });
  if (!shown || !chosen) return null;
  const target = chat !== undefined ? { chat } : { project: chosenProject };
  const title = m.editor.title(name);
  const help = chat !== undefined ? m.editor.help(name) : m.editor.projectHelp(name);
  return (
    <section ref={card} tabIndex={-1} className="box" style={{ ...OWNER_CARD, outline: "none" }} aria-label={title} data-testid="machine-editor"
      onFocus={() => { hadFocus.current = true; }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null) && e.relatedTarget) hadFocus.current = false; }}>
      <h2 style={{ margin: 0, fontSize: 17 }}>{title}</h2>
      <p className="hint" style={{ margin: 0 }}>{help}</p>
      <form style={COLUMN} onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        const mine = ++turn.current;
        inFlight.current = { editor: chosen, target: targetKey };
        const finishFocus = () => {
          const active = document.activeElement;
          if (!active || active === document.body || active === card.current) {
            if (openButton.current && !openButton.current.disabled) openButton.current.focus();
            else returnFocus.current = true;
          }
        };
        setOpened(null);
        returnFocus.current = false;
        // The operation disables the button the person just pressed, so focus moves to the card first and returns to the
        // button once the answer is in, but only if focus is still on the card or has been dropped to the page.
        card.current?.focus();
        void remote.openInEditor(target, chosen).then(
          (answer) => {
            if (mine !== turn.current) return;
            inFlight.current = null;
            setOpened(answer?.t === "done" ? { editor: chosen, target: targetKey } : null);
            finishFocus();
          },
          () => {
            if (mine !== turn.current) return;
            inFlight.current = null;
            setOpened(null);
            finishFocus();
          },
        );
      }}>
        {chat === undefined && (
          <div className="field" style={COLUMN}>
            <label htmlFor={projectId}>{m.editor.project}</label>
            <select
              id={projectId}
              className="input"
              style={PICK}
              value={chosenProject}
              onChange={(e) => {
                setProject(e.target.value);
                setOpened(null);
              }}
              disabled={busy}
              data-testid="machine-editor-project"
            >
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        )}
        <div className="field" style={COLUMN}>
          <label htmlFor={editorId}>{m.editor.editor}</label>
          <select
            id={editorId}
            className="input"
            style={PICK}
            value={chosen}
            onChange={(e) => {
              setEditor(e.target.value as RemoteEditorId);
              setOpened(null);
            }}
            disabled={busy}
            data-testid="machine-editor-pick"
          >
            {editors.map((id) => <option key={id} value={id}>{REMOTE_EDITOR_NAMES[id]}</option>)}
          </select>
        </div>
        <div><button ref={openButton} type="submit" className="btn" style={TAP} disabled={busy} data-testid="machine-editor-open">{m.editor.open}</button></div>
      </form>
      {/* No role here: the page's one OperationNote region already announces "Done" for this opening, once. */}
      {opened && opened.target === targetKey && opened.editor === chosen && (
        <p className="hint" style={{ margin: 0 }} data-testid="machine-editor-opened">{m.editor.opened(REMOTE_EDITOR_NAMES[opened.editor], name)}</p>
      )}
    </section>
  );
}
