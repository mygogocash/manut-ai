// What the shared mobile views need from the platform they run on (item 335b, Gate G3 in
// docs/decisions/2026-12-05-mobile-redesign.md): one interface, handed down through a React context, so the views in this
// package never import an app. The iPhone app gives its own (apps/phone/src/host.tsx); tests give a stand-in.
//
// It holds only what the moved views use today. Item 335c adds the preferences store, and later items voice and haptics,
// each as a field of its own when it is built.
import type { Machines } from "@manut/machine-client";
import type { Platform, VoiceEngines } from "@manut/voice";
import { createContext, useContext, useMemo, useState, type ComponentType, type ReactNode } from "react";
import type { CloudTransport } from "./cloud/client";
import type { CloudControlsFactory } from "./controls/cloudControls";
import type { OfflineStore } from "./offline/model";
import type { RemoveChatWords } from "./strings/removeChat";
import type { ShareChatWords } from "./strings/shareChat";
import type { HostSettings } from "./settings/model";
import { createMemoryPrefsStore, type MobilePrefsStore } from "./prefsSchema";
import type { PinnedTab } from "./shell/model";

/** What the frame hands the host's Your Mac page. */
export interface YourMacProps {
  /** The frame's one list of Macs, so the page opens no second session to a Mac. */
  machines: Machines;
  /** Whether a paired Mac lists its chats on the page. The phone's More page leaves them out, since the drawer has them. */
  chats?: boolean;
  /** The clock, in milliseconds. */
  now: () => number;
}

/** The haptics a host may give (item 347b): the three the frame calls. The phone's `haptics()` fits it as it is; it already stays quiet under
 *  reduced motion and never throws or waits, so the views call it plainly and never check either. */
export interface HostHaptics {
  impact(style: "light" | "medium" | "heavy"): void;
  notification(kind: "success" | "warning" | "error"): void;
  selection(): void;
}

/** Where the shell opens instead of where it would by itself (item 336): a chat, with its waiting approval up as a sheet, as a
 *  tap on a notification or the Live Activity asks (apps/phone/src/nativePush.ts). `host` is the Mac's id in `Machines`. A
 *  chat on a Mac the phone no longer holds is not opened, and the shell opens as it would have. */
export interface ShellStart {
  readonly host: string;
  readonly chat: string;
}

/** One of the workspace's chats with Manut in the cloud (item 343): a task thread of `GET /v1/web/chat/threads`, never a
 *  companion segment, which is the Manut tab's. `pinned` is the server's, so it follows the person to every device. */
export interface WorkspaceChat {
  readonly id: string;
  readonly title: string;
  readonly pinned: boolean;
  /** When it was last written, in milliseconds. */
  readonly updatedAt: number;
}

/** The workspace's chats, for a host signed in to the cloud. The drawer lists them beside the Macs' and pins them through
 *  `pin`, which sets or clears the server's pin (`POST /v1/web/chat/threads/pin`) and answers whether it took; the host then
 *  gives the list again with the pin as the server keeps it. */
export interface WorkspaceChats {
  readonly chats: readonly WorkspaceChat[];
  pin(id: string, pinned: boolean): Promise<boolean>;
  open(id: string): void;
  /** Opens the shared approval-core removal flow for a cloud chat (owner only; omitted for helpers). */
  remove?: (chat: { readonly id: string; readonly title: string }) => void;
  /** True while offline: Remove stays disabled so no removal can start without a connection. */
  offline?: boolean;
  /** Optional localized copy for the Remove action; defaults to `removeChatEn`. */
  removeWords?: Pick<RemoveChatWords, "remove" | "removeNamed" | "offline">;
  /** Opens the share sheet for a cloud chat (owner only; omitted for helpers, who never see Share). Item 331k. */
  share?: (chat: { readonly id: string; readonly title: string }) => void;
  shareWords?: Pick<ShareChatWords, "share" | "shareNamed">;
}

