// The kit's controls, which the shell's buttons and its screen-reader text (`k-vh`) are drawn with, as the iPhone app loads
// them (apps/phone/src/main.tsx). The app without the shell never loads this chunk, so its pages are as before; the sheet
// styles only the kit's own `k-` and `ui-` classes.
import "@manut/ui-kit/controls.css";
import { Button } from "@manut/ui-kit";
import type { MacBackend } from "@manut/machine-client";
import { webSpeechVoice } from "@manut/mobile-ui/voice";
import { classifyMobileRoute, MobileHostProvider, MOBILE_LANG_NAMES, MOBILE_LANGS, readCloudSearchAnswer, useMachines, useMobileHost, type CloudSearchOpens, type CloudSearchOutcome, type HostSettings, type MacChatTarget, type MobileHost, type MobileLang, type MobilePrefsStore, type MobileRouteClassification, type PinnedTab, type YourMacProps, type AppStrings, MacTab, type PracticeBackend } from "@manut/mobile-ui";
import {
  CallIcon,
  CHARACTER_WORDS_EN,
  CHARACTER_WORDS_TH,
  CharacterPicker,
  CharacterSheet,
  ChatTitle,
  lookOf,
  CustomizeIcon,
  CustomizePage,
  DataPage,
  HomeIcon,
  LockIcon,
  MacIcon,
  HomeComposer,
  HomeScreen,
  MemberFace,
  MobileShell,
  MoreAction,
  MoreHub,
  MoreIcon,
  MorePill,
  NeedsIcon,
  ScheduledIcon,
  ScheduledPage,
  SearchIcon,
  SearchOverlay,
  SettingsSheet,
  ShellDrawer,
  VoiceIcon,
  SitesPage,
  WorkspaceIcon,
  pinTab,
  composerState,
  greetName,
  partOfDay,
  useKeyboardInset,
  usePrefs,
  useSettingsPrefs,
  useWide,
  briefCard,
  briefCardOf,
  briefsOf,
  dismissBrief,
  dismissedBriefs,
  clearMobileHomeContexts,
  clearMobileWorkspaceDrafts,
  keepMobileHomeContext,
  mobileShopDisambiguator,
  resolveMobileHomeContext,
  THAI_SURFACE_LABELS,
  type MobileHomeContext,
  type BriefSource,
  type BriefStorage,
  voiceWords,
  cloudScopeFor,
  type CloudSearchSource,
  type DrawerRow,
  type HomeCard,
  type MacSearchSource,
  type MoreTile,
  type SearchItem,
  type SearchSources,
  type TabId,
} from "@manut/mobile-ui/shell";
import type { CharacterProfile } from "@manut/character-agents";
import { whenText } from "../ui/owner";
import { useBriefClock } from "./brief";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { companionShopOf, ManutThread, type ManutThreadProps } from "./ManutThread";
import { ApiError, type ApiMode, type PilotApi, type WebShop } from "../api";
import { detailOf } from "./asks";
import { askParts } from "./AskCard";
import { customizeApi, readBudget, scheduledApi, type WebBudget } from "./controls";
import { accountOnlyDataApi, dataApi, hasHeldDeletion, sitesApi } from "./sites";
import type { Ask } from "./needs";
import { createActiveWorkspaceStore, type ActiveWorkspaceStore } from "./activeWorkspace";
import { createWebPrefsStore } from "./prefs";
import { appPath, isAppChatPath, isChatRef } from "../open/chatLink";
import { isUnknown } from "@manut/approval-core";

/// The owner's web app in the mobile shell (item 336, Gate G3), loaded only with its switch on (src/app/shellSwitch.ts).
/// It moves the app's five views into the shell's places and changes none of them: Today and Needs you live under Home,
/// Chat under Manut, and Workspaces (the Shops view) and Your machines under More. Items 337 to 340 draw each anew.
///
/// The views stay where the address names them (`#needs`, `#shops`), as without the shell, so a link and the browser's own
/// Back keep working. A view opened from another (Needs you from Home, Workspaces or Your machines from More) has a Back
/// button to that view's fixed parent (Needs you to Home, Workspaces and Your machines to More), wherever it was opened from, so
/// Back is the same from the drawer, from More and from a link; the three tabs are roots. Nothing here answers an ask: the request cards answer by
/// their own buttons, through the shop's session and approval-core, exactly as before.

/// Where the shell is: a view of the app, or More, which only the shell has.
export type ShellView = "today" | "needs" | "chat" | "shops" | "mac" | "more" | "scheduled" | "customize" | "sites" | "data";

/// What Home shows of the signed-in person's workspaces (item 337): their name where a workspace holds it, how many requests
/// wait with the oldest one's line, and whether the first read of them has come back.
interface ShellHome {
  name: string | null;
  waiting: number;
  oldest: string | null;
  read: boolean;
}
/// The page each view was opened from, for its Back button. A tab's root has none. Data controls is opened from Settings, which is
/// The page each view was opened from, for its Back button. A tab's root has none. Data controls is opened from Settings, which is
/// over the page rather than a page, so its Back goes to More, where Settings is.
const PARENT: Partial<Record<ShellView, ShellView>> = { needs: "today", shops: "more", mac: "more", scheduled: "more", customize: "more", sites: "more", data: "more" };

/// The pinned tabs this app can open (item 339, 344a), by the store's names, each the view it opens. A pin the person made on another
/// device or build that is not here is left out of the bar. Scheduled and Customize are the owner's: a pin of one is left out of the
/// bar while the workspace being worked on has none of them (`pinnedViews` below).
const PINNABLE: Readonly<Record<string, ShellView>> = { needs: "needs", shops: "shops", machines: "mac", scheduled: "scheduled", customize: "customize" };
const PIN_OF: Partial<Record<ShellView, string>> = { needs: "needs", shops: "shops", mac: "machines", scheduled: "scheduled", customize: "customize" };
const OWNER_VIEWS: ReadonlySet<string> = new Set(["scheduled", "customize", "sites", "data"]);
const NO_SHOPS: readonly WebShop[] = [];

/// The workspace the controls work on until the person chooses another: the first they own, else the first they are in (the one
/// Settings has always named).
function defaultWorkspace(shops: readonly WebShop[]): WebShop | undefined {
  return shops.find((one) => one.role === "owner") ?? shops[0];
}

/// The tab a view belongs to: a view the person pinned is its own tab on the bar.
export function tabOfView(view: ShellView, pinned: ReadonlySet<string> = new Set()): TabId | null {
  const pin = PIN_OF[view];
  if (pin && pinned.has(pin)) return pinTab(pin);
  // Needs you, not pinned, is not one of the tabs, so no tab is highlighted (qafix3).
  if (view === "needs") return null;
  return view === "today" ? "home" : view === "chat" ? "manut" : "more";
}

