// The owner's own workspace in Settings › General (item 237u; docs/decisions/237u-settings-workspace.md): its name, which the
// owner renames in place, and "Delete workspace…", which opens a page of its own. Both are shown only while the switcher shows
// a workspace the person owns; a helper's General has neither, and the API refuses a helper whatever is sent.
//
// Nothing here deletes anything. The page says what goes and what stays, offers a copy of everything first, and then only asks
// the API to mail the owner a link; the deletion happens when the owner opens that link and confirms on the web's deletion
// page. So "We sent the link" is said only after the API said it was mailed, a lost answer says we could not confirm it, and
// asking again never mails twice (the API keeps one claim per deletion).
//
// Each async step captures the workspace and a generation before its `await` and drops its answer when either has moved on: a
// switch to another workspace, leaving the page, or a newer press. `WorkspaceNameView`, `WorkspaceDeleteView` and the step
// functions draw and decide from what they are given, so the tests reach every state; the hooks keep the state and act.
import { useEffect, useRef, useState, type RefObject } from "react";
import { locale, t, type Key } from "../i18n";
import type { ShopRow } from "../lib/protocol";
import { createRuntime, type RuntimeAdapter } from "../runtime";
import { MAX_WORKSPACE_NAME, type DeletionAsked } from "../runtime/workspace";
import { formKeys } from "../pages/formKeys";
import { saveJson, type SaveResult } from "../pages/saveFile";
import { useStore } from "../state/store";
import { shopLabel } from "../sidebar/ShopSwitcher";
import { Row } from "./DevRow";

/** The page's id in Settings: reached from General's row, never listed, and General stays marked while it shows. */
export const WS_DELETE_PAGE = "workspace-delete";

/** How many characters before the limit the field starts to count down. */
export const COUNT_FROM = 10;

/** The name's length as the API counts it: code points, once outer spaces are off and it is NFC. */
export const nameLength = (text: string): number => [...text.normalize("NFC").trim()].length;

/** What the field says under itself about its length: nothing, how many are left near the limit, or how far over it is. */
export function lengthNote(text: string): { kind: "none" } | { kind: "left"; count: number } | { kind: "over"; count: number } {
  const left = MAX_WORKSPACE_NAME - nameLength(text);
  if (left < 0) return { kind: "over", count: -left };
  return left <= COUNT_FROM ? { kind: "left", count: left } : { kind: "none" };
}

/** How the last rename went. `failed` is known not to have changed the name; `unknown` may have. */
export type RenamePhase = "idle" | "saving" | "saved" | "empty" | "tooLong" | "failed" | "unknown";

/** The refusals and failures a rename is known to have changed nothing on: the API said no, or the request never left. */
const RENAME_UNCHANGED = new Set(["invalid_name", "owner_only", "not_found", "refused", "offline", "signed_out", "disconnected", "practice"]);

/** What a rename that threw came to: known to have changed nothing, or not known. */
export const renameFailure = (code: string): "failed" | "unknown" => (RENAME_UNCHANGED.has(code) ? "failed" : "unknown");

const codeOf = (e: unknown): string => (typeof e === "object" && e !== null && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : "internal");

export interface WorkspaceNameProps {
  /** the name the workspace has, as the switcher shows it */
  name: string;
  /** what the field holds */
  text: string;
  phase: RenamePhase;
  onType: (text: string) => void;
  onSave: () => void;
  onOpenDelete: () => void;
}

const RENAME_SAID: Partial<Record<RenamePhase, Key>> = {
  empty: "wsx.nameEmpty",
  failed: "wsx.renameFailed",
  unknown: "wsx.renameUnknown",
};

/** Set by Keep or Back to General on the delete page, whose press takes the page and its focused button away: General's
 *  "Delete workspace…" takes the focus as it is drawn again, the opener the person left from. A visit to the delete page
 *  clears it, so it is never taken by a later, unrelated drawing of General. */
let backToOpener = false;

