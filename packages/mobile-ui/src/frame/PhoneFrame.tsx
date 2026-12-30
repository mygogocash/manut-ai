// The phone app's one screen once it has something to show (item 330, inside item 336's shell; docs/design/redesign/flows/
// machines.md, "Chat on the phone" and "Approve on the phone"): the chat the app opens on, Home with what waits, More with
// the Macs, the drawer for everything else, and an approval as a bottom sheet over everything.
//
// It owns the one list of Macs (`useMachines`), and hands each page the `MacRemote` it draws from, so the app holds one
// session to each Mac whichever page is open. Nothing here answers anything: the sheet and the cards answer through the
// remote, which the Mac settles through approval-core (AskSheet.tsx, model.ts). What the frame decides is only where the
// person is: which page (a stack, so a chat opened from a card has Back), whether the drawer is out, and which sheet, if
// any, is up. A tab, Back or the drawer closes a sheet the way Answer later does: nothing is sent.
//
// Before a Mac is paired there is no chat to open: the bare frame holds the Your Mac page's pairing screen, as before.
// The Your Mac page itself (pairing, the Macs and their controls) is the host's (host.tsx `YourMac`).
import { CHARACTER_PRESETS, draftFromPreset, type CharacterProfile } from "@manut/character-agents";
import { lookOf } from "@manut/faces";
import type { MacBackend, MacRemote } from "@manut/machine-client";
import { BrandMark, Button, Skeleton, ToastShelf, useToasts } from "@manut/ui-kit";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CHARACTER_WORDS_EN, CHARACTER_WORDS_TH, CharacterPicker, CharacterSheet } from "../characters";
import { ChatTitle } from "../chat/ChatTitle";
import { CloudAccount, CloudSessionProvider, useCloudSession } from "../cloud/CloudAccount";
import { cloudClient, type CloudWorkspace } from "../cloud/client";
import { CloudChatPage, FeedCard } from "../cloud/CloudPages";
import {
  companionShopOf,
  disambiguateMobileSpecialist,
  SpecialistFollowProvider,
  type MobileSpecialistFollow,
  type MobileSpecialistSummary,
  type SessionEndWhy,
} from "../cloud/ManutThread";
import { appStringsFrom, PhoneManutThread } from "../cloud/PhoneManutThread";
import { readInFull } from "../cloud/needs";
import { endsSession } from "../cloud/reads";
import { useCloudNeeds } from "../cloud/useCloudNeeds";
import { useWorkspaceReads } from "../cloud/useWorkspaceReads";
import { briefCardOf, briefsOf, dismissBrief, dismissedBriefs } from "../cloud/brief";
import { detailOf } from "../cloud/asks";
import { cloudChatRemoval, type RemovalChat } from "../cloud/removeChat";
import { clearScopedOffline, eraseWhenSettled, keptCopyOf, offlineErasing, otherWriteOn, sameCopy, type OfflinePendingRemoval } from "../offline/model";
import { MAX_PENDING_REMOVALS, hasNativePendingRemovals, readFallbackPendingRemovals, writeFallbackPendingRemovals, type PendingRemovalStage } from "./pendingRemovals";
import { offlineEn } from "../strings/offline";
import { cloudReadsEn } from "../strings/cloudReads";
import { removeChatEn } from "../strings/removeChat";
import { OfflineStorage } from "../offline/OfflineStorage";
import { CustomizePage, DataPage, ScheduledPage, SitesPage } from "../controls";
import { isCompanion } from "../chat/model";
import { MobileHostProvider, useMobileHost } from "../host";
import { useMachines } from "../mac/useMachines";
import { MoreAction, MoreHub, MorePill, usePrefs, type MoreCloudChats, type MoreTile } from "../more";
import { SearchOverlay } from "../settings/SearchOverlay";
import { SettingsSheet } from "../settings/SettingsSheet";
import { useSettingsPrefs } from "../settings/useLook";
import { MobileShell, PracticePill, type PracticeNote } from "../shell/MobileShell";
import {
  clearMobileHomeContexts,
  clearMobileWorkspaceDrafts,
  keepMobileHomeContext,
  mobileSafeExcerpt,
  mobileShopDisambiguator,
  resolveMobileHomeContext,
  type MobileHomeContext,
} from "../screens/home/chatHomeModel";
import { pinTab, popOff, pushOnto, rootOf, topOf, type PinnedTab, type Stack, type TabId } from "../shell/model";
import { fill, moreWordsOf, shellWordsOf, type MobileStrings, type MobileWords } from "../strings/frame";
import { AskSheet } from "./AskSheet";
import { useAskHaptics } from "./askHaptics";
import { ChatPage } from "./ChatPage";
import { ChatsPartialStatus, Drawer, placeOf, type Page } from "./Drawer";
import { RemoveChatSheet } from "./RemoveChatSheet";
import { ShareChatSheet } from "./ShareChatSheet";
import { cloudChatShare } from "../cloud/shareChat";
import { shareChatEn } from "../strings/shareChat";
import { useBackOnline, useKeyboardInset, useNow, useOnline, useSheetDrag, useSheetLeaving, useWide } from "./hooks";
import { voiceWords } from "../voiceui/words";
import { CallIcon, CustomizeIcon, LockIcon, MacIcon, NeedsIcon, NewChatIcon, ScheduledIcon, ShareIcon, VoiceIcon } from "./icons";
import {
  EDGE_PX,
  chatLive,
  chatsOf,
  classifyMobileRoute,
  firstChat,
  forgetSheets,
  listsPartial,
  partialHosts,
  listsSettled,
  rememberSheet,
  samePlace,
  sheetAsk,
  sheetDone,
  sheetKey,
  type ChatPlace,
  type PhoneChat,
} from "./model";
import { ManutPage, MorePage, NeedsPage, NewPage } from "./Pages";
import { searchSourcesOf } from "./searchSources";
import { HomeComposer, composerState } from "../screens/home";
import { PhoneHome } from "../screens/home/PhoneHome";
import { pickActiveWorkspace, rememberWorkspace, usePhoneControls } from "./usePhoneControls";
import "./frame.css";

/** How long the app waits for every Mac's chats before it opens on what it has: a Mac that is slow to answer does not keep a
 *  person from the chat another has already sent. */
export const SETTLE_MS = 4000;

/** The pinned tabs this frame can open (MobileHost `pinnedTabs`, or the preferences store's `pinnedTabs`): Needs you,
 *  Your Mac, and for a signed-in owner with live controls, Scheduled and Customize (items 339, 344a, 344d). */
const PINNABLE: Readonly<Record<string, Page>> = {
  needs: { kind: "needs" },
  machines: { kind: "mac" },
  scheduled: { kind: "scheduled" },
  customize: { kind: "customize" },
};
const OWNER_PINS: ReadonlySet<string> = new Set(["scheduled", "customize"]);

export interface FrameProps {
  s: MobileStrings;
  words: MobileWords;
  /** The live backend, or Practice mode's pretend Mac. */
  backend: MacBackend;
  /** Whether this is Practice mode, for the pill that says so. The host's Your Mac page knows the pretend Mac itself. */
  practice: boolean;
  /** What the Practice pill says to a screen reader, and its way out (item 336). The frame's own note when not given. */
  practiceNote?: PracticeNote;
  /** The clock, in milliseconds. `Date.now` in the app; a test hands its own. */
  clock?: () => number;
  /** A note under the chrome for as long as it is shown. */
  bar?: ReactNode;
  /** Under the pairing screen while no Mac is paired (the way into Practice mode). */
  unpaired?: ReactNode;
  /** Incoming unsupported route or deferred deep link (#1006, #1007, #1012) rendered explicitly without activating it. */
  unsupportedRoute?: string | null;
  /** Called when the person leaves the explicit unsupported-route notice for Home or Needs you. */
  onDismissUnsupportedRoute?: () => void;
  /** Optional specialist summaries surfaced when following a signed reply in the Manut thread (UX C03, #1157). */
  specialists?: readonly MobileSpecialistSummary[];
}

/** The frame before there is a chat to open: the brand's mark and name where the title is, and the page's own content. */
export function BareFrame({ children, bar, practice }: { children: ReactNode; bar?: ReactNode; practice?: { words: { practice: string; exitPractice: string }; note: PracticeNote } | null }) {
  return (
    <main className="pf pf-bare" data-testid="phone-frame">
      <header className="pf-bar">
        <BrandMark />
        {/* Not a heading: the page under it (the pairing screen, "Your Mac") has its own, and a page has one. */}
        <span className="pf-title">Manut AI</span>
        {practice && <PracticePill words={practice.words} practice={practice.note} />}
      </header>
      {bar}
      <div className="pf-scroll">
        <div className="pf-page">{children}</div>
      </div>
    </main>
  );
}

/** The tab a page belongs to, read from the root of its stack: Home holds Needs you, Manut holds the chats, More holds the
 *  Macs and New chat. Needs you is its own tab when the person pinned it. */
function tabOf(root: Page, pinned: ReadonlySet<string>): TabId {
  switch (root.kind) {
    case "home":
      return "home";
    case "needs":
      return pinned.has("needs") ? pinTab("needs") : "home";
    case "mac":
      return pinned.has("machines") ? pinTab("machines") : "more";
    case "scheduled":
      return pinned.has("scheduled") ? pinTab("scheduled") : "more";
    case "customize":
      return pinned.has("customize") ? pinTab("customize") : "more";
    case "more":
    case "new":
    case "sites":
    case "data":
      return "more";
    default:
      return "manut";
  }
}

/** The Manut tab's page: on a signed-in phone, the workspace's lifelong conversation (item 341e, the `manut` page);
 *  otherwise Manut's own chat (`buddy`) where a Mac lists one, else the chat the app opens on (model.ts `firstChat`), else
 *  Manut's greeting. */
function manutPage(chats: readonly PhoneChat[], cloud: boolean): Page {
  if (cloud) return { kind: "manut" };
  const chat = chats.find((c) => c.row.chat === "buddy") ?? firstChat(chats);
  return chat ? { kind: "chat", place: placeOf(chat) } : { kind: "manut" };
}

/** Whether voice may take part in a chat: it is a chat this phone may send to (the grant floor, item 342b), as the composer's
 *  own test says. Voice never decides an ask; this only says whether a microphone and a Call button are shown. */
const mayTalk = (remote: MacRemote | undefined, chat: string): boolean => remote !== undefined && chat.startsWith("agent:") && remote.may("send");

/** The client the reads hook holds while the frame has no session: it is never asked, since there is no workspace. */
const NO_CLIENT = cloudClient({ send: async () => ({ error: "offline" }), forget: async () => false });

/** The workspaces of the session the frame last knew signed in. They are kept while the account checks the session again
 *  (a read found it over) or cannot reach the API, so the screens do not empty and read again by themselves while it
 *  checks; they go when the account says the person is signed out. */
function useKnownWorkspaces(): readonly CloudWorkspace[] | null {
  const session = useCloudSession();
  const phase = session?.account.phase ?? null;
  const [known, setKnown] = useState<readonly CloudWorkspace[] | null>(null);
  useEffect(() => {
    if (phase === null || phase.name === "out" || phase.name === "off" || phase.name === "email" || phase.name === "code") setKnown(null);
    else if (phase.name === "in") setKnown(phase.workspaces);
  }, [phase]);
  if (phase?.name === "in") return phase.workspaces;
  // A signed-out phase shows no workspace on its first render: the effect above clears `known` only after that render commits,
  // and the thread must not render the last person's private content for even that one render.
  if (phase === null || phase.name === "out" || phase.name === "off" || phase.name === "email" || phase.name === "code") return null;
  return known;
}

/** The frame, with the one cloud session its screens share where the host has a cloud (item 341e). */
/** How many whole reads may still list a chat whose removal went unconfirmed before the frame decides the server kept it. */
const MAX_STILL_LISTED_READS = 3;

function practiceSeedCharacters(): CharacterProfile[] {
  return CHARACTER_PRESETS.filter((p) => p.name.trim().length > 0).map((p) => {
    const draft = draftFromPreset(p.id);
    return {
      id: `ch-preset-${p.id}`,
      name: draft.name,
      role: draft.role,
      look: draft.look,
      soul: draft.soul,
      skills: [...draft.skills],
      connectors: [],
      powers: {
        externalWrites: draft.powers?.externalWrites ?? "ask",
        shellCommands: draft.powers?.shellCommands ?? "never",
        spendMoney: draft.powers?.spendMoney ?? "never",
      },
      presetId: p.id,
      updatedAt: 0,
    };
  });
}

export function PhoneFrame(props: FrameProps) {
  return (
    <CloudSessionProvider {...(props.clock ? { clock: props.clock } : {})}>
      <FrameBody {...props} />
    </CloudSessionProvider>
  );
}

