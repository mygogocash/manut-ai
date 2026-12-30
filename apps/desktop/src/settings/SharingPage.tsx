// Settings › Sharing (gap-share-chat; account.md "Sharing a chat or an artifact", step 2): every live link of the shop in one list,
// the artifacts' (item 83) and the chats', each with its title, who can open it, the time it has left and how often it was opened,
// and Stop sharing named with its title. Empty, it says "Nothing is shared."; offline, Stop sharing is disabled with why.
//
// Each kind is read only while its own switch in Settings › Library is on, as everywhere else: while a switch is off nothing of that
// kind is read or sent. Stopping a chat link only takes it down, so it happens at the press, and the link says "This link was
// switched off" from then on. Stopping an artifact link deletes its page, which cannot be undone, so it asks first, through the same
// exact removal approval the Artifacts page opens (src/runtime/removalIntent.ts): one press opens the question, its own Stop sharing
// settles it, and Keep it settles no.
//
// `SharingView` draws a given state so a test can draw it; `SharingPage` reads the links and acts.
import "./sharing.css";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { t } from "../i18n";
import { artifactSettings, useArtifactSettings } from "../lib/artifactLinks";
import type { ArtifactLink } from "../runtime/artifacts";
import type { ChatLink } from "../runtime/chatLinks";
import { useShowingCache } from "../runtime/link";
import { RemovalIntent } from "../runtime/removalIntent";
import { getStore, useStore } from "../state/store";
import { sayToast } from "../ui/toasts";

/** One live link as the list shows it. `expiresAt` and `opens` are null for an artifact link, which has no end and counts no opens. */
export interface SharedRow {
  key: string;
  kind: "chat" | "page" | "skills";
  id: string;
  shop: string;
  title: string;
  expiresAt: number | null;
  opens: number | null;
}

export function chatRows(shop: string, links: readonly ChatLink[]): SharedRow[] {
  return links.map((l) => ({ key: `chat:${l.id}`, kind: "chat", id: l.id, shop, title: l.title, expiresAt: l.expiresAt, opens: l.opens }));
}

export function artifactRows(shop: string, links: readonly ArtifactLink[]): SharedRow[] {
  return links.map((l) => ({ key: `art:${l.id}`, kind: l.kind === "skills" ? "skills" : "page", id: l.id, shop, title: l.title, expiresAt: null, opens: null }));
}

/** The time a link has left, from `now` (seconds), in the words the list reads. */
export function timeLeft(expiresAt: number | null, now: number): string {
  if (expiresAt === null) return t("shr.noEnd");
  const hours = Math.floor((expiresAt - now) / 3600);
  if (hours < 1) return t("shr.leftSoon");
  if (hours < 24) return t("shr.leftHours", { n: hours });
  const days = Math.floor(hours / 24);
  return days === 1 ? t("shr.leftDay") : t("shr.leftDays", { n: days });
}

export function opensWords(opens: number | null): string {
  if (opens === null) return t("shr.opensUncounted");
  if (opens === 0) return t("shr.opensNone");
  return opens === 1 ? t("shr.opensOne") : t("shr.opens", { n: opens });
}

export interface SharingViewProps {
  /** Neither switch is on: nothing is read, and the page says where to turn one on. */
  off: boolean;
  /** null while the list is read */
  rows: readonly SharedRow[] | null;
  error: string | null;
  offline: boolean;
  /** the row whose Stop sharing is on its way */
  busy: string | null;
  /** the artifact link whose removal question is open */
  asking: SharedRow | null;
  now: number;
  onStop: (row: SharedRow) => void;
  onConfirm: () => void;
  onKeep: () => void;
  onSettings: () => void;
}

