// Open on that machine, in an editor there (item 278o; the desktop's card is item 278k's, apps/desktop/src/machines/Editor.tsx):
// the open coding chat's lane opened in one of item 107's editors on the machine's own screen. It is offered only with Work and
// Terminal and only with the editors the machine's `status` names (the shared client's `editors`), and each opening asks for the
// passkey through the one path every passkey request takes (`openInEditor`); nothing here is a second way round. No folder,
// path or flag is built here: the card names the chat and an id of the fixed list, and the machine maps the chat to its own folder.
//
// A refusal and a closed sheet are the operation's, which the page already shows (`NoteBanner`); this card says only where it
// opened, and says it only for the opening whose answer is the latest.
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { REMOTE_EDITOR_NAMES, type RemoteEditorId } from "@manut/remote-channel";
import type { MacRemote } from "@manut/machine-client";
import { OWNER_CARD, OWNER_TAP as TAP } from "@manut/ui-kit";
import type { MacStrings } from "../strings/mac";

const COLUMN: CSSProperties = { display: "flex", flexDirection: "column", gap: 8 };

export function MachineEditorPanel({ m, remote, name, chat }: { m: MacStrings; remote: MacRemote; name: string; chat: string }) {
  const [editor, setEditor] = useState<RemoteEditorId | "">("");
  const [opened, setOpened] = useState<RemoteEditorId | null>(null);
  // A late answer changes nothing: each opening takes a number before it waits, and only the latest may say "Opened".
  const turn = useRef(0);
  const card = useRef<HTMLElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  // Where the card sits and whether focus was inside it, so that when the machine's list empties (or the pairing ends) and the
  // card goes, focus moves to an enabled control beside it and not to the page's top.
  const home = useRef<HTMLElement | null>(null);
  const hadFocus = useRef(false);
  const view = remote.view;
  const editors = remote.editors();
  const shown = view.phase === "paired" && editors.length > 0;
  useLayoutEffect(() => {
    if (shown) {
      home.current = card.current?.parentElement ?? null;
      return;
    }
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
  if (!shown) return null;
  // The person's pick while the machine still has it; otherwise the first it names, in 107's order.
  const chosen = editor !== "" && editors.includes(editor) ? editor : editors[0]!;
  const busy = view.operation.busy || !!view.operation.confirm;
  const title = m.editor.title(name);
  return (
    <section ref={card} tabIndex={-1} className="box" style={{ ...OWNER_CARD, outline: "none" }} aria-label={title} data-testid="machine-editor"
      onFocus={() => { hadFocus.current = true; }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null) && e.relatedTarget) hadFocus.current = false; }}>
      <h2 style={{ margin: 0, fontSize: 17 }}>{title}</h2>
      <p className="hint" style={{ margin: 0 }}>{m.editor.help(name)}</p>
      <form style={COLUMN} onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        const mine = ++turn.current;
        setOpened(null);
        // The operation disables the button the person just pressed, so focus moves to the card first and returns to the
        // button once the answer is in, but only if focus is still on the card or has been dropped to the page.
        card.current?.focus();
        void remote.openInEditor({ chat }, chosen).then((answer) => {
          if (mine !== turn.current) return;
          setOpened(answer?.t === "done" ? chosen : null);
          const active = document.activeElement;
          if (!active || active === document.body || active === card.current) openButton.current?.focus();
        });
      }}>
        <label style={COLUMN}>{m.editor.editor}
          <select className="input" style={TAP} value={chosen} onChange={(e) => setEditor(e.target.value as RemoteEditorId)} disabled={busy} data-testid="machine-editor-pick">
            {editors.map((id) => <option key={id} value={id}>{REMOTE_EDITOR_NAMES[id]}</option>)}
          </select>
        </label>
        <div><button ref={openButton} type="submit" className="btn" style={TAP} disabled={busy} data-testid="machine-editor-open">{m.editor.open}</button></div>
      </form>
      {/* No role here: the page's one OperationNote region already announces "Done" for this opening, once. */}
      {opened && <p className="hint" style={{ margin: 0 }} data-testid="machine-editor-opened">{m.editor.opened(REMOTE_EDITOR_NAMES[opened], name)}</p>}
    </section>
  );
}