function FrameBody({ s, words, backend, practice, practiceNote, clock = Date.now, bar, unpaired, unsupportedRoute = null, onDismissUnsupportedRoute, specialists = [] }: FrameProps) {
  const m = s.mac;
  const f = words.frame;
  const shellWords = shellWordsOf(f);
  const machines = useMachines(backend);
  const host = useMobileHost();
  const { YourMac, haptics, pinnedTabs: hostPins, start, onSearch, settings, voice } = host;
  const sw = words.settings;
  const lookPrefs = useSettingsPrefs();
  const { prefs, update: updatePrefs } = usePrefs();
  const wide = useWide();
  // A removal's answer can arrive after a resize, so its focus target reads the layout now, not the one it started under.
  const wideNow = useRef(wide);
  wideNow.current = wide;
  const keyboard = useKeyboardInset();
  const now = useNow(clock);
  const drawerId = useId();
  const toasts = useToasts();
  // The workspaces a signed-in phone reads (item 341e, item 342c): cloud task chats and the update feed through
  // `useWorkspaceReads`, approvals across every workspace through `useCloudNeeds`, and the lifelong Manut conversation
  // through the shared `ManutThread`. None in practice, with no API, or signed out.
  const session = useCloudSession();
  const { offline: copy } = useMobileHost();
  const knownWorkspaces = useKnownWorkspaces();
  const workspaces = useMemo(() => knownWorkspaces ?? [], [knownWorkspaces]);
  const phaseName = session?.account.phase.name ?? null;
  // On the render where the phase turns signed out the cached list is still known (it is dropped by an effect after it), so
  // what the workspace's reads hold is not drawn then: its chat titles must not show for even one render after the session
  // ends. `checking` and `unreachable` keep it, as the session has not been confirmed over.
  const sessionOver = phaseName === "out" || phaseName === "off" || phaseName === "email" || phaseName === "code";
  const workspace = useMemo(
    () => (session && knownWorkspaces ? pickActiveWorkspace(knownWorkspaces, host.controls ? prefs.activeWorkspace : null) : null),
    [session, knownWorkspaces, host.controls, prefs.activeWorkspace],
  );
  const frame = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  // Tracks the last focused element inside the frame so if a state change (such as offline or approval-read failure)
  // removes a focused Call button or approval action, focus moves cleanly to a stable enabled target instead of body.
  const lastFocused = useRef<HTMLElement | null>(null);
  const handOffBeforeOffline = useCallback(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return;
    if (active.getAttribute("data-testid") === "chat-call" || active.getAttribute("data-testid") === "home-voice") {
      title.current?.focus();
      return;
    }
    const askCard = active.closest<HTMLElement>("[data-ask]");
    if (askCard && active !== askCard) askCard.focus();
  }, []);
  const online = useOnline(handOffBeforeOffline);
  const latestLiveHome = useRef<MobileHomeContext | null>(null);
  // Clear retained mobile Home contexts and preserved drafts when the cloud session ends so private data is never left behind,
  // and persist the latest live returning Home context outside the render phase.
  useEffect(() => {
    if (sessionOver) {
      latestLiveHome.current = null;
      clearMobileHomeContexts();
      clearMobileWorkspaceDrafts();
      return;
    }
    if (latestLiveHome.current && online && latestLiveHome.current.kind === "returning") {
      keepMobileHomeContext(latestLiveHome.current);
    }
  });
  const appS = useMemo(() => appStringsFrom(s, f), [s, f]);
  const check = session?.account.check;
  const clearSession = session?.account.accountDeleted;
  const keepWords = useMemo(() => ({ you: m.you, manut: f["phone.manut"], gaveTo: appS.companion.gaveTo }), [m.you, f, appS.companion.gaveTo]);
  const cloudWords = useMemo(() => ({ ...cloudReadsEn, gaveTo: appS.companion.gaveTo }), [appS.companion.gaveTo]);
  // One account check per wave of 401/403 refusals across feed, threads, approvals and companion so simultaneous failures
  // never clear the offline copy or query `/v1/web/shops` twice. Cleared in `finally` so a later refusal checks again.
  const endedOnce = useRef<Promise<boolean> | null>(null);
  // Answers whether the check found the person still signed in, so a page whose read was refused may read again after a
  // confirmed recovery and never after a sign-out. A refusal that joins a check already running shares its answer.
  const ended = useCallback(
    (why?: SessionEndWhy): Promise<boolean> => {
      if (why === "signed_out") {
        // Confirmed account sign-out (e.g. Pass on 401 signed_out): run the local session cleanup immediately without
        // waiting on `/v1/web/shops`, which could fail unreachable and keep the old workspaces/offline copy alive.
        endedOnce.current = null;
        void clearSession?.();
        return Promise.resolve(false);
      }
      if (endedOnce.current) return endedOnce.current;
      if (!check) return Promise.resolve(false);
      const running: Promise<boolean> = Promise.resolve(check())
        .catch(() => false)
        .finally(() => {
          if (endedOnce.current === running) endedOnce.current = null;
        });
      endedOnce.current = running;
      return running;
    },
    [check, clearSession],
  );
  const reads = useWorkspaceReads({
    client: session?.client ?? NO_CLIENT,
    workspace: session ? workspace : null,
    ended,
    offline: copy,
    keepWords,
    feedWords: words.feed ?? null,
    reason: offlineEn.reason,
    clock,
    skipCompanion: true,
    skipAsks: true,
  });
  const cloudNeedsState = useCloudNeeds({
    client: session?.client ?? NO_CLIENT,
    workspaces: session ? workspaces : [],
    live: online,
    s: appS,
    ended,
    offline: copy,
    offlineWorkspace: workspace,
    keepWords,
    reason: offlineEn.reason,
    clock,
  });
  const cloudOn = session !== null && workspace !== null;
  const workspaceId = workspace?.id ?? null;
  const workspaceNow = useRef(workspaceId);
  workspaceNow.current = workspaceId;
  // What the reads hold is drawn only while the session is not known to be over (see `sessionOver`).
  const showReads = cloudOn && !sessionOver;
  const companionWs = cloudOn ? companionShopOf(workspaces) : null;
  const cloudLive = online && !(cloudNeedsState.needs && !cloudNeedsState.needs.ok && cloudNeedsState.needs.why === "offline");
  const cloudBriefs = useMemo(
    () =>
      showReads && reads.owner && reads.feed.state === "ok" && workspace !== null && workspace.id === companionWs?.id
        ? briefsOf(reads.feed.value)
        : [],
    [showReads, reads.owner, reads.feed, workspace, companionWs?.id],
  );
  // Tracks which cloud-controlled Voice / Call header buttons are currently shown so capability changes only hand off focus
  // when they will actually remove the focused cloud control (never touching paired-Mac Call or Voice buttons).
  const cloudVoiceControlRef = useRef<{ shop: string | null; call: boolean; homeVoice: boolean }>({
    shop: null,
    call: false,
    homeVoice: false,
  });
  // Whether the owned workspace's companion currently allows sending, reported by `ManutThread` so Voice and Call wait for it.
  const [cloudCanSend, setCloudCanSend] = useState<{ shop: string; can: boolean | null } | null>(null);
  const onCloudCanSend = useCallback((shop: string, can: boolean | null) => {
    if (can !== true) {
      const ctrl = cloudVoiceControlRef.current;
      const active = document.activeElement;
      if (ctrl.shop === shop && active instanceof HTMLElement) {
        const testId = active.getAttribute("data-testid");
        if ((testId === "chat-call" && ctrl.call) || (testId === "home-voice" && ctrl.homeVoice)) {
          title.current?.focus();
        }
      }
    }
    setCloudCanSend({ shop, can });
  }, []);
  // The morning brief (item 350a): the newest daily summary in the feed just read, for the owner (the API gives a summary to
  // no one else), unless it was dismissed on this device. Dismissing tells no one: it is kept in this device's storage.
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => dismissedBriefs());
  const brief = showReads && reads.owner && reads.feed.state === "ok" ? briefCardOf(reads.feed.value, now, dismissed) : null;
  // Removed cloud thread ids per workspace, so a completed step 3 removes the chat from the drawer immediately.
  const [removedThreads, setRemovedThreads] = useState<ReadonlyMap<string, ReadonlySet<string>>>(() => new Map());
  const removedForWorkspace = workspaceId !== null ? removedThreads.get(workspaceId) : undefined;
  const cloudChats = showReads && reads.threads.state === "ok" ? reads.threads.value.filter((t) => !removedForWorkspace?.has(t.id)) : [];
  // Owner-only three-step approval-core removal adapter for the current workspace (item 339b); null for helpers, signed out,
  // or a render where the session just ended (`showReads` is false) so no sheet or private chat title renders signed out.
  // Depend on session.client (stable per transport) rather than session so account refreshes never recreate the adapter.
  const sessionClient = session?.client ?? null;
  const removalApi = useMemo(
    () => (showReads && reads.owner && sessionClient && workspaceId !== null ? cloudChatRemoval(sessionClient, workspaceId, clock) : null),
    [showReads, reads.owner, sessionClient, workspaceId, clock],
  );
  // The share sheet's api (item 331d), for the owner only: a helper is never given one, so Share is never drawn for them
  // (the server refuses a helper's ask too, `not_yours`). A new one per workspace, so nothing held crosses a switch.
  const shareApi = useMemo(
    () => (showReads && reads.owner && sessionClient && workspaceId !== null ? cloudChatShare(sessionClient, workspaceId) : null),
    [showReads, reads.owner, sessionClient, workspaceId],
  );
  const [sharing, setSharing] = useState<{ workspace: string; chat: { readonly id: string; readonly title: string }; from: "drawer" | "more" } | null>(null);
  const [removing, setRemoving] = useState<{ workspace: string; person: string | null; chat: RemovalChat; from: "drawer" | "more" } | null>(null);
  // Pure in-memory character state (never written to web storage): seeded from presets in practice mode,
  // loaded from the workspace API for signed-in owners, and cleared immediately on sessionOver or workspace switch.
  const [characters, setCharacters] = useState<CharacterProfile[]>(() => (practice ? practiceSeedCharacters() : []));
  const [activeCharId, setActiveCharId] = useState<string | null>(null);
  const [charSheet, setCharSheet] = useState<{ editing: CharacterProfile | null } | null>(null);
  const wasPracticeRef = useRef(practice);
  const endedRef = useRef(ended);
  endedRef.current = ended;
  const charGenRef = useRef(0);
  const signedIn = phaseName === "in";
  useEffect(() => {
    charGenRef.current += 1;
    if (practice) {
      if (!wasPracticeRef.current) {
        wasPracticeRef.current = true;
        setCharacters(practiceSeedCharacters());
        setActiveCharId(null);
        setCharSheet(null);
      }
      return;
    }
    wasPracticeRef.current = false;
    setCharacters([]);
    setActiveCharId(null);
    setCharSheet(null);
    if (!showReads || !signedIn || !reads.owner || !sessionClient || workspaceId === null || sessionOver) return;
    const gen = charGenRef.current;
    let live = true;
    void Promise.resolve()
      .then(() => {
        if (!live || charGenRef.current !== gen) return undefined;
        return sessionClient.webShop({ workspace: workspaceId, route: "GET /v1/web/team/characters" });
      })
      .then((res) => {
        if (!live || charGenRef.current !== gen || !res) return;
        if (res.ok && endsSession(res.value)) {
          void endedRef.current(res.value.status === 401 ? "signed_out" : "session_ended");
          return;
        }
        if (res.ok && res.value.status === 200 && res.value.body && typeof res.value.body === "object") {
          const body = res.value.body as { characters?: unknown };
          if (Array.isArray(body.characters)) setCharacters(body.characters as CharacterProfile[]);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [practice, showReads, signedIn, reads.owner, sessionClient, workspaceId, sessionOver]);
  const charOn = charSheet !== null;
  const charWords = appS.locale === "th" ? CHARACTER_WORDS_TH : CHARACTER_WORDS_EN;
  const activeChar = characters.find((c) => c.id === activeCharId) ?? null;
  const canShowCharacters = practice || (showReads && reads.owner && sessionClient !== null && workspaceId !== null);
  const removingNow = useRef<typeof removing>(null);
  removingNow.current = removing;
  const accessNow = useRef({ session: session !== null, sessionOver, knownWorkspaces });
  accessNow.current = { session: session !== null, sessionOver, knownWorkspaces };
  const removeReturn = useRef<{ from: "drawer" | "more"; chatId: string } | null>(null);
  const shareReturn = useRef<{ from: "drawer" | "more"; chatId: string } | null>(null);
  const frameMounted = useRef(true);
  useEffect(() => {
    frameMounted.current = true;
    return () => {
      frameMounted.current = false;
    };
  }, []);
  // Every chat of each workspace whose step 3 was dispatched or went unconfirmed, backed durably before step 3 leaves the
  // device and retained across restarts and workspace switches until `404 thread_not_found` confirms gone (or sign-out/owner-loss)
  // AND any required local offline copy cleanup completes. After 3 `"exists"` checks, `"pending"` moves to `"watch"` (hiding the
  // foreground Retry notice while still probing silently on refreshes/switches/restart for a late server delete).
  type PriorTrackedItem = { stage: PendingRemovalStage; existsCount: number; confirmed?: boolean };
  type TrackedItem = {
    stage: PendingRemovalStage;
    existsCount: number;
    confirmed?: boolean;
    ownedBy?: string | null;
    prior?: PriorTrackedItem;
    admissionToken?: symbol;
  };
  type TrackedShop = { person: string | null; ids: Map<string, TrackedItem>; seq: number };
  const pendingRemoval = useRef<Map<string, TrackedShop> | null>(null);
  if (pendingRemoval.current === null) {
    const initial = new Map<string, TrackedShop>();
    if (!practice && !hasNativePendingRemovals(copy)) {
      for (const rec of readFallbackPendingRemovals()) {
        let entry = initial.get(rec.workspace);
        if (!entry) {
          entry = { person: rec.person, ids: new Map(), seq: 0 };
          initial.set(rec.workspace, entry);
        } else if (rec.person !== null) {
          entry.person = rec.person;
        }
        entry.ids.set(rec.chatId, {
          stage: rec.stage,
          existsCount: rec.existsCount,
          ...(rec.confirmed !== undefined ? { confirmed: rec.confirmed } : {}),
        });
      }
    }
    pendingRemoval.current = initial;
  }
  const pendingMap = pendingRemoval.current;
  const [pendingShops, setPendingShops] = useState<ReadonlySet<string>>(() => {
    const init = new Set<string>();
    for (const [shop, entry] of pendingMap) {
      if ([...entry.ids.values()].some((v) => v.stage === "pending")) init.add(shop);
    }
    return init;
  });
  const [pendingHydrated, setPendingHydrated] = useState(() => practice || !hasNativePendingRemovals(copy));
  const pendingHydratedRef = useRef(pendingHydrated);
  pendingHydratedRef.current = pendingHydrated;
  const hydrateInFlight = useRef<Promise<boolean> | null>(null);
  const persistChain = useRef<Promise<void>>(Promise.resolve());
  const retireDirtyRef = useRef(false);
  const retireInFlightRef = useRef(false);
  const retireRetryQueuedRef = useRef(false);
  const flushPendingRetireRef = useRef<() => Promise<void>>(async () => undefined);
  const snapshotPendingRemovals = useCallback((): OfflinePendingRemoval[] => {
    const out: OfflinePendingRemoval[] = [];
    for (const [shop, entry] of pendingMap) {
      for (const [chatId, item] of entry.ids) {
        out.push({
          workspace: shop,
          person: entry.person,
          chatId,
          stage: item.stage,
          existsCount: item.existsCount,
          ...(item.confirmed !== undefined ? { confirmed: item.confirmed } : {}),
        });
      }
    }
    return out;
  }, [pendingMap]);
  const syncPendingShops = useCallback(() => {
    const next = new Set<string>();
    for (const [shop, entry] of pendingMap) {
      if ([...entry.ids.values()].some((v) => v.stage === "pending")) next.add(shop);
    }
    setPendingShops((was) => (was.size === next.size && [...was].every((s) => next.has(s)) ? was : next));
  }, [pendingMap]);
  const ensureHydrated = useCallback(async (): Promise<boolean> => {
    if (practice || !copy?.pendingRemovals) {
      pendingHydratedRef.current = true;
      setPendingHydrated(true);
      return true;
    }
    if (pendingHydratedRef.current) return true;
    if (hydrateInFlight.current) return hydrateInFlight.current;
    const read = copy
      .pendingRemovals()
      .then(
        (res) => {
          if (!frameMounted.current) return false;
          if (!res.ok) return false;
          for (const rec of res.value) {
            let entry = pendingMap.get(rec.workspace);
            if (!entry) {
              entry = { person: rec.person, ids: new Map(), seq: 0 };
              pendingMap.set(rec.workspace, entry);
            } else if (entry.person === null && rec.person !== null) {
              entry.person = rec.person;
            }
            if (!entry.ids.has(rec.chatId)) {
              entry.ids.set(rec.chatId, {
                stage: rec.stage,
                existsCount: rec.existsCount,
                ...(rec.confirmed !== undefined ? { confirmed: rec.confirmed } : {}),
              });
            }
          }
          syncPendingShops();
          pendingHydratedRef.current = true;
          setPendingHydrated(true);
          return true;
        },
        () => false,
      )
      .finally(() => {
        hydrateInFlight.current = null;
      });
    hydrateInFlight.current = read;
    return read;
  }, [practice, copy, pendingMap, syncPendingShops]);
  const persistPendingRemovals = useCallback((): Promise<boolean> => {
    if (practice) return Promise.resolve(true);
    const run = persistChain.current.then(async (): Promise<boolean> => {
      if (hydrateInFlight.current) await hydrateInFlight.current;
      if (!pendingHydratedRef.current) return false;
      const snap = snapshotPendingRemovals();
      if (snap.length > MAX_PENDING_REMOVALS) return false;
      const saved = hasNativePendingRemovals(copy)
        ? (await copy!.savePendingRemovals!(snap).catch(() => ({ ok: false as const }))).ok
        : writeFallbackPendingRemovals(snap);
      if (saved) retireDirtyRef.current = false;
      return saved;
    });
    // Keep `persistChain` recoverable even if an individual save returns false or rejects.
    persistChain.current = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }, [practice, copy, snapshotPendingRemovals]);
  const flushPendingRetire = useCallback(async (): Promise<void> => {
    if (!retireDirtyRef.current) return;
    if (retireInFlightRef.current) {
      retireRetryQueuedRef.current = true;
      return;
    }
    retireInFlightRef.current = true;
    try {
      await persistPendingRemovals();
    } finally {
      retireInFlightRef.current = false;
      if (retireRetryQueuedRef.current) {
        retireRetryQueuedRef.current = false;
        if (retireDirtyRef.current && frameMounted.current) {
          void flushPendingRetireRef.current();
        }
      }
    }
  }, [persistPendingRemovals]);
  flushPendingRetireRef.current = flushPendingRetire;
  useEffect(() => {
    if (!showReads) setRemovedThreads((was) => (was.size === 0 ? was : new Map()));
  }, [showReads]);
  useEffect(() => {
    if (removing && (!showReads || !reads.owner || workspaceId !== removing.workspace)) {
      removeReturn.current = null;
      // Schedule focus on a surviving control in the current layout once the sheet is gone, never the old workspace's row.
      refocus.current =
        removing.from === "more" && pageNow.current?.kind === "more"
          ? { more: null }
          : wideNow.current
            ? { sidebar: null }
            : "menu";
      setRemoving(null);
    }
  }, [removing, showReads, reads.owner, workspaceId]);
  // Sign-out, losing the owner's place or a workspace switch closes the share sheet; its own generation drops any late answer.
  useEffect(() => {
    if (sharing && (!showReads || !reads.owner || workspaceId !== sharing.workspace)) {
      shareReturn.current = null;
      refocus.current =
        sharing.from === "more" && pageNow.current?.kind === "more"
          ? { more: null }
          : wideNow.current
            ? { sidebar: null }
            : "menu";
      setSharing(null);
    }
  }, [sharing, showReads, reads.owner, workspaceId]);
  const [stack, setStack] = useState<Stack<Page> | null>(null);
  // Mirrors `stack` synchronously so an explicit tap before the initial `opening` effect runs is never overwritten by it.
  const stackNow = useRef(stack);
  stackNow.current = stack;
  const [menu, setMenu] = useState(false);
  const menuOpen = useRef(false);
  menuOpen.current = menu;
  const [sheet, setSheet] = useState<{ place: ChatPlace; ask: string } | null>(null);
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set());
  const [patient, setPatient] = useState(false);
  // Call (item 346b): voice mode on the Manut chat. The shell's top-right button sets it; the chat on screen runs it.
  const [calling, setCalling] = useState(false);
  // Settings (a page sheet) or Search (a full-screen overlay), opened from More and the drawer (item 340). Either is modal: the page
  // under it is out of reach, and closing it only closes it.
  const [top, setTop] = useState<"settings" | "search" | null>(null);
  // What was asked for last, written in the same tick as the request and not at the next draw. The approval sheet's effect reads
  // this and not `top`: it runs with the `top` of the draw that made it, so a Settings or Search request made between that draw
  // and the effect (a tap on the tablet's sidebar) would be missed and the sheet would open under it.
  const topNow = useRef<"settings" | "search" | null>(null);
  const putTop = useCallback((next: "settings" | "search" | null) => {
    topNow.current = next;
    setTop(next);
  }, []);
  // Live More and Settings cloud controls (item 344d): workspace switcher, Budget, Scheduled, Customize, Sites and Data
  // controls wired through the host's cloud controls seam once signed in, with owner vs helper scoping matching `/app/`.
  const moveRef = useRef<((next: Stack<Page>) => void) | null>(null);
  const openData = useCallback(() => {
    moveRef.current?.(pushOnto(rootOf<Page>({ kind: "more" }), { kind: "data" }));
  }, []);
  const onAccountDeleted = useCallback(() => {
    putTop(null);
    setMenu(false);
    setStack((was) => {
      if (was && (topOf(was).kind === "data" || topOf(was).kind === "scheduled" || topOf(was).kind === "customize" || topOf(was).kind === "sites")) {
        refocus.current = "title";
        return rootOf<Page>({ kind: "more" });
      }
      return was;
    });
  }, [putTop]);
  const { retryThreads } = reads;
  const retryThreadsRef = useRef(retryThreads);
  retryThreadsRef.current = retryThreads;
  const activeWorkspaceRef = useRef<string | null>(workspace?.id ?? null);
  activeWorkspaceRef.current = workspace?.id ?? null;
  const sayToast = toasts.say;
  const cleaningInFlight = useRef<Map<string, symbol>>(new Map());
  const cleanupQueued = useRef<Set<string>>(new Set());
  const retryCleanupRef = useRef<(shop: string, queueIfInFlight?: boolean) => void>(() => undefined);
  // Clear the sealed offline copy only when it still belongs to `forWorkspace` and `person` (checked synchronously in the
  // ledger or, when `keptCopyOf` is null after restart, under the native lock via `clearScope`, failing closed if absent).
  // Retain any `"cleanup"` pending-removal records until local cleanup completes cleanly.
  const eraseOfflineCopy = useCallback((forWorkspace: string, person: string | null, confirmedRemoval = true, cleanupIds?: readonly string[]) => {
    const retireCleanedIds = () => {
      if (!cleanupIds || cleanupIds.length === 0) return;
      const entry = pendingMap.get(forWorkspace);
      if (!entry) return;
      let removedAny = false;
      for (const id of cleanupIds) {
        if (entry.ids.get(id)?.stage === "cleanup") {
          entry.ids.delete(id);
          removedAny = true;
        }
      }
      if (entry.ids.size === 0) pendingMap.delete(forWorkspace);
      if (removedAny) {
        retireDirtyRef.current = true;
        syncPendingShops();
      }
    };
    if (!copy) {
      retireCleanedIds();
      void flushPendingRetire();
      return;
    }
    const failed = () => {
      if (!frameMounted.current) return;
      haptics?.notification("warning");
      sayToast(confirmedRemoval ? removeChatEn.offlineClearFailed : offlineEn.failed);
    };
    const lock = cleanupIds && cleanupIds.length > 0 ? Symbol() : null;
    if (lock) {
      if (cleaningInFlight.current.has(forWorkspace)) {
        cleanupQueued.current.add(forWorkspace);
        return;
      }
      cleaningInFlight.current.set(forWorkspace, lock);
    }
    void (async () => {
      try {
        // Chain onto `persistChain` so any prior `savePendingRemovals` commits before native `clearScope`, and prune
        // `pendingMap` before `persistChain` resolves to any subsequent `savePendingRemovals`.
        const step = persistChain.current.then(async () => {
          const res = await clearScopedOffline(copy, person, forWorkspace);
          if (res.ok) retireCleanedIds();
          return res;
        });
        persistChain.current = step.then(
          () => undefined,
          () => undefined,
        );
        const res = await step;
        if (!res.ok) {
          failed();
          return;
        }
        await flushPendingRetire();
      } finally {
        if (lock && cleaningInFlight.current.get(forWorkspace) === lock) {
          cleaningInFlight.current.delete(forWorkspace);
          if (cleanupQueued.current.delete(forWorkspace) && frameMounted.current) {
            retryCleanupRef.current(forWorkspace, false);
            if (retireDirtyRef.current) void flushPendingRetire();
          }
        }
      }
    })();
  }, [copy, haptics, sayToast, pendingMap, syncPendingShops, flushPendingRetire]);
  const retryCleanup = useCallback((shop: string, queueIfInFlight = false) => {
    const entry = pendingMap.get(shop);
    if (!entry) return;
    const cleanupItems = [...entry.ids.entries()].filter(([, item]) => item.stage === "cleanup");
    if (cleanupItems.length === 0) return;
    if (cleaningInFlight.current.has(shop)) {
      if (queueIfInFlight) cleanupQueued.current.add(shop);
      return;
    }
    const confirmedRemoval = cleanupItems.every(([, item]) => item.confirmed === true);
    eraseOfflineCopy(
      shop,
      entry.person,
      confirmedRemoval,
      cleanupItems.map(([id]) => id),
    );
  }, [pendingMap, eraseOfflineCopy]);
  retryCleanupRef.current = retryCleanup;
  const reconcileRef = useRef<(shop: string, add?: { id: string; person: string | null }, refreshList?: boolean) => Promise<void>>(async () => undefined);
  useEffect(() => {
    if (practice || !copy?.pendingRemovals) {
      pendingHydratedRef.current = true;
      setPendingHydrated(true);
      return;
    }
    pendingHydratedRef.current = false;
    setPendingHydrated(false);
    void ensureHydrated();
  }, [practice, copy, ensureHydrated]);
  // Retry any unfinished `"cleanup"` local offline erasures recovered after a restart once hydrated.
  const ranStartupCleanup = useRef(false);
  useEffect(() => {
    if (!pendingHydrated || ranStartupCleanup.current) return;
    ranStartupCleanup.current = true;
    for (const shop of [...pendingMap.keys()]) retryCleanup(shop, false);
  }, [pendingHydrated, pendingMap, retryCleanup]);
  const autoCheckedWs = useRef<string | null>(null);
  const visitedCleanupWs = useRef<string | null>(null);
  const wasOnlineRef = useRef(online);
  // Returning to a workspace, coming back online, or restarting while signed in probes pending/watch removals via
  // `GET /v1/web/chat/threads/{id}?shop=` and retries any unfinished `"cleanup"` local erasures while mounted.
  useEffect(() => {
    const reconnected = !wasOnlineRef.current && online;
    wasOnlineRef.current = online;
    let retriedPersist = false;
    if (pendingHydrated) {
      if (reconnected) {
        if (retireDirtyRef.current) {
          retriedPersist = true;
          void flushPendingRetire();
        }
        for (const shop of [...pendingMap.keys()]) retryCleanup(shop, true);
      } else if (workspaceId && visitedCleanupWs.current !== null && visitedCleanupWs.current !== workspaceId) {
        if (retireDirtyRef.current) {
          retriedPersist = true;
          void flushPendingRetire();
        }
        retryCleanup(workspaceId, true);
      }
      visitedCleanupWs.current = workspaceId;
    }
    if (!online) {
      autoCheckedWs.current = null;
      return;
    }
    if (!pendingHydrated) {
      void ensureHydrated();
      return;
    }
    if (autoCheckedWs.current !== workspaceId || !showReads || !reads.owner || !workspaceId) {
      autoCheckedWs.current = null;
    }
    if (!showReads || !reads.owner || !workspaceId) return;
    if (autoCheckedWs.current === workspaceId) return;
    autoCheckedWs.current = workspaceId;
    if (retireDirtyRef.current && !retriedPersist) void flushPendingRetire();
    retryCleanup(workspaceId);
    const entry = pendingMap.get(workspaceId);
    const hasProbeable = entry ? [...entry.ids.values()].some((v) => v.stage === "pending" || v.stage === "watch") : false;
    if (hasProbeable) {
      void reconcileRef.current(workspaceId, undefined, false);
    }
  }, [online, pendingHydrated, ensureHydrated, workspaceId, showReads, reads.owner, pendingMap, retryCleanup, flushPendingRetire]);
  // Confirmed sign-out (`sessionOver`) or losing owner access to a workspace ends its uncertainty after scoped cleanup
  // (never attributing deletion, and never wiping records while session check is still `"checking"`, `"unreachable"`, or `ready: false`).
  useEffect(() => {
    if (!pendingHydrated || pendingMap.size === 0) return;
    if (sessionOver || (!host.cloud && !session)) {
      let changed = false;
      for (const [shop, entry] of [...pendingMap]) {
        const ids = [...entry.ids.keys()];
        if (ids.length === 0) continue;
        const toCleanup: string[] = [];
        for (const id of ids) {
          const prev = entry.ids.get(id)!;
          if (prev.stage !== "cleanup") {
            changed = true;
            entry.ids.set(id, { stage: "cleanup", existsCount: prev.existsCount, confirmed: prev.confirmed ?? false });
            toCleanup.push(id);
          }
        }
        if (toCleanup.length > 0) eraseOfflineCopy(shop, entry.person, false, toCleanup);
      }
      if (changed) {
        syncPendingShops();
        void persistPendingRemovals();
      }
      return;
    }
    if (!session || !knownWorkspaces) return;
    let changed = false;
    for (const [shop, entry] of [...pendingMap]) {
      const ws = knownWorkspaces.find((w) => w.id === shop);
      if (!ws || ws.role !== "owner") {
        const ids = [...entry.ids.keys()];
        if (ids.length > 0) {
          const toCleanup: string[] = [];
          for (const id of ids) {
            const prev = entry.ids.get(id)!;
            if (prev.stage !== "cleanup") {
              changed = true;
              entry.ids.set(id, { stage: "cleanup", existsCount: prev.existsCount, confirmed: prev.confirmed ?? false });
              toCleanup.push(id);
            }
          }
          if (toCleanup.length > 0) eraseOfflineCopy(shop, entry.person, false, toCleanup);
        } else {
          pendingMap.delete(shop);
          changed = true;
        }
      }
    }
    if (changed) {
      syncPendingShops();
      void persistPendingRemovals();
    }
  }, [pendingHydrated, pendingMap, host.cloud, session, sessionOver, knownWorkspaces, copy, eraseOfflineCopy, syncPendingShops, persistPendingRemovals]);
  // After Data controls deletes a chat on the server (or fails ambiguously post-dispatch), wipe the sealed offline copy first
  // so deleted messages never stay on disk (surfacing an honest warning if native erase fails), then refresh the drawer's cloud
  // thread list only if the same workspace is still active so a concurrent A -> B switch never loads A's threads over B.
  const onChatRemoved = useCallback((_chatId: string, forWorkspace: string, person: string | null) => {
    // The deletion's own person and workspace, not the ones active when its answer arrives. A copy kept since for another
    // workspace, or by another person who signed in to this one, holds none of this chat, so wiping it would cost them
    // their offline data for nothing. The ledger is the store's own, so every writer of the copy is counted (CodeRabbit, #766).
    const refreshIfSame = () => {
      if (forWorkspace !== null && activeWorkspaceRef.current === forWorkspace) {
        const entry = pendingMap.get(forWorkspace);
        const hasProbeable = entry ? [...entry.ids.values()].some((v) => v.stage === "pending" || v.stage === "watch") : false;
        if (hasProbeable) void reconcileRef.current(forWorkspace, undefined, true);
        else void retryThreadsRef.current();
      }
    };
    const wipe = () => {
      if (!copy) return;
      offlineErasing(copy);
      void copy
        .clear()
        .then(
          (cleared) => {
            if (!cleared.ok) {
              sayToast(offlineEn.failed);
              haptics?.notification("warning");
            }
          },
          () => {
            sayToast(offlineEn.failed);
            haptics?.notification("warning");
          },
        )
        .finally(refreshIfSame);
    };
    if (!copy) {
      refreshIfSame();
      return;
    }
    // The copy on disk is the scope whose write committed last (writes are made in the order asked), and it is wiped unless
    // it is another's. Another's write still on its way is waited for: if it fails, this copy is still on the disk. Each
    // deletion keeps its own wait, so two removals never replace one another's.
    const decide = () => {
      const kept = keptCopyOf(copy);
      if (kept === null || sameCopy(kept, person, forWorkspace)) wipe();
      else refreshIfSame();
    };
    if (otherWriteOn(copy, person, forWorkspace)) {
      eraseWhenSettled(copy, person, forWorkspace, decide);
      refreshIfSame();
      return;
    }
    decide();
  }, [copy, sayToast, haptics, pendingMap]);
  const controls = usePhoneControls({
    factory: host.controls,
    session,
    knownWorkspaces,
    workspace,
    prefs,
    updatePrefs,
    baseSettings: settings,
    lookPrefs,
    settingsOpen: top === "settings",
    controlsWords: s.controls,
    dataLabel: s.data?.data,
    openData,
    onEnded: () => void ended(),
    onAccountDeleted,
    onChatRemoved,
    clock,
  });
  const canPinControls = controls.owns && s.controls !== undefined;
  const hasCloudSurface = cloudOn || (session !== null && knownWorkspaces !== null && controls.hasPendingDeletion);
  // The host a screen under the shell sees: this frame draws Settings and Search itself (they need its Macs and chats), so it
  // gives More and the drawer the two ways in. With no words for them, none is given and nothing is drawn dead.
  // When either opens from the drawer, its close hands the focus to the menu button: the drawer is shut and inert by then, so
  // the element the overlay would return to cannot take it and the focus would drop to the top of the page.
  const fromDrawer = useRef(false);
  const openSettings = useCallback(() => {
    fromDrawer.current = menuOpen.current;
    setMenu(false);
    putTop("settings");
  }, [putTop]);
  const openSearch = useCallback(() => {
    fromDrawer.current = menuOpen.current;
    setMenu(false);
    putTop("search");
  }, [putTop]);
  const closeTop = () => {
    // A result that opened a page has already asked for the page's title: the destination is announced, not the menu button.
    if (fromDrawer.current && refocus.current !== "title") refocus.current = "menu";
    fromDrawer.current = false;
    putTop(null);
  };
  const shellHost = useMemo(() => (sw ? { ...host, onSearch: openSearch, onSettings: openSettings } : host), [host, sw, openSearch, openSettings]);
  // Where the focus goes after the next render: the page's title when a page was opened or a control page was removed (so
  // a screen reader says where it is), the menu button when the drawer was closed without going anywhere, a More cloud row
  // (or tile fallback) after a More sheet closes, or a sidebar row after a tablet drawer sheet closes.
  const refocus = useRef<"title" | "menu" | { sidebar: string | null } | { more: string | null } | null>(null);
  const frameRef = useCallback((root: HTMLDivElement | null) => {
    frame.current = root;
    if (!root) return;
    const onFocusIn = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement) lastFocused.current = e.target;
    };
    root.addEventListener("focusin", onFocusIn);
    return () => root.removeEventListener("focusin", onFocusIn);
  }, []);

  const page = stack ? topOf(stack) : null;
  // The page now, for a read that answers later and must leave a chat the owner has moved away from alone.
  const pageNow = useRef(page);
  pageNow.current = page;
  const ready = machines?.ready === true;
  const entries = machines?.entries ?? [];
  const chats = machines ? chatsOf(machines) : [];
  const multi = entries.length > 1;
  const settled = machines ? listsSettled(machines) : false;
  const partial = machines ? listsPartial(machines) : false;
  const hostsPartial = machines ? partialHosts(machines) : undefined;
  const place = page?.kind === "chat" ? page.place : null;
  const remote = (place && entries.find((e) => e.id === place.host)?.remote) || null;
  const view = remote?.view ?? null;
  const modal = !wide;
  const waitingCount = chats.filter((c) => c.row.state === "needs_you").length;
  // The tabs pinned beside the three: the host's own list where it gives one, else what the person pinned on More, kept in the
  // preferences store. Owner-only pins (Scheduled, Customize) stay hidden while the active workspace is not owned.
  const canOpenPin = (id: string): boolean => Object.hasOwn(PINNABLE, id) && (!OWNER_PINS.has(id) || canPinControls);
  const labelOf = (id: string): PinnedTab =>
    id === "needs"
      ? { id, label: f["phone.needsYou"], ...(waitingCount > 0 ? { badge: waitingCount } : {}) }
      : id === "scheduled" && s.controls
        ? { id, label: s.controls.scheduled }
        : id === "customize" && s.controls
          ? { id, label: s.controls.customize }
          : { id, label: f["phone.yourMac"] };
  const pinnedTabs: readonly PinnedTab[] = (hostPins ?? prefs.pinnedTabs.map(labelOf)).filter((t) => canOpenPin(t.id));
  const pinnedIds = new Set(pinnedTabs.map((t) => t.id));

  useBackOnline(machines, () => toasts.say(f["phone.backOnline"]));
  // The chat on screen is where an answer is pressed, on its card or on its sheet: a haptic once the Mac settles or refuses it.
  useAskHaptics(haptics, place ? `${place.host}\n${place.chat}` : null, view?.phase === "paired" && view.open ? view.open.asks : null);

  // The app opens on the last chat that needs the person, else the newest, else Manut's greeting, once every Mac has said
  // what it has (or the wait has gone on long enough). A starting place the host was given (a notification's tap) opens at
  // once, over Home, so Back leads to everything else that waits.
  useEffect(() => {
    if (!ready || entries.length === 0 || stack !== null) return;
    const wait = setTimeout(() => setPatient(true), SETTLE_MS);
    return () => clearTimeout(wait);
  }, [ready, entries.length, stack]);
  const startHost = start && entries.some((e) => e.id === start.host) ? start.host : null;
  const startChat = startHost !== null ? (start?.chat ?? null) : null;
  // A signed-in phone with no Mac opens at once on the Manut tab (or More if only finishing a stopped account deletion).
  const opening = stack === null && ready && ((entries.length > 0 && (startChat !== null || settled || patient)) || (entries.length === 0 && hasCloudSurface));
  const opensOn = opening && startChat === null ? firstChat(chats) : null;
  const opensHost = opensOn?.host, opensChat = opensOn?.row.chat;
  useEffect(() => {
    if (!opening || stackNow.current !== null) return;
    if (startHost !== null && startChat !== null) {
      const at: ChatPlace = { host: startHost, chat: startChat };
      setShown((was) => forgetSheets(was, at));
      setStack((was) => was ?? pushOnto(rootOf<Page>({ kind: "home" }), { kind: "chat", place: at }));
      return;
    }
    if (entries.length === 0 && !cloudOn && controls.hasPendingDeletion) {
      setStack((was) => was ?? rootOf<Page>({ kind: "more" }));
      return;
    }
    setStack((was) => was ?? rootOf<Page>(opensHost !== undefined && opensChat !== undefined ? { kind: "chat", place: { host: opensHost, chat: opensChat } } : { kind: "manut" }));
  }, [opening, opensHost, opensChat, startHost, startChat, entries.length, cloudOn, controls.hasPendingDeletion]);

  // The chat on screen is the one its Mac has open: ask for it when the page is a chat, and again if the Mac comes up late.
  const paired = view?.phase === "paired";
  const chatId = place?.chat ?? null, chatHost = place?.host ?? null;
  useEffect(() => {
    if (remote && chatId !== null && paired) void remote.openChat(chatId);
  }, [remote, chatId, paired]);

  // The sheet: the next approval of the chat on screen that this phone can answer, once; closed, it waits in the chat.
  const candidate = place && remote && view ? sheetAsk(view, place, remote, shown) : null;
  const candidateId = candidate?.id ?? null;
  const sheetOn = sheet !== null;
  // The drawer is a cover over the page on a phone only. On a tablet it is a sidebar beside the page and covers nothing, so a
  // menu left open when the screen widened neither holds a sheet back nor makes the page modal; and the open state is let go
  // of at the widening, or narrowing again would bring back a drawer that nobody opened, over whatever is in front by then.
  const canShowRemove = removing !== null && showReads && removalApi !== null && workspaceId === removing.workspace;
  const drawerOpen = modal && menu;
  const removeOn = canShowRemove;
  const shareOn = sharing !== null && showReads && shareApi !== null && workspaceId === sharing.workspace;
  const modalOpen = drawerOpen || sheetOn || removeOn || shareOn || charOn || top !== null;
  useEffect(() => {
    if (wide) setMenu(false);
  }, [wide]);
  // An approval waits while another sheet (removing or sharing a chat) is open: two modals would fight over focus and Tab,
  // and the later-drawn one would cover the ask. It opens once that sheet closes.
  useEffect(() => {
    if (!sheetOn && !removeOn && !shareOn && !charOn && candidateId !== null && chatHost !== null && chatId !== null && !drawerOpen && top === null && topNow.current === null) setSheet({ place: { host: chatHost, chat: chatId }, ask: candidateId });
  }, [sheetOn, removeOn, shareOn, charOn, candidateId, chatHost, chatId, drawerOpen, top]);
  const sheetRemote = sheet ? (entries.find((e) => e.id === sheet.place.host)?.remote ?? null) : null;
  const sheetView = sheetRemote?.view ?? null;
  // The sheet goes by itself once its ask is settled (by this phone's answer, or at the Mac), or its Mac is gone; a closed or
  // answered one is remembered, so it does not come back for the same ask.
  const sheetGone = sheet !== null && (!sheetView || sheetDone(sheetView, sheet.place, sheet.ask));
  const closeSheet = () => {
    if (!sheet) return;
    setShown((was) => rememberSheet(was, sheetKey(sheet.place, sheet.ask)));
    setSheet(null);
  };
  useEffect(() => {
    if (!sheetGone || !sheet) return;
    setShown((was) => rememberSheet(was, sheetKey(sheet.place, sheet.ask)));
    setSheet(null);
  }, [sheetGone, sheet]);

  useEffect(() => {
    if (modalOpen) return;
    const to = refocus.current;
    refocus.current = null;
    if (to === "title") title.current?.focus();
    // A page with Back has no menu button, so the focus falls back to Back, then the page title so it never drops to body.
    else if (to === "menu") (frame.current?.querySelector<HTMLElement>("[data-menu], [data-testid=shell-back]") ?? title.current)?.focus();
    else if (to && typeof to === "object" && "more" in to) {
      const moreChats = frame.current?.querySelector<HTMLElement>("[data-testid=more-cloud-chats]");
      const same = to.more
        ? [...(moreChats?.querySelectorAll<HTMLElement>("[data-cloud]") ?? [])].find((el) => el.getAttribute("data-cloud") === to.more)
        : undefined;
      const tiles = frame.current?.querySelector<HTMLElement>("[data-testid=more-grid]") ?? null;
      const row = same ?? moreChats?.querySelector<HTMLElement>("[data-cloud]:not(:disabled)");
      if (row) row.focus();
      // On a tile, where `evacuateFocus` puts it, the focus gives way to a chat's row alone. This can run for a render from before the
      // press, with Retry still there and about to go, and Retry would take the focus with it.
      else if (!tiles?.contains(document.activeElement)) {
        const target =
          moreChats?.querySelector<HTMLElement>("[data-testid=more-cloud-chats-retry]:not(:disabled)") ??
          tiles?.querySelector<HTMLElement>("button:not(:disabled)") ??
          title.current;
        target?.focus();
      }
    } else if (to && typeof to === "object") {
      const side = frame.current?.querySelector<HTMLElement>(".pf-drawer.side");
      const same = to.sidebar ? [...(side?.querySelectorAll<HTMLElement>("[data-cloud]") ?? [])].find((el) => el.getAttribute("data-cloud") === to.sidebar) : undefined;
      const target =
        same ??
        side?.querySelector<HTMLElement>("[data-cloud]:not(:disabled)") ??
        side?.querySelector<HTMLElement>(".pf-chat:not(:disabled)") ??
        side?.querySelector<HTMLElement>(".pf-row:not(:disabled)") ??
        frame.current?.querySelector<HTMLElement>("[data-menu], [data-testid=shell-back]") ??
        title.current;
      target?.focus();
    }
  });

  /** Moves to the stack `next`: the Mac of the chat left goes back to its list, unless the page now on screen is a chat of
   *  the same Mac, which takes over. A sheet that was up is closed as Answer later closes it: remembered, never answered. */
  const moveTo = (next: Stack<Page>, keepRemoving = false) => {
    const to = topOf(next);
    // A tick for reaching another page; pressing the page already shown (a chat opened again for its sheet) moves nothing.
    const moved = page === null || page.kind !== to.kind || (page.kind === "chat" && to.kind === "chat" && !samePlace(page.place, to.place));
    if (moved) haptics?.selection();
    if (page?.kind === "chat" && !(to.kind === "chat" && to.place.host === page.place.host)) {
      entries.find((e) => e.id === page.place.host)?.remote.closeChat();
    }
    if (sheet) setShown((was) => rememberSheet(was, sheetKey(sheet.place, sheet.ask)));
    refocus.current = "title";
    setCalling(false);
    setSheet(null);
    if (!keepRemoving) setRemoving(null);
    stackNow.current = next;
    setStack(next);
    setMenu(false);
    putTop(null);
  };
  moveRef.current = moveTo;
  // Leave an owner-only control view cleanly when the active workspace switches to a helper role or signs out,
  // and leave an open cloud thread from a previous workspace when switching to a different workspace.
  const controlUnavailable =
    (page?.kind === "scheduled" && !controls.bundle?.scheduled) ||
    (page?.kind === "customize" && !controls.bundle?.customize) ||
    (page?.kind === "sites" && !controls.bundle?.sites) ||
    (page?.kind === "data" && !controls.bundle?.data);
  useEffect(() => {
    if (!controlUnavailable) return;
    refocus.current = "title";
    setStack(rootOf<Page>({ kind: "more" }));
  }, [controlUnavailable]);
  const activeWsId = workspace?.id ?? null;
  // The last workspace that was active, kept through a signed-out gap: an open thread belongs to it, so signing out and
  // then into another account must not mount that thread ID under the new workspace (CodeRabbit on #766).
  const prevWsId = useRef<string | null>(activeWsId);
  useEffect(() => {
    const { last, changed } = rememberWorkspace(prevWsId.current, activeWsId);
    prevWsId.current = last;
    if (changed) {
      setStack((was) => {
        if (was && topOf(was).kind === "cloud") {
          refocus.current = "title";
          return rootOf<Page>({ kind: "manut" });
        }
        return was;
      });
    }
  }, [activeWsId]);
  /** A drawer row and a page's link open a root; a card (`again`) opens its chat on top of the page it is on, with Back, and
   *  puts the chat's waiting approval up again even if it was closed before. */
  const go = (opened: Page, again = false) => {
    // A thread opens under the workspace that is active now and keeps that tag for as long as it is on a stack.
    const next: Page = opened.kind === "cloud" && opened.workspace === undefined && activeWsId !== null ? { ...opened, workspace: activeWsId } : opened;
    moveTo(again && stack ? pushOnto(stack, next) : rootOf(next));
    // After moveTo, which remembers a sheet that was up: the card's chat puts its approval up again all the same.
    if (again && next.kind === "chat") setShown((was) => forgetSheets(was, next.place));
  };
  const back = stack && stack.length > 1 ? () => moveTo(popOff(stack)) : null;
  const onTab = (tab: TabId) => {
    const pinId = tab.startsWith("pin:") ? tab.slice(4) : null;
    const target: Page | undefined =
      tab === "home" ? { kind: "home" } : tab === "more" ? { kind: "more" } : tab === "manut" ? manutPage(chats, cloudOn) : pinId && canOpenPin(pinId) ? PINNABLE[pinId] : undefined;
    if (!target) return;
    // The tab the person is on takes them back to its root, as a tab bar does; the root itself is left as it is. The tab is read
    // from the root, not by resolving Manut's page again: a chat that arrived since would otherwise look like another page and
    // replace the open root, throwing away what was stacked above it.
    if (stack && tabOf(stack[0], pinnedIds) === tab) {
      if (stack.length > 1) moveTo(rootOf(stack[0]));
      return;
    }
    moveTo(rootOf(target));
  };
  const closeMenu = () => {
    refocus.current = "menu";
    setMenu(false);
  };
  const savePhoneCharacter = async (character: CharacterProfile) => {
    if (practice) {
      setCharacters((prev) => {
        const idx = prev.findIndex((c) => c.id === character.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = character;
          return next;
        }
        return [...prev, character];
      });
      setActiveCharId(character.id);
      setCharSheet(null);
      go({ kind: "manut" });
      return;
    }
    if (!showReads || !reads.owner || !sessionClient || workspaceId === null) return;
    const gen = charGenRef.current;
    const res = await sessionClient.webShop({
      workspace: workspaceId,
      route: "POST /v1/web/team/characters",
      fields: { character },
    });
    if (charGenRef.current !== gen) return;
    if (!res.ok) throw new Error("character_save_failed");
    if (endsSession(res.value)) {
      void ended(res.value.status === 401 ? "signed_out" : "session_ended");
      throw new Error("session_ended");
    }
    if (res.value.status !== 200 || !res.value.body || typeof res.value.body !== "object") {
      throw new Error("character_save_failed");
    }
    const body = res.value.body as { character?: CharacterProfile; characters?: CharacterProfile[] };
    if (Array.isArray(body.characters)) setCharacters(body.characters);
    if (body.character) setActiveCharId(body.character.id);
    setCharSheet(null);
    go({ kind: "manut" });
  };
  const deletePhoneCharacter = async (id: string) => {
    if (practice) {
      setCharacters((prev) => prev.filter((c) => c.id !== id));
      setActiveCharId((cur) => (cur === id ? null : cur));
      setCharSheet(null);
      return;
    }
    if (!showReads || !reads.owner || !sessionClient || workspaceId === null) return;
    const gen = charGenRef.current;
    const res = await sessionClient.webShop({
      workspace: workspaceId,
      route: "POST /v1/web/team/characters/delete",
      fields: { id },
    });
    if (charGenRef.current !== gen) return;
    if (!res.ok) throw new Error("character_delete_failed");
    if (endsSession(res.value)) {
      void ended(res.value.status === 401 ? "signed_out" : "session_ended");
      throw new Error("session_ended");
    }
    if (res.value.status !== 200 || !res.value.body || typeof res.value.body !== "object") {
      throw new Error("character_delete_failed");
    }
    const body = res.value.body as { characters?: CharacterProfile[] };
    if (Array.isArray(body.characters)) setCharacters(body.characters);
    setActiveCharId((cur) => (cur === id ? null : cur));
    setCharSheet(null);
  };
  const drawerPanelRef = useRef<HTMLDivElement>(null);
  const drawerScrimRef = useRef<HTMLDivElement>(null);
  const lastRemoveWsRef = useRef<string | null>(null);
  const lastShareWsRef = useRef<string | null>(null);
  const removeCurrent = removeOn && removing && removalApi ? { removing, api: removalApi } : null;
  if (removeCurrent) lastRemoveWsRef.current = removeCurrent.removing.workspace;
  const shareCurrent = shareOn && sharing && shareApi ? { sharing, api: shareApi } : null;
  if (shareCurrent) lastShareWsRef.current = shareCurrent.sharing.workspace;
  const settingsCurrent = sw && top === "settings" ? true : null;

  // Keep closed non-approval sheets mounted only long enough to slide down (<= 250 ms) while modal inertness and focus
  // return immediately. Drop immediately on sign-out, workspace/role loss, reduced motion, or another modal opening so
  // private chat titles never linger and AskSheet never overlaps a leaving sheet.
  const dropRemove =
    !showReads ||
    !reads.owner ||
    (lastRemoveWsRef.current !== null && workspaceId !== lastRemoveWsRef.current) ||
    sheetOn ||
    shareOn ||
    charOn ||
    top !== null;
  const dropShare =
    !showReads ||
    !reads.owner ||
    (lastShareWsRef.current !== null && workspaceId !== lastShareWsRef.current) ||
    sheetOn ||
    removeOn ||
    charOn ||
    top !== null;
  const dropSettings = sessionOver || sheetOn || removeOn || shareOn || charOn || top === "search";
  const removeLeaving = useSheetLeaving(removeCurrent, dropRemove);
  const shareLeaving = useSheetLeaving(shareCurrent, dropShare);
  const settingsLeaving = useSheetLeaving(settingsCurrent, dropSettings);

  // The edge swipe follows the finger 1:1 to open the modal drawer from the left edge, refused where the touch starts if
  // something modal is up, aborted mid-drag if a sheet opens, and checked again at the lift.
  const edge = useSheetDrag({
    direction: "right-edge",
    surface: drawerPanelRef,
    scrim: drawerScrimRef,
    enabled: modal && !modalOpen,
    from: (x) => x <= EDGE_PX && !modalOpen,
    onComplete: () => {
      if (modal && !modalOpen) setMenu(true);
    },
  });

  const cloudManut = cloudOn && page?.kind === "manut";
  const cloudMayTalk =
    voice != null &&
    cloudOn &&
    cloudLive &&
    readInFull(cloudNeedsState.needs) &&
    companionWs !== null &&
    cloudCanSend !== null &&
    cloudCanSend.shop === companionWs.id &&
    cloudCanSend.can === true;
  // End cloud voice mode if connectivity, approvals completeness, or chat availability drops while the Manut tab is active.
  useEffect(() => {
    if (cloudManut && (!cloudLive || !cloudMayTalk)) setCalling(false);
  }, [cloudManut, cloudLive, cloudMayTalk]);
  // Safety net for non-browser-event transitions (such as an offline needs-read failure, canSend turning false, or an
  // approval refresh settling/removing a focused card) that remove Call or AskCard action buttons while keyboard focus was on them.
  const restoreLostFocus = useCallback(() => {
    const prev = lastFocused.current;
    if (!prev || prev.isConnected) return;
    if (document.activeElement !== document.body && document.activeElement !== null) return;
    if (prev.getAttribute("data-testid") === "chat-call" || prev.getAttribute("data-testid") === "home-voice") {
      title.current?.focus();
      return;
    }
    const focusKey = prev.closest<HTMLElement>("[data-ask-focus]")?.getAttribute("data-ask-focus");
    if (focusKey) {
      const card = frame.current?.querySelector<HTMLElement>(`[data-ask-focus="${CSS.escape ? CSS.escape(focusKey) : focusKey}"]`);
      if (card) {
        card.focus();
        if (document.activeElement === card) return;
      }
      title.current?.focus();
      return;
    }
    const askIdAttr = prev.closest<HTMLElement>("[data-ask]")?.getAttribute("data-ask");
    if (askIdAttr) {
      const card = frame.current?.querySelector<HTMLElement>(`[data-ask="${CSS.escape ? CSS.escape(askIdAttr) : askIdAttr}"]`);
      if (card) {
        card.focus();
        if (document.activeElement === card) return;
      }
      title.current?.focus();
    }
  }, []);
  useLayoutEffect(() => {
    restoreLostFocus();
  }, [cloudLive, cloudMayTalk, restoreLostFocus]);
  useLayoutEffect(() => {
    restoreLostFocus();
  }, [cloudNeedsState.needs, cloudNeedsState.answered, restoreLostFocus]);

  // Connected specialist panel opened from a signed reply in ManutThread (UX C03, #1157).
  // Kept above early returns to satisfy Rules of Hooks; ManutThread stays mounted so scroll, message, and draft survive Back.
  const [specialistFollow, setSpecialistFollow] = useState<MobileSpecialistFollow | null>(null);
  const [specialistReturn, setSpecialistReturn] = useState<{ readonly messageKey: string; readonly seq: number } | null>(null);
  const specialistBackRef = useRef<HTMLButtonElement>(null);
  const specialistPrevRole = useRef<"owner" | "helper" | null>(null);
  const [specialistAccessChanged, setSpecialistAccessChanged] = useState(false);

  const closeSpecialistPanel = useCallback(() => {
    setSpecialistFollow((open) => {
      if (!open) return null;
      setSpecialistReturn((prev) => ({ messageKey: open.messageKey, seq: (prev?.seq ?? 0) + 1 }));
      return null;
    });
    setSpecialistAccessChanged(false);
  }, []);

  useEffect(() => {
    if (!specialistFollow) return;
    specialistBackRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeSpecialistPanel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [specialistFollow, closeSpecialistPanel]);

  const activeWsRole = workspace?.role ?? null;
  useEffect(() => {
    const prev = specialistPrevRole.current;
    specialistPrevRole.current = activeWsRole;
    if (specialistFollow && prev === "owner" && activeWsRole === "helper") {
      setSpecialistAccessChanged(true);
    }
    if (specialistFollow && (activeWsId === null || specialistFollow.shopId !== activeWsId)) {
      setSpecialistFollow(null);
      setSpecialistAccessChanged(false);
    }
  }, [activeWsId, activeWsRole, specialistFollow]);

  const specialistFollowCtx = useMemo(
    () => ({
      specialists,
      onFollow: (follow: MobileSpecialistFollow) => {
        setSpecialistAccessChanged(false);
        setSpecialistFollow(follow);
      },
      returnTo: specialistReturn,
    }),
    [specialists, specialistReturn],
  );

  const specialistDetail = useMemo(() => {
    if (!specialistFollow) return null;
    const match = specialists.find((sp) => sp.id === specialistFollow.specialistId) ?? null;
    const displayName = match ? disambiguateMobileSpecialist(match, specialists) : specialistFollow.specialistName;
    const role = match?.role || specialistFollow.specialistRole;
    const status = match?.status ?? "removed";
    const isHelper = workspace?.role === "helper";
    const ownerName = workspace?.ownerName || "Owner";
    const historyLabel =
      status === "reassigned"
        ? `Reassigned: ${specialistFollow.specialistName} signed this reply; ${match?.reassignedTo || "another specialist"} now handles this job.`
        : status === "removed"
          ? "Removed from the team. Past replies and job history stay kept here."
          : status === "paused"
            ? "Paused. Past replies stay here; starts nothing new until resumed."
            : null;
    const permitted = !isHelper || (match?.permitted !== false && !specialistAccessChanged);
    const canActOnQuestion = Boolean(match?.openQuestion?.canAct && !isHelper && online);
    return {
      follow: specialistFollow,
      match,
      displayName,
      role,
      status,
      isHelper,
      ownerName,
      historyLabel,
      permitted,
      canActOnQuestion,
      leadName: match?.leadName || f["phone.manut"],
    };
  }, [specialistFollow, specialists, workspace?.role, workspace?.ownerName, specialistAccessChanged, online, f]);

  const pill = practice ? (practiceNote ?? { note: f["phone.practiceNote"] }) : null;
  const barePractice = pill ? { words: shellWords, note: pill } : null;
  // Classify incoming routes explicitly so deferred deep links (#1006, #1007, #1012) show a calm notice with safe
  // navigation instead of activating unbuilt links or leaking secret URL parameters.
  const routeCheck = classifyMobileRoute(unsupportedRoute);
  const renderUnsupportedNotice = (canOpenNeeds: boolean) => {
    if (routeCheck.supported) return null;
    const message =
      routeCheck.kind === "deferred_link"
        ? "This link isn't supported here yet. Open Home or Needs you to check what waits."
        : "This page isn't available here. Return to Home to continue.";
    return (
      <div className="pf-notes" data-testid="phone-unsupported-route" role="alert">
        <section className="pf-card-box">
          <p className="pf-flat">{message}</p>
          {routeCheck.label && <p className="hint pf-flat pf-wrap">{routeCheck.label}</p>}
          <div className="pf-offline-actions">
            <Button
              kind="primary"
              onClick={() => {
                onDismissUnsupportedRoute?.();
                if (stackNow.current !== null) moveRef.current?.(rootOf<Page>({ kind: "home" }));
              }}
            >
              {f["phone.home"]}
            </Button>
            {canOpenNeeds && (
              <Button
                kind="secondary"
                onClick={() => {
                  onDismissUnsupportedRoute?.();
                  if (stackNow.current !== null) moveRef.current?.(rootOf<Page>(cloudOn && entries.length === 0 ? { kind: "manut" } : { kind: "needs" }));
                }}
              >
                {f["phone.needsYou"]}
              </Button>
            )}
          </div>
        </section>
      </div>
    );
  };
  if (!machines || !ready) {
    cloudVoiceControlRef.current = { shop: null, call: false, homeVoice: false };
    return (
      <BareFrame {...(bar ? { bar } : {})} practice={barePractice}>
        {renderUnsupportedNotice(false)}
        <Skeleton label={m.checking} lines={["100%", "72%"]} />
      </BareFrame>
    );
  }
  if (entries.length === 0 && !hasCloudSurface) {
    cloudVoiceControlRef.current = { shop: null, call: false, homeVoice: false };
    return (
      <BareFrame {...(bar ? { bar } : {})} practice={barePractice}>
        {renderUnsupportedNotice(false)}
        <YourMac machines={machines} now={clock} />
        <CloudAccount />
        <OfflineStorage />
        {unpaired}
      </BareFrame>
    );
  }

  const canStart = entries.some((e) => e.remote.may("start"));
  // Voice (item 346b) is shown only where the host has an engine and the person may send. Home's Voice goes to the chat the Manut
  // tab opens (`manutPage`) and starts voice mode there; Call is the same on that tab's chat. That chat is the Mac's `buddy` where
  // one is listed, else the chat the app opens on, which can be a task chat: a task chat is a valid place to talk, since the
  // phone sends to it as the composer does. Where the page is `buddy` (which a phone cannot send to) neither is shown.
  const manutTarget = manutPage(chats, cloudOn);
  const manutRemote = manutTarget.kind === "chat" ? entries.find((e) => e.id === manutTarget.place.host)?.remote : undefined;
  const voiceFromHome = voice != null && ((manutTarget.kind === "chat" && mayTalk(manutRemote, manutTarget.place.chat)) || (manutTarget.kind === "manut" && cloudMayTalk));
  const onManut = stack !== null && tabOf(stack[0], pinnedIds) === "manut";
  const callHere =
    voice != null &&
    onManut &&
    ((page?.kind === "chat" && remote !== null && view?.phase === "paired" && view.open?.view.chat === page.place.chat && mayTalk(remote, page.place.chat)) ||
      (cloudManut && cloudMayTalk));
  cloudVoiceControlRef.current = {
    shop: companionWs?.id ?? null,
    call: Boolean(cloudManut && cloudMayTalk),
    homeVoice: Boolean(manutTarget.kind === "manut" && cloudMayTalk),
  };
  const startVoice = () => {
    // After moveTo, which clears the flag: the chat opens with voice mode asked for.
    onTab("manut");
    setCalling(true);
  };
  const row = place ? chats.find((c) => samePlace(placeOf(c), place)) : undefined;
  const cloudThread = page?.kind === "cloud" ? cloudChats.find((t) => t.id === page.thread) : undefined;
  // The drawer lists the workspace's chats after the Macs', each saying where it lives; with cloud chats beside them, a
  // Mac's chat says which Mac it is on even when there is only one.
  // A failed read of the chats says so in the drawer and offers to read again, and is not shown as no chats.
  const threadsFailed = reads.threads.state === "failed" ? reads.threads : null;
  const requestRemoveChat = (chat: RemovalChat, from: "drawer" | "more" = "drawer") => {
    if (!online) {
      toasts.say(removeChatEn.offline);
      return;
    }
    if (!workspaceId || !reads.owner || !removalApi) return;
    removeReturn.current = { from, chatId: chat.id };
    if (from === "drawer") setMenu(false);
    setRemoving({ workspace: workspaceId, person: workspace?.you ?? null, chat, from });
  };
  const requestShareChat = (chat: { readonly id: string; readonly title: string }, from: "drawer" | "more" = "drawer") => {
    if (!online) {
      toasts.say(shareChatEn.offline);
      return;
    }
    if (!workspaceId || !reads.owner || !shareApi) return;
    shareReturn.current = { from, chatId: chat.id };
    if (from === "drawer") setMenu(false);
    setSharing({ workspace: workspaceId, chat, from });
  };
  const closeShare = () => {
    const backTo = shareReturn.current;
    shareReturn.current = null;
    setSharing(null);
    if (backTo?.from === "more" && pageNow.current?.kind === "more") {
      refocus.current = { more: backTo.chatId };
    }
  };
  const closeRemove = () => {
    const backTo = removeReturn.current;
    removeReturn.current = null;
    setRemoving(null);
    if (backTo?.from === "more" && pageNow.current?.kind === "more") {
      refocus.current = { more: backTo.chatId };
    } else {
      // Choose the post-close focus target from the current layout (wide vs modal) so resizing while the sheet is open never drops focus.
      refocus.current = wideNow.current ? { sidebar: backTo?.chatId ?? null } : "menu";
    }
  };
  // Before clearing the Retry button or unmounting `gone` rows, move focus off either vanishing target onto a surviving
  // row in the same drawer or More section (leaving focus alone when it is already on a surviving control).
  const evacuateFocus = (gone: ReadonlySet<string>, clearRetry: boolean) => {
    const active = document.activeElement;
    if (!(active instanceof Element)) return;
    const retry = active.closest<HTMLElement>("[data-testid=phone-cloud-chats-retry], [data-testid=more-cloud-chats-retry]");
    const onRetry = clearRetry && retry !== null && (frame.current?.contains(retry) ?? false);
    const activeLi = active.closest<HTMLElement>(".pf-swipe");
    const activeCloudId = activeLi?.querySelector("[data-cloud]")?.getAttribute("data-cloud") ?? null;
    const onGoneRow = activeCloudId !== null && gone.has(activeCloudId);
    if (!onRetry && !onGoneRow) return;
    const origin = onRetry ? retry : activeLi;
    const isSurvivor = (el: Element) => {
      const li = el.closest(".pf-swipe");
      const id = li?.querySelector("[data-cloud]")?.getAttribute("data-cloud");
      return (!id || !gone.has(id)) && (!retry || !retry.contains(el));
    };
    const moreSection = origin?.closest<HTMLElement>("[data-testid=more-cloud-chats]") ?? null;
    if (moreSection) {
      const cloudSurvivor = [...moreSection.querySelectorAll<HTMLElement>("[data-cloud]:not(:disabled)")].find(isSurvivor);
      const survivor =
        cloudSurvivor ??
        frame.current?.querySelector<HTMLElement>("[data-testid=more-grid] button:not(:disabled)") ??
        title.current;
      if (survivor && !moreSection.closest("[inert]")) {
        survivor.focus();
        // When Retry starts a reload before rows mount, focus lands on a More tile immediately and `{ more: null }`
        // re-applies on commit (landing on a surviving cloud row if committed in that pass, or staying on the tile while loading).
        if (!cloudSurvivor) refocus.current = { more: null };
      } else {
        refocus.current = { more: null };
      }
      return;
    }
    const drawer = origin?.closest<HTMLElement>(".pf-drawer") ?? null;
    const cloudSurvivor = drawer
      ? [...drawer.querySelectorAll<HTMLElement>("[data-cloud]:not(:disabled)")].find(isSurvivor)
      : undefined;
    const survivor =
      cloudSurvivor ??
      (drawer
        ? [".pf-chat:not(:disabled)", ".pf-row:not(:disabled)"]
            .flatMap((q) => [...drawer.querySelectorAll<HTMLElement>(q)])
            .find(isSurvivor)
        : undefined);
    if (survivor && !drawer?.matches("[inert]")) {
      survivor.focus();
      // While `retryThreads()` is finishing its `"loading"` -> `"ok"` transition, cloud rows may not be in the DOM yet;
      // schedule sidebar focus so once the committed list arrives, focus lands on a surviving cloud row if one exists.
      if (!cloudSurvivor && wideNow.current) refocus.current = { sidebar: null };
    } else {
      refocus.current = wideNow.current ? { sidebar: null } : "menu";
    }
  };
  // Persists `{ person, workspace, chatId }` durably before step 3 leaves the device so a crash or kill leaves the outcome
  // recoverable across restarts. Rejects cleanly (preserving existing records and keeping `persistChain` healthy) if
  // hydration failed, capacity is full, or saving fails so Step 3 does not dispatch without durable tracking.
  const recordPendingBeforeStep3 = async (chatId: string, shop: string, person: string | null, attemptId?: string): Promise<boolean> => {
    const hydrated = await ensureHydrated();
    if (!hydrated) return false;
    let tracked = pendingMap.get(shop);
    const hadShop = tracked !== undefined;
    const prevPerson = tracked?.person ?? null;
    const prevItem = tracked?.ids.get(chatId);
    if (prevItem === undefined && snapshotPendingRemovals().length >= MAX_PENDING_REMOVALS) {
      return false;
    }
    if (!tracked) {
      tracked = { person, ids: new Map(), seq: 0 };
      pendingMap.set(shop, tracked);
    } else {
      tracked.person = person;
    }
    const prior: PriorTrackedItem | undefined =
      prevItem === undefined
        ? undefined
        : prevItem.prior ?? {
            stage: prevItem.stage,
            existsCount: prevItem.existsCount,
            ...(prevItem.confirmed !== undefined ? { confirmed: prevItem.confirmed } : {}),
          };
    const admissionToken = Symbol();
    const nextItem: TrackedItem = prior
      ? { stage: "pending", existsCount: 0, ownedBy: null, prior, admissionToken }
      : { stage: "pending", existsCount: 0, ownedBy: attemptId ?? null, admissionToken };
    tracked.ids.set(chatId, nextItem);
    const saved = await persistPendingRemovals();
    if (!saved) {
      const current = tracked.ids.get(chatId);
      if (current && current.stage !== "cleanup" && current.admissionToken === admissionToken) {
        if (prevItem !== undefined) {
          tracked.ids.set(chatId, prevItem);
          tracked.person = prevPerson;
        } else {
          tracked.ids.delete(chatId);
          if (!hadShop && tracked.ids.size === 0) pendingMap.delete(shop);
          else if (hadShop) tracked.person = prevPerson;
        }
      }
      syncPendingShops();
      return false;
    }
    syncPendingShops();
    return true;
  };
  const clearPendingNotApplied = (chatId: string, shop: string, attemptId?: string) => {
    const tracked = pendingMap.get(shop);
    if (!tracked) return;
    const item = tracked.ids.get(chatId);
    if (!item || item.stage === "cleanup") return;
    if (attemptId && item.ownedBy === attemptId) {
      tracked.ids.delete(chatId);
      if (tracked.ids.size === 0) pendingMap.delete(shop);
    } else if (item.prior) {
      tracked.ids.set(chatId, { ...item.prior, ownedBy: null });
    } else {
      return;
    }
    syncPendingShops();
    void persistPendingRemovals();
  };
  // After an unconfirmed step 3 the server may or may not have deleted the chat. Uncertainty stays per workspace and chat
  // across workspace switches, failed reads, and restarts, and only `404 thread_not_found` from `GET /v1/web/chat/threads/{id}?shop=`
  // proves the chat is gone (never absence from the capped 500-thread list). A `200` keeps `"pending"` up to
  // MAX_STILL_LISTED_READS (3) checks and then shifts to `"watch"` (dropping the Retry notice while still probing on future
  // refreshes, switches, reconnects, and restarts); offline/5xx keeps `"pending"` until settled or sign-out/owner-loss.
  const reconcileUncertain = async (shop: string, add?: { id: string; person: string | null }, refreshList = true) => {
    let tracked = pendingMap.get(shop);
    if (!tracked) {
      if (!add) return;
      tracked = { person: add.person, ids: new Map(), seq: 0 };
      pendingMap.set(shop, tracked);
    } else if (add) {
      tracked.person = add.person;
    }
    if (add) {
      const existing = tracked.ids.get(add.id);
      if (existing?.stage === "cleanup" && existing.confirmed === true) {
        // Concurrent probe already confirmed deletion; keep `"cleanup"` and let `retryCleanup` finish erasure.
      } else if (!existing || existing.stage !== "pending") {
        tracked.ids.set(add.id, { stage: "pending", existsCount: 0, ownedBy: null });
      } else {
        tracked.ids.set(add.id, { stage: "pending", existsCount: existing.existsCount, ownedBy: null });
      }
    }
    retryCleanup(shop);
    const probeIds = [...tracked.ids.entries()].filter(([, v]) => v.stage === "pending" || v.stage === "watch").map(([id]) => id);
    if (probeIds.length === 0) return;
    syncPendingShops();
    if (add) void persistPendingRemovals();
    const mySeq = ++tracked.seq;
    const checkAll = Promise.all(probeIds.map(async (id) => [id, await reads.checkThread(shop, id)] as const));
    const [listOk, checked] = refreshList ? await Promise.all([reads.retryThreads(), checkAll]) : [true, await checkAll];
    if (
      !frameMounted.current ||
      workspaceNow.current !== shop ||
      pendingMap.get(shop) !== tracked ||
      tracked.seq !== mySeq
    ) {
      return;
    }
    const gone: string[] = [];
    for (const [id, status] of checked) {
      const item = tracked.ids.get(id);
      if (!item || item.stage === "cleanup") continue;
      if (status === "gone") {
        tracked.ids.set(id, { stage: "cleanup", existsCount: item.existsCount, confirmed: true, ownedBy: null });
        gone.push(id);
      } else if (status === "exists") {
        if (item.stage === "pending") {
          const nextCount = item.existsCount + 1;
          if (nextCount >= MAX_STILL_LISTED_READS) {
            tracked.ids.set(id, { ...item, stage: "watch", existsCount: MAX_STILL_LISTED_READS });
          } else {
            tracked.ids.set(id, { ...item, stage: "pending", existsCount: nextCount });
          }
        }
      }
    }
    const hasPendingLeft = [...tracked.ids.values()].some((v) => v.stage === "pending");
    evacuateFocus(new Set(gone), !hasPendingLeft && listOk);
    syncPendingShops();
    void persistPendingRemovals();
    if (gone.length === 0) return;
    setRemovedThreads((was) => {
      const next = new Map(was);
      const set = new Set(next.get(shop) ?? []);
      for (const id of gone) set.add(id);
      next.set(shop, set);
      return next;
    });
    // Erasing clears the whole offline copy once for every chat confirmed gone, only if this workspace still owns it,
    // retaining the `"cleanup"` record until erasure succeeds or another workspace/person owns the copy.
    eraseOfflineCopy(shop, tracked.person, true, gone);
    const open = pageNow.current;
    // A sheet for another chat stays up to receive its own answer; only the sheet of the chat being left closes.
    if (open?.kind === "cloud" && gone.includes(open.thread)) moveTo(rootOf<Page>({ kind: "manut" }), removingNow.current !== null && removingNow.current.chat.id !== open.thread);
  };
  reconcileRef.current = reconcileUncertain;
  const handleChatRemoved = (id: string) => {
    const currentRemoving = removingNow.current;
    const currentPage = pageNow.current;
    const shop = currentRemoving?.workspace ?? workspaceNow.current;
    const from = currentRemoving?.from ?? removeReturn.current?.from ?? "drawer";
    const person =
      currentRemoving?.person ??
      (shop !== null ? accessNow.current.knownWorkspaces?.find((w) => w.id === shop)?.you : undefined) ??
      workspace?.you ??
      null;
    removeReturn.current = null;
    setRemoving(null);
    if (shop !== null) {
      setRemovedThreads((was) => {
        const next = new Map(was);
        const set = new Set(next.get(shop) ?? []);
        set.add(id);
        next.set(shop, set);
        return next;
      });
      // A step 3 that now confirms the removal moves that chat to `"cleanup"` so retry never double-erases on doubt,
      // while retaining the durable record until local offline cleanup completes (never restaging if already retired).
      const tracked = pendingMap.get(shop);
      const prevItem = tracked?.ids.get(id);
      if (tracked && prevItem) {
        tracked.ids.set(id, { stage: "cleanup", existsCount: prevItem.existsCount, confirmed: true, ownedBy: null });
        syncPendingShops();
        void persistPendingRemovals();
        if (cleaningInFlight.current.has(shop)) cleanupQueued.current.add(shop);
        else eraseOfflineCopy(shop, person, true, [id]);
      }
    }
    haptics?.notification("success");
    toasts.say(removeChatEn.removed);
    if (currentPage?.kind === "cloud" && currentPage.thread === id) {
      moveTo(rootOf<Page>({ kind: "manut" }));
    } else if (from === "more" && currentPage?.kind === "more") {
      refocus.current = { more: null };
    } else {
      refocus.current = wideNow.current ? { sidebar: null } : "menu";
    }
  };
  // Handles a step-3 reply that resolved after the sheet unmounted (e.g. owner access ended or workspace switched mid-flight).
  const handleBackgroundRemoved = (id: string, shop: string, person: string | null) => {
    if (!frameMounted.current) return;
    const tracked = pendingMap.get(shop);
    const prevItem = tracked?.ids.get(id);
    if (tracked && prevItem) {
      tracked.ids.set(id, { stage: "cleanup", existsCount: prevItem.existsCount, confirmed: true, ownedBy: null });
      syncPendingShops();
      void persistPendingRemovals();
      if (cleaningInFlight.current.has(shop)) cleanupQueued.current.add(shop);
      else eraseOfflineCopy(shop, person, true, [id]);
    }
    const { session: hasSession, sessionOver: isOver, knownWorkspaces: workspacesNow } = accessNow.current;
    const ownerStillValid = workspacesNow === null || workspacesNow.some((w) => w.id === shop && w.role === "owner");
    if (!hasSession || isOver || !ownerStillValid) return;
    if (workspaceNow.current === shop) evacuateFocus(new Set([id]), false);
    setRemovedThreads((was) => {
      const next = new Map(was);
      const set = new Set(next.get(shop) ?? []);
      set.add(id);
      next.set(shop, set);
      return next;
    });
    if (pageNow.current?.kind === "cloud" && pageNow.current.thread === id) {
      moveTo(rootOf<Page>({ kind: "manut" }), removingNow.current !== null && removingNow.current.chat.id !== id);
    }
  };
  const handleBackgroundUncertain = (id: string, shop: string, person: string | null) => {
    if (!frameMounted.current) return;
    const { session: hasSession, sessionOver: isOver, knownWorkspaces: workspacesNow } = accessNow.current;
    const ownerStillValid = workspacesNow === null || workspacesNow.some((w) => w.id === shop && w.role === "owner");
    if (!hasSession || isOver || !ownerStillValid) {
      let tracked = pendingMap.get(shop);
      if (!tracked) {
        tracked = { person, ids: new Map(), seq: 0 };
        pendingMap.set(shop, tracked);
      }
      const prevItem = tracked.ids.get(id);
      tracked.ids.set(id, { stage: "cleanup", existsCount: prevItem?.existsCount ?? 0, confirmed: prevItem?.confirmed ?? false, ownedBy: null });
      syncPendingShops();
      void persistPendingRemovals();
      if (cleaningInFlight.current.has(shop)) cleanupQueued.current.add(shop);
      else eraseOfflineCopy(shop, person, false, [id]);
      return;
    }
    let tracked = pendingMap.get(shop);
    if (!tracked) {
      tracked = { person, ids: new Map(), seq: 0 };
      pendingMap.set(shop, tracked);
    } else {
      tracked.person = person;
    }
    const existing = tracked.ids.get(id);
    if (existing?.stage === "cleanup" && existing.confirmed === true) {
      retryCleanup(shop, true);
      return;
    }
    if (!existing || existing.stage !== "pending") {
      tracked.ids.set(id, { stage: "pending", existsCount: 0, ownedBy: null });
    } else {
      tracked.ids.set(id, { stage: "pending", existsCount: existing.existsCount, ownedBy: null });
    }
    syncPendingShops();
    void persistPendingRemovals();
  };
  const hasPendingShop = (id: string | null) =>
    id !== null && [...(pendingMap.get(id)?.ids.values() ?? [])].some((v) => v.stage === "pending");
  const retryCloudThreads = (confirm?: { shop: string; id: string }) => {
    const shop = confirm?.shop ?? workspaceId;
    if (!pendingHydratedRef.current) {
      const startedShop = shop;
      void ensureHydrated().then((ok) => {
        if (!frameMounted.current) return;
        const activeShop = workspaceNow.current;
        if (startedShop !== activeShop) return;
        if (!ok) {
          if (!confirm) {
            if (!hasPendingShop(activeShop)) evacuateFocus(new Set(), true);
            void retryThreadsRef.current();
          }
          return;
        }
        if (retireDirtyRef.current) void flushPendingRetire();
        if (confirm && activeShop !== null) {
          const person = accessNow.current.knownWorkspaces?.find((w) => w.id === activeShop)?.you ?? null;
          void reconcileUncertain(activeShop, { id: confirm.id, person }, true);
          return;
        }
        if (activeShop !== null) {
          retryCleanup(activeShop, true);
          const entry = pendingMap.get(activeShop);
          const hasProbeable = entry ? [...entry.ids.values()].some((v) => v.stage === "pending" || v.stage === "watch") : false;
          if (hasProbeable) {
            void reconcileUncertain(activeShop, undefined, true);
            return;
          }
        }
        if (!hasPendingShop(activeShop)) evacuateFocus(new Set(), true);
        void retryThreadsRef.current();
      });
      return;
    }
    if (retireDirtyRef.current) void flushPendingRetire();
    if (confirm && shop !== null) {
      const person = knownWorkspaces?.find((w) => w.id === shop)?.you ?? workspace?.you ?? null;
      void reconcileUncertain(shop, { id: confirm.id, person }, true);
      return;
    }
    if (shop !== null) {
      retryCleanup(shop, true);
      const entry = pendingMap.get(shop);
      const hasProbeable = entry ? [...entry.ids.values()].some((v) => v.stage === "pending" || v.stage === "watch") : false;
      if (hasProbeable) {
        void reconcileUncertain(shop, undefined, true);
        return;
      }
    }
    if (!hasPendingShop(shop)) evacuateFocus(new Set(), true);
    void reads.retryThreads();
  };
  const pendingHere = workspaceId !== null && pendingShops.has(workspaceId);
  const cloudList =
    showReads && (cloudChats.length > 0 || threadsFailed || pendingHere)
      ? {
          where: cloudReadsEn.inCloud,
          chats: cloudChats,
          ...(reads.owner && removalApi ? { remove: requestRemoveChat, offline: !online } : {}),
          ...(reads.owner && shareApi ? { share: requestShareChat, offline: !online } : {}),
          ...(threadsFailed ? { failed: { text: threadsFailed.offline ? cloudReadsEn.offline : cloudReadsEn.failed, retryLabel: cloudReadsEn.retry, retry: () => retryCloudThreads() } } : {}),
          ...(!threadsFailed && pendingHere ? { pending: { text: cloudReadsEn.removalUnsettled, retryLabel: cloudReadsEn.retry, retry: () => retryCloudThreads() } } : {}),
        }
      : null;
  const markWhere = multi || cloudList !== null;
  // The Manut tab on a signed-in phone is a chat too: the lifelong conversation, under the floating title (items 341e, 342c).
  const chatLike = page?.kind === "chat" || page?.kind === "cloud" || cloudManut;
  const controlPage = page?.kind === "scheduled" || page?.kind === "customize" || page?.kind === "sites" || page?.kind === "data";
  const heading =
    page?.kind === "chat"
      ? ((view?.phase === "paired" && view.open?.view.chat === page.place.chat ? view.open.view.title : "") || row?.row.title || "")
      : page?.kind === "cloud"
        ? (cloudThread?.title ?? "")
      : page?.kind === "needs"
        ? f["phone.needsYou"]
        : page?.kind === "more"
          ? f["phone.more"]
          : page?.kind === "mac"
            ? f["phone.yourMac"]
          : page?.kind === "scheduled"
            ? (s.controls?.scheduled ?? "")
          : page?.kind === "customize"
            ? (s.controls?.customize ?? "")
          : page?.kind === "sites"
            ? (s.sites?.sites ?? "")
          : page?.kind === "data"
            ? (s.data?.data ?? "")
          : page?.kind === "new"
            ? f["phone.newChat"]
            : page?.kind === "home"
              ? f["phone.home"]
              : f["phone.manut"];

  let content: ReactNode;
  if (page === null) {
    content = (
      <div className="pf-scroll">
        <div className="pf-page">
          <Skeleton label={m.loadingChats} lines={["100%", "72%", "48%"]} />
        </div>
      </div>
    );
  } else if (page.kind === "chat") {
    content = remote ? (
      <ChatPage key={`${page.place.host}\n${page.place.chat}`} s={s} words={f} remote={remote} place={page.place} now={now} companion={isCompanion(page.place.chat)} {...(onManut ? { call: { on: calling, set: setCalling } } : {})} />
    ) : (
      <div className="pf-scroll" />
    );
  } else if (page.kind === "cloud") {
    content =
      showReads && session && workspace && (page.workspace === undefined || page.workspace === workspace.id) ? (
        <CloudChatPage
          key={`${workspace.id}\n${page.thread}`}
          client={session.client}
          workspace={workspace}
          thread={page.thread}
          title={cloudThread?.title ?? ""}
          w={cloudWords}
          s={s}
          manut={f["phone.manut"]}
          now={now}
          offline={copy}
          keepWords={keepWords}
          reason={offlineEn.reason}
          ended={ended}
          clock={clock}
        />
      ) : (
        // The session ended under this chat (a read answered 401 and the account check found it signed out): say so, and
        // Back or the tabs lead on, rather than a blank page with no title (CodeRabbit on #571).
        <div className="pf-scroll">
          <div className="pf-page">
            <p className="hint" role="status" data-testid="cloud-signed-out">
              {cloudReadsEn.signedOutChat}
            </p>
          </div>
        </div>
      );
  } else if (page.kind === "home") {
    const feed = showReads && words.feed ? <FeedCard feed={reads.feed} words={words.feed} w={cloudReadsEn} s={s} now={now} retry={() => void reads.retry()} pinned={brief?.id} partial={reads.feedPartial}
      open={{ has: { settings: sw != null }, go: (place) => (place === "settings" ? openSettings() : go({ kind: place })) }} /> : null;
    // A request in both listings was settled between the two reads, so the recent record is the true one and the open one is not
    // counted. The match is on workspace and request id, not revision, as in the Manut thread.
    const settledNow = new Set(
      cloudNeedsState.needs?.ok
        ? [...cloudNeedsState.needs.settledIds, ...cloudNeedsState.needs.recent.map((one) => `${one.shop.id}/${one.approval.record.request.id}`)]
        : [],
    );
    const waiting = showReads && cloudNeedsState.needs?.ok ? cloudNeedsState.needs.asks.filter((one) => !settledNow.has(`${one.shop.id}/${one.approval.record.request.id}`)) : [];
    const first = waiting[0] ? (detailOf(waiting[0].approval.record.request).text ?? cloudReadsEn.waiting) : "";
    const cloudNeeds = waiting.length > 0 ? { count: waiting.length, title: first, open: () => go({ kind: "manut" }) } : null;
    // The brief's card goes to Manut's updates under the deck, where it is the newest line among the rest.
    const openFeed = () => {
      const heading = frame.current?.querySelector<HTMLElement>("#pf-feed-title");
      heading?.scrollIntoView?.({ block: "start" });
      heading?.focus();
    };
    const briefShown = brief ? { card: brief, dismiss: () => setDismissed(dismissBrief(brief.id, undefined, dismissed)) } : null;
    // A request list that failed or is still being read is not an empty one: Home says so, with the way to read it again, and
    // promises all clear only after a read that came back empty (CodeRabbit on #571).
    const asksUnread = cloudOn && !readInFull(cloudNeedsState.needs);
    const asksFailed =
      cloudOn && cloudNeedsState.needs !== null && (!cloudNeedsState.needs.ok || cloudNeedsState.needs.problems.length > 0 || cloudNeedsState.needs.unreadable > 0)
        ? { offline: !cloudNeedsState.needs.ok && cloudNeedsState.needs.why === "offline" }
        : null;
    // Project the Thai-first workspace Home chat context (UX H01, #1150) for the active cloud workspace or local Mac host.
    const phoneShopId = workspace?.id ?? (machines.entries[0]?.id ? `mac:${machines.entries[0].id}` : "local");
    const firstMacView = machines.entries[0]?.remote.view;
    const firstMacName = firstMacView?.phase === "paired" ? firstMacView.machine?.status.name : undefined;
    const phoneShopName = workspace?.name ?? firstMacName ?? f["phone.home"];
    const phoneDisambiguator = workspace
      ? mobileShopDisambiguator(
          workspace.id,
          workspace.name,
          workspaces.map((w) => ({ id: w.id, name: w.name })),
        )
      : null;
    const macWaitingCount = chats.filter((c) => c.row.state === "needs_you").length;
    const totalWaiting = waiting.length + macWaitingCount;
    const activeChat = chats[0] ?? null;
    const hasReturning = Boolean(totalWaiting > 0 || activeChat || briefShown);
    const liveWorkspaceContext: MobileHomeContext = {
      scope: {
        shopId: phoneShopId,
        shopName: phoneShopName,
        role: workspace?.role === "helper" ? "helper" : "owner",
        refreshSeq: Math.floor(now / 1000),
        refreshedAt: now,
        status: !online ? "stale" : asksFailed ? "failed" : hasReturning ? "live" : "empty",
        disambiguator: phoneDisambiguator,
      },
      counts: {
        waitingJobs: totalWaiting + chats.filter((c) => c.row.state === "working").length,
        openDecisions: totalWaiting,
        unreadResults: briefShown ? 1 : 0,
      },
      kind: hasReturning ? "returning" : "empty",
      currentThread: activeChat
        ? {
            title: activeChat.row.title,
            target: { shopId: phoneShopId, chatKey: activeChat.row.chat },
            onOpen: () => go({ kind: "chat", place: placeOf(activeChat) }, true),
          }
        : briefShown
          ? {
              title: f["phone.manut"],
              target: { shopId: phoneShopId, chatKey: "manut" },
              onOpen: () => go({ kind: "manut" }),
            }
          : null,
      signedReply: briefShown ? { senderName: f["phone.manut"], excerpt: mobileSafeExcerpt(briefShown.card.text) } : null,
      nextAction:
        totalWaiting > 0
          ? { label: f["phone.needsYou"], onRun: () => (cloudNeeds ? cloudNeeds.open() : go({ kind: "needs" })) }
          : activeChat
            ? { label: activeChat.row.title, onRun: () => go({ kind: "chat", place: placeOf(activeChat) }, true) }
            : null,
      reviewRoute: {
        label: f["phone.needsYou"],
        count: totalWaiting,
        onOpen: () => (waiting.length > 0 && macWaitingCount === 0 ? go({ kind: "manut" }) : go({ kind: "needs" })),
      },
      starter: hasReturning
        ? null
        : {
            label: f["phone.home"],
            text: f["phone.askAnything"],
            onPick: () => go({ kind: "manut" }),
          },
      destinations: {
        navLabel: `${phoneShopName} · ${f["phone.home"]}`,
        onChat: () => go({ kind: "home" }),
        onJobs: () => go({ kind: "needs" }),
        onResults: () => (briefShown ? openFeed() : go({ kind: "manut" })),
        onCode: () => go({ kind: "more" }),
        codeLabel: "Code",
      },
      retainedNotice: !online || asksFailed ? (asksFailed?.offline || !online ? cloudReadsEn.offline : cloudReadsEn.failed) : null,
    };
    latestLiveHome.current = !online || asksFailed ? null : liveWorkspaceContext;
    const phoneWorkspaceContext = sessionOver
      ? null
      : resolveMobileHomeContext({
          shopId: phoneShopId,
          switching: false,
          offline: !online || Boolean(asksFailed?.offline),
          refreshFailed: Boolean(asksFailed && !asksFailed.offline),
          live: liveWorkspaceContext,
          retainedNotice: !online || asksFailed ? (asksFailed?.offline || !online ? cloudReadsEn.offline : cloudReadsEn.failed) : null,
          retainedAt: now,
          persist: false,
        });
    const unread = asksFailed ? (
      <div className="pf-flat" data-testid="cloud-asks-failed">
        <p className="hint" role="status">{asksFailed.offline ? cloudReadsEn.offline : cloudReadsEn.failed}</p>
        <Button kind="secondary" onClick={() => void cloudNeedsState.retry()}>
          {cloudReadsEn.retry}
        </Button>
      </div>
    ) : null;
    content = (
      <PhoneHome s={s} words={f} machines={machines} chats={chats} multi={multi} settled={settled} now={now} go={go}
        feed={unread ? <>{unread}{feed}</> : feed} cloudNeeds={cloudNeeds} cloudUnread={asksUnread} brief={briefShown} openFeed={openFeed}
        workspaceContext={phoneWorkspaceContext} />
    );
  } else if (page.kind === "needs") {
    content = <NeedsPage s={s} words={f} machines={machines} chats={chats} multi={multi} settled={settled} now={now} go={go} />;
  } else if (page.kind === "more") {
    // What exists now, and nothing that does not: Needs you, owner-only live controls when signed in as owner, and Your Mac.
    // A tile the person may not use (helper workspace, signed out, Practice) is left out, never greyed.
    const tiles: MoreTile[] = [
      {
        id: "needs",
        title: f["phone.needsYou"],
        hue: "arm",
        icon: <NeedsIcon />,
        ...(waitingCount > 0 ? { badge: waitingCount, name: fill(f["phone.needsYouCount"], { count: waitingCount }) } : {}),
        open: () => go({ kind: "needs" }, true),
      },
      ...(controls.owns && controls.bundle?.scheduled && s.controls
        ? ([{ id: "scheduled", title: s.controls.scheduled, hue: "mali", icon: <ScheduledIcon />, open: () => go({ kind: "scheduled" }, true) }] satisfies MoreTile[])
        : []),
      ...(controls.owns && controls.bundle?.customize && s.controls
        ? ([{ id: "customize", title: s.controls.customize, hue: "ploy", icon: <CustomizeIcon />, open: () => go({ kind: "customize" }, true) }] satisfies MoreTile[])
        : []),
      ...(controls.owns && controls.bundle?.sites && s.sites
        ? ([{ id: "sites", title: s.sites.sites, hue: "t1", icon: <LockIcon />, open: () => go({ kind: "sites" }, true) }] satisfies MoreTile[])
        : []),
      { id: "machines", title: f["phone.yourMac"], hue: "kit", icon: <MacIcon />, open: () => go({ kind: "mac" }, true) },
    ];
    const moreCloud: MoreCloudChats | null = cloudList
      ? {
          ...cloudList,
          heading: f["phone.chats"],
          actionsLabel: f["phone.chatActions"],
          ...(workspaceId !== null ? { workspace: workspaceId } : {}),
          open: (id) => go({ kind: "cloud", thread: id }, true),
          ...(reads.owner && removalApi ? { remove: (chat) => requestRemoveChat(chat, "more") } : {}),
          ...(reads.owner && shareApi ? { share: (chat) => requestShareChat(chat, "more") } : {}),
          // On tablet the sidebar Drawer is already visible beside More and announces failed/pending status once.
          announceStatus: !wide,
        }
      : null;
    content = <MoreHub words={moreWordsOf(f)} tiles={tiles} cloud={moreCloud} />;
  } else if (page.kind === "scheduled" && controls.bundle?.scheduled && s.controls) {
    content = (
      <div className="pf-scroll">
        <div className="pf-page" style={{ overflowWrap: "anywhere" }}>
          <ScheduledPage key={workspace?.id} words={s.controls} api={controls.bundle.scheduled} />
        </div>
      </div>
    );
  } else if (page.kind === "customize" && controls.bundle?.customize && s.controls) {
    content = (
      <div className="pf-scroll">
        <div className="pf-page" style={{ overflowWrap: "anywhere" }}>
          <CustomizePage key={workspace?.id} words={s.controls} api={controls.bundle.customize} />
        </div>
      </div>
    );
  } else if (page.kind === "sites" && controls.bundle?.sites && s.sites) {
    content = (
      <div className="pf-scroll">
        <div className="pf-page" style={{ overflowWrap: "anywhere" }}>
          <SitesPage key={workspace?.id} words={s.sites} api={controls.bundle.sites} now={clock} />
        </div>
      </div>
    );
  } else if (page.kind === "data" && controls.bundle?.data && s.data) {
    content = (
      <div className="pf-scroll">
        <div className="pf-page" style={{ overflowWrap: "anywhere" }}>
          <DataPage key={workspace?.id ?? "account-only"} words={s.data} api={controls.bundle.data} />
        </div>
      </div>
    );
  } else if (page.kind === "mac") {
    content = <MorePage machines={machines} now={clock} />;
  } else if (page.kind === "new") {
    content = <NewPage m={m} machines={machines} done={() => go({ kind: "manut" })} message={page.message} />;
  } else if (cloudManut && workspace) {
    // Rendered in the persistent `companion-slot` below so switching tabs never drops an in-flight send or scroll position.
    content = null;
  } else {
    // `patient` ends the wait for the first page and nothing else: the loading lines follow the Macs' lists, however late.
    content = <ManutPage s={s} words={f} machines={machines} chats={chats} multi={multi} settled={settled} now={now} go={go} />;
  }

  const sheetAskView = sheetView?.phase === "paired" && sheetView.open ? sheetView.open.view.asks.find((a) => a.id === sheet?.ask) : undefined;
  const unsupportedShellNotice = renderUnsupportedNotice(true);
  const offlineBanner =
    cloudOn && !online ? (
      <div className="pf-notes" data-testid="phone-cloud-offline">
        <div className="banner warn" role="status">
          <span className="grow">{appS.offlineBody}</span>
        </div>
      </div>
    ) : null;
  const shellNotes =
    unsupportedShellNotice || bar || offlineBanner ? (
      <>
        {unsupportedShellNotice}
        {bar}
        {offlineBanner}
      </>
    ) : undefined;
  const charactersSection = canShowCharacters ? (
    <CharacterPicker
      variant="drawer"
      words={charWords}
      characters={characters}
      activeId={activeCharId}
      onSelect={(id) => {
        setActiveCharId(id);
        closeMenu();
        go({ kind: "manut" });
      }}
      onAdd={() => {
        closeMenu();
        setCharSheet({ editing: null });
      }}
      onEdit={(c) => {
        closeMenu();
        setCharSheet({ editing: c });
      }}
    />
  ) : undefined;
  const activeRemove = removeLeaving.value;
  const activeShare = shareLeaving.value;
  return (
    <MobileHostProvider host={shellHost}>
    <MobileShell
      words={shellWords}
      tab={stack ? tabOf(stack[0], pinnedIds) : null}
      onTab={onTab}
      pinnable={canOpenPin}
      // A chat has no bar: its name floats at the top centre over the one blur the thread scrolls under (item 338).
      title={
        page?.kind === "chat" ? (
          <ChatTitle companion={isCompanion(page.place.chat)} name={f["phone.manut"]} title={heading} />
        ) : chatLike ? (
          <ChatTitle
            companion={cloudManut}
            name={f["phone.manut"]}
            title={heading}
            character={cloudManut && activeChar ? { name: activeChar.name, look: lookOf(activeChar.look) } : null}
          />
        ) : (
          heading
        )
      }
      float={chatLike}
      titleRef={title}
      back={back}
      menu={modal ? { open: menu, controls: drawerId, onOpen: () => setMenu(true) } : null}
      action={
        // Home's top right is Voice (item 346b), where voice can talk to the Manut chat; a Manut chat's is Call. Elsewhere it is
        // New chat, which is also in the drawer and More and is Home's pill.
        page?.kind === "home" && voiceFromHome ? (
          <Button kind="icon" label={voiceWords.voice} className="ps-round" onClick={startVoice} testId="home-voice">
            <VoiceIcon />
          </Button>
        ) : callHere ? (
          <Button kind="icon" label={calling ? voiceWords.endCall : voiceWords.call} className="ps-round" aria-pressed={calling} onClick={() => setCalling(!calling)} testId="chat-call">
            <CallIcon />
          </Button>
        ) : page?.kind === "cloud" && shareApi && cloudThread ? (
          // The owner's Share for the open cloud chat (item 331d), where the desktop offers Share; a helper has no `shareApi`.
          <Button kind="icon" label={shareChatEn.share} className="ps-round" onClick={() => requestShareChat({ id: cloudThread.id, title: cloudThread.title })} testId="chat-share">
            <ShareIcon />
          </Button>
        ) : page?.kind === "more" ? (
          <MoreAction words={moreWordsOf(f)} />
        ) : canStart && !chatLike && !controlPage ? (
          <Button kind="icon" label={f["phone.newChat"]} className="ps-round" onClick={() => go({ kind: "new" })} testId="phone-new">
            <NewChatIcon />
          </Button>
        ) : null
      }
      pinned={pinnedTabs}
      practice={pill}
      // Home's composer pill, or its one line saying why there is none, sits in the shell's slot above the tab bar. No other
      // page has one yet (the chat keeps its own foot until item 338).
      pill={page?.kind === "more" && (sw || onSearch) ? <MorePill words={moreWordsOf(f)} /> : page?.kind === "home" && entries.length > 0 ? <HomeComposer words={f} state={composerState(canStart)} mic={voice != null} onStart={(message) => go(message === undefined ? { kind: "new" } : { kind: "new", message })} /> : null}
      notes={shellNotes}
      keyboard={keyboard}
      wide={wide}
      modal={modalOpen}
      rootRef={frameRef}
      rootProps={edge}
      sidebar={<Drawer m={m} words={f} chats={chats} partial={partial} cloud={cloudList} charactersSection={charactersSection} page={page} now={now} canStart={canStart} multi={markWhere} go={go} modal={false} open close={closeMenu} id={drawerId} inert={sheetOn || removeOn || shareOn || charOn} />}
      drawer={<Drawer m={m} words={f} chats={chats} partial={partial} cloud={cloudList} charactersSection={charactersSection} page={page} now={now} canStart={canStart} multi={markWhere} go={go} modal open={menu} close={closeMenu} id={drawerId} panelRef={drawerPanelRef} scrimRef={drawerScrimRef} />}
      overlay={
        <>
          <ChatsPartialStatus partial={partial} hosts={hostsPartial} words={f} />
          {sheet && sheetRemote && sheetView?.phase === "paired" && sheetView.open && sheetAskView?.kind === "approval" && (
            <AskSheet
              key={sheetKey(sheet.place, sheet.ask)}
              m={m}
              words={f}
              ask={sheetAskView}
              state={sheetView.open.asks.get(sheet.ask) ?? null}
              remote={sheetRemote}
              live={chatLive(sheetView)}
              close={closeSheet}
            />
          )}
          {activeRemove && (
            <RemoveChatSheet
              key={`${removeLeaving.seq}\n${activeRemove.removing.workspace}\n${activeRemove.removing.chat.id}`}
              chat={activeRemove.removing.chat}
              workspace={activeRemove.removing.workspace}
              api={activeRemove.api}
              online={online}
              leaving={removeLeaving.leaving}
              onExited={removeLeaving.finish}
              onRemoved={handleChatRemoved}
              onBeforeRemove={(id, shop, attemptId) => recordPendingBeforeStep3(id, shop, activeRemove.removing.person, attemptId)}
              onRemoveNotApplied={(id, shop, attemptId) => clearPendingNotApplied(id, shop, attemptId)}
              onBackgroundRemoved={(id, shop) => handleBackgroundRemoved(id, shop, activeRemove.removing.person)}
              onUncertain={() => retryCloudThreads({ shop: activeRemove.removing.workspace, id: activeRemove.removing.chat.id })}
              onBackgroundUncertain={(id, shop) => handleBackgroundUncertain(id, shop, activeRemove.removing.person)}
              onSessionEnded={(reason) => void ended(reason === "signed_out" ? "signed_out" : "session_ended")}
              fallbackFocus={() =>
                activeRemove.removing.from === "more" && pageNow.current?.kind === "more"
                  ? (frame.current?.querySelector<HTMLElement>(
                      "[data-testid=more-cloud-chats] [data-cloud]:not(:disabled), [data-testid=more-cloud-chats-retry]:not(:disabled), [data-testid=more-grid] button:not(:disabled)",
                    ) ?? title.current)
                  : (frame.current?.querySelector<HTMLElement>(
                      wideNow.current ? ".pf-drawer.side .pf-row:not(:disabled)" : "[data-menu], [data-testid=shell-back]",
                    ) ?? title.current)
              }
              close={closeRemove}
            />
          )}
          {activeShare && (
            <ShareChatSheet
              key={`${shareLeaving.seq}\n${activeShare.sharing.workspace}\n${activeShare.sharing.chat.id}`}
              chat={activeShare.sharing.chat}
              workspace={activeShare.sharing.workspace}
              api={activeShare.api}
              online={online}
              leaving={shareLeaving.leaving}
              onExited={shareLeaving.finish}
              onSessionEnded={(reason) => void ended(reason)}
              fallbackFocus={() =>
                activeShare.sharing.from === "more" && pageNow.current?.kind === "more"
                  ? (frame.current?.querySelector<HTMLElement>(
                      "[data-testid=more-cloud-chats] [data-cloud]:not(:disabled), [data-testid=more-cloud-chats-retry]:not(:disabled), [data-testid=more-grid] button:not(:disabled)",
                    ) ?? title.current)
                  : (frame.current?.querySelector<HTMLElement>(
                      wideNow.current ? ".pf-drawer.side .pf-row:not(:disabled)" : "[data-menu], [data-testid=shell-back]",
                    ) ?? title.current)
              }
              close={closeShare}
            />
          )}
          {sw && settingsLeaving.value && (
            <SettingsSheet
              key={`settings-${settingsLeaving.seq}`}
              words={sw}
              m={m}
              host={controls.settingsHost}
              machines={machines}
              practice={practice ? { exit: practiceNote?.exit } : null}
              leaving={settingsLeaving.leaving}
              onExited={settingsLeaving.finish}
              close={closeTop}
            />
          )}
          {sw && top === "search" && <SearchOverlay words={sw} sources={searchSourcesOf(machines, chats, { multi, canStart, go })} close={closeTop} />}
          {charSheet && (
            <CharacterSheet
              initial={charSheet.editing}
              editable={practice || reads.owner}
              words={charWords}
              onClose={() => setCharSheet(null)}
              onSave={savePhoneCharacter}
              onDelete={deletePhoneCharacter}
            />
          )}
          <ToastShelf notes={toasts.notes} onGone={toasts.gone} />
        </>
      }
    >
      {cloudOn && session && page !== null && (
        // Keeps the lifelong Manut thread mounted while signed in so switching to Home, More, or a specialist panel never
        // drops an in-flight send, failed retry, attached file, composer draft, or scroll position (item 342c, UX C03 #1157).
        <div style={{ display: cloudManut && !specialistDetail ? "contents" : "none" }} data-testid="companion-slot">
          <SpecialistFollowProvider value={specialistFollowCtx}>
            <PhoneManutThread
              s={appS}
              client={session.client}
              workspaces={workspaces}
              needsState={cloudNeedsState}
              live={cloudLive}
              visible={cloudManut && !specialistDetail}
              now={now}
              briefs={cloudBriefs}
              offline={copy}
              offlineWorkspaceId={workspace?.id ?? null}
              keepWords={keepWords}
              reason={offlineEn.reason}
              ended={ended}
              clock={clock}
              call={{ on: calling && cloudManut && !specialistDetail, set: setCalling }}
              onCanSend={onCloudCanSend}
              characterId={activeCharId}
            />
          </SpecialistFollowProvider>
        </div>
      )}
      {specialistDetail ? (
        <section className="pf-scroll" role="region" aria-label={specialistDetail.displayName} data-testid="phone-specialist-panel">
          <div className="pf-page" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              <button
                ref={specialistBackRef}
                type="button"
                className="btn"
                style={{ minHeight: 44, minWidth: 44 }}
                onClick={closeSpecialistPanel}
                data-testid="phone-specialist-back"
              >
                {`Back to ${specialistDetail.leadName}`}
              </button>
            </div>
            {specialistAccessChanged && (
              <div className="banner warn" role="status" data-testid="phone-specialist-access-changed">
                <span className="grow">Your access changed. Unavailable details and owner controls were removed.</span>
              </div>
            )}
            <div className="box" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
              <h2 style={{ margin: 0, fontSize: 16 }} data-testid="phone-specialist-name">
                {specialistDetail.displayName}
              </h2>
              {specialistDetail.role && (
                <p className="mut" style={{ margin: 0 }} data-testid="phone-specialist-role">
                  {specialistDetail.role}
                </p>
              )}
              {specialistDetail.historyLabel && (
                <p className="hint" role="status" style={{ margin: 0 }} data-testid="phone-specialist-history" data-history={specialistDetail.status}>
                  {specialistDetail.historyLabel}
                </p>
              )}
              <p className="mut" style={{ margin: 0 }} data-testid="phone-specialist-lead">
                {`Main conversation: ${specialistDetail.leadName}`}
              </p>
              {specialistDetail.permitted && specialistDetail.match?.currentWork && (
                <p style={{ margin: 0 }} data-testid="phone-specialist-work">
                  {`Current work: ${specialistDetail.match.currentWork}`}
                </p>
              )}
              {specialistDetail.permitted && specialistDetail.match?.jobTitle && (
                <p className="mut" style={{ margin: 0 }} data-testid="phone-specialist-job">
                  {`Linked job: ${specialistDetail.match.jobTitle}`}
                </p>
              )}
              {specialistDetail.permitted && specialistDetail.match?.openQuestion && (
                <div data-testid="phone-specialist-question">
                  <p style={{ margin: 0 }}>{specialistDetail.match.openQuestion.summary}</p>
                  <p className="mut" style={{ margin: 0 }} data-testid="phone-specialist-question-actor">
                    {specialistDetail.canActOnQuestion
                      ? specialistDetail.match.openQuestion.actorLabel
                      : `Only ${specialistDetail.ownerName} can answer this question.`}
                  </p>
                </div>
              )}
              {specialistDetail.isHelper && (
                <p className="hint" style={{ margin: 0 }} data-testid="phone-specialist-helper-note">
                  {`Showing only permitted tasks for your role. Contact ${specialistDetail.ownerName} for owner controls.`}
                </p>
              )}
            </div>
          </div>
        </section>
      ) : (
        content
      )}
    </MobileShell>
    </MobileHostProvider>
  );
}
