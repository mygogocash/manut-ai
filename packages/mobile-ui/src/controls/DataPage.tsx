// Data controls (item 344b): saving everything kept for the workspace, deleting a chat, and deleting the account. Each goes
// through the one route the API has for it, and each that deletes goes through approval-core where the API puts it:
//
// - Delete a chat is the API's three steps (docs/pilot-api.md, "Chat", "Removal approvals"): pressing Delete opens an ask that
//   names the chat by its exact title; only the Delete button answers it yes; Keep answers no; closing it (Escape, Back, leaving
//   the page) answers nothing, and the ask runs out in the API by itself. Only after that yes is the chat removed.
// - Delete the account asks for each owned workspace's exact name to be typed, and its button is pressable only when every name
//   matches. A deletion that stopped part way (`deletion_incomplete`) is finished by sending the very confirmation sent before,
//   unchanged, which the host keeps (`DataApi.pending`), as docs/pilot-api.md says: never one rebuilt from the list as it is now.
//
// Nothing here sends anything but from a button the person pressed.
import { Button, Field } from "@manut/ui-kit";
import { useCallback, useRef, useState } from "react";
import { fill } from "../strings/frame";
import { useEscape } from "../useEscape";
import type { DataWords } from "./dataWords";
import { namesMatch, type ChatItem, type DataApi, type Done, type OwnedConfirmation, type RemovalAsk } from "./model";
import { useList } from "./ScheduledPage";
import "./controls.css";

const say = (w: DataWords, code: string) => w.refusal[code] ?? w.changeFailed;

async function attempt<T>(work: () => Promise<Done<T>>): Promise<Done<T>> {
  try {
    return await work();
  } catch {
    return { ok: false, code: "network" };
  }
}

export interface DataPageProps {
  words: DataWords;
  api: DataApi;
}

export function DataPage({ words: w, api }: DataPageProps) {
  return (
    <div className="pc-page" data-testid="data-controls">
      <p className="pc-lead">{w.dataHint}</p>
      {!api.accountOnly && <Export w={w} api={api} />}
      {!api.accountOnly && <Chats w={w} api={api} />}
      <Account w={w} api={api} />
    </div>
  );
}

function Export({ w, api }: { w: DataWords; api: DataApi }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // Whether a prepared file waits for a second tap, because the system would not share it after the first one went stale.
  const [ready, setReady] = useState(false);
  const actions = useRef<HTMLDivElement>(null);
  async function run() {
    if (busy) return;
    setBusy(true);
    setSaid(null);
    setNote(null);
    setReady(false);
    const got = await attempt(() => api.exportData());
    setBusy(false);
    if (got.ok) setSaid(fill(w.exported, { name: got.value }));
    else {
      setReady(got.code === "export_ready" && api.finishExport !== undefined);
      setNote(say(w, got.code));
    }
  }
  // Nothing is awaited before `finishExport`, so the share call still runs inside this tap's activation.
  function share() {
    if (busy || !api.finishExport) return;
    // Taken now: a busy button may lose its focus before the answer comes, and this one is about to leave the page.
    const hadFocus = actions.current?.querySelector('[data-testid="export-share"]') === document.activeElement;
    const toSave = () => {
      if (hadFocus) actions.current?.querySelector<HTMLElement>('[data-testid="export"]')?.focus();
    };
    setBusy(true);
    setNote(null);
    void attempt(() => api.finishExport!()).then((got) => {
      setBusy(false);
      if (got.ok) {
        // Focus moves before the button that has it is taken away.
        toSave();
        setReady(false);
        setSaid(fill(w.exported, { name: got.value }));
      } else {
        if (got.code !== "export_ready") toSave();
        setReady(got.code === "export_ready");
        setNote(say(w, got.code));
      }
    });
  }
  return (
    <section className="pc-section" aria-labelledby="data-export" data-testid="data-export">
      <h2 className="pc-heading" id="data-export">
        {w.exportTitle}
      </h2>
      <p className="pc-hint">{w.exportHint}</p>
      <div className="pc-actions" ref={actions}>
        <Button kind="secondary" busy={busy} busyLabel="…" onClick={() => void run()} testId="export">
          {w.exportButton}
        </Button>
        {ready && (
          <Button kind="secondary" busy={busy} busyLabel="…" onClick={share} testId="export-share">
            {w.shareExportButton}
          </Button>
        )}
      </div>
      {said && (
        <p className="pc-say" role="status" data-testid="export-said">
          {said}
        </p>
      )}
      {note && (
        <p className="pc-error" role="alert" data-testid="export-error">
          {note}
        </p>
      )}
    </section>
  );
}

