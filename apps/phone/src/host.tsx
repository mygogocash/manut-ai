// The iPhone app's MobileHost (item 335b): what the shared frame in @manut/mobile-ui needs from this platform, and the frame
// as this app draws it.
//
// The frame asks a host for the Your Mac page (pairing, the Macs and their controls) and, since item 346a, the phone's voice
// (src/voice.ts). That page is the web app's own tab (apps/web/src/app/mac/MacTab.tsx), drawn here with this app's words, its backend (live, through the iOS
// Keychain, or Practice mode's pretend Mac) and Practice mode, as it was before the move: its pairing, passkeys, camera and
// terminal are the platform's, and it stays in the web app until a later item moves it (docs/decisions/335b-mobile-ui.md).
import type { MacBackend } from "@manut/machine-client";
import { MobileHostProvider, type CloudTransport, type HostSettings, type MobileHost, type MobilePrefsStore, type OfflineStore, type PinnedTab, type ShellStart, type YourMacProps } from "@manut/mobile-ui";
import { PhoneFrame as SharedFrame, type FrameProps } from "@manut/mobile-ui/frame";
import { useMemo } from "react";
import { haptics as deviceHaptics } from "./haptics";
import { pairingScanner, type PairingScanner } from "./scanner";
import { MacTab } from "../../web/src/app/mac/MacTab";
import type { PracticeBackend } from "../../web/src/app/mac/practice";
import type { AppStrings } from "../../web/src/app/strings";
import { APP_VERSION } from "./version";
import { phoneVoice } from "./voice";

export { BareFrame, SETTLE_MS } from "@manut/mobile-ui/frame";

/** What this phone has that the web does not (item 347b): the camera reader for the pairing screen and the haptics. A test gives stand-ins. */
export interface PhoneDevice {
  scanner: PairingScanner;
  haptics: MobileHost["haptics"];
}

let device: PhoneDevice | null = null;
/** The real ones, made once: outside the app's web view the reader says it is not available and the haptics call nothing. */
function realDevice(): PhoneDevice {
  return (device ??= { scanner: pairingScanner(), haptics: deviceHaptics() });
}

/** This app's host: the Your Mac page drawn from the app's own words, backend and Practice mode, with this phone's reader and
 *  haptics, the cloud through the API plugin (item 341c) and the sealed offline copy through the offline plugin (item 345),
 *  neither of which practice has. */
export function phoneHost(
  s: AppStrings,
  backend: MacBackend,
  practice: PracticeBackend | null,
  cloud: CloudTransport | null = null,
  start?: ShellStart,
  pinnedTabs?: readonly PinnedTab[],
  offline: OfflineStore | null = null,
  prefs?: MobilePrefsStore,
  settings?: HostSettings,
  phone: PhoneDevice = realDevice(),
): MobileHost {
  function YourMac({ machines, chats, now }: YourMacProps) {
    // The reader is the host's, handed to the page as a prop, so apps/web never imports the phone's module.
    return <MacTab s={s} backend={backend} machines={machines} {...(chats === undefined ? {} : { chats })} practice={practice} scanner={phone.scanner} now={now} />;
  }
  // The phone's own listening and reading aloud (item 346a), for the screens that show a microphone (items 337 and 338).
  return {
    YourMac, voice: phoneVoice(), voicePlatform: "iphone", cloud: practice ? null : cloud, offline: practice ? null : offline,
    ...(phone.haptics ? { haptics: phone.haptics } : {}),
    ...(start ? { start } : {}), ...(pinnedTabs ? { pinnedTabs } : {}), ...(prefs ? { prefs } : {}), ...(settings ? { settings } : {}),
  };
}

export interface PhoneFrameProps extends Omit<FrameProps, "s" | "practice"> {
  s: AppStrings;
  /** Set while this is Practice mode: the pretend Mac, for the pages that say so. */
  practice: PracticeBackend | null;
  /** The way to Manut AI's cloud, for the account card beside the Your Mac page; none in practice or with no API. */
  cloud?: CloudTransport | null;
  /** The sealed offline copy, for Settings › Storage; none in practice or with no API. */
  offline?: OfflineStore | null;
  /** Where to open, from a notification's or the Live Activity's tap (src/nativePush.ts). Today's pushes carry only counts,
   *  so the app passes none yet; the shell opens the chat with its approval up when one is given. */
  start?: ShellStart;
  /** The tabs pinned beside the three, where a test or a tour fixes them. The app gives none: what a person pinned on More is
   *  kept in `prefs` and read from there. */
  pinnedTabs?: readonly PinnedTab[];
  /** The phone's preferences (src/prefs.ts, item 335c): the pins, kept in UserDefaults, or in memory in Practice mode. */
  prefs?: MobilePrefsStore;
  /** The reader and haptics; the device's own unless a test gives others. */
  device?: PhoneDevice;
}

/** The shared frame inside this app's host. */
export function PhoneFrame({ s, backend, practice, cloud = null, offline = null, start, pinnedTabs, prefs, device: given, ...rest }: PhoneFrameProps) {
  // One host for as long as the words, the backend, Practice mode, the cloud, the copy, the device and the starting place stay
  // the same, so the Your Mac page is not drawn anew on every render of the frame.
  const startHost = start?.host, startChat = start?.chat;
  // What Settings shows that only this app knows: its version, its language (English today), and, with the real vault and not
  // Practice's pretend Mac, that Face ID guards the keys to the paired Macs. It has no sign-in, workspace or budget yet
  // (items 341 and 344), so those rows are not drawn; the look prefs are the store above, read by the frame.
  const live = practice === null;
  const host = useMemo(
    () =>
      phoneHost(s, backend, practice, cloud, startHost !== undefined && startChat !== undefined ? { host: startHost, chat: startChat } : undefined, pinnedTabs, offline, prefs, {
        version: APP_VERSION,
        language: "English",
        ...(live ? { faceId: true } : {}),
      }, given),
    [s, backend, practice, cloud, startHost, startChat, pinnedTabs, offline, prefs, live, given],
  );
  return (
    <MobileHostProvider host={host}>
      <SharedFrame s={s} backend={backend} practice={practice !== null} {...rest} />
    </MobileHostProvider>
  );
}