/** The group: the name as a field that saves on Enter or Save, and the row that opens the delete page. */
export function WorkspaceNameView(p: WorkspaceNameProps) {
  const opener = useRef<HTMLButtonElement | null>(null);
  const nameField = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!backToOpener) return;
    backToOpener = false;
    // With Settings search active the Delete row can be hidden (it does not match), so there is no opener to return to: the
    // name field, the group's first enabled control that is drawn, takes the focus instead of letting it drop to the page.
    (opener.current ?? nameField.current)?.focus();
  }, []);
  const note = lengthNote(p.text);
  const busy = p.phase === "saving";
  const said = p.phase === "tooLong" && note.kind === "over" ? t("wsx.nameTooLong", { count: note.count }) : RENAME_SAID[p.phase] ? t(RENAME_SAID[p.phase]!) : null;
  const invalid = p.phase === "empty" || p.phase === "tooLong" || note.kind === "over";
  return (
    <>
      <div className="st-gh">{t("wsx.group")}</div>
      <div className="st-grp" data-testid="workspace-group">
        <Row title={t("wsx.name")} hint={t("wsx.nameHint", { max: MAX_WORKSPACE_NAME })} hintId="workspace-name-hint" testId="workspace-name-row">
          <form
            className="st-ws-name"
            noValidate
            onKeyDown={formKeys()}
            onSubmit={(e) => {
              e.preventDefault();
              p.onSave();
            }}
          >
            <input
              type="text"
              className="dev-in"
              ref={nameField}
              value={p.text}
              onChange={(e) => p.onType(e.target.value)}
              aria-label={t("wsx.nameLabel")}
              aria-describedby="workspace-name-hint workspace-name-note"
              aria-invalid={invalid || undefined}
              autoComplete="off"
              spellCheck={false}
              readOnly={busy}
              data-testid="workspace-name"
            />
            {/* Never disabled while it saves, so the focus a press left on it stays; a press while busy does nothing. */}
            <button type="submit" className="st-btn" aria-disabled={busy || undefined} data-testid="workspace-name-save">
              {busy ? t("wsx.saving") : t("wsx.save")}
            </button>
          </form>
        </Row>
        <p id="workspace-name-note" className="st-ws-note" aria-live="polite" data-testid="workspace-name-note" data-phase={p.phase}>
          {said ?? (p.phase === "saved" ? t("wsx.saved") : note.kind === "left" ? t("wsx.nameLeft", { count: note.count }) : note.kind === "over" ? t("wsx.nameTooLong", { count: note.count }) : "")}
        </p>
        <Row title={t("wsx.delete")} hint={t("wsx.deleteHint")} testId="workspace-delete-row">
          <button type="button" ref={opener} className="st-btn danger" onClick={p.onOpenDelete} data-testid="workspace-delete-open">
            {t("wsx.delete")}
          </button>
        </Row>
      </div>
    </>
  );
}

/** What a press of Save does before anything is sent: refuse an empty or too long name here, or say what to send. A name that is
 *  the one the workspace has already sends nothing and says nothing. */
export function renameCheck(text: string, name: string): { kind: "send"; name: string } | { kind: "same" } | { kind: "refuse"; phase: "empty" | "tooLong" } {
  const kept = text.normalize("NFC").trim();
  if (kept.length === 0) return { kind: "refuse", phase: "empty" };
  if ([...kept].length > MAX_WORKSPACE_NAME) return { kind: "refuse", phase: "tooLong" };
  if (kept === name.normalize("NFC").trim()) return { kind: "same" };
  return { kind: "send", name: kept };
}

/** Its own client of the runtime the app runs, as the People and Security pages have, closed when the component goes. */
function useClient() {
  const client = useRef<RuntimeAdapter | null>(null);
  useEffect(() => {
    const own = createRuntime();
    client.current = own;
    return () => {
      client.current = null;
      own.close();
    };
  }, []);
  return async <R,>(op: Parameters<RuntimeAdapter["request"]>[0], params: unknown): Promise<R> => {
    const own = client.current;
    if (!own) throw { code: "disconnected", message: t("bot.offline") };
    if (own.status !== "open") await Promise.race([own.connect().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 0))]);
    return (await own.request(op, params as never)) as R;
  };
}

/** The workspace the switcher shows, when the person owns it and no switch is on its way; otherwise null. */
function useOwnedRow(): ShopRow | null {
  const s = useStore();
  const row = s.shops.list.find((r) => r.id === s.shops.current) ?? null;
  return row && row.role === "owner" && s.shops.switching === null ? row : null;
}

/** Settings › General's group for the workspace the person owns, or nothing at one they help at. */
export function WorkspaceRows() {
  const row = useOwnedRow();
  if (!row) return null;
  // Keyed by the workspace, so a switch starts the field again from the other workspace's name and drops what was typed.
  return <WorkspaceName key={row.id} row={row} />;
}

