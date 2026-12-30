import type { OptionEffect } from "@manut/approval-core";
import { clearCompanionDrafts, cloudClient, type CloudClient, type CloudTransport, appStrings, type AppStrings, type MacChatTarget, type MobileLang, type OpenedLink } from "@manut/mobile-ui";
import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useBriefFeed } from "./brief";
import { useApiSetup, type PilotApi, type WebShop } from "../api";
import { SHOP_TIME_ZONE } from "../format";
import { signInEn } from "../signin/strings.en";
import { CodeStep, EmailStep } from "../signin/CodeSteps";
import { useCodeSignIn } from "../signin/useCodeSignIn";
import { BrandMark, ChatIcon, CloudOffIcon, useColorScheme } from "../ui/marks";
import { useOnline } from "../ui/online";
import { Loading, Notice, OWNER_CARD as CARD, Pulse, whenText } from "../ui/owner";
import { answeredWords, askParts, AskCard, NeedsNotices, outcomeWords, type Tone } from "./AskCard";
import { askId, type Outcome } from "./asks";
import { apiErrorOf, pilotTransport } from "./cloud";
import { browserSubscriber, type Subscriber, WorkspaceNotify } from "./WorkspaceNotify";
import { macSetup, takeOpenedLink } from "./mac/setup";
import { decideAsk, isOver, readInFull, readNeeds, searchableAsks, type Ask, type NeedsRead } from "./needs";
import type { ShellView } from "./OwnerShell";
import { MOBILE_SHELL } from "./shellSwitch";
import { OneChat } from "./OneChat";
import { announceSessionEnded, onSessionEnded } from "./sessionSignal";
import { appRefOf, isAppChatPath } from "../open/chatLink";
import { returnPathOf, usePathname } from "../router";

/// The owner's web app (`/app/`, docs/web-app.md): what a shop owner, or one of their helpers, adds to their phone's home
/// screen. They sign in with a code sent to their email, see what waits for them across their shops, and approve or
/// decline each request with its exact words, through that shop's own session.
///
/// The session is in cookies the API sets and this page cannot read (docs/pilot-api.md, "The web app's session"), so the
/// page holds no token, and keeps nothing beyond memory in `localStorage`, cache, or any URL. Unsent companion drafts are
/// kept in this browser tab's `sessionStorage` only (keyed by person and workspace, removed when empty, never storing file
/// bytes, and cleared immediately on sign-out or account deletion); the Your Mac tab's pairing lives in IndexedDB as keys
/// script cannot read back (src/app/mac/vault.ts, docs/web-app.md "What Your Mac keeps") and needs no sign-in. What waits is read again on opening, every minute while the app is in view,
/// when the phone comes back online and after each answer. Offline, the app says so and offers no answer: what it read
/// before may have changed, and an answer must go to the API to count.

/// How often what waits is read again while the app is in view.
const REFRESH_MS = 60_000;

type Phase =
  | { name: "starting" }
  | { name: "signIn" }
  /// Signing in by email is off where this app runs (`email_not_configured`).
  | { name: "off" }
  /// The API could not be reached to say who is signed in.
  | { name: "unreachable"; offline: boolean }
  | { name: "in"; shops: WebShop[] };

export type Tab = "today" | "needs" | "chat" | "shops" | "mac";
const TABS: readonly Tab[] = ["today", "needs", "chat", "shops", "mac"];
/// The tabs before signing in: what the sign-in shows, and Your Mac, which needs none.
const SIGNED_OUT_TABS: readonly Tab[] = ["today", "mac"];