/// Opens a view. From a chat's own address (`/app/chat/...`) or an unsupported `/app/...` subpath the path has to change too:
/// the hash alone leaves the path matching. A pushed path is announced as `popstate` and `hashchange` since `pushState` fires neither.
export const go = (view: ShellView) => {
  const path = window.location.pathname;
  if (isAppChatPath(path) || (path.startsWith("/app/") && path !== "/app/" && path !== "/app/index.html")) {
    window.history.pushState(null, "", `/app/#${view}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    return;
  }
  window.location.hash = view;
};

/// Inspects the current browser hash or `/app/...` subpath for unsupported routes or deferred deep links
/// (#1006, #1007, #1012) so they are shown explicitly rather than silently swallowed or prematurely activated.
function readBrowserUnsupportedRoute(linkedChat: boolean): MobileRouteClassification {
  if (typeof window === "undefined") return { supported: true };
  const hash = window.location.hash;
  if (hash && hash !== "#") {
    const hashCheck = classifyMobileRoute(hash);
    if (!hashCheck.supported) return hashCheck;
  }
  const path = window.location.pathname;
  if (!linkedChat && path.startsWith("/app/") && path !== "/app/" && path !== "/app/index.html") {
    return classifyMobileRoute(path);
  }
  return { supported: true };
}

function useUnsupportedRoute(linkedChat: boolean, explicit?: string | null): [MobileRouteClassification, () => void] {
  const [route, setRoute] = useState<MobileRouteClassification>(() =>
    explicit ? classifyMobileRoute(explicit) : readBrowserUnsupportedRoute(linkedChat),
  );
  useEffect(() => {
    if (explicit !== undefined) {
      setRoute(explicit ? classifyMobileRoute(explicit) : { supported: true });
      return;
    }
    const sync = () => setRoute(readBrowserUnsupportedRoute(linkedChat));
    sync();
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [linkedChat, explicit]);
  const clear = useCallback(() => setRoute({ supported: true }), []);
  return [route, clear];
}

export interface OwnerShellProps {
  s: AppStrings;
  view: ShellView;
  signedIn: boolean;
  /// How many requests wait, for Home's drawer row.
  waiting: number;
  /// Practice mode's sentence, or null for the real app.
  practice: string | null;
  /// The offline note the app shows over its pages, or nothing.
  notes?: ReactNode;
  /// The view's own content, as the app draws it without the shell. More and, signed in, Home are the shell's own.
  body: ReactNode;
  /// What Home draws from (signed in only); the other views read none of it.
  home?: ShellHome | null;
  mac: { backend: MacBackend; practice: PracticeBackend | null };
  /// The Manut tab's conversation and the requests in it (item 342), for a signed-in person; null otherwise, when the
  /// Chat view shows the app's Chat view as before.
  thread?: Omit<ManutThreadProps, "s"> | null;
  /// The owned workspace's update feed (item 350a, brief.ts), for the morning brief: Home's first card is today's daily
  /// summary, and the Manut tab draws each summary at its time. Empty or absent, neither shows anything of it.
  feed?: readonly BriefSource[];
  /// Where this device keeps the briefs it dismissed, for a test; else the browser's storage.
  briefStorage?: BriefStorage | null;
  /// The address is one chat's own (`/app/chat/...`): the Chat view then draws `body`, that chat, and keeps the companion
  /// mounted but hidden, so a message still on its way is not lost. Without it the Chat view is the companion.
  linkedChat?: boolean;
  /// Practice mode keeps what a person pins in memory only and writes nothing; the real app keeps it on this device.
  mode?: ApiMode;
  /// A store to keep the pins in, for a test; else this app's own (src/app/prefs.ts).
  prefs?: MobilePrefsStore;
  /// A store to keep the chosen workspace in, for a test; else this app's own (src/app/activeWorkspace.ts, item 344c).
  workspaceStore?: ActiveWorkspaceStore;
  /// The requests that wait, for Search to look through (Search reads what is loaded and asks for nothing).
  asks?: readonly Ask[];
  /// What Settings shows of the person: their name and workspace, and signing out. Nothing while signed out.
  account?: { name?: string; workspace?: string; signOut?: { run: () => void; busy: boolean; error: string | null } };
  /// The person's workspaces and the client that reads and changes them (item 344a), once signed in: Settings switches between them,
  /// and Scheduled, Customize and Budget work on the one chosen.
  workspaces?: { shops: readonly WebShop[]; api: PilotApi };
  /// Called once the account is deleted from Data controls (item 344b): the API has cleared every cookie, and the app signs out.
  onAccountDeleted?: () => void;
  /// Called when a signed-in shell route (such as cloud Search) discovers the session has ended, clearing loaded requests and
  /// returning to sign-in.
  onSignedOut?: () => void;
  /// Called when an account revalidation (`webShops`) returns updated workspace roles or membership so the shell applies them.
  onShopsRefreshed?: (shops: WebShop[]) => void;
  /// Called when a Mac chat search result is chosen, before navigating to `#mac`, so the host opens that Mac and chat.
  onOpenMac?: (target: MacChatTarget) => void;
  /// Optional explicit unsupported route override (for tests or hosts passing a non-hash route).
  unsupportedRoute?: string | null;
  /// Optional language switcher (English / Thai) offered inside Settings.
  language?: { current: MobileLang; choose: (lang: MobileLang) => void };
}

/// Settings (item 340), with the list of Macs made when it opens: the Macs' status and this browser's Web Push switch are the
/// Your Mac tab's own, read through the same client, so the sheet shows no second truth. It is its own component so the
/// sessions to the Macs are made only while the sheet is up.
function WebSettings({ s, host, mac, close, budget }: { s: AppStrings; host: HostSettings; mac: OwnerShellProps["mac"]; close: () => void; budget?: (() => Promise<WebBudget | null>) | undefined }) {
  const machines = useMachines(mac.backend);
  const prefs = useSettingsPrefs();
  // The Budget group (item 344a) is read when Settings opens and drawn only if the API gave it to this person: an owner, or a helper
  // the owner let see sales. A refusal, no answer or a figure that is not whole satang leaves the group out, never shows it empty.
  const [spend, setSpend] = useState<WebBudget | null>(null);
  useEffect(() => {
    let live = true;
    setSpend(null);
    if (budget) {
      void budget().then((got) => {
        if (live) setSpend(got);
      });
    }
    return () => {
      live = false;
    };
  }, [budget]);
  return <SettingsSheet words={s.settings} m={s.mac} host={{ ...host, prefs, ...(spend ? { budget: spend } : {}) }} machines={machines} close={close} />;
}

/// What Search looks through on the web: instant local waiting requests, paired Macs' loaded chats and projects, plus live
/// debounced search over `POST /v1/web/search` (348a) and paired Macs' `search` RPC (348b).
function webSources(s: AppStrings, asks: readonly Ask[], open: () => void): SearchSources {
  return {
    waiting: asks.map((ask) => {
      const request = ask.approval.record.request;
      const kind = isUnknown(request.kind) ? request.kind.raw : request.kind;
      const detail = detailOf(request);
      return {
        id: `${ask.shop.id}\n${request.id}`,
        title: s.kindTag(kind, detail.operationType),
        ...(detail.text === undefined ? {} : { text: detail.text }),
        meta: ask.shop.name,
        dedupeKey: `approval:${ask.shop.id}/${request.id}`,
        open,
      };
    }),
    chats: [],
    projects: [],
  };
}

/// Live Search overlay on `/app/` (item 348c): mounts `useMachines` only while Search is open (mirroring `WebSettings`) so
/// Mac sessions are not held open otherwise, and pairs them with `POST /v1/web/search` for the active workspace.
function WebSearch({
  s,
  asks,
  mac,
  active,
  api,
  signedIn,
  onSignedOut,
  onShopsRefreshed,
  onOpenMac,
  close,
}: {
  s: AppStrings;
  asks: readonly Ask[];
  mac: OwnerShellProps["mac"];
  active: WebShop | undefined;
  api: PilotApi | undefined;
  signedIn: boolean;
  onSignedOut?: (() => void) | undefined;
  onShopsRefreshed?: ((shops: WebShop[]) => void) | undefined;
  onOpenMac?: ((target: MacChatTarget) => void) | undefined;
  close: () => void;
}) {
  const machines = useMachines(mac.backend);
  // Prevent duplicate account callbacks when the 401 refresh path already signaled sign-out or refreshed workspace roles.
  const skipNextEnd = useRef(false);
  const skipNextOwnerCheck = useRef(false);
  // Read live from `machines` on each render without memoizing on `machines`: `useMachines` mutates the same instance and
  // triggers redraws as paired Macs load, connect and report `search`. `SearchOverlay` keys its debounce on primitive keys.
  const base = webSources(s, asks, () => go("needs"));
  const entries = machines?.entries ?? [];
  const multi = entries.length > 1;
  const openMac = () => go("mac");
  const openMacChat = (host: string, chat: string, waiting: boolean) => {
    onOpenMac?.({ host, chat, waiting });
    go("mac");
  };
  const macWaiting: SearchItem[] = [];
  const macChats: SearchItem[] = [];
  const macProjects: SearchItem[] = [];
  const liveMacs: MacSearchSource[] = [];

  for (const entry of entries) {
    const view = entry.remote.view;
    const paired = view.phase === "paired" ? view : null;
    const machineName = paired?.machine?.status.name;
    const chatTitles = new Map<string, string>();
    for (const row of paired?.chats ?? []) {
      chatTitles.set(row.chat, row.title);
      const openText = paired?.open && paired.open.view.chat === row.chat ? paired.open.view.messages.map((m) => m.text).join("\n") : undefined;
      const isWaiting = row.state === "needs_you";
      const item: SearchItem = {
        id: `mac:${entry.id}\n${row.chat}`,
        title: row.title,
        ...(openText === undefined ? {} : { text: openText }),
        ...(multi && machineName ? { meta: machineName } : {}),
        dedupeKey: `${isWaiting ? "mac-waiting" : "mac-chat"}:${entry.id}\n${row.chat}`,
        open: () => openMacChat(entry.id, row.chat, isWaiting),
      };
      if (isWaiting) macWaiting.push(item);
      else macChats.push(item);
    }
    if (paired?.open) chatTitles.set(paired.open.view.chat, paired.open.view.title);
    for (const project of paired?.projects ?? []) {
      macProjects.push({
        id: `mac:${entry.id}\n${project.id}`,
        title: project.name,
        ...(multi && machineName ? { meta: machineName } : {}),
        open: openMac,
      });
    }
    liveMacs.push({
      id: entry.id,
      ...(machineName ? { name: machineName } : {}),
      online: paired !== null && paired.link === "live",
      chatTitles,
      search: entry.remote.may("search") ? (q, limit, scope) => entry.remote.search(q, { limit, ...(scope ? { scope } : {}) }) : null,
      open: (chat, waiting) => openMacChat(entry.id, chat, waiting),
    });
  }

  const openCloud = (opens: CloudSearchOpens) => {
    if (opens.kind === "approval") go("needs");
    else if (opens.kind === "routine") go("scheduled");
    else if (opens.kind === "fact") go("customize");
    else if (active && isChatRef(active.id, opens.threadId)) {
      window.history.pushState(null, "", appPath({ workspace: active.id, chat: opens.threadId }));
      window.dispatchEvent(new PopStateEvent("popstate"));
    } else {
      go("chat");
    }
  };

  const revalidateAccount = () => {
    if (skipNextOwnerCheck.current) {
      skipNextOwnerCheck.current = false;
      return;
    }
    if (!api) return;
    void api
      .webShops()
      .then((session) => {
        if (!session.signedIn) onSignedOut?.();
        else onShopsRefreshed?.(session.shops);
      })
      .catch(() => {});
  };

  const cloud: CloudSearchSource | null =
    signedIn && api && active && active.ready
      ? {
          workspaceId: active.id,
          workspaceName: active.name,
          role: active.role,
          search: async ({ q, scope, limit }, { signal }): Promise<CloudSearchOutcome> => {
            try {
              let answer = await api.webSearch({ shop: active.id, q, scope, limit }, { signal });
              if (answer.status === 401 && !signal.aborted) {
                // A single 401 can come from an expired cookie racing another refresh; reopen once via webShops as OneChat does.
                const session = await api.webShops();
                // Search may have closed while this refresh was pending: a late answer must not end or replace a later session.
                if (signal.aborted) return { state: "offline" };
                if (!session.signedIn) {
                  // Reset the signed-in shell immediately so loaded private requests cannot remain searchable in memory.
                  skipNextEnd.current = true;
                  onSignedOut?.();
                  return { state: "ended" };
                }
                onShopsRefreshed?.(session.shops);
                if (signal.aborted) return { state: "offline" };
                const refreshed = session.shops.find((shop) => shop.id === active.id);
                // If the workspace is gone, unready, or its refreshed role no longer allows this scope, skip the retry.
                if (!refreshed || !refreshed.ready || cloudScopeFor(scope, refreshed.role) === null) {
                  skipNextOwnerCheck.current = true;
                  return { state: "owner_only" };
                }
                answer = await api.webSearch({ shop: active.id, q, scope, limit }, { signal });
                // The account is still signed in, so a second 401 means this workspace's session is missing, not that the account
                // ended: treat it as a failed read, as OneChat does, and never reset the signed-in shell for it.
                if (answer.status === 401) return { state: "failed" };
              }
              return readCloudSearchAnswer(answer);
            } catch (err) {
              return { state: err instanceof ApiError && err.status === 0 ? "offline" : "failed" };
            }
          },
          open: openCloud,
          onSessionEnded: () => {
            if (skipNextEnd.current) {
              skipNextEnd.current = false;
              return;
            }
            onSignedOut?.();
          },
          onOwnerOnly: revalidateAccount,
        }
      : null;

  const sources: SearchSources = {
    waiting: [...base.waiting, ...macWaiting],
    chats: macChats,
    projects: macProjects,
    live: { macs: liveMacs, cloud },
  };

  return <SearchOverlay words={s.settings} sources={sources} close={close} />;
}

/// The app's version, for Settings: the number the phone app's own settings show (apps/phone/src/version.ts).
const VERSION = "0.1.0";

/// The web's MobileHost: its Your Mac tab, with its own words, backend and Practice mode, and the store that keeps the pins
/// (item 335c), and the two ways into Settings and Search (item 340), which the shell draws. No starting place (the web's pushes
/// open the app on its address).
function webHost(s: AppStrings, backend: MacBackend, practice: PracticeBackend | null, prefs: MobilePrefsStore, ways: { onSearch: () => void; onSettings: () => void }, voice: ReturnType<typeof webSpeechVoice>): MobileHost {
  function YourMac({ machines, chats, now }: YourMacProps) {
    return <MacTab s={s} backend={backend} machines={machines} {...(chats === undefined ? {} : { chats })} practice={practice} now={now} />;
  }
  // The browser's speech (item 346b): none where the browser cannot listen, and then no microphone, Voice or Call shows.
  return { YourMac, prefs, voice, voicePlatform: "web", ...ways };
}

export function OwnerShell(props: OwnerShellProps) {
  // One store for as long as the mode stays the same, so the pins are read once and Practice's stay in memory.
  const { mac, mode, prefs: given } = props;
  const prefs = useMemo(() => given ?? createWebPrefsStore({ mode: mode ?? "live" }), [given, mode]);
  const { workspaceStore: givenWorkspace } = props;
  const workspaceStore = useMemo(() => givenWorkspace ?? createActiveWorkspaceStore({ mode: mode ?? "live" }), [givenWorkspace, mode]);
  // Settings or Search, over the page: either is modal, and closing it only closes it.
  const [top, setTop] = useState<"settings" | "search" | null>(null);
  const voice = useMemo(() => webSpeechVoice(), []);
  const host = useMemo(
    () => webHost(props.s, mac.backend, mac.practice, prefs, { onSearch: () => setTop("search"), onSettings: () => setTop("settings") }, voice),
    [props.s, mac.backend, mac.practice, prefs, voice],
  );
  return (
    <MobileHostProvider host={host}>
      <Shell {...props} workspaceStore={workspaceStore} top={top} setTop={setTop} />
    </MobileHostProvider>
  );
}

function Shell({ s, view, signedIn, waiting, practice, notes, body, home, mac, asks: givenAsks, account, workspaces, onAccountDeleted, onSignedOut, onShopsRefreshed, onOpenMac, thread = null, linkedChat = false, feed = [], briefStorage, unsupportedRoute, language, workspaceStore, top, setTop }: OwnerShellProps & { workspaceStore: ActiveWorkspaceStore; top: "settings" | "search" | null; setTop: (top: "settings" | "search" | null) => void }) {
  const asks = givenAsks ?? [];
  const w = s.shell;
  const [routeCheck, clearUnsupportedRoute] = useUnsupportedRoute(linkedChat, unsupportedRoute);
  // The workspace Scheduled, Customize and Budget work on (item 344a): the one the person chose in Settings, else the first they own.
  // It is this page's own state and sends nothing; a workspace the person is no longer in falls back to the default.
  // It starts as the one kept across a reload (item 344c). A kept id the person is not in, or that has not loaded yet, only falls back
  // to the default below and is not erased, so a slow or failed read of the list cannot lose the choice.
  const [chosen, setChosenState] = useState<string | null>(() => workspaceStore.get());
  const setChosen = useCallback((id: string) => {
    setChosenState(id);
    workspaceStore.set(id);
  }, [workspaceStore]);
  // Signing out forgets the active workspace and closes any open Search or Settings overlay so the sign-in screen shows immediately.
  const wasSignedIn = useRef(signedIn);
  useEffect(() => {
    if (wasSignedIn.current && !signedIn) {
      workspaceStore.set(null);
      setChosenState(null);
      setTop(null);
    }
    wasSignedIn.current = signedIn;
  }, [signedIn, workspaceStore, setTop]);
  // One empty list for a page with no workspaces, so what follows the list does not change at every drawing.
  const shops = workspaces?.shops ?? NO_SHOPS;
  const active = shops.find((one) => one.id === chosen) ?? defaultWorkspace(shops);
  // Scheduled and Customize are the owner's: the API refuses a helper every one of their routes, so a helper's workspace has no tile,
  // no pin and no page for them, and is never shown them greyed.
  const owns = signedIn && workspaces !== undefined && active?.role === "owner";
  const api = workspaces?.api;
  const activeId = active?.id;
  const scheduled = useMemo(() => (owns && api && activeId ? scheduledApi(api, activeId) : null), [owns, api, activeId]);
  const customize = useMemo(() => (owns && api && activeId ? customizeApi(api, activeId, s.controls) : null), [owns, api, activeId, s.controls]);
  const budget = useMemo(() => (api && activeId && signedIn ? () => readBudget(api, activeId) : undefined), [api, activeId, signedIn]);
  // Sites and Data controls (item 344b), the owner's too, and only in a workspace they own. The account's deletion names every
  // workspace the person owns, so it is given the whole list.
  const sites = useMemo(() => (owns && api && activeId ? sitesApi(api, activeId) : null), [owns, api, activeId]);
  // ManutThread stays bound to companionShopOf(thread.shops), so gate characters strictly on the companion workspace
  // to avoid sending workspace B's characterId into workspace A's conversation.
  const charCompanionId = thread !== null ? (companionShopOf(thread.shops)?.id ?? null) : null;
  const charMatchesCompanion = thread !== null ? charCompanionId !== null && activeId === charCompanionId : true;
  const [characters, setCharacters] = useState<CharacterProfile[]>([]);
  const [activeCharId, setActiveCharId] = useState<string | null>(null);
  const [charSheet, setCharSheet] = useState<{ open: true; editing: CharacterProfile | null } | null>(null);
  const charGenRef = useRef(0);
  useEffect(() => {
    charGenRef.current += 1;
    setCharacters([]);
    setActiveCharId(null);
    setCharSheet(null);
    if (!signedIn || !owns || !charMatchesCompanion || !api || !activeId) return;
    const gen = charGenRef.current;
    let live = true;
    // Wrap call in Promise.resolve so test stubs whose webShop rejects synchronously never trigger unhandled rejections.
    void Promise.resolve()
      .then(() => api.webShop({ shop: activeId, route: "GET /v1/web/team/characters" }))
      .then((res) => {
        if (!live || charGenRef.current !== gen || res.status !== 200) return;
        const body = res.body as { characters?: unknown } | null;
        if (body && Array.isArray(body.characters)) setCharacters(body.characters as CharacterProfile[]);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [signedIn, owns, charMatchesCompanion, api, activeId]);
  const saveWebCharacter = useCallback(async (character: CharacterProfile) => {
    if (!owns || !charMatchesCompanion || !api || !activeId) return;
    const gen = charGenRef.current;
    const res = await api.webShop({ shop: activeId, route: "POST /v1/web/team/characters", fields: { character } });
    if (charGenRef.current !== gen) return;
    if (res.status !== 200 || !res.body || typeof res.body !== "object") {
      throw new Error("character_request_failed");
    }
    const body = res.body as { character?: CharacterProfile; characters?: CharacterProfile[] };
    if (Array.isArray(body.characters)) setCharacters(body.characters);
    if (body.character) setActiveCharId(body.character.id);
    setCharSheet(null);
    go("chat");
  }, [owns, charMatchesCompanion, api, activeId]);
  const deleteWebCharacter = useCallback(async (id: string) => {
    if (!owns || !charMatchesCompanion || !api || !activeId) return;
    const gen = charGenRef.current;
    const res = await api.webShop({ shop: activeId, route: "POST /v1/web/team/characters/delete", fields: { id } });
    if (charGenRef.current !== gen) return;
    if (res.status !== 200 || !res.body || typeof res.body !== "object") {
      throw new Error("character_request_failed");
    }
    const body = res.body as { characters?: CharacterProfile[] };
    if (Array.isArray(body.characters)) setCharacters(body.characters);
    setActiveCharId((cur) => (cur === id ? null : cur));
    setCharSheet(null);
  }, [owns, charMatchesCompanion, api, activeId]);
  const deleted = useRef(onAccountDeleted);
  deleted.current = onAccountDeleted;
  // A stopped account deletion has already removed the workspaces, so after signing in again there may be none owned. The retry
  // must stay reachable then, on a page of the account section alone: export, chats and Sites stay with an owned workspace.
  // A boolean, not the `workspaces` object: OwnerApp hands a new object at every drawing, and a new adapter would lose the approval
  // an open chat-removal question holds, so its Delete would fail for a redraw that changed nothing.
  const hasWorkspaces = workspaces !== undefined;
  const data = useMemo(() => {
    if (!api || !signedIn) return null;
    const options = { onDeleted: () => deleted.current?.() };
    if (owns && activeId) return dataApi(api, activeId, shops, options);
    return hasWorkspaces && hasHeldDeletion() ? accountOnlyDataApi(api, options) : null;
  }, [owns, api, activeId, shops, signedIn, hasWorkspaces]);
  // An address that names an owner's page, in a workspace that has none, goes to More instead of showing another page's body.
  useEffect(() => {
    if (signedIn && workspaces !== undefined && OWNER_VIEWS.has(view) && !owns && !(view === "data" && data)) go("more");
  }, [signedIn, workspaces, view, owns, data]);
  const wide = useWide();
  const keyboard = useKeyboardInset();
  const drawerId = useId();
  const [menu, setMenu] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const { prefs } = usePrefs();
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => dismissedBriefs(briefStorage));
  const briefNow = useBriefClock();
  // Where a view was opened from, where that is not its usual parent: Needs you from More's tile goes Back to More.
  const [via, setVia] = useState<{ view: ShellView; from: ShellView } | null>(null);
  // The origin holds only while its destination is on screen: leaving that view by any way (the drawer, a tab, Back, Home's own card)
  // forgets it, so the next time the view is opened from somewhere else it goes Back to its usual parent. It cannot be cleared when
  // it is set, since the view is still the old one until the address changes, so the view just left is what is compared.
  const lastView = useRef(view);
  useEffect(() => {
    const left = lastView.current;
    lastView.current = view;
    if (left !== view) setVia((now) => (now && now.view === left ? null : now));
  }, [view]);
  const pinnedViews = new Set(prefs.pinnedTabs.filter((id) => Object.hasOwn(PINNABLE, id) && (signedIn || id === "machines") && (owns || !OWNER_VIEWS.has(PINNABLE[id] ?? ""))));
  const page = useRef<HTMLDivElement>(null);
  // Whether the page on screen draws its own level-one heading (Needs you, Workspaces, Your machines). If so that is the
  // heading a screen reader hears, and the shell's title, still visible, is hidden from it so the name is not said twice.
  const [ownHeading, setOwnHeading] = useState(false);
  // Run after every render on purpose: what the page draws can change with no prop of this component changing (Your machines
  // draws its heading only once it has loaded). The setState is guarded, so it settles after one more pass.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const own = page.current?.querySelector<HTMLElement>("h1") ?? null;
    const has = own != null;
    // The page's heading can arrive after the view took the focus on the shell's title (a page still loading). Hiding a
    // focused element drops the focus, so hand it to the heading first, but only if the title still holds it.
    if (own && !ownHeading && title.current && document.activeElement === title.current) {
      own.tabIndex = -1;
      own.focus();
    }
    if (has !== ownHeading) setOwnHeading(has);
  });
  const drawerOpen = !wide && menu;
  // Voice (item 346b): Call is voice mode on the Manut view's conversation, and Home's Voice opens that view with it on. Both
  // are shown only where the browser can listen and the person owns a workspace whose conversation they may send to.
  const voice = useMobileHost().voice ?? null;
  // A Call request names the workspace it was made for. If the companion changes to another (a session refresh chooses a different one),
  // the new conversation, mounted afresh, must not inherit it: it is on only while the workspace is the one asked for.
  const companionId = thread !== null ? (companionShopOf(thread.shops)?.id ?? null) : null;
  const [callFor, setCallFor] = useState<string | null>(null);
  const calling = callFor !== null && callFor === companionId;
  const setCalling = useCallback((on: boolean) => setCallFor(on ? companionId : null), [companionId]);
  // Whether the companion's API accepts a message, as the conversation's own read said (ManutThread). Until it is read, or while
  // the operator's chat switch is off, Voice and Call are not offered: each utterance would be refused 403 `feature_disabled`.
  const [sendable, setSendable] = useState<{ shop: string; can: boolean | null } | null>(null);
  const canSend = sendable !== null && sendable.shop === companionId && sendable.can === true;
  const onCanSend = useCallback((shop: string, can: boolean | null) => setSendable({ shop, can }), []);
  // May a chat with Manut be started now? The same test as Voice minus the browser's microphone: the Manut tab works here.
  const mayStart = signedIn && thread !== null && thread.live && companionShopOf(thread.shops) !== null && canSend;
  const mayTalk = voice !== null && mayStart;
  // The connection to the conversation. A request made while it is down must not wait for it to return and then start listening
  // with no new press; while it is up, a request waits as long as the approvals read takes.
  const threadLive = thread?.live ?? false;
  useEffect(() => {
    // Read through the update, not the closure: Home's Voice sets the flag before the hash change shows Chat, and this effect
    // must not run again for the flag itself and clear the request while the view is still Home.
    setCallFor((on) => (view !== "chat" || !threadLive || !canSend || (on !== null && on !== companionId) ? null : on));
  }, [view, companionId, threadLive, canSend]);
  const hostSettings: HostSettings = {
    version: VERSION,
    ...(language
      ? {
          languagePicker: {
            current: language.current,
            options: MOBILE_LANGS.map((code) => ({ value: code, label: MOBILE_LANG_NAMES[code] })),
            choose: (next) => {
              if (next === "en" || next === "th") language.choose(next);
            },
          },
        }
      : { language: s.locale === "th" ? MOBILE_LANG_NAMES.th : MOBILE_LANG_NAMES.en }),
    ...(account ? { person: { ...(account.name === undefined ? {} : { name: account.name }), ...((active?.name ?? account.workspace) === undefined ? {} : { workspace: (active?.name ?? account.workspace) as string }) } } : {}),
    ...(signedIn && active && shops.length > 1
      ? { workspaces: { current: active.id, options: shops.map((one) => ({ id: one.id, name: one.name })), choose: setChosen } }
      : {}),
    ...(account && signedIn ? { switchWorkspace: () => { setTop(null); go("shops"); } } : {}),
    ...(account?.signOut ? { signOut: account.signOut } : {}),
    ...(data
      ? {
          data: {
            label: s.data.data,
            open: () => {
              setTop(null);
              go("data");
            },
          },
        }
      : {}),
  };

  // A view opened takes the focus on its title, so a screen reader says where it is, and the drawer closes behind it.
  const first = useRef(true);
  const menuNow = useRef(menu);
  menuNow.current = menu;
  // A view that changed under an open drawer (browser Back, a hash change) cannot take the focus yet: the page is inert while the
  // drawer is open, and a focus call on it does nothing. The focus waits for the drawer to close (CodeRabbit, 6 Dec 2026, on #505).
  const titleWaits = useRef(false);
  const focusTitle = () => {
    // The page's own heading takes it when there is one (it is only focusable by script once given a tabindex).
    const own = page.current?.querySelector<HTMLElement>("h1");
    if (own) own.tabIndex = -1;
    (own ?? title.current)?.focus();
  };
  useEffect(() => {
    const drawerWasOpen = menuNow.current;
    setMenu(false);
    if (first.current) {
      first.current = false;
      return;
    }
    if (drawerWasOpen) titleWaits.current = true;
    else focusTitle();
  }, [view]);
  // Signing in removes the form that held the focus, which leaves it on the page's body, so the first Tab would resume from
  // where the form was and skip the menu and the first card. Home's heading takes it once, on the change to signed in only
  // (not on every drawing), and only when nothing else has it: a person who already moved on keeps their place.
  const focusedSignIn = useRef(signedIn);
  useEffect(() => {
    if (focusedSignIn.current === signedIn) return;
    focusedSignIn.current = signedIn;
    if (!signedIn || view !== "today") return;
    const now = document.activeElement;
    if (now === null || now === document.body) focusTitle();
  }, [signedIn, view]);
  useEffect(() => {
    if (wide) setMenu(false);
  }, [wide]);
  // A drawer closed without going anywhere (Escape, its Close button, a tap outside, a swipe) hands the focus back to the menu
  // button: shut, it is inert, and the row that had the focus would otherwise drop it to the top of the document.
  const backToMenu = useRef(false);
  const closeMenu = () => {
    backToMenu.current = true;
    setMenu(false);
  };
  useEffect(() => {
    if (menu || !backToMenu.current) return;
    backToMenu.current = false;
    document.querySelector<HTMLElement>("[data-menu]")?.focus();
  }, [menu]);
  // After the effect above, so a title that waited for the drawer is the last to take the focus.
  useEffect(() => {
    if (menu || !titleWaits.current) return;
    titleWaits.current = false;
    focusTitle();
  }, [menu]);

  // Search opened from the drawer: the row it came from is inert once the drawer shuts, and the overlay's own handback to "where
  // the focus was" cannot land on it, so when Search closes the focus goes to the menu button, as for any drawer close.
  const searchFromDrawer = useRef(false);
  const openSearch = () => {
    searchFromDrawer.current = true;
    setMenu(false);
    setTop("search");
  };
  useEffect(() => {
    if (top !== null || !searchFromDrawer.current) return;
    searchFromDrawer.current = false;
    // A result that opened a view has already put the focus on that view's title: leave it there.
    const now = document.activeElement;
    if (now instanceof HTMLElement && (now === title.current || now.tagName === "H1")) return;
    document.querySelector<HTMLElement>("[data-menu]")?.focus();
  }, [top]);

  const titleOf: Record<ShellView, string> = {
    today: w.home,
    needs: s.tabs.needs,
    chat: w.manut,
    shops: w.workspaces,
    mac: s.tabs.mac,
    more: w.more,
    scheduled: s.controls.scheduled,
    customize: s.controls.customize,
    sites: s.sites.sites,
    data: s.data.data,
  };
  const tab = tabOfView(view, pinnedViews);
  // A pinned view is a root of its own: no Back.
  const parent = tab?.startsWith("pin:") ? undefined : via?.view === view ? via.from : PARENT[view];
  const onTab = (to: TabId) => {
    clearUnsupportedRoute();
    setVia(null);
    go(to === "home" ? "today" : to === "manut" ? "chat" : to === "more" ? "more" : (PINNABLE[to.slice(4)] ?? "more"));
  };
  const pinnedTabs: PinnedTab[] = [...pinnedViews].map((id) =>
    id === "needs"
      ? { id, label: s.tabs.needs, ...(waiting > 0 ? { badge: waiting } : {}) }
      : { id, label: id === "shops" ? w.workspaces : id === "scheduled" ? s.controls.scheduled : id === "customize" ? s.controls.customize : s.tabs.mac },
  );
  const open = (to: ShellView) => () => {
    // The row for the page already on screen goes nowhere, so no view change will give the focus a place: the drawer closes as for any
    // close that goes nowhere, and the focus returns to the menu button (CodeRabbit, 6 Dec 2026, on #505).
    if (to === view) {
      closeMenu();
      return;
    }
    setMenu(false);
    go(to);
  };
  const rows: DrawerRow[] = [
    { id: "today", label: w.home, icon: <HomeIcon />, current: view === "today", onClick: open("today") },
    ...(signedIn
      ? [
          {
            id: "needs",
            label: s.tabs.needs,
            icon: <NeedsIcon />,
            current: view === "needs",
            ...(waiting > 0 ? { badge: waiting, name: w.needsYouCount.replace("{count}", String(waiting)) } : {}),
            onClick: open("needs"),
          },
        ]
      : []),
    { id: "chat", label: w.manut, icon: <MemberFace member="manut" size={24} />, current: view === "chat", onClick: open("chat") },
    ...(signedIn ? [{ id: "shops", label: w.workspaces, icon: <WorkspaceIcon />, current: view === "shops", onClick: open("shops") }] : []),
    { id: "mac", label: s.tabs.mac, icon: <MacIcon />, current: view === "mac", onClick: open("mac") },
    { id: "more", label: w.more, icon: <MoreIcon />, current: view === "more", onClick: open("more") },
    // Search is an overlay, not a view, so it is never the current row: it closes the drawer and opens over the page.
    { id: "search", label: w.search, icon: <SearchIcon />, current: false, onClick: openSearch },
  ];
  const drawerWords = { menu: w.menu, closeMenu: w.closeMenu };

  // What exists now, and nothing that does not: Needs you and Workspaces once signed in, and Your machines always.
  const openFromMore = (to: ShellView) => () => {
    setVia({ view: to, from: "more" });
    open(to)();
  };
  const tiles: MoreTile[] = [
    ...(signedIn
      ? ([
          {
            id: "needs",
            title: s.tabs.needs,
            hue: "arm",
            icon: <NeedsIcon />,
            ...(waiting > 0 ? { badge: waiting, name: w.needsYouCount.replace("{count}", String(waiting)) } : {}),
            open: openFromMore("needs"),
          },
          { id: "shops", title: w.workspaces, hue: "nok", icon: <WorkspaceIcon />, open: openFromMore("shops") },
        ] satisfies MoreTile[])
      : []),
    // The owner's controls (item 344a), in the workspace being worked on: left out, never greyed, where the person is a helper.
    ...(owns
      ? ([
          { id: "scheduled", title: s.controls.scheduled, hue: "mali", icon: <ScheduledIcon />, open: openFromMore("scheduled") },
          { id: "customize", title: s.controls.customize, hue: "ploy", icon: <CustomizeIcon />, open: openFromMore("customize") },
          { id: "sites", title: s.sites.sites, hue: "t1", icon: <LockIcon />, open: openFromMore("sites") },
        ] satisfies MoreTile[])
      : []),
    { id: "machines", title: s.tabs.mac, hue: "kit", icon: <MacIcon />, open: openFromMore("mac") },
  ];
  const moreWords = {
    more: w.more,
    hint: w.moreHint,
    pin: w.pin,
    unpin: w.unpin,
    options: w.options,
    replaceTitle: w.replaceTitle,
    replaceWith: w.replaceWith,
    cancel: w.cancel,
    pinned: w.pinned,
    unpinned: w.unpinned,
    pinsFull: w.pinsFull,
    search: w.search,
    settings: w.settings,
  };
  // Home: the greeting, the one Needs you card (which opens the Needs you view, where each request has its own buttons) and the
  // deck. The morning brief is item 333's, so its card says it is not on yet, as Today did. The cloud has no pill yet: a chat
  // is started from the Manut tab (item 338).
  // The morning brief is item 350a's: today's daily summary belongs solely to the ready workspace the person owns
  // (brief.ts `useBriefFeed`), so it must never bleed into a helper workspace or a different owned workspace.
  const briefOwnerId = shops.find((one) => one.role === "owner" && one.ready)?.id ?? null;
  const activeOwnsBrief =
    !active || (active.role === "owner" && (briefOwnerId === null || active.id === briefOwnerId));
  const brief = signedIn && activeOwnsBrief ? briefCardOf(feed, briefNow, dismissed) : null;
  const deck: HomeCard[] = brief
    ? [briefCard(brief, { title: w.brief, dismiss: w.briefDismiss }, whenText(s, new Date(brief.at).toISOString()), () => setDismissed(dismissBrief(brief.id, briefStorage, dismissed)), { kind: "feed" })]
    : [];
  // Scope Home waiting counts and oldest ask strictly to the active selected workspace so switching to a helper
  // workspace never shows another workspace's waiting count or LINE approval text. When a standalone unit test omits
  // `asks`, fall back to `home` only for the default owned workspace (never for a helper or non-default workspace).
  const activeAsks = active && givenAsks !== undefined ? givenAsks.filter((ask) => ask.shop.id === active.id) : null;
  const scopeFallsBackToGlobal = !active || (active.role === "owner" && active.id === defaultWorkspace(shops)?.id);
  const activeWaiting =
    activeAsks !== null ? activeAsks.length : scopeFallsBackToGlobal ? (home?.waiting ?? 0) : 0;
  const activeOldest =
    activeAsks !== null
      ? (activeAsks[0] ? askParts(s, activeAsks[0]).consequence : null)
      : scopeFallsBackToGlobal
        ? (home?.oldest ?? null)
        : null;
  const homeWords = { "phone.greetNamed": w.greetNamed, "phone.homeAsk": w.homeAsk, "phone.deck": w.deck, "phone.allClear": w.allClear, "phone.needsYouCount": w.needsYouCount };
  const webShopId = active?.id ?? "workspace";
  const webShopName = active?.name ?? account?.workspace ?? w.home;
  const webDisambiguator = active
    ? mobileShopDisambiguator(
        active.id,
        active.name,
        shops.map((one) => ({ id: one.id, name: one.name })),
      )
    : null;
  const isOffline = Boolean(notes);
  const webHasReturning = Boolean(activeWaiting > 0 || brief !== null);
  // ManutThread stays bound to companionShopOf(thread.shops), so only advertise chat actions on Home when the selected
  // workspace matches that companion workspace; never open workspace A's conversation from workspace B's Home card.
  // Standalone renders that omit `thread` fall back to the default owned workspace rule (`scopeFallsBackToGlobal`).
  const activeIsCompanion = thread !== null ? companionId !== null && webShopId === companionId : scopeFallsBackToGlobal;
  const webDestLabels =
    s.locale === "th"
      ? THAI_SURFACE_LABELS
      : { chat: "Chat", jobs: "Jobs", results: "Results" };
  const webLiveContext: MobileHomeContext | null =
    view === "today" && signedIn && home
      ? {
          scope: {
            shopId: webShopId,
            shopName: webShopName,
            role: active?.role === "helper" ? "helper" : "owner",
            refreshSeq: Math.floor(briefNow / 1000),
            refreshedAt: briefNow,
            status: isOffline ? "stale" : webHasReturning ? "live" : "empty",
            disambiguator: webDisambiguator,
          },
          counts: {
            waitingJobs: activeWaiting,
            openDecisions: activeWaiting,
            unreadResults: brief ? 1 : 0,
          },
          kind: webHasReturning ? "returning" : "empty",
          // Avoid repeating the oldest approval consequence already rendered by `phone-home-needs` above, and avoid
          // repeating the Morning Brief text already rendered by the dismissable deck card below.
          currentThread:
            activeIsCompanion && webHasReturning && !(activeWaiting > 0 && activeOldest !== null)
              ? {
                  title: w.manut,
                  target: { shopId: webShopId, chatKey: "manut" },
                  onOpen: () => go("chat"),
                }
              : null,
          signedReply: null,
          nextAction: activeIsCompanion && webHasReturning ? { label: w.manut, onRun: () => go("chat") } : null,
          reviewRoute:
            activeWaiting > 0
              ? {
                  label: s.tabs.needs,
                  count: activeWaiting,
                  onOpen: () => go("needs"),
                }
              : null,
          starter:
            activeIsCompanion && !webHasReturning
              ? {
                  label: w.home,
                  text: w.askAnything,
                  onPick: () => go("chat"),
                }
              : null,
          destinations: {
            navLabel: `${webShopName} · ${w.home}`,
            labels: webDestLabels,
            onChat: () => go("today"),
            onJobs: () => go("needs"),
            onResults: () => go(activeIsCompanion ? "chat" : "today"),
            onCode: () => go("mac"),
            codeLabel: "Code",
          },
          retainedNotice: isOffline ? `${w.home} · ${whenText(s, new Date(briefNow).toISOString())}` : null,
        }
      : null;
  const resolvedWebHome =
    webLiveContext === null
      ? null
      : resolveMobileHomeContext({
          shopId: webShopId,
          switching: false,
          offline: isOffline,
          refreshFailed: !home?.read && isOffline,
          live: webLiveContext,
          retainedNotice: webLiveContext.retainedNotice ?? null,
          retainedAt: briefNow,
          persist: false,
        });
  // Keep destination labels in the current language even when showing a retained offline context.
  const webHomeContext: MobileHomeContext | null =
    resolvedWebHome?.destinations
      ? {
          ...resolvedWebHome,
          destinations: {
            ...resolvedWebHome.destinations,
            navLabel: `${webShopName} · ${w.home}`,
            labels: webDestLabels,
          },
        }
      : resolvedWebHome;
  const latestWebHome = useRef<MobileHomeContext | null>(null);
  latestWebHome.current = webLiveContext;
  // Persist live returning workspace context in an effect (pure render) and clear on sign-out.
  useEffect(() => {
    if (!signedIn) {
      latestWebHome.current = null;
      clearMobileHomeContexts();
      clearMobileWorkspaceDrafts();
      return;
    }
    if (latestWebHome.current && !isOffline && latestWebHome.current.kind === "returning") {
      keepMobileHomeContext(latestWebHome.current);
    }
  }, [signedIn, isOffline, webShopId, webHasReturning, activeWaiting, activeOldest, brief?.id]);
  // Top Needs you banner shows the cross-workspace inbox on the default owned workspace (matching Needs you / drawer
  // badges), but scopes strictly to the active workspace whenever a helper or non-default workspace is selected so
  // another workspace's requests never appear while viewing a helper workspace.
  const bannerWaiting = scopeFallsBackToGlobal ? (home?.waiting ?? 0) : activeWaiting;
  const bannerOldest = scopeFallsBackToGlobal ? (home?.oldest ?? null) : activeOldest;
  const homeView =
    view === "today" && signedIn && home ? (
      <HomeScreen
        words={homeWords}
        greeting={s.greeting(partOfDay(Date.now()), null)}
        name={greetName(home.name)}
        needs={bannerWaiting > 0 && bannerOldest !== null ? { count: bannerWaiting, title: bannerOldest } : null}
        clear={home.read && bannerWaiting === 0}
        deck={deck}
        open={(to) => {
          if (to.kind === "feed") go("chat");
        }}
        openNeeds={() => go("needs")}
        workspaceContext={webHomeContext}
      />
    ) : null;

  const unsupportedBanner = !routeCheck.supported ? (
    <div className="pf-notes" data-testid="shell-unsupported-route" role="alert">
      <section className="pf-card-box">
        <p className="pf-flat">
          {routeCheck.kind === "deferred_link"
            ? "This link isn't supported here yet. Open Home or Needs you to check what waits."
            : "This page isn't available here. Return to Home to continue."}
        </p>
        {routeCheck.label && <p className="hint pf-flat pf-wrap">{routeCheck.label}</p>}
        <div className="pf-offline-actions">
          <Button
            kind="primary"
            onClick={() => {
              clearUnsupportedRoute();
              go("today");
              focusTitle();
            }}
          >
            {w.home}
          </Button>
          {signedIn && (
            <Button
              kind="secondary"
              onClick={() => {
                clearUnsupportedRoute();
                go("needs");
                focusTitle();
              }}
            >
              {s.tabs.needs}
            </Button>
          )}
        </div>
      </section>
    </div>
  ) : null;
  const combinedNotes =
    unsupportedBanner || notes ? (
      <>
        {unsupportedBanner}
        {notes}
      </>
    ) : undefined;

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const finePointer =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: fine)").matches;

  const charWords = s.locale === "th" ? CHARACTER_WORDS_TH : CHARACTER_WORDS_EN;
  const canShowCharacters = signedIn && owns && activeIsCompanion;
  const activeChar = canShowCharacters ? (characters.find((c) => c.id === activeCharId) ?? null) : null;

  const characterPicker = canShowCharacters ? (
      <CharacterPicker
        variant="drawer"
        words={charWords}
        characters={characters}
        activeId={activeCharId}
        onSelect={(id) => {
          setActiveCharId(id);
          setMenu(false);
          go("chat");
        }}
        onAdd={() => {
          setMenu(false);
          setCharSheet({ open: true, editing: null });
        }}
        onEdit={(c) => {
          setMenu(false);
          setCharSheet({ open: true, editing: c });
        }}
      />
    ) : undefined;

  return (
    <>
      <MobileShell
        words={w}
        tab={tab}
        pinned={pinnedTabs}
        pinnable={(id) => Object.hasOwn(PINNABLE, id)}
        onTab={onTab}
        // The Chat view is the web's own chat with Manut, the companion (item 338): Manut's face and name float at the top
        // centre over the one blur, with no bar. For a signed-in person it holds the lifelong conversation with the requests
        // inline (item 342, ManutThread.tsx); before signing in, the app's Chat view as before.
        title={
          view === "chat" ? (
            <ChatTitle
              companion
              name={w.manut}
              title={w.manut}
              character={activeChar ? { name: activeChar.name, look: lookOf(activeChar.look) } : null}
            />
          ) : (
            titleOf[view]
          )
        }
        float={view === "chat"}
        action={
          mayTalk && view === "today" ? (
            <Button kind="icon" label={voiceWords.voice} className="ps-round" onClick={() => { go("chat"); setCalling(true); }} testId="home-voice">
              <VoiceIcon />
            </Button>
          ) : mayTalk && view === "chat" ? (
            <Button kind="icon" label={calling ? voiceWords.endCall : voiceWords.call} className="ps-round" aria-pressed={calling} onClick={() => setCalling(!calling)} testId="chat-call">
              <CallIcon />
            </Button>
          ) : view === "more" ? (
            <MoreAction words={moreWords} />
          ) : null
        }
        titleRef={title}
        titleHidden={ownHeading}
        back={parent ? () => go(parent) : null}
        menu={wide ? null : { open: menu, controls: drawerId, onOpen: () => setMenu(true) }}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
        practice={practice ? { note: practice } : null}
        // Home starts a chat where the Manut tab would open a working thread (item 338): signed in, the conversation live and
        // its API accepting a message (`canSend`, read by ManutThread, which also covers the role and the operator's switch).
        // Where it would not, the pill slot says so in the phone's one line, by the same rule the phone uses.
        pill={
          view === "more" ? (
            <MorePill words={moreWords} />
          ) : homeView ? (
            <HomeComposer words={{ "phone.askAnything": w.askAnything, "phone.cannotStart": w.cannotStart }} state={composerState(mayStart)} onStart={() => go("chat")} />
          ) : null
        }
        notes={combinedNotes}
        keyboard={keyboard}
        wide={wide}
        modal={drawerOpen || top !== null || charSheet !== null}
        testId="app-shell"
        sidebar={
          <ShellDrawer
            words={drawerWords}
            brand={s.brand}
            rows={rows}
            modal={false}
            open
            close={() => setMenu(false)}
            onCollapse={() => setSidebarCollapsed(true)}
            id={drawerId}
            sectionExtra={characterPicker}
          />
        }
        drawer={<ShellDrawer words={drawerWords} brand={s.brand} rows={rows} modal open={menu} close={closeMenu} id={drawerId} sectionExtra={characterPicker} />}
        overlay={
          <>
            {top === "settings" && <WebSettings s={s} host={hostSettings} mac={mac} close={() => setTop(null)} budget={budget} />}
            {top === "search" && (
              <WebSearch
                s={s}
                asks={asks}
                mac={mac}
                active={active}
                api={api}
                signedIn={signedIn}
                onSignedOut={onSignedOut}
                onShopsRefreshed={onShopsRefreshed}
                onOpenMac={onOpenMac}
                close={() => setTop(null)}
              />
            )}
            {charSheet && (
              <CharacterSheet
                initial={charSheet.editing}
                editable={owns}
                words={charWords}
                onClose={() => setCharSheet(null)}
                onSave={saveWebCharacter}
                onDelete={deleteWebCharacter}
              />
            )}
          </>
        }
      >
        {thread && (
          // The conversation scrolls in its own scroller, read upwards a page at a time, with the composer at its foot. It stays
          // mounted when the person opens another tab, only hidden: a message still on its way, or waiting to be sent again,
          // would otherwise be lost with the thread, and its failure would land on an instance nobody sees. Sign-out and a
          // changed workspace still clear it (`thread` goes null; ManutThread is keyed by workspace). A Call request made on Home
          // waits in `callFor` and reaches the thread only once Chat shows, so the microphone never opens on a hidden view.
          <div style={{ display: view === "chat" && !linkedChat ? "contents" : "none" }} data-testid="companion-slot">
            <ManutThread s={s} {...thread} briefs={signedIn ? briefsOf(feed) : []} visible={view === "chat" && !linkedChat} call={{ on: calling && view === "chat" && !linkedChat, set: setCalling }} onCanSend={onCanSend} enterToSend={finePointer} characterId={canShowCharacters ? activeCharId : null} />
          </div>
        )}
        {homeView ??
          (view === "more" ? (
            <MoreHub words={moreWords} tiles={tiles} />
          ) : view === "scheduled" && scheduled ? (
            <div className="pf-scroll">
              <div className="pf-page" style={{ overflowWrap: "anywhere" }}>
                <ScheduledPage key={activeId} words={s.controls} api={scheduled} />
              </div>
            </div>
          ) : view === "sites" && sites ? (
            <div className="pf-scroll">
              <div className="pf-page" style={{ overflowWrap: "anywhere" }}>
                <SitesPage key={activeId} words={s.sites} api={sites} />
              </div>
            </div>
          ) : view === "data" && data ? (
            <div className="pf-scroll">
              <div className="pf-page" style={{ overflowWrap: "anywhere" }}>
                <DataPage key={activeId} words={s.data} api={data} />
              </div>
            </div>
          ) : view === "customize" && customize ? (
            <div className="pf-scroll">
              <div className="pf-page" style={{ overflowWrap: "anywhere" }}>
                <CustomizePage key={activeId} words={s.controls} api={customize} />
              </div>
            </div>
          ) : view === "chat" && thread && !linkedChat ? null : (
          <div className="pf-scroll">
            {/* As the owner's other pages (OWNER_MAIN): a word with nowhere to break breaks at its card's edge. */}
            <div ref={page} className="pf-page" aria-live="polite" style={{ overflowWrap: "anywhere" }}>
              {body}
            </div>
          </div>
          ))}
      </MobileShell>
    </>
  );
}
