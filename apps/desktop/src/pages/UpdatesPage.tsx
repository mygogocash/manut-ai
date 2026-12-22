// The Manut page's Updates (item 333a; docs/design/redesign/flows/chat.md, "The Manut page", step 4 and its states): short posts
// from the team about what already happened, newest first, each a fixed sentence from the dictionaries. A click opens what it came
// from. Its states are the flow's: two skeleton cards while it loads, "All caught up…" with nothing to say, "Couldn't load updates"
// with Try again, and past twenty posts the list is told by day with Show older.
//
// For a screen reader the list is a list of articles, each named by its member and its time, and every post's way in is one button,
// so the keyboard walks the feed post by post. A helper's new sign-in is the flow's quiet card: It was me rests it on this Mac, and
// Sign it out opens Settings › People, where removing access goes through the route that already does it. Nothing here signs anyone
// out, sends or changes anything by itself.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import "./mission.css";
import "./updates.css";
import { laneRowsFrom, laneStoresNow, openLane } from "../code/Lanes";
import type { Bot } from "../lib/protocol";
import { summaryLanguageOf, type SummarySwitch, type UpdatePost } from "../runtime/updates";
import { getStore, useStore } from "../state/store";
import { ArrowLeft, Avatar, IconButton } from "../ui";
import { lang, t } from "../i18n";
import { LOADING, load, type Load } from "./load";
import { OFFER_AFTER_UNCHANGED } from "@manut/member-grants";
import type { RoutineRow } from "../runtime/routines";
import { checkOffer, offersOf } from "./offers";
import { Loading } from "./Loading";
import { MenuPageFrame } from "./MenuPage";
import {
  articleName,
  costLine,
  destinationOf,
  hourOptions,
  itWasMe,
  kitPosts,
  layout,
  memberOf,
  readable,
  rememberItWasMe,
  sentenceParts,
  UPDATES_SHOWN,
  whenOf,
  whoOf,
  words,
  type Destination,
} from "./updates";

type Feed = { shop: string; posts: UpdatePost[]; next: string | null };

export interface UpdatesViewProps {
  load: Load<Feed>;
  /** Kit's coding jobs on this Mac, which the page adds to the cloud's posts */
  kit: UpdatePost[];
  bots: readonly Pick<Bot, "name" | "display_name">[];
  nowMs: number;
  /** how many posts are shown; Show older adds UPDATES_SHOWN */
  shown: number;
  /** an older page is being read */
  reading: boolean;
  /** the last older page could not be read */
  olderFailed?: boolean;
  /** the sign-ins the person said were them, by post id */
  seen: ReadonlySet<string>;
  onOpen: (to: Destination) => void;
  onOlder: () => void;
  onRetry: () => void;
  onBack: () => void;
  onItWasMe: (post: string) => void;
  /** the owner's daily summary switch, or undefined where it is not shown (a helper, Practice, not read yet or not readable) */
  summary?: SummaryCardProps;
  /** Set while the owner's summary switch could not be read and no card is held: the page then says so with Try again, which reads
   *  the switch alone. A helper's page, which has no switch, never sets it. */
  onRetrySummary?: () => void;
  /** the allowances offered to the owner (item 237p), or undefined where none is drawn (a helper, or a read not done) */
  offers?: OfferCardsProps;
  /** the feed's column, which takes the focus when an offer card it held goes and no other card is left */
  viewRef?: React.Ref<HTMLDivElement>;
}

export interface OfferCardsProps {
  /** the routines the runtime says are offered; the cards show at most OFFERS_SHOWN of them */
  rows: readonly RoutineRow[];
  /** the routine whose Allow or Not now is on its way, if any */
  busy: string | null;
  /** what went wrong with one card's last press */
  error: { routine: string; message: string } | null;
  /** a polite line when a card closed because the offer had (Allow found it no longer open) */
  note: string | null;
  onAllow: (row: RoutineRow) => void;
  onNotNow: (row: RoutineRow) => void;
}

