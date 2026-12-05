// Whether the app reaches its runtime now, and whether it has been without it long enough to say it is offline (item 324, the
// flow's Offline states for the new chat and the box). The bridge reconnects by itself, flipping between "closed" and
// "connecting" as it retries (lib/bridge.ts), and the app starts "connecting": so "offline" waits a moment of no connection
// before it says so, and a page never flashes an offline banner as the app starts or as one retry follows another. The screens
// showing a kept copy because the API cannot be reached (runtime/link.ts) is offline at once.
import { useEffect, useState } from "react";
import { useShowingCache } from "../runtime/link";
import { useStore } from "../state/store";

/** How long without a connection before the app says it is offline. */
export const OFFLINE_AFTER_MS = 1_500;

/** The box's state while there is no connection (chat/parts/Composer.tsx `away`): it still takes words, kept as the chat's
 *  draft, and Send waits; "offline" also says so in a chip. False while connected. */
export type Away = false | "connecting" | "offline";

/** What the screens are told: `open` while the runtime answers, `offline` for a banner, `away` for the box. */
export interface Connection {
  open: boolean;
  offline: boolean;
  away: Away;
}

/** The connection as the screens see it, from whether the runtime is open, whether only a kept copy is shown (offline at once:
 *  the runtime refuses a chat's writes then, runtime/http/host.ts), and whether it has been missing for OFFLINE_AFTER_MS. */
export function connectionOf(open: boolean, showing: boolean, lasting: boolean): Connection {
  const offline = showing || (!open && lasting);
  const away: Away = offline ? "offline" : open ? false : "connecting";
  return { open, offline, away };
}

export function useConnection(): Connection {
  const conn = useStore().conn;
  const showing = useShowingCache();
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
  return connectionOf(open, showing, lasting);
}