function WorkspaceName({ row }: { row: ShopRow }) {
  const s = useStore();
  const ask = useClient();
  const [text, setText] = useState(row.name);
  const [phase, setPhase] = useState<RenamePhase>("idle");
  /** Taken by each press and by leaving, so an answer from an older press or after the group went changes nothing. */
  const turn = useRef(0);
  const shown = useRef(row.name);
  /** The switcher's name as of the latest draw, read after an await, where `row` would be the one from before it. */
  const latest = useRef(row.name);
  latest.current = row.name;
  // A switch or leaving takes a turn, so a press's answer lands only on the workspace it was for. The key on this component
  // already starts it again on a switch; this holds without it.
  useEffect(() => () => void (turn.current += 1), [row.id]);
  // The switcher's name changed under the field (another device renamed it, or the read after an unknown answer): an untouched
  // field follows it, and one being typed in keeps what was typed.
  useEffect(() => {
    // The name shown before is taken now, because the updater runs at the next draw, after the ref below has moved on.
    const was = shown.current;
    setText((now) => (now === was ? row.name : now));
    shown.current = row.name;
  }, [row.name]);

  const save = async () => {
    if (phase === "saving") return;
    const check = renameCheck(text, row.name);
    if (check.kind === "refuse") return setPhase(check.phase);
    if (check.kind === "same") return setPhase("idle");
    const mine = ++turn.current;
    const before = row.name;
    setPhase("saving");
    try {
      const done = await ask<{ shop: string; name: string }>("workspace.rename", { shop: row.id, name: check.name });
      if (turn.current !== mine) return;
      setText(done.name);
      shown.current = done.name;
      setPhase("saved");
    } catch (e) {
      if (turn.current !== mine) return;
      const failure = renameFailure(codeOf(e));
      // Known to have changed nothing: the name as it was, with the reason. Not known: the field shows the name the switcher
      // reads again (the runtime asked for that read), and says it could not confirm.
      const now = failure === "failed" ? before : latest.current;
      setText(now);
      shown.current = now;
      setPhase(failure);
    }
  };

  return (
    <WorkspaceNameView
      name={row.name}
      text={text}
      phase={phase}
      onType={(next) => {
        if (phase === "saving") return;
        setText(next);
        setPhase(nameLength(next) > MAX_WORKSPACE_NAME ? "tooLong" : "idle");
      }}
      onSave={() => void save()}
      onOpenDelete={() => s.openSettings(WS_DELETE_PAGE)}
    />
  );
}

// ---- the delete page ----------------------------------------------------------------------------------------------------

export type CopyState = "idle" | "busy" | "saved" | "failed" | "notYet" | "tooLarge";

/** How asking for the link stands. `sent` and `already` are the API's word that a link went; `unconfirmed` is an answer
 *  that never came, so a link may have gone; the rest are known to have sent nothing. */
export type SendState =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "sent" | "already"; expiresAt: number }
  | { kind: "unconfirmed" | "refused" | "noEmail" | "waiting" | "confirmed" | "practice" | "offline" | "signedOut" };

/** What a copy press came to. */
export function copyResult(saved: SaveResult | "tooLarge" | "failed"): CopyState {
  if (saved === "saved") return "saved";
  if (saved === "cancelled") return "idle";
  if (saved === "not_yet") return "notYet";
  return saved;
}

/** The codes the deletion ask is known to have sent nothing on, each with the page's state for it. Any other code may have
 *  followed a mail, so it is `unconfirmed`. */
const SEND_KNOWN: Record<string, Exclude<SendState["kind"], "idle" | "busy" | "sent" | "already" | "unconfirmed">> = {
  send_refused: "refused",
  unavailable: "refused",
  not_found: "refused",
  owner_only: "refused",
  deletion_closed: "refused",
  rate_limited: "refused",
  refused: "refused",
  no_email: "noEmail",
  deletion_waiting: "waiting",
  already_confirmed: "confirmed",
  practice: "practice",
  disconnected: "offline",
  signed_out: "signedOut",
};

/** What the ask came to, from its answer or the code it was refused with. */
export function sendResult(outcome: { ok: DeletionAsked } | { code: string }): SendState {
  if ("ok" in outcome) return { kind: outcome.ok.status === "sent" ? "sent" : "already", expiresAt: outcome.ok.expiresAt };
  const known = SEND_KNOWN[outcome.code];
  return known ? { kind: known } : { kind: "unconfirmed" };
}

