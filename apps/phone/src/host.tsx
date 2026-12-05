// The iPhone app's MobileHost (item 335b): what the shared frame in @manut/mobile-ui needs from this platform, and the frame
// as this app draws it.
//
// The frame asks a host for the Your Mac page (pairing, the Macs and their controls) and, since item 346a, the phone's voice
// (src/voice.ts). That page is the web app's own tab (apps/web/src/app/mac/MacTab.tsx), drawn here with this app's words, its backend (live, through the iOS
// Keychain, or Practice mode's pretend Mac) and Practice mode, as it was before the move: its pairing, passkeys, camera and
// terminal are the platform's, and it stays in the web app until a later item moves it (docs/decisions/335b-mobile-ui.md).
import type { MacBackend } from "@manut/machine-client";
import { MobileHostProvider, type MobileHost, type YourMacProps } from "@manut/mobile-ui";
import { PhoneFrame as SharedFrame, type FrameProps } from "@manut/mobile-ui/frame";
import { useMemo } from "react";
import { MacTab } from "../../web/src/app/mac/MacTab";
import type { PracticeBackend } from "../../web/src/app/mac/practice";
import type { AppStrings } from "../../web/src/app/strings";
import { phoneVoice } from "./voice";

export { BareFrame, SETTLE_MS } from "@manut/mobile-ui/frame";

/** This app's host: the Your Mac page drawn from the app's own words, backend and Practice mode. */
export function phoneHost(s: AppStrings, backend: MacBackend, practice: PracticeBackend | null): MobileHost {
  function YourMac({ machines, chats, now }: YourMacProps) {
    return <MacTab s={s} backend={backend} machines={machines} {...(chats === undefined ? {} : { chats })} practice={practice} now={now} />;
  }
  // The phone's own listening and reading aloud (item 346a), for the screens that show a microphone (items 337 and 338).
  return { YourMac, voice: phoneVoice() };
}

export interface PhoneFrameProps extends Omit<FrameProps, "s" | "practice"> {
  s: AppStrings;
  /** Set while this is Practice mode: the pretend Mac, for the pages that say so. */
  practice: PracticeBackend | null;
}

/** The shared frame inside this app's host. */
export function PhoneFrame({ s, backend, practice, ...rest }: PhoneFrameProps) {
  // One host for as long as the words, the backend and Practice mode stay the same, so the Your Mac page is not drawn anew
  // on every render of the frame.
  const host = useMemo(() => phoneHost(s, backend, practice), [s, backend, practice]);
  return (
    <MobileHostProvider host={host}>
      <SharedFrame s={s} backend={backend} practice={practice !== null} {...rest} />
    </MobileHostProvider>
  );
}
