// Webhook addresses on the Mac (item 109, docs/remote-access.md "Threads started by a webhook"). An address lives at the API
// (`/v1/inbound/hook/<id>`), which checks each delivery's signature, freshness and id and holds it for this Mac for up to a
// day; this module keeps the Mac's side: which address starts which workflow file, the deliveries already taken, and the
// small makers the card needs (an address's id, GitHub's secret, the address itself).
//
// Nothing secret is kept here. The secret is made, shown once and sent to the server over the relay's authenticated socket,
// or pasted from Stripe and sent the same way; the binding below keeps only the address's id, the file, its event and
// whether the relay said it keeps it. It lives with the app's own settings (`localStorage` `manut.workflows.hooks`, beside
// the allowances), never in the workflows folder, so nothing that writes a workflow file can bind an address to it. A
// record that cannot be read binds nothing, and the relay is then told to let every address go at its next `ready`: it
// fails closed, as an unreadable allowance allows nothing.
//
// A delivery carries the address, the sender's id for it, its event and when the API took it, and nothing of its own words:
// the run it starts sends exactly the steps the person allowed (runner.ts `deliver`).
//
// Item 109c: a new secret for an address is kept beside the secret before it until the Mac finishes the rotation, by
// confirming the new one (the person holds it) or reverting it (nobody does). What is left to finish is kept beside the
// bindings (`manut.workflows.hookSettles`), by address and version only, so a quit before the relay acknowledged it leaves
// nothing half done: it is sent again after the restart.
import { readStorage } from "../lib/storage";

/** The events a workflow's file may name as its `webhook`, as the API's addresses take them (apps/api/src/hooks.ts). */
export const HOOK_EVENTS = ["github.pull_request.opened", "stripe.payment_intent.succeeded"] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];
export type HookKind = "github" | "stripe";

export const isHookEvent = (v: unknown): v is HookEvent => typeof v === "string" && (HOOK_EVENTS as readonly string[]).includes(v);

/** The kind of address an event needs: whose signing it checks. */
export const hookKind = (event: HookEvent): HookKind => (event.startsWith("github.") ? "github" : "stripe");

/** An address's id: base64url of 32 random bytes, 43 characters, as the API takes it. */
export const HOOK_ID = /^[A-Za-z0-9_-]{43}$/;
/** Item 109b: the version of one `hook`, base64url of 16 random bytes, 22 characters (apps/api/src/hooks.ts HOOK_ASK). The
 *  relay's answer names it, so a late answer is never taken for the next ask's, and `confirm` names it. */
export const HOOK_ASK = /^[A-Za-z0-9_-]{22}$/;
/** A sender's id for one delivery, as the API passes it on. */
export const DELIVERY_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** At most this many addresses: the relay keeps no more for one Mac. */
export const HOOKS_MAX = 20;
/**
 * How long a delivery's id is remembered here: as long as the API remembers it (four days, past Stripe's three days of
 * retries, item 109a), which is longer than it holds one.
 */
export const SEEN_MS = 4 * 86_400_000;
/** At most this many ids remembered; the oldest go first. */
const SEEN_MAX = 500;

const HOOKS_KEY = "manut.workflows.hooks";
const SEEN_KEY = "manut.workflows.deliveries";

/** One address this Mac keeps. `kept`: the relay said it keeps it (a Stripe address waits for its secret until then). */
export interface HookBinding {
  file: string;
  event: HookEvent;
  /** when it was made, in ms */
  at: number;
  kept: boolean;
}

/** Bindings by address id. */
export type HookBindings = Record<string, HookBinding>;

/** One delivery, as the relay hands it over. `at` is when the API took it, in seconds. */
export interface HookDelivery {
  hook: string;
  id: string;
  event: HookEvent;
  at: number;
}

/** A file name the shell lists (src-tauri/src/workflows.rs `plain_name`). */
const plainFile = (f: unknown): f is string => typeof f === "string" && f.length <= 100 && /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(f);