const COPY_SAID: Partial<Record<CopyState, Key>> = {
  busy: "wsx.del.copying",
  saved: "wsx.del.copied",
  failed: "wsx.del.copyFailed",
  notYet: "wsx.del.copyNotYet",
  tooLarge: "wsx.del.copyTooLarge",
};

const SEND_SAID: Record<Exclude<SendState["kind"], "idle" | "busy" | "sent" | "already">, Key> = {
  unconfirmed: "wsx.del.unconfirmed",
  refused: "wsx.del.refused",
  noEmail: "wsx.del.noEmail",
  waiting: "wsx.del.waiting",
  confirmed: "wsx.del.confirmed",
  practice: "wsx.del.practice",
  offline: "wsx.del.offline",
  signedOut: "wsx.del.signedOut",
};

/** The time a link stops working, in the app's language and the computer's own zone. */
export const untilText = (ms: number, zone?: string): string =>
  new Intl.DateTimeFormat(locale(), { hour: "numeric", minute: "2-digit", ...(zone ? { timeZone: zone } : {}) }).format(ms);

/** What the page says about the ask, or null before any. */
export function sendText(send: SendState, zone?: string): string | null {
  if (send.kind === "idle" || send.kind === "busy") return null;
  if (send.kind === "sent") return t("wsx.del.sent", { time: untilText(send.expiresAt, zone) });
  if (send.kind === "already") return t("wsx.del.already", { time: untilText(send.expiresAt, zone) });
  return t(SEND_SAID[send.kind]);
}

export interface WorkspaceDeleteProps {
  name: string;
  copy: CopyState;
  send: SendState;
  onCopy: () => void;
  onSend: () => void;
  onKeep: () => void;
  zone?: string;
  /** Send the link and Keep, for the page to move focus from Send to Keep before an answer takes Send away. */
  sendRef?: RefObject<HTMLButtonElement | null>;
  keepRef?: RefObject<HTMLButtonElement | null>;
}

/** Whether `send` leaves nothing to send again: Send the link is then taken away, and Keep says Back to General. */
export function sendDone(send: SendState): boolean {
  return send.kind === "sent" || send.kind === "already" || send.kind === "waiting" || send.kind === "confirmed" || send.kind === "practice" || send.kind === "noEmail";
}

