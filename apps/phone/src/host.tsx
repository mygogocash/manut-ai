// The iPhone app's MobileHost (item 335b): what the shared frame in @manut/mobile-ui needs from this platform, and the frame
// as this app draws it.
//
// The frame asks a host for the Your Mac page (pairing, the Macs and their controls) and, since item 346a, the phone's voice
// (src/voice.ts). That page is the web app's own tab (packages/mobile-ui/src/mac/MacTab.tsx), drawn here with this app's words, its backend (live, through the iOS
// Keychain, or Practice mode's pretend Mac) and Practice mode, as it was before the move: its pairing, passkeys, camera and
// terminal are the platform's, and it stays in the web app until a later item moves it (docs/decisions/335b-mobile-ui.md).
import type { MacBackend } from "@manut/machine-client";
import { MobileHostProvider, MOBILE_LANG_NAMES, MOBILE_LANGS, type CloudControlsFactory, type CloudTransport, type HostSettings, type MobileHost, type MobileLang, type MobilePrefsStore, type OfflineStore, type PinnedTab, type ShellStart, type YourMacProps, MacTab, type PracticeBackend, type AppStrings } from "@manut/mobile-ui";
import { PhoneFrame as SharedFrame, type FrameProps } from "@manut/mobile-ui/frame";
import { useMemo } from "react";
import { phoneControls } from "./controls";
import { haptics as deviceHaptics } from "./haptics";
import { pairingScanner, type PairingScanner } from "./scanner";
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

let defaultControls: CloudControlsFactory | null = null;
/** The live phone's cloud controls factory, built once so the frame never remounts controls on unrelated renders. */
function realControls(): CloudControlsFactory {
  return (defaultControls ??= phoneControls());
}

/** This app's host: the Your Mac page drawn from the app's own words, backend and Practice mode, with this phone's reader and
 *  haptics, the cloud through the API plugin (item 341c), the live More and Settings cloud controls once signed in (item
 *  344d), and the sealed offline copy through the offline plugin (item 345), none of which practice has. */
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
  controls: CloudControlsFactory | null = realControls(),
): MobileHost {
  function YourMac({ machines, chats, now }: YourMacProps) {
    // The reader is the host's, handed to the page as a prop, so apps/web never imports the phone's module.
    return <MacTab s={s} backend={backend} machines={machines} {...(chats === undefined ? {} : { chats })} practice={practice} scanner={phone.scanner} now={now} />;
  }
  // The phone's own listening and reading aloud (item 346a), for the screens that show a microphone (items 337 and 338).
  return {
    YourMac, voice: phoneVoice(), voicePlatform: "iphone",
    cloud: practice ? null : cloud,
    controls: practice || !cloud ? null : controls,
    offline: practice ? null : offline,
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
  /** The live More and Settings cloud controls factory (item 344d); the phone's own unless a test injects seams. */
  controls?: CloudControlsFactory | null;
  /** Optional language switcher (English / Thai) offered inside Settings. */
  language?: { current: MobileLang; choose: (lang: MobileLang) => void };
}

/** The shared frame inside this app's host. */
export function PhoneFrame({ s, backend, practice, cloud = null, offline = null, start, pinnedTabs, prefs, device: given, controls, language, ...rest }: PhoneFrameProps) {
  // One host for as long as the words, the backend, Practice mode, the cloud, the copy, the device, the controls and the
  // starting place stay the same, so the Your Mac page is not drawn anew on every render of the frame.
  const startHost = start?.host, startChat = start?.chat;
  // What Settings shows that only this app knows: its version, its language (with live English/Thai switcher when wired), and, with the real vault and not
  // Practice's pretend Mac, that Face ID guards the keys to the paired Macs. Signed-in workspace switching, Budget, Data
  // controls and Sign out join through `controls` once the person signs in to the cloud (item 344d).
  const live = practice === null;
  const host = useMemo(
    () =>
      phoneHost(s, backend, practice, cloud, startHost !== undefined && startChat !== undefined ? { host: startHost, chat: startChat } : undefined, pinnedTabs, offline, prefs, {
        version: APP_VERSION,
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
        ...(live ? { faceId: true } : {}),
      }, given, controls === undefined ? realControls() : controls),
    [s, backend, practice, cloud, startHost, startChat, pinnedTabs, offline, prefs, live, given, controls, language],
  );
  return (
    <MobileHostProvider host={host}>
      <SharedFrame s={s} backend={backend} practice={practice !== null} {...rest} />
    </MobileHostProvider>
  );
}
