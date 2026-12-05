// What the shared mobile views need from the platform they run on (item 335b, Gate G3 in
// docs/decisions/2026-12-05-mobile-redesign.md): one interface, handed down through a React context, so the views in this
// package never import an app. The iPhone app gives its own (apps/phone/src/host.tsx); tests give a stand-in.
//
// It holds only what the moved views use today. Item 335c adds the preferences store, and later items voice and haptics,
// each as a field of its own when it is built.
import type { Machines } from "@manut/machine-client";
import type { VoiceEngines } from "@manut/voice";
import { createContext, useContext, type ComponentType, type ReactNode } from "react";

/** What the frame hands the host's Your Mac page. */
export interface YourMacProps {
  /** The frame's one list of Macs, so the page opens no second session to a Mac. */
  machines: Machines;
  /** Whether a paired Mac lists its chats on the page. The phone's More page leaves them out, since the drawer has them. */
  chats?: boolean;
  /** The clock, in milliseconds. */
  now: () => number;
}

export interface MobileHost {
  /** The Your Mac page: pairing with a Mac, the Macs paired, and each one's controls. It is the web app's own tab
   *  (apps/web/src/app/mac/MacTab.tsx), which the host draws with its own words, backend and Practice mode, since its
   *  pairing, passkeys, camera and terminal are each the platform's. The frame shows it before any Mac is paired and on
   *  its More page. */
  YourMac: ComponentType<YourMacProps>;
  /** The platform's voice (item 346a; Gate G6's VoiceHost): its listening and reading aloud behind @manut/voice's
   *  interfaces, the iPhone's `manut-voice` plugin (apps/phone/src/voice.ts) or the browser's Web Speech
   *  (`@manut/mobile-ui/voice`). None, or null, where the platform cannot listen: the views then show no microphone. The
   *  screens that draw it are items 337 and 338. */
  voice?: VoiceEngines | null;
}

const HostContext = createContext<MobileHost | null>(null);

export function MobileHostProvider({ host, children }: { host: MobileHost; children: ReactNode }) {
  return <HostContext.Provider value={host}>{children}</HostContext.Provider>;
}

/** The host the views run in. A view drawn with none is a mistake in the host, said at once rather than drawn half. */
export function useMobileHost(): MobileHost {
  const host = useContext(HostContext);
  if (!host) throw new Error("A @manut/mobile-ui view was drawn outside MobileHostProvider");
  return host;
}