/// The tab the address names (`#needs`), Today by default. A pairing link (`#pair=…`) opens Your Mac.
export function tabOf(hash: string): Tab {
  const name = hash.replace(/^#/, "");
  if (name.startsWith("pair=")) return "mac";
  return (TABS as readonly string[]).includes(name) ? (name as Tab) : "today";
}

/// The mobile shell's view the address names (item 336): a tab's view, or `#more`, which only the shell has.
///
/// Signed out, Needs you and Workspaces have nothing to show but the sign-in form, and the shell's drawer already leaves
/// them out. An address still naming one (after Sign out from Workspaces, or an old link) is drawn as Home, which holds
/// the sign-in, so the page never shows the form under a "Workspaces" title with a Back button and More marked.
export function shellViewOf(hash: string, signedIn = true): ShellView {
  const name = hash.replace(/^#/, "");
  const view = name === "more" || name === "scheduled" || name === "customize" || name === "sites" || name === "data" ? name : tabOf(hash);
  return !signedIn && (view === "needs" || view === "shops" || view === "scheduled" || view === "customize" || view === "sites" || view === "data") ? "today" : view;
}

/// The shell's view for an address: a chat's own address (`/app/chat/...`) shows that chat whatever the hash names, because the
/// shell draws the supplied body only for some views and a link with no hash would otherwise land on Home.
export function shellViewFor(hash: string, chatPath: boolean, signedIn = true): ShellView {
  return chatPath ? "chat" : shellViewOf(hash, signedIn);
}

/// The address's part after `#`, followed as it changes.
function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const update = () => setHash(window.location.hash);
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return hash;
}

/// The shell's code, loaded only with its switch on. With it off this is null in the build, and the import is dropped.
const OwnerShell = MOBILE_SHELL ? lazy(() => import("./OwnerShell").then((mod) => ({ default: mod.OwnerShell }))) : null;
/// The Your Mac tab's UI (MacTab, Management, Files, Preview, Terminal, Simulators), loaded lazily only when the Your Mac
/// tab opens so `/app/`'s first load never parses Mac management views or CSS while opening Today or Sign in.
function makeLazyMacTab() {
  return lazy(() => import("./LazyMacTab"));
}
let LazyMacTab = makeLazyMacTab();

/// True when an error is the browser failing to fetch a dynamic import (Chromium, Firefox, Safari and bundler wordings).
/// A browser keeps that failure in its module map for the document, so only a new document can fetch the URL again.
function isChunkLoadError(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /dynamically imported module|importing a module script failed|ChunkLoadError|Loading chunk .* failed/i.test(text);
}

/** Tab-level error boundary isolating dynamic `MacTab` chunk load failures from the running `/app/` session. Replaces the
 *  cached rejected `lazy()` wrapper on Retry or unmount so retrying or returning to Your Mac fetches a fresh chunk. */
export class MacTabBoundary extends Component<
  {
    readonly title: string;
    readonly body: string;
    readonly retryLabel: string;
    readonly onRetry?: () => void;
    /** A control that outlives the failure notice, to take focus before Retry's button is removed. */
    readonly focusTarget?: () => HTMLElement | null;
    /** Reloads the document; replaceable so a test can observe it. */
    readonly reload?: () => void;
    readonly children: ReactNode;
  },
  { readonly failed: boolean; readonly chunkFailed: boolean }
> {
  override state = { failed: false, chunkFailed: false };

  static getDerivedStateFromError(error: unknown): { failed: boolean; chunkFailed: boolean } {
    return { failed: true, chunkFailed: isChunkLoadError(error) };
  }

  override componentWillUnmount(): void {
    if (this.state.failed) LazyMacTab = makeLazyMacTab();
  }

  override componentDidUpdate(
    _prevProps: unknown,
    prevState: { readonly failed: boolean; readonly chunkFailed: boolean },
  ): void {
    if (this.state.failed && !prevState.failed && document.activeElement === document.body) {
      this.props.focusTarget?.()?.focus();
    }
  }

  private readonly retry = () => {
    // A failed chunk fetch is cached by the browser for this document, so a fresh `lazy()` would reject again without a new
    // request. Only a reload makes the browser ask for the asset once it is back. The sign-in is a cookie and survives it.
    if (this.state.chunkFailed) {
      (this.props.reload ?? (() => window.location.reload()))();
      return;
    }
    // The focused Retry button is about to leave the page, so focus moves first (a keyboard user would otherwise land on body).
    this.props.focusTarget?.()?.focus();
    LazyMacTab = makeLazyMacTab();
    this.props.onRetry?.();
    this.setState({ failed: false, chunkFailed: false });
  };

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <Notice icon={<CloudOffIcon />} title={this.props.title} body={this.props.body}>
        <button type="button" className="btn" style={{ minHeight: 44 }} onClick={this.retry}>
          {this.props.retryLabel}
        </button>
      </Notice>
    );
  }
}

/// Who is signed in, read from the API once at opening: their shops, or the sign-in, or that signing in is off. A signed-out
/// answer is read twice before it is believed: two of the person's tabs opening at once refresh one sign-in, and the
/// second can be refused while the first sets the cookie that works.
async function openSession(cloud: CloudClient): Promise<Phase> {
  for (let attempt = 0; ; attempt += 1) {
    const read = await cloud.workspaces();
    if (!read.ok) return { name: "unreachable", offline: read.refusal.kind === "offline" };
    const session = read.value;
    if (session.signedIn) return { name: "in", shops: [...session.workspaces] };
    if (!session.emailSignIn) return { name: "off" };
    if (attempt > 0) return { name: "signIn" };
  }
}

/// "morning", "afternoon" or "evening" on the shop's clock.
function partOfDay(now: number): "morning" | "afternoon" | "evening" {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: SHOP_TIME_ZONE })
    .format(now));
  return hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
}

/// `settled` is set once a read has found the ask gone from the list, so the next read can retire a finished card.
type Answered = { ask: Ask; outcome: Outcome; tone: Tone; text: string; settled?: boolean };

/// What the held cards become after a read that is authoritative: a card whose ask is no longer listed and that only
/// reports something finished (sent, declined, already decided) is shown for one more read and then retired, so Needs
/// can say nothing waits. A warning or an error ("do not send it again") stays until the sign-in ends, and so does an
/// approval still "sending": the decision is recorded but delivery has not been settled, and the recent listing records
/// only the decision, so the card must not be retired on its say-so.
function reconcileAnswered(current: Map<string, Answered>, listed: Set<string>): Map<string, Answered> {
  const next = new Map<string, Answered>();
  for (const [id, one] of current) {
    const delivering = one.outcome.kind === "decided" && one.outcome.approved
      && one.outcome.action !== "confirmed" && one.outcome.action !== "failed" && one.outcome.action !== "unknown";
    if (listed.has(id) || delivering || one.tone === "warn" || one.tone === "err") next.set(id, one);
    else if (!one.settled) next.set(id, { ...one, settled: true });
  }
  return next;
}