function Chats({ w, api }: { w: DataWords; api: DataApi }) {
  const read = useCallback(() => api.chats(), [api]);
  const { items, setItems, failed, load } = useList<ChatItem>(read);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ id: string; text: string } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  // The removal in progress: the chat, and the ask step 1 opened for it, once it has.
  const [asking, setAsking] = useState<{ chat: ChatItem; ask: RemovalAsk } | null>(null);

  // Escape closes the question without answering it: nothing is sent.
  useEscape(asking !== null, () => setAsking(null));

  async function run<T>(id: string, work: () => Promise<Done<T>>): Promise<Done<T>> {
    setBusy(id);
    setNote(null);
    setSaid(null);
    const got = await attempt(work);
    setBusy(null);
    if (!got.ok) setNote({ id, text: say(w, got.code) });
    return got;
  }

  /** Step 1: the question shows once the API has named this chat in it. */
  async function open(chat: ChatItem) {
    if (busy) return;
    const got = await run(chat.id, () => api.openChatRemoval(chat));
    if (got.ok) setAsking({ chat, ask: got.value });
  }

  /** Step 2, then step 3, only from the Delete button. */
  async function remove() {
    if (!asking || busy) return;
    const { chat, ask } = asking;
    const yes = await run(chat.id, () => api.decideChatRemoval(ask, true));
    if (!yes.ok) {
      setAsking(null);
      return;
    }
    const gone = await run(chat.id, () => api.removeChat(chat, ask));
    setAsking(null);
    if (gone.ok) {
      setItems((now) => (now ?? []).filter((c) => c.id !== chat.id));
      setSaid(w.chatDeleted);
    }
  }

  /** Keep answers the question no, once; the chat stays. */
  async function keep() {
    if (!asking || busy) return;
    const { chat, ask } = asking;
    setAsking(null);
    await run(chat.id, () => api.decideChatRemoval(ask, false));
    setNote(null);
  }

  return (
    <section className="pc-section" aria-labelledby="data-chats" data-testid="data-chats">
      <h2 className="pc-heading" id="data-chats">
        {w.chatsTitle}
      </h2>
      <p className="pc-hint">{w.chatsHint}</p>
      {items === null ? (
        failed !== null ? (
          <>
            <p className="pc-say" role="alert">
              {w.loadFailed}
            </p>
            <Button kind="secondary" onClick={() => void load()} testId="chats-retry">
              {w.retry}
            </Button>
          </>
        ) : (
          <p className="pc-say" role="status">
            {w.loading}
          </p>
        )
      ) : (
        <>
          {said && (
            <p className="pc-say" role="status" data-testid="chats-said">
              {said}
            </p>
          )}
          {items.length === 0 && <p className="pc-say">{w.chatsEmpty}</p>}
          <ul className="pc-list">
            {items.map((c) => {
              const mine = busy === c.id;
              const asked = asking?.chat.id === c.id ? asking : null;
              return (
                <li key={c.id} className="pc-card" data-testid="chat" data-chat={c.id} aria-busy={mine || undefined}>
                  <p className="pc-text">{c.title}</p>
                  <p className="pc-meta">{fill(w.messages, { count: c.messageCount })}</p>
                  {!asked && (
                    <div className="pc-actions">
                      <Button kind="quiet" busy={mine} busyLabel="…" disabled={busy !== null && !mine} aria-label={fill(w.deleteChatNamed, { title: c.title })} onClick={() => void open(c)} testId="chat-delete">
                        {w.deleteChat}
                      </Button>
                    </div>
                  )}
                  {asked && (
                    <div className="pc-ask" role="group" aria-label={fill(w.deleteChatNamed, { title: c.title })} data-testid="chat-delete-ask">
                      <p>{fill(w.deleteChatAsk, { title: asked.chat.title })}</p>
                      <div className="pc-actions">
                        <Button kind="danger" busy={mine} busyLabel="…" onClick={() => void remove()} testId="chat-delete-yes">
                          {w.deleteChatYes}
                        </Button>
                        <Button kind="quiet" disabled={mine} onClick={() => void keep()} testId="chat-delete-keep">
                          {w.keep}
                        </Button>
                      </div>
                    </div>
                  )}
                  {note?.id === c.id && (
                    <p className="pc-error" role="alert" data-testid="chat-error">
                      {note.text}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function Account({ w, api }: { w: DataWords; api: DataApi }) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // A confirmation a stopped deletion was sent with, read from the host, which keeps it across a sign-in again.
  const [pending, setPending] = useState<OwnedConfirmation | null>(() => api.pending());
  const ready = api.owned.length > 0 && namesMatch(api.owned, typed);

  async function send(owned: OwnedConfirmation) {
    if (busy) return;
    setBusy(true);
    setNote(null);
    const got = await attempt(() => api.deleteAccount(owned));
    setBusy(false);
    // On success the host signs the app out, and this page goes with it.
    if (got.ok) return;
    setPending(api.pending());
    setNote(got.code === "deletion_incomplete" ? w.deletionIncomplete : got.code === "signed_out" ? w.deletionSignIn : say(w, got.code));
  }

  return (
    <section className="pc-section" aria-labelledby="data-account" data-testid="data-account">
      <h2 className="pc-heading" id="data-account">
        {w.accountTitle}
      </h2>
      <p className="pc-hint">{w.accountHint}</p>
      {pending ? (
        <div className="pc-actions">
          {/* The very confirmation sent before goes again, unchanged: never one rebuilt from the workspaces listed now. */}
          <Button kind="danger" busy={busy} busyLabel="…" onClick={() => void send(pending)} testId="account-finish">
            {w.finishDeleting}
          </Button>
        </div>
      ) : (
        <div className="pc-form">
          {api.owned.map((one) => (
            <Field
              key={one.shop}
              label={fill(w.typeName, { name: one.name })}
              value={typed[one.shop] ?? ""}
              onChange={(value) => setTyped((now) => ({ ...now, [one.shop]: value }))}
              autoComplete="off"
              testId="account-name"
            />
          ))}
          <div className="pc-actions">
            <Button
              kind="danger"
              busy={busy}
              busyLabel="…"
              disabled={!ready}
              onClick={() => void send(api.owned.map((one) => ({ shop: one.shop, name: (typed[one.shop] ?? "").trim() })))}
              testId="account-delete"
            >
              {w.deleteAccount}
            </Button>
          </div>
        </div>
      )}
      {note && (
        <p className="pc-error" role="alert" data-testid="account-error">
          {note}
        </p>
      )}
    </section>
  );
}