export function SharingView(p: SharingViewProps) {
  const offlineId = useId();
  const disabledWhyId = useId();
  const stopWhy = p.offline ? t("shr.offline") : p.busy !== null ? t("shr.why.busy") : p.asking !== null ? t("shr.why.asking") : undefined;
  const stopWhyId = p.offline ? offlineId : p.busy !== null || p.asking !== null ? disabledWhyId : undefined;
  const nonOfflineWhy = !p.off && !p.offline && (p.busy !== null || p.asking !== null) ? (p.busy !== null ? t("shr.why.busy") : t("shr.why.asking")) : null;
  return (
    <div className="st-page shr-page" data-testid="sharing-page">
      <div className="st-gh st-gh0 st-gh-title">{t("shr.page")}</div>
      <div className="st-note">{t("shr.intro")}</div>
      {!p.off && (
        <div className="st-note" data-testid="sharing-privacy-note">
          {t("shr.privacyNote")}
        </div>
      )}
      {p.off ? (
        <div className="st-note" data-testid="sharing-off">
          <p>{t("shr.off")}</p>
          <button type="button" className="st-btn" onClick={p.onSettings} data-testid="sharing-settings">
            {t("shr.openSettings")}
          </button>
        </div>
      ) : p.rows === null && !p.error ? (
        <div className="st-note" aria-busy="true" />
      ) : p.rows !== null && p.rows.length === 0 && !p.error ? (
        <div className="st-note" data-testid="sharing-empty">
          {t("shr.empty")}
        </div>
      ) : (
        <ul className="st-grp shr-list" aria-label={t("shr.list")} data-testid="sharing-list">
          {(p.rows ?? []).map((row) => {
            const confirmWhy = p.offline ? t("shr.offline") : p.busy === row.key ? t("shr.why.busy") : undefined;
            const confirmWhyId = p.offline ? offlineId : p.busy === row.key ? disabledWhyId : undefined;
            return (
              <li key={row.key} className="st-row shr-row" data-kind={row.kind} data-testid="sharing-row">
                <div className="shr-main">
                  <span className="shr-title" title={row.title}>
                    {row.title}
                  </span>
                  <span className="shr-meta">
                    {/* the list reads title, who can open, time left (account.md, Keyboard and screen reader) */}
                    {[t(`shr.kind.${row.kind}`), t("shr.anyone"), timeLeft(row.expiresAt, p.now), opensWords(row.opens)].join(" · ")}
                  </span>
                </div>
                {p.asking?.key === row.key ? (
                  <div className="shr-ask" role="group" aria-label={t("shr.stopAsk", { title: row.title })} data-testid="sharing-ask">
                    <span>{t("shr.stopAsk", { title: row.title })}</span>
                    <button type="button" className="st-btn" onClick={p.onKeep} data-testid="sharing-keep">
                      {t("shr.keep")}
                    </button>
                    <button type="button" className="st-btn danger" disabled={p.busy === row.key || p.offline} title={confirmWhy} onClick={p.onConfirm} data-testid="sharing-confirm" aria-describedby={confirmWhyId}>
                      {p.busy === row.key ? t("shr.stopping") : t("shr.stop")}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="st-btn"
                    disabled={p.offline || p.busy !== null || p.asking !== null}
                    title={stopWhy}
                    aria-label={t("shr.stopNamed", { title: row.title })}
                    aria-describedby={stopWhyId}
                    onClick={() => p.onStop(row)}
                    data-testid="sharing-stop"
                  >
                    {p.busy === row.key ? t("shr.stopping") : t("shr.stop")}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {nonOfflineWhy && (
        <div id={disabledWhyId} className="st-note" data-testid="sharing-disabled-why">
          {nonOfflineWhy}
        </div>
      )}
      {/* mounted always, so a screen reader hears the connection drop or return (a region added with its text is not announced) */}
      <div role="status">
        {p.offline && !p.off && <div id={offlineId} className="st-note" data-testid="sharing-offline">{t("shr.offline")}</div>}
      </div>
      {p.error && (
        <div className="st-note shr-err" role="alert" data-testid="sharing-error">
          {p.error}
        </div>
      )}
    </div>
  );
}

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message) || (typeof e === "object" && e && "message" in e && typeof e.message === "string" && e.message) || fallback;

/** Reads the links of each switch that is on, each on its own: one list failing (its switch just turned off, say) leaves the other's links
 *  on the page to stop, with the failure said beside them. */
export async function readLinks(publish: boolean, chats: boolean, actions: Pick<ReturnType<typeof getStore>["actions"], "artifactsList" | "chatLinksList">):
  Promise<{ rows: SharedRow[]; error: string | null; unread: { chat: boolean; art: boolean } }> {
  const [art, chat] = await Promise.allSettled([publish ? actions.artifactsList() : null, chats ? actions.chatLinksList() : null]);
  const rows = [...(chat.status === "fulfilled" && chat.value ? chatRows(chat.value.shop, chat.value.links) : []),
    ...(art.status === "fulfilled" && art.value ? artifactRows(art.value.shop, art.value.links) : [])];
  const failed = [art, chat].find((r): r is PromiseRejectedResult => r.status === "rejected");
  // "The read failed" and "there is nothing" are different: the caller keeps what it had for a list that could not be read.
  return { rows, error: failed ? message(failed.reason, t("shr.err.list")) : null,
    unread: { chat: chat.status === "rejected", art: art.status === "rejected" } };
}

/** The rows to draw after a read: the fresh ones, plus the earlier rows of any list that could not be read this time, so a
 *  failed read never empties a list (and never counts as proof that a link was removed). */
export function keepUnread(earlier: readonly SharedRow[], read: { rows: readonly SharedRow[]; unread: { chat: boolean; art: boolean } }): SharedRow[] {
  const held = earlier.filter((r) => (r.kind === "chat" ? read.unread.chat : read.unread.art));
  return [...read.rows.filter((r) => r.kind === "chat"), ...held.filter((r) => r.kind === "chat"),
    ...read.rows.filter((r) => r.kind !== "chat"), ...held.filter((r) => r.kind !== "chat")];
}

/** The rows without one that was just stopped. A stop that the server confirmed is removed before the list is read again, so a
 *  failed read (which keeps the earlier rows) cannot draw the stopped link back with its Stop sharing button. */
export function withoutRow(rows: readonly SharedRow[], key: string): SharedRow[] {
  return rows.filter((r) => r.key !== key);
}

/** The intent the next Stop sharing press uses. An opening that failed is cached by its intent, so repeating it would only
 *  repeat the error: a new one is made. A failure after the yes was sent keeps its intent, so the retry uses that approval. */
export function intentAfterFailure(held: RemovalIntent, fresh: () => RemovalIntent): RemovalIntent {
  return held.failedToOpen ? fresh() : held;
}

/** Whether a removal question is open for a row that a freshly read list no longer holds. */
export function questionLost(asked: string | null, rows: readonly SharedRow[]): boolean {
  return asked !== null && !rows.some((r) => r.key === asked);
}

/** The rows still open at `now` (seconds): a chat link past its end is gone from the list without waiting for a read, and an
 *  artifact link, which has no end, stays. */
export function liveRows(rows: readonly SharedRow[], now: number): SharedRow[] {
  return rows.filter((r) => r.expiresAt === null || r.expiresAt > now);
}

/// How often the page looks at the clock again while it is open, so a link's time left and its end show without a reload.
const CLOCK_TICK_MS = 30 * 1000;

/// What a Stop that failed with an unknown outcome does: the list is read again first (the server may have stopped the link
/// before its answer was lost, and a retry would then answer not_found for good), and the error is shown after, since a read
/// clears it. A read that fails too leaves the earlier rows, as `load` keeps them.
export async function reloadThenReport(load: () => Promise<void>, report: (e: unknown) => void, error: unknown): Promise<void> {
  await load().catch(() => undefined);
  report(error);
}

/// Hands out one ticket per read of the list; a ticket is the newest only until the next read starts. A read that finishes
/// after a newer one began (a slow list overtaken by the one a Stop asked for) must not draw its older rows.
export function newestRead(): () => () => boolean {
  let latest = 0;
  return () => {
    const mine = ++latest;
    return () => mine === latest;
  };
}

export function SharingPage() {
  // The shop whose links these are: a switch while Settings is open reads the new shop's links, not the old one's.
  const shop = useStore().shops.current;
  const settings = useArtifactSettings();
  const offline = useShowingCache();
  const [rows, setRows] = useState<SharedRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<SharedRow | null>(null);
  const intent = useRef<RemovalIntent | null>(null);
  const askingKey = useRef<string | null>(null);
  const newestLoad = useRef(newestRead()).current;
  askingKey.current = asking?.key ?? null;
  const shopNow = useRef(shop);
  shopNow.current = shop;
  const shownFor = useRef<{ shop: unknown; rows: SharedRow[] }>({ shop, rows: [] });
  const off = !settings.publish && !settings.chats;
  const [clock, setClock] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now() / 1000), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const load = useCallback(async () => {
    const isNewest = newestLoad();
    const { publish, chats } = artifactSettings();
    if (!publish && !chats) return setRows([]);
    const actions = getStore().actions;
    const read = await readLinks(publish, chats, actions);
    // A read that started later holds the newer list; this one finished late and would put a stopped link back.
    if (!isNewest()) return;
    // Rows read for another shop are not kept: a failed read must not draw the old shop's links under the new one.
    const earlier = shownFor.current.shop === shopNow.current ? shownFor.current.rows : [];
    const next = keepUnread(earlier, read);
    shownFor.current = { shop: shopNow.current, rows: next };
    setRows(next);
    setError(read.error);
    // A question about a row the new list no longer holds is taken back: Keep is drawn only in its row, so it could not be
    // pressed, and every remaining Stop would stay disabled. A question whose row remains stays open, and so does one whose
    // list could not be read this time (its row is kept above).
    if (questionLost(askingKey.current, next)) {
      void intent.current?.cancel().catch(() => undefined);
      intent.current = null;
      setAsking(null);
    }
  }, [newestLoad]);
  useEffect(() => void load(), [load, settings.publish, settings.chats, shop]);
  // A question about the old shop's link is taken back when the shop changes: its row is gone, so Keep could not be pressed and
  // every new row's Stop would stay disabled. A change of the switches alone leaves the question open.
  const shopSeen = useRef(shop);
  useEffect(() => {
    if (shopSeen.current === shop) return;
    shopSeen.current = shop;
    void intent.current?.cancel().catch(() => undefined);
    intent.current = null;
    setAsking(null);
  }, [shop]);
  // A list that failed offline is read again when the connection comes back, so the person need not leave and reopen the page.
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (wasOffline.current && !offline) void load();
    wasOffline.current = offline;
  }, [offline, load]);
  // A question left open when the page goes settles no.
  useEffect(() => () => void intent.current?.cancel().catch(() => undefined), []);

  const openRemoval = (row: SharedRow) => {
    const actions = getStore().actions;
    const plan = { shop: row.shop, id: row.id, title: row.title, url: null };
    return new RemovalIntent({
      open: () => actions.artifactsRemoval(plan),
      decide: (approval, approve) => actions.artifactsRemovalDecision(approval, approve).then(() => undefined),
    });
  };

  // A link the server confirmed stopped leaves both the drawn rows and the rows a failed read would keep.
  const forget = (key: string) => {
    shownFor.current = { shop: shownFor.current.shop, rows: withoutRow(shownFor.current.rows, key) };
    setRows((now) => (now ? withoutRow(now, key) : now));
  };

  const stop = async (row: SharedRow) => {
    if (busy || offline) return;
    setError(null);
    if (row.kind !== "chat") {
      intent.current = openRemoval(row);
      setAsking(row);
      return;
    }
    setBusy(row.key);
    try {
      await getStore().actions.chatLinksStop(row.shop, row.id);
      forget(row.key);
      sayToast(t("shr.stopped", { title: row.title }));
      await load();
    } catch (e) {
      await reloadThenReport(load, (err) => setError(message(err, t("shr.err.stop"))), e);
    } finally {
      setBusy(null);
    }
  };

  const confirm = async () => {
    if (!asking || !intent.current || busy || offline) return;
    // An opening that failed is replaced here, on the press that retries, and not in the catch below: a replacement made
    // there would start opening while the connection is still down and store that failure for the next press.
    const held = intentAfterFailure(intent.current, () => openRemoval(asking));
    intent.current = held;
    setBusy(asking.key);
    try {
      const done = await held.perform(() => intent.current === held, (approval) => getStore().actions.artifactsRemove(approval.id));
      if (!done) {
        // Keep pressed while the removal was in flight cannot undo it: the page is gone, so the list is read again.
        if (held.consumed) await load();
        return;
      }
      forget(asking.key);
      sayToast(t("shr.stopped", { title: asking.title }));
      intent.current = null;
      setAsking(null);
      await load();
    } catch (e) {
      // The removal may have committed before its answer was lost, and a retry of the same approval would then fail for good
      // ("already used"). The list is read again first, so a page that is gone leaves it and its question is taken back; one
      // that remains keeps its question and the same approval for the next press. The error is shown after, since a load
      // clears it.
      await reloadThenReport(load, (err) => setError(message(err, t("shr.err.stop"))), e);
    } finally {
      setBusy(null);
    }
  };

  const keep = () => {
    void intent.current?.cancel().catch(() => undefined);
    intent.current = null;
    setAsking(null);
  };

  return (
    <SharingView
      off={off}
      rows={rows && liveRows(rows, clock)}
      error={error}
      offline={offline}
      busy={busy}
      asking={asking}
      now={clock}
      onStop={(row) => void stop(row)}
      onConfirm={() => void confirm()}
      onKeep={keep}
      onSettings={() => getStore().actions.openSettings("artifacts")}
    />
  );
}