export function OwnerApp({ cloud: transport }: {
  /** The live app's way to the API (`webTransport`, main.tsx). Without one, as in practice mode and the tests, the shared
   *  client's calls are answered by the `PilotApi` the page already has (src/app/cloud.ts). */
  cloud?: CloudTransport;
} = {}) {
  const { api, mode } = useApiSetup();
  // Sign-in, sign-out and the list of workspaces go through the shared cloud client (item 341c), as on the phone.
  const cloud = useMemo(() => cloudClient(transport ?? pilotTransport(api)), [transport, api]);
  const [lang, setLang] = useState<MobileLang>("en");
  const s = appStrings(lang);
  const languageControl = useMemo(() => ({ current: lang, choose: setLang }), [lang]);
  useEffect(() => {
    if (typeof document !== "undefined" && (lang === "th" || document.documentElement.lang === "th")) {
      document.documentElement.lang = lang;
    }
  }, [lang]);
  // The owner's app keeps its own words in English (docs/web-app.md), reading only the English sign-in table so `/app/`
  // never bundles the join page's five-language invite copy.
  const js = signInEn;
  const scheme = useColorScheme();
  const online = useOnline();
  const hash = useHash();
  const tab = tabOf(hash);
  // A chat link opened in the browser (item 331b): `/app/chat/<workspace>/<chat>` draws that one chat in place of the tabs.
  // The address is never changed by signing in, so a link opened while signed out comes back to the same chat after it.
  const pathname = usePathname();
  const chatPath = isAppChatPath(pathname);
  const chatRef = useMemo(() => appRefOf(pathname), [pathname]);
  const [phase, setPhase] = useState<Phase>({ name: "starting" });
  const [needs, setNeeds] = useState<NeedsRead | null>(null);
  const [readAt, setReadAt] = useState<number | null>(null);
  const [reading, setReading] = useState(false);
  const [offline, setOffline] = useState(false);
  // Answers given here: what each came to, by ask id, shown on its card while the card is still listed, and above the
  // list for a moment after the shop is read again.
  const [answered, setAnswered] = useState<Map<string, Answered>>(new Map());
  const [busy, setBusy] = useState<{ ask: string; effect: OptionEffect } | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  // The decision that holds the one-at-a-time lock: a token, so an answer from an ended session never releases a lock a newer
  // decision holds (CodeRabbit on #759).
  const inFlight = useRef<symbol | null>(null);
  const readSeq = useRef(0);
  // Counts the sign-ins this page has ended (sign-out, a deleted account, a linked chat's 401). An answer that was out when one
  // ended must not write its request into `answered` afterwards, or the next person to sign in on this tab would see it held.
  const sessionSeq = useRef(0);
  // Orders overlapping confirmSession account checks so an older /v1/web/shops reply can never restore stale roles/shops.
  const checkSeq = useRef(0);
  const activeCheck = useRef<{ seq: number; session: number; done: Promise<boolean> } | null>(null);
  // The Your Mac tab's backend, made once: practice mode's pretend Mac, or the relay on this origin.
  const [mac] = useState(() => macSetup(mode, s.mac.passkeyName));
  // The browser's push subscription for the workspace notifications row (item 349), made once.
  const [subscriber] = useState(browserSubscriber);
  // A pairing link the page was opened with, taken out of the address as soon as the page runs.
  const [opened, setOpened] = useState<OpenedLink | null>(null);
  // A Mac chat search result chosen in the shell's Search overlay, cleared whenever the Mac view stops rendering
  // (for example, changing tabs, leaving `#mac`, or navigating to `/app/chat/...` while keeping `#mac` in the hash).
  const [macTarget, setMacTarget] = useState<MacChatTarget | null>(null);
  const showingMac = tab === "mac" && phase.name !== "starting" && !chatPath;
  const wasMac = useRef(showingMac);
  useEffect(() => {
    if (wasMac.current && !showingMac) setMacTarget(null);
    wasMac.current = showingMac;
  }, [showingMac]);
  useEffect(() => {
    const take = () => {
      const found = takeOpenedLink();
      if (found) setOpened(found);
    };
    take();
    window.addEventListener("hashchange", take);
    return () => window.removeEventListener("hashchange", take);
  }, []);
  // Reads who is signed in and what that opens. One function for a client, so the effects that start it follow the client
  // alone.
  const start = useCallback(async (): Promise<void> => {
    const next = await openSession(cloud);
    setPhase(next);
    if (next.name !== "in") {
      setNeeds(null);
      setReadAt(null);
    }
  }, [cloud]);
  const flow = useCodeSignIn(js, {
    api,
    // The steps read a refusal as `ApiError`, so the client's typed refusal is said in those terms.
    exchange: async (address, code) => {
      const signedIn = await cloud.signIn(address, code);
      if (!signedIn.ok) throw apiErrorOf(signedIn.refusal);
    },
    onSignedIn: () => void start(),
    onOff: () => setPhase({ name: "off" }),
  });

  useEffect(() => {
    document.title = s.documentTitle;
  }, [s]);

  useEffect(() => {
    // Opening the app reads who is signed in once; everything after follows from what it said.
    void start();
  }, [start]);

  // If another tab deliberately signs out or deletes the account, wipe this tab's companion drafts even when
  // ManutThread is currently unmounted (for example on the sign-in screen or Your Mac tab).
  useEffect(
    () =>
      onSessionEnded((kind) => {
        if (kind === "signed_out") clearCompanionDrafts();
      }),
    [],
  );

  // Opened offline: try again by itself once the phone says it is back online. Only coming back online starts it; the
  // phase is read as it stands then, without the effect following it.
  const phaseNow = useRef(phase);
  phaseNow.current = phase;
  useEffect(() => {
    const p = phaseNow.current;
    if (online && p.name === "unreachable" && p.offline) void start();
  }, [online, start]);

  const shops = phase.name === "in" ? phase.shops : null;
  // A link page that sent the visitor here to sign in (`?next=`, router.tsx `returnPathOf`) is where they go once they are in.
  const signedIn = phase.name === "in";
  useEffect(() => {
    const back = signedIn ? returnPathOf(window.location.search) : null;
    if (back) window.location.replace(back);
  }, [signedIn]);
  // The owned workspace's update feed, for the morning brief on Home and in the Manut tab (item 350a, brief.ts).
  // The brief reads again with each refresh of the app's own below, so a summary published after the app opened arrives.
  const [briefTick, setBriefTick] = useState(0);
  const briefFeed = useBriefFeed(api, shops, online, briefTick);

  /// Clears all signed-in in-memory session state and any pending decision lock so the next sign-in starts clean.
  /// On deliberate sign-out or account deletion (`deliberate: true`), clears tab-scoped companion drafts synchronously
  /// before unmounting `ManutThread` and tells other tabs to clear theirs too; recoverable session expiry keeps drafts
  /// scoped to the same person so re-signing in restores them.
  function clearSessionState(reasonNote?: string, deliberate = false): void {
    if (deliberate) clearCompanionDrafts();
    // A read begun before this sign-out must not set the signed-in view again when it ends.
    readSeq.current += 1;
    sessionSeq.current += 1;
    activeCheck.current = null;
    setReading(false);
    // What the last person loaded must not wait in memory for the next one to sign in on this tab (as signOut() clears it).
    setNeeds(null);
    setReadAt(null);
    setAnswered(new Map());
    inFlight.current = null;
    setBusy(null);
    flow.reset(reasonNote);
    setPhase({ name: "signIn" });
    // A receipt open in another tab reads under this same session, so it hears that the session ended and stops showing it.
    announceSessionEnded(deliberate ? "signed_out" : "ended");
  }

  /// Ends the signed-in session in memory after a 401/ended answer (linked chat, needs read, or cloud search): clears loaded
  /// private requests and returns to the sign-in screen so nothing from the ended session remains searchable in memory.
  function sessionEnded(): void {
    clearSessionState(s.signedOutBody);
    // On a linked chat (`/app/chat/...`) keep the pathname so signing in again returns there; from More or an owner-only view,
    // move to Home (`#today`) so the sign-in screen shows immediately instead of the signed-out More hub.
    if (!chatPath && window.location.hash !== "#today") window.location.hash = "today";
  }

  /// A refusal of one workspace's session is not a sign-out: read the account before clearing the whole signed-in view, so
  /// the person's other workspaces stay. True means still signed in; anything unknown leaves the view as it is.
  async function confirmSession(why?: "signed_out" | "session_ended"): Promise<boolean> {
    if (why === "signed_out") {
      sessionEnded();
      return false;
    }
    const session = sessionSeq.current;
    const attempt = ++checkSeq.current;
    const run = (async (): Promise<boolean> => {
      const check = await cloud.workspaces();
      if (session !== sessionSeq.current) return false;
      if (attempt !== checkSeq.current) {
        // Another check (or a newer workspace-list read) superseded this one within the same sign-in: never apply its
        // stale workspaces, and follow the active check's outcome so valid recovery is not misreported as failed.
        while (session === sessionSeq.current) {
          const latest = activeCheck.current;
          if (latest && latest.session === session && latest.seq === checkSeq.current && latest.seq !== attempt) {
            const followed = await latest.done;
            if (session !== sessionSeq.current) return false;
            if (latest.seq === checkSeq.current) return followed;
            continue;
          }
          break;
        }
        return check.ok && check.value.signedIn;
      }
      if (!check.ok) return false;
      if (check.value.signedIn) {
        refreshShops([...check.value.workspaces]);
        return true;
      }
      sessionEnded();
      return false;
    })();
    activeCheck.current = { seq: attempt, session, done: run };
    return run;
  }

  async function read(): Promise<void> {
    if (!shops) return;
    const shopsRead = shops;
    const seq = ++readSeq.current;
    setReading(true);
    try {
      const next = await readNeeds(api, shopsRead);
      if (seq !== readSeq.current) return;
      if (!next.ok && next.why === "signed_out") {
        sessionEnded();
        return;
      }
      if (!next.ok) {
        setOffline(true);
        return;
      }
      setOffline(false);
      // If readNeeds reopened membership with added/changed workspaces, mark those unread before publishing so Home
      // does not claim "Nothing needs you" while their approvals are still pending.
      const published = next.shops ? reconcileNeeds(next, shopsRead, next.shops) : next;
      setNeeds(published);
      // A shop that failed to list leaves its asks out, so a card whose ask is "gone" may only be unread: retire cards
      // after complete reads alone.
      if (readInFull(published)) {
        const listed = new Set(published.asks.map((ask) => askId(ask.approval)));
        setAnswered((current) => reconcileAnswered(next.shops ? filterAnswered(current, next.shops) : current, listed));
      } else if (next.shops) {
        setAnswered((current) => filterAnswered(current, next.shops!));
      }
      setReadAt(Date.now());
      if (next.shops) {
        checkSeq.current += 1;
        activeCheck.current = null;
        setPhase({ name: "in", shops: next.shops });
      }
    } catch {
      if (seq === readSeq.current) setOffline(true);
    } finally {
      if (seq === readSeq.current) setReading(false);
    }
  }

  // Read on signing in, when the shops change, when the phone comes back online, when the app comes back into view, and
  // every minute while it is in view.
  // the newest `read`, which reads the shops this render has; the effect follows the shops and being online
  const readNow = useRef(read);
  readNow.current = read;
  useEffect(() => {
    if (!shops || !online) return;
    void readNow.current();
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden") {
        void readNow.current();
        setBriefTick((n) => n + 1);
      }
    }, REFRESH_MS);
    const visible = () => {
      if (document.visibilityState === "visible") {
        void readNow.current();
        setBriefTick((n) => n + 1);
      }
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [shops, online]);

  // What was answered here is kept across tab changes, because the Manut thread stays mounted and a delivery warning
  // ("do not send it again") must still be there on return. It is cleared when the sign-in ends (see sign out below).

  async function answer(ask: Ask, effect: OptionEffect): Promise<void> {
    if (inFlight.current || !online) return;
    const lock = Symbol("decision");
    inFlight.current = lock;
    const id = askId(ask.approval);
    const session = sessionSeq.current;
    setBusy({ ask: id, effect });
    let outcome: Outcome;
    try {
      outcome = await decideAsk(api, ask, effect, () => session === sessionSeq.current);
      // An answer that was out when a sign-in ended is dropped whole, so it neither puts its card back nor reads again.
      if (session !== sessionSeq.current) return;
      if (phaseNow.current.name !== "in" || !phaseNow.current.shops.some((w) => w.id === ask.shop.id && w.role === ask.shop.role)) return;
      const words = outcomeWords(s, outcome, ask, Date.now(), mode === "fake");
      setAnswered((current) => new Map(current).set(id, { ask, outcome, ...words }));
    } finally {
      if (inFlight.current === lock) {
        inFlight.current = null;
        setBusy(null);
      }
    }
    // The other requests can be answered again as soon as this one has its answer; reading the shops again does not
    // hold them.
    // A sign-in that ended while the answer was out has no shops to read, and a read begun now would load them for no one.
    if (session !== sessionSeq.current) return;
    if (isOver(outcome) || outcome.kind === "unclear" || outcome.kind === "session_ended") await read();
  }

  function reconcileNeeds(
    current: Extract<NeedsRead, { ok: true }>,
    prevShops: readonly WebShop[] | null,
    nextShops: readonly WebShop[],
  ): Extract<NeedsRead, { ok: true }> {
    const scopeNow = new Map(nextShops.map((w) => [w.id, w]));
    const prevById = new Map((prevShops ?? []).map((w) => [w.id, w]));
    const unread = nextShops.filter((w) => {
      const prev = prevById.get(w.id);
      return !prev || prev.role !== w.role || prev.ready !== w.ready || prev.you !== w.you;
    });
    const unreadIds = new Set(unread.map((w) => w.id));
    const keep = (id: string) => scopeNow.has(id);
    const keepAsk = (ask: Ask) => {
      const next = scopeNow.get(ask.shop.id);
      return next !== undefined && next.role === ask.shop.role;
    };
    return {
      ...current,
      asks: current.asks.filter(keepAsk),
      recent: current.recent.filter(keepAsk),
      settledIds: current.settledIds.filter((k) => keep(k.slice(0, k.indexOf("/")))),
      recentRead: current.recentRead.filter((id) => keep(id) && !unreadIds.has(id)),
      // Preserve cached problem markers for unchanged workspaces, and mark added or changed scopes unread until loaded.
      problems: [
        ...current.problems.filter((p) => keep(p.shop.id) && !unreadIds.has(p.shop.id)),
        ...unread.map((shop) => ({ shop, why: "unavailable" as const })),
      ],
      shops: current.shops ? current.shops.filter((w) => keep(w.id)) : null,
    };
  }

  function filterAnswered(current: Map<string, Answered>, nextShops: readonly WebShop[]): Map<string, Answered> {
    const scopeNow = new Map(nextShops.map((w) => [w.id, w]));
    let changed = false;
    const kept = new Map<string, Answered>();
    for (const [id, one] of current) {
      const next = scopeNow.get(one.ask.shop.id);
      if (next && next.role === one.ask.shop.role) kept.set(id, one);
      else changed = true;
    }
    return changed ? kept : current;
  }

  /// Applies refreshed workspace roles and membership returned by `webShops()` without reopening an ended session.
  /// Filters `needs` and `answered` down to workspaces that remain present with the same role, and invalidates any
  /// in-flight read when membership or roles change so stale removed-workspace approvals never reappear offline.
  function refreshShops(nextShops: WebShop[]): void {
    const scopeNow = new Map(nextShops.map((w) => [w.id, w]));
    const prevShops = phaseNow.current.name === "in" ? phaseNow.current.shops : null;
    const scopeChanged =
      prevShops !== null &&
      (prevShops.length !== nextShops.length ||
        prevShops.some((w) => {
          const next = scopeNow.get(w.id);
          return !next || next.role !== w.role || next.ready !== w.ready || next.you !== w.you;
        }));
    if (scopeChanged) {
      readSeq.current += 1;
      setReading(false);
    }
    setNeeds((current) => (current && current.ok ? reconcileNeeds(current, prevShops, nextShops) : current));
    setAnswered((current) => filterAnswered(current, nextShops));
    setPhase((current) => (current.name === "in" ? { name: "in", shops: nextShops } : current));
  }

  /// The account was deleted from Data controls (item 344b): the API cleared every cookie with its yes, so the app is signed out
  /// as it is after Sign out, with nothing more sent, and the address leaves the deleted account's page.
  function accountDeleted(): void {
    clearSessionState(undefined, true);
    window.location.hash = "today";
  }

  async function signOut(): Promise<void> {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError(null);
    try {
      const ended = await cloud.signOut();
      if (!ended.ok) {
        setSignOutError(ended.refusal.kind === "offline" ? s.signOutOffline : s.signOutFailed);
        return;
      }
      clearSessionState(undefined, true);
      // Signing out is a person leaving, perhaps on a shared phone, so the address they typed goes too. (`reset` alone keeps
      // it, as a sign-in that merely ended should.)
      flow.typeEmail("");
    } finally {
      setSigningOut(false);
    }
  }

  const [macRetry, setMacRetry] = useState(0);
  let body: ReactNode;
  if (tab === "mac" && phase.name !== "starting" && !chatPath) {
    body = (
      <MacTabBoundary
        title={s.startFailedTitle}
        body={s.startFailedBody}
        retryLabel={s.tryAgain}
        onRetry={() => setMacRetry((n) => n + 1)}
        focusTarget={() => document.querySelector<HTMLElement>('a[href="#mac"]')}
      >
        <Suspense fallback={<Loading label={s.opening} />}>
          <LazyMacTab key={macRetry} s={s} backend={mac.backend} practice={mac.practice} opened={opened} target={macTarget} />
        </Suspense>
      </MacTabBoundary>
    );
  } else switch (phase.name) {
    case "starting":
      body = <Loading label={s.opening} />;
      break;
    case "off":
      body = <Notice icon={<CloudOffIcon />} title={s.offTitle} body={s.offBody} />;
      break;
    case "unreachable":
      body = (
        <Notice icon={<CloudOffIcon />} title={phase.offline ? s.offlineTitle : s.startFailedTitle}
          body={phase.offline ? s.offlineBody : s.startFailedBody}>
          <button type="button" className="btn" style={{ minHeight: 44 }} onClick={() => void start()}>
            {s.tryAgain}
          </button>
        </Notice>
      );
      break;
    case "signIn":
      body = flow.step.name === "email" ? (
        <EmailStep s={js} flow={flow} title={s.signInTitle} body={s.signInBody} titleId="app-sign-in-title" idPrefix="app" />
      ) : (
        <CodeStep s={js} flow={flow} practice={mode === "fake"} titleId="app-code-title" idPrefix="app" />
      );
      break;
    case "in":
      body = chatPath ? (
        <OneChat key={pathname} api={api} chat={chatRef} s={s} onSignedOut={sessionEnded} />
      ) : (
        <SignedIn
          s={s}
          tab={tab}
          shops={phase.shops}
          needs={needs}
          readAt={readAt}
          live={online && !offline}
          reading={reading}
          answered={answered}
          busy={busy}
          onAnswer={(ask, effect) => void answer(ask, effect)}
          signingOut={signingOut}
          signOutError={signOutError}
          onSignOut={() => void signOut()}
          api={api}
          subscriber={subscriber}
        />
      );
      break;
  }

  const waiting = phase.name === "in" && needs?.ok ? needs.asks.length : 0;
  const offlineNote = phase.name === "in" && tab !== "mac" && (!online || offline) && (
    <div className="banner warn" role="status">
      <CloudOffIcon />
      <span className="grow">
        {readAt === null ? s.offlineBody : `${s.offlineTitle}. ${s.offlineHeld(whenText(s, new Date(readAt).toISOString()))}`}
      </span>
    </div>
  );

  if (OwnerShell) {
    // The mobile shell (item 336), behind its switch: the same views, in its places. Its Workspaces view is the Shops view
    // with the words that name a workspace.
    const view = shellViewFor(hash, chatPath, phase.name === "in");
    const shellBody =
      phase.name === "in" && chatPath ? (
        body
      ) : phase.name === "in" && view === "shops" ? (
        <SignedIn
          s={{ ...s, shopsTitle: s.shell.workspacesTitle, youOwn: s.shell.youOwnWorkspace, shopNotReady: s.shell.workspaceNotReady }}
          tab="shops"
          shops={phase.shops}
          needs={needs}
          readAt={readAt}
          live={online && !offline}
          reading={reading}
          answered={answered}
          busy={busy}
          onAnswer={(ask, effect) => void answer(ask, effect)}
          signingOut={signingOut}
          signOutError={signOutError}
          onSignOut={() => void signOut()}
          api={api}
          subscriber={subscriber}
        />
      ) : (
        body
      );
    return (
      <div className="r" data-t={scheme} style={{ minHeight: "100dvh", background: "var(--main)" }}>
        <Suspense fallback={<Loading label={s.opening} />}>
          <OwnerShell
            s={s}
            view={view}
            signedIn={phase.name === "in"}
            waiting={waiting}
            practice={mode === "fake" ? (phase.name === "in" ? `${s.practiceMode} ${s.practiceReload}` : s.practiceMode) : null}
            notes={offlineNote ? <div className="pf-notes">{offlineNote}</div> : null}
            body={phase.name === "starting" ? <Loading label={s.opening} /> : shellBody}
            home={
              phase.name === "in"
                ? {
                    name: phase.shops.find((shop) => shop.role === "owner")?.ownerName ?? null,
                    waiting,
                    oldest: needs?.ok && needs.asks[0] ? askParts(s, needs.asks[0]).consequence : null,
                    read: readInFull(needs),
                  }
                : null
            }
            mac={mac}
            asks={searchableAsks(phase.name === "in", needs)}
            onOpenMac={setMacTarget}
            {...(phase.name === "in"
              ? { workspaces: { shops: phase.shops, api }, onAccountDeleted: accountDeleted, onSignedOut: sessionEnded, onShopsRefreshed: refreshShops }
              : {})}
            {...(phase.name === "in" ? { account: shellAccount(phase.shops, online && !offline, signingOut, signOutError, () => void signOut()) } : {})}
            // The Manut tab's conversation, and in it the requests Needs you reads, answered through the same `answer`
            // (item 342): one road for every answer on this page.
            thread={phase.name === "in" ? {
              api,
              shops: phase.shops,
              needs,
              answered,
              busy,
              live: online && !offline,
              onAnswer: (ask, effect) => void answer(ask, effect),
              onPassedOn: () => void read(),
              onSessionEnded: confirmSession,
            } : null}
            linkedChat={chatPath}
            mode={mode}
            feed={briefFeed}
            language={languageControl}
          />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="r" data-t={scheme} style={{ minHeight: "100dvh", background: "var(--main)" }}>
      <div
        className="col"
        style={{
          maxWidth: tab === "mac" ? 1180 : 560,
          padding: "max(16px, env(safe-area-inset-top)) 16px calc(96px + env(safe-area-inset-bottom))",
          gap: 14,
          // As the owner's other pages (OWNER_MAIN): a word with nowhere to break breaks at its card's edge.
          overflowWrap: "anywhere",
        }}
      >
        <header style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <BrandMark />
          <span style={{ fontSize: 17, fontWeight: 600, letterSpacing: "-.02em" }}>{s.brand}</span>
          {waiting > 0 && (
            <span className="tag warn" style={{ marginLeft: "auto" }}>
              {s.needYou(waiting)}
            </span>
          )}
        </header>
        {mode === "fake" && (
          <div className="banner info" role="note">
            <span className="grow">{phase.name === "in" ? `${s.practiceMode} ${s.practiceReload}` : s.practiceMode}</span>
          </div>
        )}
        {phase.name === "in" && tab !== "mac" && (!online || offline) && (
          <div className="banner warn" role="status">
            <CloudOffIcon />
            <span className="grow">
              {readAt === null ? s.offlineBody : `${s.offlineTitle}. ${s.offlineHeld(whenText(s, new Date(readAt).toISOString()))}`}
            </span>
          </div>
        )}
        <main aria-live="polite" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {body}
        </main>
      </div>
      {phase.name !== "starting" && !chatPath && <Tabs s={s} tab={tab} tabs={phase.name === "in" ? TABS : SIGNED_OUT_TABS} />}
    </div>
  );
}

