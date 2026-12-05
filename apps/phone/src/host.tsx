// The iPhone app's MobileHost (item 335b): what the shared frame in @manut/mobile-ui needs from this platform, and the frame
// as this app draws it.
//
// The one thing the frame asks of a host today is the Your Mac page (pairing, the Macs and their controls). That page is the
// web app's own tab (apps/web/src/app/mac/MacTab.tsx), drawn here with this app's words, its backend (live, through the iOS
// Keychain, or Practice mode's pretend Mac) and Practice mode, as it was before the move: its pairing, passkeys, camera and
// terminal are the platform's, and it stays in the web app until a later item moves it (docs/decisions/335b-mobile-ui.md).
import type { MacBackend } from "@manut/machine-client";
import { MobileHostProvider, type MobileHost, type PinnedTab, type ShellStart, type YourMacProps } from "@manut/mobile-ui";
import { PhoneFrame as SharedFrame, type FrameProps } from "@manut/mobile-ui/frame";
import { useMemo } from "react";
import { haptics as deviceHaptics } from "./haptics";
import { pairingScanner, type PairingScanner } from "./scanner";
import { MacTab } from "../../web/src/app/mac/MacTab";
import type { PracticeBackend } from "../../web/src/app/mac/practice";
import type { AppStrings } from "../../web/src/app/strings";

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

/** This app's host: the Your Mac page drawn from the app's own words, backend and Practice mode, with this phone's reader and haptics. */
export function phoneHost(
  s: AppStrings,
  backend: MacBackend,
  practice: PracticeBackend | null,
  start?: ShellStart,
  pinnedTabs?: readonly PinnedTab[],
  phone: PhoneDevice = realDevice(),
): MobileHost {
  function YourMac({ machines, chats, now }: YourMacProps) {
    // The reader is the host's, handed to the page as a prop, so apps/web never imports the phone's module.
    return <MacTab s={s} backend={backend} machines={machines} {...(chats === undefined ? {} : { chats })} practice={practice} scanner={phone.scanner} now={now} />;
  }
  return { YourMac, ...(phone.haptics ? { haptics: phone.haptics } : {}), ...(start ? { start } : {}), ...(pinnedTabs ? { pinnedTabs } : {}) };
}

export interface PhoneFrameProps extends Omit<FrameProps, "s" | "practice"> {
  s: AppStrings;
  /** Set while this is Practice mode: the pretend Mac, for the pages that say so. */
  practice: PracticeBackend | null;
  /** Where to open, from a notification's or the Live Activity's tap (src/nativePush.ts). Today's pushes carry only counts,
   *  so the app passes none yet; the shell opens the chat with its approval up when one is given. */
  start?: ShellStart;
  /** The tabs pinned beside the three. None today: item 335c's store keeps them, and item 339's long-press sets them. */
  pinnedTabs?: readonly PinnedTab[];
  /** The reader and haptics; the device's own unless a test gives others. */
  device?: PhoneDevice;
}

/** The shared frame inside this app's host. */
export function PhoneFrame({ s, backend, practice, start, pinnedTabs, device: given, ...rest }: PhoneFrameProps) {
  // One host for as long as the words, the backend, Practice mode and the starting place stay the same, so the Your Mac
  // page is not drawn anew on every render of the frame.
  const startHost = start?.host, startChat = start?.chat;
  const host = useMemo(
    () => phoneHost(s, backend, practice, startHost !== undefined && startChat !== undefined ? { host: startHost, chat: startChat } : undefined, pinnedTabs, given),
    [s, backend, practice, startHost, startChat, pinnedTabs, given],
  );
  return (
    <MobileHostProvider host={host}>
      <SharedFrame s={s} backend={backend} practice={practice !== null} {...rest} />
    </MobileHostProvider>
  );
}