/** The saved bindings; anything that is not exactly a binding is left out, so it binds nothing. */
export function parseHookBindings(text: string | null): HookBindings {
  const out: HookBindings = {};
  let v: unknown;
  try {
    v = text ? JSON.parse(text) : {};
  } catch {
    return out;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [id, b] of Object.entries(v as Record<string, unknown>)) {
    if (!HOOK_ID.test(id) || !b || typeof b !== "object") continue;
    const o = b as Record<string, unknown>;
    if (!plainFile(o.file) || !isHookEvent(o.event) || typeof o.at !== "number" || !Number.isFinite(o.at) || typeof o.kept !== "boolean") continue;
    out[id] = { file: o.file, event: o.event, at: o.at, kept: o.kept };
    if (Object.keys(out).length >= HOOKS_MAX) break;
  }
  return out;
}

export function readHookBindings(): HookBindings {
  return parseHookBindings(readStorage(HOOKS_KEY));
}

/** Saves `bindings`. With no storage nothing is kept, so after a restart the relay is told to let every address go. */
export function saveHookBindings(bindings: HookBindings): void {
  try {
    localStorage.setItem(HOOKS_KEY, JSON.stringify(bindings));
  } catch {
    /* no storage */
  }
}

/** The address bound to `file`, if any: one address for each workflow. */
export function bindingOf(bindings: HookBindings, file: string): { id: string; binding: HookBinding } | null {
  const hit = Object.entries(bindings).find(([, b]) => b.file === file);
  return hit ? { id: hit[0], binding: hit[1] } : null;
}

/** A delivery as the relay sent it, or null for anything that is not exactly one. */
export function parseDelivery(m: Record<string, unknown>): HookDelivery | null {
  const { hook, id, event, at } = m;
  if (typeof hook !== "string" || !HOOK_ID.test(hook) || typeof id !== "string" || !DELIVERY_ID.test(id)) return null;
  if (!isHookEvent(event) || typeof at !== "number" || !Number.isSafeInteger(at) || at < 0) return null;
  return { hook, id, event, at };
}

/** The ids taken, by `<address>:<id>`, with when each may be forgotten (ms). One Stripe event sent to two addresses is two
 *  deliveries, so an id is remembered under its address. */
export function parseSeen(text: string | null): Record<string, number> {
  try {
    const v: unknown = text ? JSON.parse(text) : {};
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1])));
  } catch {
    return {};
  }
}

/** The ids taken in this run of the app, with when each may be forgotten, whether or not storage kept them: storage that
 *  refuses a write must not let a delivery the relay sends again start a second run. */
const takenHere = new Map<string, number>();

/** Notes `d` as taken, unless it was taken before. Says whether it is new. Written before anything starts, so a delivery the
 *  relay sends again (its `taken` lost on the way) never starts a second run. */
export function noteDelivery(d: Pick<HookDelivery, "hook" | "id">, now: number): boolean {
  const key = `${d.hook}:${d.id}`;
  for (const [k, until] of takenHere) if (until <= now) takenHere.delete(k);
  const seen = parseSeen(readStorage(SEEN_KEY));
  const fresh = Object.entries(seen).filter(([, until]) => until > now);
  if (takenHere.has(key) || fresh.some(([k]) => k === key)) return false;
  takenHere.set(key, now + SEEN_MS);
  fresh.push([key, now + SEEN_MS]);
  const kept = fresh.sort((a, b) => b[1] - a[1]).slice(0, SEEN_MAX);
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Storage refused the write: after a restart nothing here would remember this id, and the relay sends a delivery again
    // until it hears `taken`. So it starts nothing now (at most one run per delivery); the record in memory still answers
    // a resend in this run of the app.
    return false;
  }
  return true;
}