function Tabs({ s, tab, tabs }: { s: AppStrings; tab: Tab; tabs: readonly Tab[] }) {
  return (
    <nav
      aria-label={s.sections}
      style={{
        position: "fixed",
        left: 0,
        right: 0,
        bottom: 0,
        padding: "8px 16px calc(8px + env(safe-area-inset-bottom))",
        background: "var(--main)",
        borderTop: "1px solid var(--line)",
      }}
    >
      <div style={{ maxWidth: 528, margin: "0 auto", display: "flex", gap: 4, padding: 4, borderRadius: "var(--rad-pill)",
        background: "var(--band)" }}>
        {tabs.map((name) => (
          <a
            key={name}
            href={`#${name}`}
            aria-current={tab === name ? "page" : undefined}
            style={{
              flex: "1 1 0",
              minHeight: 44,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: "var(--rad-pill)",
              fontSize: 13,
              fontWeight: 500,
              textAlign: "center",
              ...(tab === name ? { background: "var(--bg)", boxShadow: "var(--sh)" } : { color: "var(--mut)" }),
            }}
          >
            {s.tabs[name]}
          </a>
        ))}
      </div>
    </nav>
  );
}

type SignedInProps = {
  s: AppStrings;
  tab: Tab;
  shops: WebShop[];
  needs: NeedsRead | null;
  readAt: number | null;
  live: boolean;
  reading: boolean;
  answered: Map<string, Answered>;
  busy: { ask: string; effect: OptionEffect } | null;
  onAnswer: (ask: Ask, effect: OptionEffect) => void;
  signingOut: boolean;
  signOutError: string | null;
  onSignOut: () => void;
  /// For the workspace notifications row on each workspace (item 349).
  api: PilotApi;
  subscriber: Subscriber;
};

