// "Your Mac needs you" (item 78d, docs/remote-access.md, "Push"): what the Mac keeps and decides so a paired phone that
// is not connected hears, with no content, that an ask opened.
//
// - The push addresses. A phone that turns on "Tell me when my Mac needs me" sends the Mac its push address inside the
//   channel (serve.ts, `notify`); the Mac keeps it here, by device id, and hands it to the relay (`webpush`, link.ts),
//   again at every `ready`, so a relay that forgot the Mac learns it back. It is kept in this computer's local storage,
//   as the switch is (state.ts), and not in the keychain: it is no secret, since a push to it needs the relay's own
//   signed key (VAPID), and it says only where that phone's browser receives pushes. Unpair forgets it.
// - When to push (`PushPlan`). When an ask opens and no paired phone has a session open, the Mac sends the relay `push`
//   naming every paired phone with an address, at most once for each ask and never twice within `PUSH_GAP_MS`. An ask
//   that opens inside that gap is not pushed for: the phone was told less than two minutes ago and that notification
//   still stands. Asks already open when the switch turns on are never pushed for, since the person was just at the Mac.
// - The iPhone app (item 241): instead of a push address it sends its APNs device token with the environment the token
//   belongs to, which the Mac keeps in the same book, by device id, and hands the relay as `pushToken`, by the same rule
//   the relay checks (`apnsTargetOk`). It is no secret either: a push to it needs the relay's own signed provider token.
// - The Live Activity (item 242): the app's target may carry its push-to-start token and its running activity's token,
//   kept with the device token and handed the relay with it. When to send the relay the counts is live.ts's.
import { type ApnsTarget, apnsTargetOf, apnsTargetOk, pushAddressOk, sameApnsTarget } from "@manut/remote-channel";
import type { Told } from "../lib/askTold";

/** The least time between two pushes from this Mac. The relay allows one Mac 30 an hour (`RelayObject.pushesPerHour`), so
 *  this Mac never reaches that. */
export const PUSH_GAP_MS = 2 * 60_000;

export const PUSH_KEY = "manut.remote.push";

/** Where one phone is woken: its Web Push address (item 78d), or its APNs device token and environment (item 241). */
export type PushTarget = string | ApnsTarget;

/** Whether two targets are the same one, Live Activity tokens included, or both none. */
export function sameTarget(a: PushTarget | null, b: PushTarget | null): boolean {
  if (a === null || b === null || typeof a === "string" || typeof b === "string") return a === b;
  return sameApnsTarget(a, b);
}

/** Where the push targets are kept: device id to target. */
export interface PushStore {
  read(): Record<string, PushTarget>;
  write(book: Record<string, PushTarget>): void;
}

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

/** Reads only what is a device id with a push address or an APNs target the relay would take; anything else is dropped,
 *  and a target keeps its tokens and environment alone. */
function clean(value: unknown): Record<string, PushTarget> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, PushTarget> = {};
  for (const [id, target] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/.test(id)) continue;
    if (pushAddressOk(target)) out[id] = target;
    else if (apnsTargetOk(target)) out[id] = apnsTargetOf(target);
  }
  return out;
}

/** This computer's local storage, under `manut.remote.push`. A read that fails is an empty book, and a write that fails
 *  keeps nothing: the phone sends its address again at its next session. */
export function localPushStore(storage: Storage | undefined = typeof localStorage === "undefined" ? undefined : localStorage): PushStore {
  return {
    read: () => {
      try {
        const raw = storage?.getItem(PUSH_KEY);
        return raw ? clean(JSON.parse(raw)) : {};
      } catch {
        return {};
      }
    },
    write: (book) => {
      try {
        storage?.setItem(PUSH_KEY, JSON.stringify(book));
      } catch {
        // Not kept.
      }
    },
  };
}

/** In memory, for tests and for where there is no local storage. */
export function memoryPushStore(start: Record<string, PushTarget> = {}): PushStore & { readonly book: Record<string, PushTarget> } {
  let book = clean(start);
  return {
    get book() {
      return book;
    },
    read: () => ({ ...book }),
    write: (next) => {
      book = clean(next);
    },
  };
}

/** Which asks the Mac has pushed for, or let go by, and when it last pushed. */
export class PushPlan {
  #seen = new Set<string>();
  #last = Number.NEGATIVE_INFINITY;

  /** `told` is the ledger of asks an earlier life of this page told the phones of (item 153i): while the terminal helper is on,
   *  a lane it kept comes back after a restart with its waiting ask rebuilt under the same request id, and that ask is not
   *  pushed for twice. With no ledger, or the helper off, an ask is new to every life, as before. */
  constructor(private readonly told?: Told) {}

  /** The asks open now are taken as already told: the switch just turned on, with the person at the Mac. */
  seed(open: Iterable<string>): void {
    this.#seen = new Set(open);
  }

  /** The asks open now, and whether a push could reach anyone (no phone connected, one with an address). True when a
   *  push should go now: an ask opened that was not seen before, and the last push was at least `PUSH_GAP_MS` ago. Every
   *  ask open now counts as seen afterwards, pushed for or not, and asks no longer open are let go. */
  consider(open: Iterable<string>, now: number, canPush: boolean): boolean {
    // The ledger of what an earlier life told is read once, with the saved switch (`toldReady`, as `askTold.ts` asks). Until then
    // nothing is weighed or counted as seen, so an ask that came first is weighed against it once it is read, and kept in it,
    // never pushed for a second time (153i review).
    if (this.told && !this.told.started()) return false;
    const asks = new Set(open);
    const unseen = [...asks].filter((ask) => !this.#seen.has(ask));
    const fresh = unseen.some((ask) => !this.told?.earlier(ask));
    for (const ask of unseen) this.told?.keep(ask);
    this.#seen = asks;
    if (!fresh || !canPush || now - this.#last < PUSH_GAP_MS) return false;
    this.#last = now;
    return true;
  }
}