/** One routine's offer: what it would allow, what it never covers, Allow for this routine and Not now. Neither button grants: Allow
 *  opens the night-replies confirm in Customize, and Not now only records the decline. */
function OfferCard({ row, o }: { row: RoutineRow; o: OfferCardsProps }) {
  const win = row.nightWindow ?? { from: "", to: "" };
  const busy = o.busy !== null;
  const error = o.error?.routine === row.id ? o.error.message : null;
  return (
    <section className="mfeed-offer" aria-label={t("alwoffer.label", { name: row.name })} aria-busy={o.busy === row.id || undefined}
      data-testid="upd-offer" data-routine={row.id}>
      <p className="mfeed-offer-ask" data-testid="upd-offer-ask">
        {t("alwoffer.ask", { count: OFFER_AFTER_UNCHANGED, name: row.name, from: win.from, to: win.to })}
      </p>
      <p className="mfeed-offer-covers">{t("alwoffer.covers")}</p>
      {error && (
        <p className="banner err" role="alert" data-testid="upd-offer-failed">
          {error}
        </p>
      )}
      <div className="mfeed-acts">
        <button type="button" className="btn dark" disabled={busy} onClick={() => o.onAllow(row)} data-testid="upd-offer-allow">
          {t("alwoffer.allow")}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => o.onNotNow(row)} data-testid="upd-offer-notnow">
          {t("alwoffer.notNow")}
        </button>
      </div>
    </section>
  );
}

function Post({ post, p }: { post: UpdatePost; p: UpdatesViewProps }) {
  const who = whoOf(p.bots, post);
  const parts = sentenceParts(post, who);
  const device = post.kind === "device.new";
  const rested = device && p.seen.has(post.id);
  return (
    <li className="mfeed-item">
      <article className={device && !rested ? "mfeed-post quiet-card" : "mfeed-post"} aria-label={articleName(who, post.at, p.nowMs)} data-testid="upd-post" data-kind={post.kind}>
        <Avatar bot={memberOf(post)} size={28} />
        <div className="mfeed-body">
          <button type="button" className="mfeed-open" onClick={() => p.onOpen(destinationOf(post))} data-testid="upd-open">
            {parts.main}
            {parts.main && parts.error ? " " : null}
            {parts.error && (
              <span className="mfeed-night-err" data-testid="upd-night-err">
                {parts.error}
              </span>
            )}
          </button>
          <time className="mfeed-when" dateTime={new Date(post.at).toISOString()}>
            {whenOf(post.at, p.nowMs)}
          </time>
          {device &&
            (rested ? (
              <p className="mfeed-seen" data-testid="upd-seen">
                {t("mfeed.device.seen")}
              </p>
            ) : (
              <div className="mfeed-acts">
                <button type="button" className="btn" onClick={() => p.onItWasMe(post.id)} data-testid="upd-me">
                  {words.itWasMe()}
                </button>
                <button type="button" className="btn" onClick={() => p.onOpen({ kind: "people" })} data-testid="upd-out">
                  {words.signOut()}
                </button>
              </div>
            ))}
        </div>
      </article>
    </li>
  );
}

/** The owner's daily summary switch at the top of the feed (item 333b): off by default, the hour it posts, and one plain line on what it
 *  spends. Drawn only for the owner once the switch is read: a helper's page, Practice and a read that failed show nothing of it, and the
 *  feed below is the same either way. */