/// The four tabs of a signed-in person, as the phone board has them: Today, Needs you, Chat, and their Shops.
function SignedIn(props: SignedInProps) {
  const { s, tab } = props;
  if (tab === "chat") {
    return <Notice icon={<ChatIcon />} title={props.s.chatTitle} body={props.s.chatBody} />;
  }
  if (tab === "shops") return <Shops {...props} />;
  const read = props.needs?.ok ? props.needs : null;
  const owned = props.shops.find((shop) => shop.role === "owner");
  if (tab === "today") {
    const waiting = read?.asks.length ?? 0;
    return (
      <>
        <h1 style={{ margin: 0, fontSize: 28, lineHeight: 1.1, fontWeight: 600, letterSpacing: "-.04em" }}>
          {s.greeting(partOfDay(Date.now()), owned?.ownerName ?? null)}
        </h1>
        <section className="box" style={CARD} aria-labelledby="brief-title">
          <h2 className="mut" id="brief-title" style={{ margin: 0, fontSize: 13, fontWeight: 500 }}>
            {s.briefTitle}
          </h2>
          <p style={{ margin: 0, fontSize: 17, lineHeight: 1.4 }}>{read ? s.waitingCount(waiting) : s.loadingNeeds}</p>
          <p className="hint" style={{ margin: 0 }}>
            {s.briefWaits}
          </p>
          {waiting > 0 && (
            <div>
              <a className="btn" href="#needs" style={{ minHeight: 44 }}>
                {s.openNeeds}
              </a>
            </div>
          )}
        </section>
        <Needs {...props} limit={2} />
      </>
    );
  }
  return (
    <>
      <h1 style={{ margin: 0, fontSize: 24, fontWeight: 600, letterSpacing: "-.03em" }}>{s.needsTitle}</h1>
      <Needs {...props} />
      <Recent {...props} />
    </>
  );
}

