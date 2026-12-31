// The one seam between the app and whatever answers it.
//
// The screens speak the event protocol in `src/lib/protocol.ts` and nothing else: requests by op name, events by
// name. Oh My Hermes carried that protocol over a loopback WebSocket to a Python bridge in front of Hermes Agent.
// Manut AI keeps the protocol as the contract and puts the carrier behind this interface, so the app starts with no
// Hermes, no Python and no second process, and a real backend can arrive later as one more adapter.
//
// Adapters today (`src/runtime/index.ts` picks one):
//   - `mock`: an in-process runtime with staged data and scripted turns (`src/runtime/mock`). The default, which
//     Settings › Developer calls Practice.
//   - `http`: the connected runtime over apps/api at one origin (`src/runtime/http`), chosen in Settings ›
//     Developer as Connected. docs/runtime-adapter.md maps its ops to the API's routes.
//   - `websocket`: the original loopback transport (`src/lib/bridge.ts`), used only when a URL is configured, which
//     is how the Playwright suite reaches `e2e/mock-bridge.mjs`.
import type { BridgeEvent, EventName, EventOf, Op, OpParams, OpResult } from "../lib/protocol";

export type RuntimeStatus = "connecting" | "open" | "closed";

export type RuntimeKind = "mock" | "websocket" | "http";

/** What a runtime can do beyond chat. The app hides a feature whose capability is off instead of showing a screen
 *  that cannot work; each one names a group of protocol ops, so a runtime that grows them only flips its flag. */
export interface RuntimeCapabilities {
  /** A team member's sessions in other apps: the "other places" chip, the Elsewhere list, Reply there
   *  (`elsewhere.*`, `links.places`). */
  elsewhere: boolean;
  /** Scheduled jobs: the Automations page and a member's Schedule tab (`automations.*`, `routines.list`). */
  automations: boolean;
  /** The plugin catalog and a member's installed plugins (`plugins.*`). */
  plugins: boolean;
  /** Restarting the process that serves a member (`bots.restart`, `bots.restart_scope`). */
  restart: boolean;
  /** Coding-CLI logins and their subscription usage, which the runtime reads from this computer (`accounts.*`,
   *  `usage.read`). */
  accounts: boolean;
  /** The models a member can answer with, named by the runtime and picked by the person: the model menu in the chat box
   *  and the first chat's "no model yet" line (`models.options`, `chat.set_model`). Off for a runtime that answers with a
   *  model the person does not pick: on Connected the API chooses it, under the team's cap, so there is nothing missing and
   *  this stays off. The one menu Connected has is Buddy's, for a team the person owns, which the chat box draws by `canPickTeamModel`
   *  (lib/shops.ts, item 238ib) and not by this capability, since it depends on who owns the team viewed. */
  models: boolean;
  /** Renaming a team member, the name the person reads (`bots.rename`): the look editor's name (item 322). On for
   *  Connected too since item 238h, which sends the name to the API (`POST /v1/team/name`); a runtime that cannot rename
   *  members has it off, and the editor then shows the name as it is, says why, and still keeps a look. */
  rename: boolean;
  /** A message for any member of the team, in a new chat of its own (`thread.create` and `chat.send` with the member's id): whom Home's box
   *  may name beside Manut (item 382b, pages/home.ts `recipients`). Off for Connected, whose API has a chat with Manut and nobody else. */
  memberChats: boolean;
  /** A file with a message in a chat of its own (`chat.attach`, then `chat.send` with that chat's `session`), as in a member's main chat. Off
   *  for a gateway, whose `chat.attach` names no chat and stages the file for the main chat's next message. */
  threadFiles: boolean;
  /** Manut may give what a person asks for in a chat to a member of the team, whose work starts at once (`chat.send`'s `may_give`, item
   *  383c3c). On for Connected alone, whose API reads the request; the store never asks another runtime for it. The API has a switch of its
   *  own, and with it off every message is answered as it always was. */
  chatJobs: boolean;
}

/** A capability by name, for `can()`. */
export type RuntimeFeature = keyof RuntimeCapabilities;

export interface RuntimeAdapter {
  readonly kind: RuntimeKind;
  readonly capabilities: RuntimeCapabilities;
  status: RuntimeStatus;
  /** Starts connecting and resolves on the first successful open. An adapter that can lose its runtime keeps
   *  trying to get it back afterwards and reports each change through `onStatus`. */
  connect(): Promise<void>;
  /** Stops for good: pending requests are refused with `disconnected`. */
  close(): void;
  /** One protocol request. Rejects with a `BridgeError` (`{ code, message }`). */
  request<K extends Op>(op: K, params?: OpParams<K>): Promise<OpResult<K>>;
  on<K extends EventName>(event: K, handler: (ev: EventOf<K>) => void): () => void;
  /** Every event, whatever its name. */
  onAny(handler: (ev: BridgeEvent) => void): () => void;
  onStatus(handler: (s: RuntimeStatus) => void): () => void;
  /** Process-local opaque identifier for the signed-in account (null when signed out, or null on runtimes without
   *  accounts). Required on every RuntimeAdapter so wrappers cannot silently drop it. Never PII or a token. */
  account: (() => string | null) | null;
}

export const ALL_CAPABILITIES: RuntimeCapabilities = { elsewhere: true, automations: true, plugins: true, restart: true, accounts: true, models: true, rename: true, memberChats: true, threadFiles: false, chatJobs: false };
export const NO_CAPABILITIES: RuntimeCapabilities = { elsewhere: false, automations: false, plugins: false, restart: false, accounts: false, models: false, rename: false, memberChats: false, threadFiles: false, chatJobs: false };
/** What the Practice runtime can do beyond chat: none of the optional feature groups (it answers their reads empty),
 *  but it names models for its members, renames them, answers in a chat with each and takes a file in any chat. Kept here so
 *  `runtime/index.ts` can read capabilities without statically pulling `runtime/mock/*` into the first-load bundle. */
export const MOCK_CAPABILITIES: RuntimeCapabilities = { ...NO_CAPABILITIES, models: true, rename: true, memberChats: true, threadFiles: true };