function SummaryCard({ s }: { s: SummaryCardProps }) {
  const sw = s.summary;
  const busy = s.saving;
  return (
    <section className="mfeed-summary" aria-labelledby="mfeed-summary-h" aria-busy={busy || undefined} data-testid="upd-summary">
      <div className="mfeed-summary-row">
        <div className="grow">
          <h2 id="mfeed-summary-h" className="mfeed-summary-h">
            {t("mfeed.summary.title")}
          </h2>
          <p className="mfeed-summary-label">{t("mfeed.summary.label")}</p>
        </div>
        <button
          type="button"
          className="mfeed-sw"
          role="switch"
          aria-checked={sw.on}
          aria-label={t("mfeed.summary.title")}
          disabled={busy}
          onClick={() => s.onSet({ on: !sw.on })}
          data-testid="upd-summary-switch"
        />
      </div>
      <div className="mfeed-summary-row">
        <label className="mfeed-summary-at" htmlFor="mfeed-summary-hour">
          {t("mfeed.summary.at")}
        </label>
        <select
          id="mfeed-summary-hour"
          className="input mfeed-summary-hour"
          value={sw.hour}
          disabled={busy}
          onChange={(e) => s.onSet({ hour: Number(e.target.value), minute: 0 })}
          data-testid="upd-summary-hour"
        >
          {hourOptions(sw).map((o) => (
            <option key={o.hour} value={o.hour}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
      <p className="mfeed-summary-cost" data-testid="upd-summary-cost">
        {sw.on ? costLine(sw.maxDailySatang) : `${t("mfeed.summary.off")} ${costLine(sw.maxDailySatang)}`}
      </p>
      {s.failed && (
        <p className="banner err" role="alert" data-testid="upd-summary-failed">
          {t("mfeed.summary.failed")}
        </p>
      )}
    </section>
  );
}

interface SummaryCardProps {
  summary: SummarySwitch;
  /** a change is on its way to the API */
  saving: boolean;
  /** the last change could not be made; the switch shows what the API last said */
  failed: boolean;
  onSet: (change: { on?: boolean; hour?: number; minute?: number }) => void;
}

export function UpdatesView(p: UpdatesViewProps) {
  const back = (
    <IconButton label={t("mfeed.back")} className="head-back" onClick={p.onBack} data-testid="page-back">
      <ArrowLeft />
    </IconButton>
  );
  const frame = (body: React.ReactNode) => (
    <MenuPageFrame page="updates" title={words.title()} lead={back}>
      {body}
    </MenuPageFrame>
  );
  if (p.load.kind === "loading") return frame(<Loading label={words.loading()} testId="upd-loading" strip={false} rows={2} />);
  // A feed that cannot be read says so, with Try again. Kit's posts are this Mac's own and still show beneath.
  const failed = p.load.kind === "unavailable";
  const cloud = p.load.kind === "ready" ? p.load.value.posts : [];
  const olderInCloud = p.load.kind === "ready" && p.load.value.next !== null;
  const all = readable(cloud, olderInCloud, p.kit);
  const { days, flat, more } = layout(all, p.shown, olderInCloud, p.nowMs);
  return frame(
    <div className="col mfeed" data-testid="updates" ref={p.viewRef} tabIndex={-1}>
      {p.offers && offersOf(p.offers.rows).map((row) => <OfferCard key={row.id} row={row} o={p.offers!} />)}
      {p.offers && (
        // One polite region, there before anything is said in it, so the line is read when it changes.
        <p className="mfeed-offer-covers" role="status" data-testid="upd-offer-note">
          {p.offers.note ?? ""}
        </p>
      )}
      {p.summary && <SummaryCard s={p.summary} />}
      {!p.summary && p.onRetrySummary && !failed && (
        // The feed below is fine, so the page's own Try again is not there: the switch's failure and its retry stand alone.
        <div className="banner err" role="alert" data-testid="upd-summary-unread">
          <span className="grow">{t("mfeed.summary.unread")}</span>
          <button type="button" className="btn" onClick={p.onRetrySummary} data-testid="upd-summary-retry">
            {words.retry()}
          </button>
        </div>
      )}
      {failed && (
        <div className="banner err" role="alert" data-testid="upd-failed">
          <span className="grow">{words.failed()}</span>
          <button type="button" className="btn" onClick={p.onRetry} data-testid="upd-retry">
            {words.retry()}
          </button>
        </div>
      )}
      {all.length === 0 && !failed ? (
        <p className="mfeed-empty" role="status" data-testid="upd-empty">
          {words.empty()}
        </p>
      ) : days ? (
        days.map((day) => (
          <section key={day.key} className="mfeed-day" aria-labelledby={`upd-day-${day.key}`}>
            <h2 id={`upd-day-${day.key}`} className="mfeed-day-h">
              {day.label}
            </h2>
            <ul className="mfeed-list" data-testid="upd-list">
              {day.posts.map((post) => (
                <Post key={post.id} post={post} p={p} />
              ))}
            </ul>
          </section>
        ))
      ) : (
        <ul className="mfeed-list" data-testid="upd-list">
          {flat.map((post) => (
            <Post key={post.id} post={post} p={p} />
          ))}
        </ul>
      )}
      {p.olderFailed && (
        // The posts already read stay; Show older below is the way to try again.
        <div className="banner err" role="alert" data-testid="upd-older-failed">
          <span className="grow">{words.failed()}</span>
        </div>
      )}
      {more && (
        // aria-disabled, not disabled, while the page is read, so the focus stays on the button the person pressed
        <button type="button" className="btn mfeed-older" aria-disabled={p.reading} aria-busy={p.reading || undefined} onClick={p.onOlder} data-testid="upd-older">
          {words.older()}
        </button>
      )}
    </div>,
  );
}

/** Opens what a post came from, with the store's own actions: nothing here acts on the shop. */
function open(to: Destination): void {
  const a = getStore().actions;
  if (to.kind === "job") a.openJob(to.id);
  else if (to.kind === "routine") a.openAutomations(to.key);
  else if (to.kind === "lane") openLane(to.id);
  else if (to.kind === "team") a.openPage("team");
  else if (to.kind === "people") a.openSettings("people");
  else a.openActivity();
}

/** The shop on screen, and whether the runtime may still be on another one: a read then could answer for the wrong shop. */
function shopNow(): { shop: string; settled: boolean } {
  const { shops } = getStore().getState();
  return { shop: shops.current ?? "", settled: shops.switching === null };
}

export function UpdatesPage() {
  const s = useStore();
  // Each read is kept with the shop it was asked for, so a feed is never shown, or added to, under another shop.
  const [state, setState] = useState<{ shop: string; load: Load<Feed> }>({ shop: "", load: LOADING });
  const [shown, setShown] = useState(UPDATES_SHOWN);
  const [reading, setReading] = useState(false);
  const [olderFailed, setOlderFailed] = useState(false);
  const [reads, setReads] = useState(0);
  // What the person said was them in this visit, kept here too: a storage that refuses must not undo the press.
  const [said, setSaid] = useState<{ shop: string; ids: readonly string[] }>({ shop: "", ids: [] });
  // Which older-page request owns `reading`: a late answer for another shop or an older feed must not clear a newer request's.
  const asked = useRef(0);
  const latest = useRef(state);
  latest.current = state;
  const shop = s.shops.current ?? "";
  const settled = s.shops.switching === null;
  useEffect(() => {
    // A new shop starts again from its first page; while a switch is on its way nothing is read.
    setShown(UPDATES_SHOWN);
    asked.current += 1;
    setReading(false);
    setOlderFailed(false);
    if (!settled) return;
    let live = true;
    void load(() => getStore().actions.updatesList()).then((r) => {
      if (live && shopNow().shop === shop) setState({ shop, load: r });
    });
    return () => {
      live = false;
    };
    // a read again for Try again, and for another shop
  }, [reads, shop, settled]);
  const shownLoad: Load<Feed> = state.shop === shop && settled ? state.load : LOADING;
  // The daily summary's switch, kept with the shop it was read for as the feed is. A read that fails shows nothing of it: the feed is
  // the page, and the switch is read again with Try again.
  const [summary, setSummary] = useState<{ shop: string; read: string; value: SummarySwitch } | null>(null);
  const [savingSummary, setSavingSummary] = useState(false);
  const [summaryFailed, setSummaryFailed] = useState(false);
  // The shop whose switch the last read could not read. It is kept apart from `summary`, which a read that fails leaves as it was:
  // a failed save's own re-read that also fails must not take the card, and its alert, away (CodeRabbit on #535).
  const [summaryUnread, setSummaryUnread] = useState<string | null>(null);
  // Counts the reads of the switch alone, for the one a failed save asks for.
  const [summaryReads, setSummaryReads] = useState(0);
  // A read and a save are separate requests that nothing orders, so a read sent before a save can answer after it. Saves are
  // counted as they start, for each shop, and `savePending` names the shops with one on its way, so a read is applied only if no save
  // of its own shop was pending when it started and none started while it waited: its value would otherwise be older than the one
  // the owner saved. A save for another shop says nothing about this shop's value, so it never holds a read back.
  const saveCount = useRef<Record<string, number>>({});
  const savePending = useRef(new Set<string>());
  // A new read of the feed or a new shop clears an earlier save's error; the read a failed save asks for must keep it.
  useEffect(() => {
    setSummaryFailed(false);
  }, [reads, shop, settled]);
  useEffect(() => {
    if (!settled) return;
    let live = true;
    const startedAfter = saveCount.current[shop] ?? 0;
    const savePendingAtStart = savePending.current.has(shop);
    void load(() => getStore().actions.updatesSummary()).then((r) => {
      if (!live || shopNow().shop !== shop) return;
      if (savePendingAtStart || (saveCount.current[shop] ?? 0) !== startedAfter) return;
      if (r.kind !== "ready") {
        // Unreadable, not absent: what is held for this shop stays, and the page says it could not read it.
        setSummaryUnread(shop);
        return;
      }
      setSummaryUnread(null);
      setSummary(r.value.shop === shop && r.value.summary !== null ? { shop, read: r.value.shop, value: r.value.summary } : null);
    });
    return () => {
      live = false;
    };
  }, [reads, summaryReads, shop, settled]);
  const setSummaryTo = useCallback(async (change: { on?: boolean; hour?: number; minute?: number }) => {
    if (savingSummary || summary === null || summary.shop !== shop) return;
    setSavingSummary(true);
    setSummaryFailed(false);
    saveCount.current[shop] = (saveCount.current[shop] ?? 0) + 1;
    savePending.current.add(shop);
    // The write names the shop the owner acted on, so a shop switched to in between is refused by the host, never written.
    // The summary is written in the language the owner reads the app in, read as the save is sent, so a language changed since the
    // card was drawn is the one sent. The API keeps the language it holds when none is named, so an older app is unaffected.
    const r = await load(() => getStore().actions.updatesSetSummary({ ...change, shop: summary.read, language: summaryLanguageOf(lang()) }));
    savePending.current.delete(shop);
    setSavingSummary(false);
    if (shopNow().shop !== shop) return;
    // A change the runtime answered for another shop than the switch was read for is not this switch's.
    if (r.kind === "ready" && r.value.shop === summary.read) setSummary({ ...summary, value: r.value.summary });
    else {
      setSummaryFailed(true);
      // The save may have committed before its answer was lost, and this shop's own read may have been dropped while it was out.
      // Either way the switch is read again, now that no save is pending, so the card shows what the server holds.
      setSummaryReads((n) => n + 1);
    }
  }, [savingSummary, summary, shop]);
  // Kit's coding jobs, read from the lanes as they are now: the page is read when it opens, as the cloud's posts are, and read
  // again with Try again, which is why `reads` is a dependency though the read does not use it.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  const kit = useMemo(() => kitPosts(laneRowsFrom(laneStoresNow(), () => true)), [reads]);
  // The allowances offered to the owner (item 237p), read from the routines with the workspace they were read for. Only the owner of
  // the workspace on screen reads them: a helper is never offered one (the runtime says no to a helper too). A read that fails shows
  // no card, and the feed below is the same either way; Try again reads them again with the feed.
  const owner = s.shops.list.find((one) => one.id === shop)?.role === "owner";
  const [offers, setOffers] = useState<{ shop: string; read: string | null; rows: RoutineRow[] } | null>(null);
  const [offerBusy, setOfferBusy] = useState<string | null>(null);
  const [offerError, setOfferError] = useState<{ routine: string; message: string } | null>(null);
  const [offerNote, setOfferNote] = useState<string | null>(null);
  // Every answer about offers is applied only while this is the generation it started in: a new read, a workspace switch and the
  // page's close each move it on, so a late answer changes nothing (rule 1).
  const offerGen = useRef(0);
  const viewRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const gen = (offerGen.current += 1);
    setOffers(null);
    setOfferBusy(null);
    setOfferError(null);
    setOfferNote(null);
    if (!settled || !owner) return;
    getStore().actions.routineList().then((r) => {
      if (offerGen.current === gen && shopNow().shop === shop) setOffers({ shop, read: r.shop, rows: r.routines });
    }, () => undefined);
    return () => {
      offerGen.current += 1;
    };
  }, [reads, shop, settled, owner]);
  /** Moves the focus off the offer card `id` before it is removed, to the next card's Allow, or else the page itself, so it is never left on
   *  a button that is about to go. The busy mark is cleared first, in this step: while it stands every card's buttons are disabled, and
   *  focus() on a disabled button does nothing, which would leave the focus where it was (CodeRabbit on #860). */
  const leaveCard = (id: string, rows: readonly RoutineRow[]) => {
    flushSync(() => setOfferBusy(null));
    // Only a card that the rows about to be set still offer can take the focus: a card the same check found closed goes with this one, and
    // focus left on it would be lost again by the next step (CodeRabbit on #915). With none left the page itself takes it.
    const stays = new Set(offersOf([...rows]).map((r) => r.id));
    stays.delete(id);
    const cards = [...(viewRef.current?.querySelectorAll<HTMLElement>('[data-testid="upd-offer"]') ?? [])];
    const next = cards.find((c) => stays.has(c.dataset.routine ?? ""))?.querySelector<HTMLButtonElement>('[data-testid="upd-offer-allow"]');
    (next && !next.disabled ? next : viewRef.current)?.focus();
  };
  const allowOffer = useCallback(async (row: RoutineRow) => {
    if (offers === null || offers.shop !== shop || offerBusy !== null) return;
    const gen = offerGen.current;
    const at = offers;
    setOfferBusy(row.id);
    setOfferError(null);
    setOfferNote(null);
    try {
      // The offer was read before; it is read again now, and the confirm opens only if the same routine is still offered for the
      // same workspace (rule 4). The confirm's Turn on is the one press that grants.
      const found = await checkOffer(getStore().actions, at.read, row.id);
      if (offerGen.current !== gen || shopNow().shop !== shop) return;
      if (found.kind === "open") {
        getStore().actions.openPage("customize", { night: { shop: at.read, routine: row.id } });
        return;
      }
      if (found.kind === "gone") {
        leaveCard(row.id, found.rows);
        setOffers({ ...at, rows: found.rows });
        setOfferNote(t("alwoffer.gone"));
      } else setOfferError({ routine: row.id, message: t("alwoffer.checkFailed") });
    } catch {
      if (offerGen.current === gen) setOfferError({ routine: row.id, message: t("alwoffer.checkFailed") });
    } finally {
      if (offerGen.current === gen) setOfferBusy(null);
    }
  }, [offers, offerBusy, shop]);
  const declineOffer = useCallback(async (row: RoutineRow) => {
    if (offers === null || offers.shop !== shop || offerBusy !== null) return;
    const gen = offerGen.current;
    const at = offers;
    setOfferBusy(row.id);
    setOfferError(null);
    setOfferNote(null);
    try {
      const { routine } = await getStore().actions.routineDeclineOffer(at.read, row.id);
      if (offerGen.current !== gen || shopNow().shop !== shop) return;
      // The card goes only now that the decline is written. Focus moves first, to the next card's Allow or else the page itself, so
      // it is never left on a button that is about to go.
      const rows = at.rows.map((r) => (r.id === routine.id ? routine : r));
      leaveCard(row.id, rows);
      setOffers({ ...at, rows });
    } catch {
      if (offerGen.current !== gen) return;
      // Whether the decline was written is not known (its answer may have been lost), so the card stays as it was read and says so;
      // a press again is safe, since a second Not now only moves the rest's start on.
      setOfferError({ routine: row.id, message: t("alwoffer.declineFailed") });
      // It is read again: if the decline did land, the card goes as on a success; otherwise it stays with its error.
      void checkOffer(getStore().actions, at.read, row.id).then((found) => {
        if (offerGen.current !== gen || shopNow().shop !== shop || found.kind !== "gone") return;
        leaveCard(row.id, found.rows);
        setOffers({ ...at, rows: found.rows });
        setOfferError(null);
      }, () => undefined);
    } finally {
      if (offerGen.current === gen) setOfferBusy(null);
    }
  }, [offers, offerBusy, shop]);
  const kept = useMemo(() => itWasMe(shop), [shop]);
  const seen = useMemo(() => new Set([...kept, ...(said.shop === shop ? said.ids : [])]), [kept, said, shop]);
  const older = useCallback(async () => {
    if (reading) return;
    const feed = state.load;
    const cloud = feed.kind === "ready" && state.shop === shop && settled ? feed.value : null;
    // Posts already read and not shown come first, Kit's from this Mac's lanes too, so they page even when the cloud's feed could
    // not be read. Only past them is an older page asked for, and that needs a feed that is ready for this shop.
    const held = readable(cloud?.posts ?? [], cloud?.next != null, kit).length;
    if (held > shown || cloud?.next == null) {
      if (held > shown) setShown((n) => n + UPDATES_SHOWN);
      return;
    }
    if (feed.kind !== "ready") return;
    const mine = (asked.current += 1);
    setReading(true);
    setOlderFailed(false);
    const r = await load(() => getStore().actions.updatesList(feed.value.next ?? undefined));
    // An answer that is no longer the newest request's (another older page was asked, or the shop changed) writes nothing:
    // its failure would otherwise put an error banner on a feed whose own request is still on its way (CodeRabbit on #525).
    if (asked.current !== mine) return;
    setReading(false);
    // A page that came back after the shop changed, or that the runtime answered for another shop, is not this feed's.
    const now = shopNow();
    if (now.shop !== shop || !now.settled) return;
    // The shop can have gone away and come back while the page was read, and its feed been read again since: only the very feed
    // that asked is extended, never one read later, whose newer posts this answer's copy of the older ones would drop.
    if (latest.current.load !== feed) return;
    if (r.kind !== "ready" || r.value.shop !== feed.value.shop) {
      setOlderFailed(true);
      return;
    }
    setState({ shop, load: { kind: "ready", value: { shop: feed.value.shop, posts: [...feed.value.posts, ...r.value.posts], next: r.value.next } } });
    setShown((n) => n + UPDATES_SHOWN);
  }, [reading, state, kit, shown, shop, settled]);
  return (
    <UpdatesView
      load={shownLoad}
      kit={kit}
      bots={s.bots}
      nowMs={Date.now()}
      shown={shown}
      reading={reading}
      olderFailed={olderFailed}
      seen={seen}
      onOpen={open}
      onOlder={() => void older()}
      onRetry={() => {
        setState({ shop, load: LOADING });
        setReads((n) => n + 1);
      }}
      onBack={() => s.closeSettings()}
      onItWasMe={(post) => {
        rememberItWasMe(shop, post);
        setSaid((prev) => ({ shop, ids: [...(prev.shop === shop ? prev.ids : []), post] }));
      }}
      summary={summary !== null && summary.shop === shop && settled
        ? { summary: summary.value, saving: savingSummary, failed: summaryFailed, onSet: (change) => void setSummaryTo(change) }
        : undefined}
      offers={offers !== null && offers.shop === shop && settled
        ? { rows: offers.rows, busy: offerBusy, error: offerError, note: offerNote, onAllow: (row) => void allowOffer(row),
          onNotNow: (row) => void declineOffer(row) }
        : undefined}
      viewRef={viewRef}
      onRetrySummary={summaryUnread === shop && settled && !(summary !== null && summary.shop === shop)
        ? () => setSummaryReads((n) => n + 1) : undefined}
    />
  );
}