/// What waits, oldest first: the asks of the last read, each answerable while the phone is online, and above them the asks
/// answered here since, with what each came to.
function Needs({ s, needs, readAt, live, answered, busy, onAnswer, limit }: SignedInProps & { limit?: number }) {
  if (needs === null) return readAt === null && live ? <Loading label={s.loadingNeeds} /> : null;
  if (!needs.ok) return null;
  const held = [...answered.values()].filter((one) => !needs.asks.some((ask) => askId(ask.approval) === askId(one.ask.approval)));
  const asks = limit === undefined ? needs.asks : needs.asks.slice(0, limit);
  return (
    <>
      {limit === undefined && <NeedsNotices s={s} needs={needs} />}
      {limit === undefined && held.map((one) => (
        <AskCard key={`held-${askId(one.ask.approval)}`} s={s} ask={one.ask} outcome={one} busy={null} live={false}
          onAnswer={() => undefined} />
      ))}
      {asks.map((ask) => {
        const id = askId(ask.approval);
        return (
          <AskCard
            key={`${ask.shop.id}/${id}`}
            s={s}
            ask={ask}
            outcome={answered.get(id) ?? null}
            busy={busy?.ask === id ? busy.effect : null}
            live={live}
            waiting={busy !== null && busy.ask !== id}
            onAnswer={(effect) => onAnswer(ask, effect)}
          />
        );
      })}
      {needs.asks.length === 0 && held.length === 0 && limit === undefined && (
        <Notice icon={<CheckIconBig />} title={s.nothingWaitsTitle} body={s.nothingWaitsBody} />
      )}
    </>
  );
}