export interface MobileHost {
  /** The Your Mac page: pairing with a Mac, the Macs paired, and each one's controls. It is the web app's own tab
   *  (packages/mobile-ui/src/mac/MacTab.tsx), which the host draws with its own words, backend and Practice mode, since its
   *  pairing, passkeys, camera and terminal are each the platform's. The frame shows it before any Mac is paired and on
   *  its More page. */
  YourMac: ComponentType<YourMacProps>;
  /** The platform's voice (item 346a; Gate G6's VoiceHost): its listening and reading aloud behind @manut/voice's
   *  interfaces, the iPhone's `manut-voice` plugin (apps/phone/src/voice.ts) or the browser's Web Speech
   *  (`@manut/mobile-ui/voice`). None, or null, where the platform cannot listen: the views then show no microphone. The
   *  screens that draw it are items 337 and 338. */
  voice?: VoiceEngines | null;
  /** Where audio goes when this platform cannot recognize a language itself, for the one question asked before the first
   *  listen (item 346b): the iPhone's Apple, or the browser's own speech service. The web by default. */
  voicePlatform?: Platform;
  /** The way to Manut AI's cloud (item 341c): the web's fetch on the API's origin, or the phone's `manut-api` plugin. The
   *  frame's account card signs in and lists the workspaces through it, beside the Your Mac page. Null where there is no
   *  cloud to reach: a build with no API, and practice, which reaches nothing. */
  cloud?: CloudTransport | null;
  /** Live More and Settings controls for a signed-in workspace (item 344d): workspace switcher, Budget, Scheduled,
   *  Customize, Sites and Data controls through the host's cloud client once signed in, with owner vs helper scoping.
   *  Null or absent leaves them off (Practice mode, unpaired/signed-out Mac-only hosts). */
  controls?: CloudControlsFactory | null;
  /** The sealed offline copy (item 345): the iPhone's `manut-offline` plugin (apps/phone/src/offline.ts), which keeps
   *  nothing until the person turns it on in Settings › Storage. None, or null, where chats live in memory only: the web at
   *  `/app/`, practice, and a build with no plugin. Signing out clears it. */
  offline?: OfflineStore | null;
  /** Haptics, where the platform has them (the iPhone app); the web's host gives none and the views then play nothing. A haptic
   *  follows what the screen already shows in words: the frame calls it after an ask is settled or a page is reached, never instead. */
  haptics?: HostHaptics;
  /** The tabs the person pinned beside Home, Manut and More, at most two (Gate G2). None by default: item 335c's store
   *  keeps them and item 339's long-press sets them. */
  pinnedTabs?: readonly PinnedTab[];
  /** One starting place, read when the shell first opens (a notification's tap). */
  start?: ShellStart;
  /** What Settings (item 340) shows that only the host knows: the person, the look prefs, the budget, Face ID, signing out.
   *  Each is given only where it works now; with none given the sheet shows what the Macs say and the storage note. */
  settings?: HostSettings;
  /** The phone's non-secret preferences (item 335c): the tabs and chats a person pinned, kept between runs. A host with none
   *  still pins, for as long as the page is open (more/usePrefs.ts). */
  prefs?: MobilePrefsStore;
  /** Opens Search (item 340 builds it and gives this). While there is none, no Search pill or button is drawn, since a control
   *  whose item is not built is left out, never shown dead. */
  onSearch?: () => void;
  /** Opens Settings (item 340), from the gear at the top right of More and the Account button in the drawer. None until 340. */
  onSettings?: () => void;
  /** The workspace's chats in the cloud, with their server pins (item 343). None while the host is not signed in to the
   *  cloud: the drawer then lists the Macs' chats alone, pinned on this device. */
  workspace?: WorkspaceChats;
  /** The person's own name, where the host knows it, for Home's greeting (item 337). Never guessed: left out, Home greets
   *  without a name. The phone app knows none yet (a Mac pairing names the Mac, not the person). */
  userName?: string;
}

const HostContext = createContext<MobileHost | null>(null);

/** A host that gives no preferences store gets one in memory, made once for this provider, so every view under it (Settings in
 *  the frame, the look the shell applies, a pin on More) reads and changes the same one. A store made per hook call would let
 *  Settings change a store that nothing else reads. A nested provider copies the outer host, so it inherits the same store. */
export function MobileHostProvider({ host, children }: { host: MobileHost; children: ReactNode }) {
  const [fallback] = useState(createMemoryPrefsStore);
  const value = useMemo(() => (host.prefs ? host : { ...host, prefs: fallback }), [host, fallback]);
  return <HostContext.Provider value={value}>{children}</HostContext.Provider>;
}

/** The host, or none: the views that may be drawn outside a host (the composer, shared with the web's `/app/`) read this. */
export function useOptionalMobileHost(): MobileHost | null {
  return useContext(HostContext);
}

/** The host the views run in. A view drawn with none is a mistake in the host, said at once rather than drawn half. */
export function useMobileHost(): MobileHost {
  const host = useContext(HostContext);
  if (!host) throw new Error("A @manut/mobile-ui view was drawn outside MobileHostProvider");
  return host;
}