/** For tests: forget the ids taken in this run of the app. */
export function forgetTakenForTests(): void {
  takenHere.clear();
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export type RandomBytes = (n: number) => Uint8Array;
const systemRandom: RandomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

/** A new address's id: 32 random bytes. It names no Mac and is no credential. */
export const newHookId = (random: RandomBytes = systemRandom): string => base64url(random(32));

/** A secret for a GitHub address: 32 random bytes, 43 characters, shown to the person once to paste into GitHub. */
export const newGitHubSecret = (random: RandomBytes = systemRandom): string => base64url(random(32));

/** Item 109b: a new version for one `hook`: 16 random bytes. It is no credential. */
export const newHookAsk = (random: RandomBytes = systemRandom): string => base64url(random(16));

/** Whether `text` reads as a Stripe endpoint's signing secret: Stripe's `whsec_` and printable characters, no spaces, as the
 *  API takes a secret (16 to 256). */
export const stripeSecretOk = (text: string): boolean => /^whsec_[\x21-\x7e]{10,250}$/.test(text);

/** The address the person pastes into GitHub or Stripe: this app's API origin and the address's id. Only an `https` origin (or
 *  this computer's own development server) makes one. */
export function hookAddress(origin: string | null, id: string): string | null {
  if (!origin || !HOOK_ID.test(id)) return null;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (url.protocol !== "https:" && !local) return null;
  return `${url.protocol}//${url.host}/v1/inbound/hook/${id}`;
}

/** What the relay answered for an address the Mac asked it to keep. `kept`: it keeps it. `down`: the relay link is not up.
 *  `timeout`: no answer came. The rest are the relay's own words (apps/api/src/relay-object.ts `keepHook`). */
export type HookAnswer = "kept" | "hooks_off" | "hook_limit" | "hook_taken" | "hook_failed" | "down" | "timeout";

/** The road to the relay the card asks through (remote/host.ts): keep an address with its secret, or let one go. */
export interface HookRoad {
  /** `ask` is this keep's version (item 109b, `newHookAsk`): a caller that will confirm the secret makes it, so it can
   *  name its own keep and no other; one is made when none is given. A keep that names its version is finished by its
   *  caller's `confirm` or `revert`, or by the Mac itself when its answer is lost (item 109c, remote/host.ts). */
  keep(id: string, kind: HookKind, secret: string, ask?: string): Promise<HookAnswer>;
  /** Lets address `id` go. Says whether the relay was told now (item 271d); false means it will be at its next ready. */
  drop(id: string): boolean;
  /** Item 109b: the person was shown the new secret the relay just kept for address `id` (or pasted it, for Stripe), so the
   *  server stops taking the one before it. Until then the server takes both, so an answer lost on the way, or one that
   *  came while no page could show it, never leaves an address whose only secret nobody was shown. It names `ask`, the
   *  version of the caller's own `keep`, and does nothing unless that keep answered `kept` in time and is still the last
   *  of `id` to have answered so (CodeRabbit on #161): a later keep's secret is one this caller never showed. */
  confirm(id: string, ask: string): void;
  /** Item 109c: nobody was shown the new secret the relay kept for address `id` under `ask` (the page that asked closed
   *  first), so the server goes back to the secret before it as the address's only one, which GitHub still signs with.
   *  Named and guarded as `confirm` is, and done at most once for a keep, whichever of the two comes first. */
  revert(id: string, ask: string): void;
}

/** Item 109c: how a new secret's rotation is finished at the server: `confirm`, the person holds it (a page showed it, or
 *  they pasted it from Stripe), so the secret before it stops working; `revert`, nobody does, so the address goes back to
 *  the secret before. */
export type HookSettleBy = "confirm" | "revert";

/** Item 109c: one keep whose rotation the relay has not said is finished: its version, its address's kind, and how it is
 *  to be finished, absent while that is not known yet (its answer is awaited, or its page has not shown it). */
export interface HookSettle {
  ask: string;
  kind: HookKind;
  by?: HookSettleBy;
}

/** By address id, in the order they were kept. */
export type HookSettles = Record<string, HookSettle[]>;

/** At most this many keeps of one address waiting to be finished; past it the oldest goes. A person gives an address a new
 *  secret a few times a day at most, and each keep kept in time makes those before it moot. */
export const HOOK_SETTLES_MAX = 8;

const SETTLES_KEY = "manut.workflows.hookSettles";

const isSettleBy = (v: unknown): v is HookSettleBy => v === "confirm" || v === "revert";

/** The saved keeps waiting to be finished; anything that is not exactly one is left out. */
export function parseHookSettles(text: string | null): HookSettles {
  const out: HookSettles = {};
  let v: unknown;
  try {
    v = text ? JSON.parse(text) : {};
  } catch {
    return out;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [id, list] of Object.entries(v as Record<string, unknown>)) {
    if (!HOOK_ID.test(id) || !Array.isArray(list)) continue;
    const settles: HookSettle[] = [];
    for (const s of list as unknown[]) {
      if (!s || typeof s !== "object") continue;
      const o = s as Record<string, unknown>;
      if (typeof o.ask !== "string" || !HOOK_ASK.test(o.ask) || (o.kind !== "github" && o.kind !== "stripe")) continue;
      if (o.by !== undefined && !isSettleBy(o.by)) continue;
      settles.push({ ask: o.ask, kind: o.kind, ...(o.by !== undefined ? { by: o.by } : {}) });
    }
    if (settles.length > 0) out[id] = settles.slice(-HOOK_SETTLES_MAX);
    if (Object.keys(out).length >= HOOKS_MAX) break;
  }
  return out;
}

/** Item 109c: where the keeps waiting to be finished are kept (remote/host.ts reads them once as it is made, and writes
 *  them at every change). */
export interface HookSettleStore {
  read(): HookSettles;
  write(settles: HookSettles): void;
}

/** In memory, for the tests and for a Mac with no app storage: nothing outlives the app. */
export function memoryHookSettleStore(start: HookSettles = {}): HookSettleStore {
  let held = structuredClone(start);
  return {
    read: () => structuredClone(held),
    write: (settles) => {
      held = structuredClone(settles);
    },
  };
}

/** In the app's own storage, beside the bindings. Storage that refuses a write keeps what it had, and after a restart the
 *  relay is sent only what it kept, as the bindings are. */
export function localHookSettleStore(): HookSettleStore {
  return {
    read: () => parseHookSettles(readStorage(SETTLES_KEY)),
    write: (settles) => {
      try {
        if (Object.keys(settles).length === 0) localStorage.removeItem(SETTLES_KEY);
        else localStorage.setItem(SETTLES_KEY, JSON.stringify(settles));
      } catch {
        /* no storage */
      }
    },
  };
}

/** What the Mac's relay link asks of the workflows (remote/host.ts): which addresses it keeps, a delivery to start, and the
 *  relay's list at each `ready` and again whenever it keeps one more (null: the relay takes no addresses now, webhooks being
 *  off at the server). */
export interface HookDesk {
  wanted(): ReadonlySet<string>;
  deliver(d: HookDelivery): Promise<void>;
  listed(ids: readonly string[] | null): void;
}

/** Marks as kept each bound address the relay lists, whether or not its answer reached the page. Says whether anything
 *  changed. */
export function markListed(ids: readonly string[]): boolean {
  const bindings = readHookBindings();
  let changed = false;
  for (const id of ids) {
    const b = bindings[id];
    if (b && !b.kept) {
      bindings[id] = { ...b, kept: true };
      changed = true;
    }
  }
  if (changed) saveHookBindings(bindings);
  return changed;
}

// The app's one desk, which the workflows store fills in when it is made (runner.ts `getWorkflows`). The relay link's side
// (remote/state.ts) holds this and not the store itself: that module is loaded as the app starts, ahead of the store and the
// palette, and importing the store there changed the order the app's modules start in. Until the store is made, the
// addresses wanted are read from storage as the store reads them, and a delivery waits for it.
let provided: HookDesk | null = null;
let isProvided: () => void = () => {};
const whenProvided = new Promise<void>((resolve) => (isProvided = resolve));

/** The workflows store says it takes the app's deliveries (once, as it is made). */
export function provideHookDesk(desk: HookDesk): void {
  provided = desk;
  isProvided();
}

export const appHookDesk: HookDesk = {
  wanted: () => (provided ? provided.wanted() : new Set(Object.keys(readHookBindings()))),
  deliver: async (d) => {
    await whenProvided;
    await provided?.deliver(d);
  },
  listed: (ids) => {
    if (provided) provided.listed(ids);
    else if (ids) markListed(ids);
  },
};