function CheckIconBig() {
  return (
    <svg className="ic" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

/// The newest requests answered lately, or that nobody answered in time: who decided and when, as approval-core recorded it.
function Recent({ s, needs }: SignedInProps) {
  if (!needs?.ok) return null;
  return (
    <section aria-labelledby="recent-title" style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
      <h2 id="recent-title" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
        {s.recentTitle}
      </h2>
      {needs.recent.length === 0 ? (
        <p className="hint" style={{ margin: 0 }}>
          {s.recentNone}
        </p>
      ) : (
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }}>
          {needs.recent.map((ask) => (
            <RecentRow key={`${ask.shop.id}/${askId(ask.approval)}`} s={s} ask={ask} />
          ))}
        </ul>
      )}
    </section>
  );
}

function RecentRow({ s, ask }: { s: AppStrings; ask: Ask }) {
  const request = ask.approval.record.request;
  const detail = request.detail as { text?: unknown } | undefined;
  const words = typeof detail?.text === "string" ? detail.text : "";
  return (
    <li className="box" style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: 4 }}>
      <span className="mut" style={{ fontSize: 12.5 }}>
        {ask.shop.name}
      </span>
      {words && <span style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>{words}</span>}
      <span className="hint" style={{ margin: 0 }}>
        {answeredWords(s, ask)}
      </span>
    </li>
  );
}

