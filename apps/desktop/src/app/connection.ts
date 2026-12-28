// Whether the app reaches its runtime now, and whether it has been without it long enough to say it is offline (item 324, the
// flow's Offline states for the new chat and the box) or whether the server itself is answering with errors (item 237v,
// account.md "Server trouble"). The bridge reconnects by itself, flipping between "closed" and "connecting" as it retries
// (lib/bridge.ts), and the app starts "connecting": so "offline" waits a moment of no connection before it says so, and a
// page never flashes an offline banner as the app starts or as one retry follows another. The screens showing a kept copy
// because the API cannot be reached (runtime/link.ts) report offline or trouble at once, and a server answering 5xx
// ("unavailable") reports trouble immediately instead of blaming the person's own connection.
import { useEffect, useState } from "react";
import type { LinkState } from "../runtime/http";
import { linkNow, showingCacheNow, useLinkState, useShowingCache } from "../runtime/link";
import { getStore, useStore } from "../state/store";

/** How long without a connection before the app says it is offline. */
export const OFFLINE_AFTER_MS = 1_500;

/** The box's state while there is no connection (chat/parts/Composer.tsx `away`): it still takes words, kept as the chat's
 *  draft, and Send waits; "offline" and "trouble" also say why in a chip. False while connected. */
export type Away = false | "connecting" | "offline" | "trouble";

/** What the screens are told: `open` while the runtime answers, `offline` for a local-network banner, `trouble` for a
 *  server-trouble banner, and `away` for the box. */
export interface Connection {
  open: boolean;
  offline: boolean;
  trouble: boolean;
  away: Away;
}

/** The connection as the screens see it, from whether the runtime is open, whether only a kept copy is shown (offline or
 *  trouble at once: the runtime refuses a chat's writes then, runtime/http/host.ts), whether it has been missing for
 *  OFFLINE_AFTER_MS, and the connected host's link state so server trouble ("unavailable") is never mistaken for offline. */
export function connectionOf(open: boolean, showing: boolean, lasting: boolean, link: LinkState | null = null): Connection {
  const trouble = link === "unavailable" && (showing || !open);
  const offline = !trouble && (showing || (!open && lasting));
  const away: Away = trouble ? "trouble" : offline ? "offline" : open ? false : "connecting";
  return { open, offline, trouble, away };
}

/** Whether something that changes the workspace can be sent: the runtime answers, and the screens do not show a kept copy because nothing or
 *  nobody answers behind it, when the runtime refuses every change at once. */
export const reaches = (c: Connection): boolean => c.open && !c.offline && !c.trouble;

/** `reaches`, read at the moment it is asked: for a press, a timer or a late answer, which must not go by what a screen last drew. */
export function reachesNow(): boolean {
  return reaches(connectionOf(getStore().getState().conn === "open", showingCacheNow(), false, linkNow()));
}

export function useConnection(): Connection {
  const conn = useStore().conn;
  const showing = useShowingCache();
  const link = useLinkState();
  const open = conn === "open";
  // the connection has been missing for OFFLINE_AFTER_MS; set back as soon as it opens
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (open) {
      setLasting(false);
      return;
    }
    const id = setTimeout(() => setLasting(true), OFFLINE_AFTER_MS);
    return () => clearTimeout(id);
  }, [open]);
  return connectionOf(open, showing, lasting, link);
}