export function WorkspaceDeleteView(p: WorkspaceDeleteProps) {
  const { copy, send } = p;
  const sending = send.kind === "busy";
  // Once a link went (or is waiting, or the deletion is already confirmed) there is nothing to send again; after a lost
  // answer the press is "Ask again", which the API answers without a second mail when the first one went.
  const done = sendDone(send);
  const said = sendText(send, p.zone);
  const good = send.kind === "sent" || send.kind === "already";
  return (
    <div className="st-page st-del" data-testid="workspace-delete" data-send={send.kind}>
      <div className="st-del-head">
        <h2 id="workspace-delete-title">{t("wsx.del.title", { name: p.name })}</h2>
      </div>
      <p>{t("wsx.del.lead")}</p>
      <div className="st-gh st-gh0">{t("wsx.del.goes")}</div>
      <ul className="st-del-list" data-testid="workspace-delete-goes">
        <li>{t("wsx.del.goesAll")}</li>
        <li>{t("wsx.del.goesPeople")}</li>
        <li>{t("wsx.del.goesLinks")}</li>
      </ul>
      <div className="st-gh">{t("wsx.del.stays")}</div>
      <ul className="st-del-list" data-testid="workspace-delete-stays">
        <li>{t("wsx.del.staysAccount")}</li>
        <li>{t("wsx.del.staysMac")}</li>
      </ul>
      <p className="st-del-help">{t("wsx.del.never")}</p>
      {/* The copy comes first, above the ask, so it is offered before anything is mailed. */}
      <div className="st-del-dialog" role="group" aria-labelledby="workspace-copy-title" data-testid="workspace-copy">
        <h3 id="workspace-copy-title">{t("wsx.del.copy")}</h3>
        <p>{t("wsx.del.copyHint")}</p>
        <div className="st-del-acts">
          <button type="button" className="st-btn" aria-disabled={copy === "busy" || undefined} onClick={p.onCopy} data-testid="workspace-copy-save">
            {t("wsx.del.copy")}
          </button>
        </div>
        <p className={copy === "saved" ? "st-del-help" : "st-del-msg"} aria-live="polite" data-testid="workspace-copy-said" data-copy={copy}>
          {COPY_SAID[copy] ? t(COPY_SAID[copy]!) : ""}
        </p>
      </div>
      <div className="st-del-dialog" role="group" aria-labelledby="workspace-send-title" data-testid="workspace-send">
        <h3 id="workspace-send-title">{t("wsx.del.send")}</h3>
        <p>{t("wsx.del.mail")}</p>
        <p className={good ? "st-del-help" : "st-del-msg"} aria-live="polite" data-testid="workspace-send-said">
          {said ?? ""}
        </p>
        <div className="st-del-acts">
          {!done && (
            <button type="button" ref={p.sendRef} className="st-btn danger" aria-disabled={sending || undefined} onClick={p.onSend} data-testid="workspace-send-link">
              {sending ? t("wsx.del.sending") : send.kind === "unconfirmed" ? t("wsx.del.again") : t("wsx.del.send")}
            </button>
          )}
          <button type="button" ref={p.keepRef} className="st-btn dark" autoFocus onClick={p.onKeep} data-testid="workspace-delete-keep">
            {done ? t("wsx.del.back") : t("wsx.del.keep")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Settings' page for deleting the workspace the switcher shows. At a workspace the person does not own, or while a switch is on
 *  its way, it goes back to General, where the row is not shown. */
export function WorkspaceDeletePage() {
  const s = useStore();
  const row = useOwnedRow();
  const settling = s.shops.switching !== null;
  useEffect(() => {
    if (!row && !settling) s.openSettings("general");
  }, [row, settling, s]);
  if (!row) return null;
  return <WorkspaceDelete key={row.id} row={row} />;
}

function WorkspaceDelete({ row }: { row: ShopRow }) {
  const s = useStore();
  const ask = useClient();
  const [copy, setCopy] = useState<CopyState>("idle");
  const [send, setSend] = useState<SendState>({ kind: "idle" });
  /** Taken by leaving the page (or this workspace's view of it), so no answer lands after; each press has its own as well. */
  const alive = useRef(true);
  const copyTurn = useRef(0);
  const sendTurn = useRef(0);
  const sendRef = useRef<HTMLButtonElement | null>(null);
  const keepRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    backToOpener = false;
  }, []);
  useEffect(() => {
    // Set again here, because React's development mode runs the cleanup once and then the effect again on mount. A switch to
    // another workspace ends this one's presses too, key or no key.
    alive.current = true;
    return () => {
      alive.current = false;
      copyTurn.current += 1;
      sendTurn.current += 1;
    };
  }, [row.id]);

  const saveCopy = async () => {
    if (copy === "busy") return;
    const mine = ++copyTurn.current;
    setCopy("busy");
    let state: CopyState;
    try {
      const got = await ask<{ shop: string; text: string }>("workspace.export", { shop: row.id });
      if (!alive.current || copyTurn.current !== mine) return;
      // A copy of another workspace is never saved under this one's name.
      state = got.shop !== row.id ? "failed" : copyResult(await saveJson(`${shopLabel(row)}.json`, got.text));
    } catch (e) {
      state = codeOf(e) === "too_large" ? "tooLarge" : "failed";
    }
    if (alive.current && copyTurn.current === mine) setCopy(state);
  };

  const sendLink = async () => {
    if (send.kind === "busy") return;
    const mine = ++sendTurn.current;
    setSend({ kind: "busy" });
    let next: SendState;
    try {
      next = sendResult({ ok: await ask<DeletionAsked>("workspace.askDeletion", { shop: row.id }) });
    } catch (e) {
      next = sendResult({ code: codeOf(e) });
    }
    if (!alive.current || sendTurn.current !== mine) return;
    // An answer that leaves nothing to send takes Send away: focus goes to Keep (Back to General) first, never to the page.
    // A retryable one keeps Send, and the focus on it.
    if (sendDone(next) && document.activeElement === sendRef.current) keepRef.current?.focus();
    setSend(next);
  };

  return (
    <WorkspaceDeleteView
      // The name as the switcher shows it, which for a workspace with none yet is "Your workspace".
      name={shopLabel(row)}
      copy={copy}
      send={send}
      onCopy={() => void saveCopy()}
      onSend={() => void sendLink()}
      onKeep={() => {
        backToOpener = true;
        s.openSettings("general");
      }}
      sendRef={sendRef}
      keepRef={keepRef}
    />
  );
}