/// The shops the person is in, what they are there, and signing out.
function Shops({ s, shops, signingOut, signOutError, onSignOut, live, api, subscriber }: SignedInProps) {
  return (
    <>
      <h1 style={{ margin: 0, fontSize: 24, fontWeight: 600, letterSpacing: "-.03em" }}>{s.shopsTitle}</h1>
      <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
        {shops.map((shop) => (
          <li key={shop.id} className="box" style={CARD}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{shop.name}</span>
              <span className="tag" style={{ marginLeft: "auto" }}>
                {shop.role === "owner" ? s.youOwn : s.youHelp(shop.ownerName)}
              </span>
            </div>
            {shop.role === "helper" && (
              <p className="hint" style={{ margin: 0 }}>
                {s.helperRule(shop.ownerName)}
              </p>
            )}
            {!shop.ready && (
              <p className="hint" style={{ margin: 0 }}>
                {s.shopNotReady}
              </p>
            )}
            {shop.ready && <WorkspaceNotify s={s} api={api} shop={shop.id} subscriber={subscriber} />}
          </li>
        ))}
      </ul>
      {signOutError && (
        <div className="banner warn" role="alert">
          <span className="grow">{signOutError}</span>
        </div>
      )}
      <div>
        <button
          type="button"
          className="btn"
          style={{ minHeight: 44 }}
          disabled={signingOut || !live}
          aria-busy={signingOut || undefined}
          onClick={onSignOut}
        >
          {signingOut ? (
            <>
              <Pulse />
              {s.signingOut}
            </>
          ) : (
            s.signOut
          )}
        </button>
      </div>
      {!live && (
        <p className="hint" style={{ margin: 0 }}>
          {s.signOutOffline}
        </p>
      )}
    </>
  );
}

/// What Settings shows of the person in the mobile shell: their name and workspace (the first workspace they own, else the
/// first they are in), and signing out, which is left out while offline as the Workspaces view disables its button then.
function shellAccount(shops: WebShop[], live: boolean, busy: boolean, error: string | null, run: () => void) {
  const shop = shops.find((one) => one.role === "owner") ?? shops[0];
  return {
    // `you` is the person's id in the workspace, not a name to show; the owner's name is the one the API sends.
    ...(shop?.role === "owner" ? { name: shop.ownerName } : {}),
    ...(shop ? { workspace: shop.name } : {}),
    ...(live ? { signOut: { run, busy, error } } : {}),
  };
}
