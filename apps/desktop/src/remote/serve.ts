// The only code that turns a paired phone's request into something the Mac does (docs/remote-access.md, "The first
// version"). The original phone requests and 108c's Work requests share this boundary:
//
//   list      the chats, each Working, Needs you or Done
//   open      one chat: its messages, its current step and its asks, with a cursor into its journal
//   catchup   what a chat did since a cursor: its events, or with `compact: true` its changes (item 278a), or the whole chat
//             again when the journal no longer holds the range or the whole chat is smaller
//   search    words found in the chats as `open` would show them, waiting asks first and then newest first, each hit with
//             its chat, when and a short masked snippet, within fixed bounds (`partial` when it stopped early), with Watch and
//             no passkey (item 348b, search.ts). The words are answered and forgotten, never logged or kept
//   allow     Allow once, in two steps: the Mac issues a one-use challenge bound to the device, the ask, its revision and
//             the choice, and the phone answers it with a passkey (Face ID or the passcode). Only an answer
//             `DecisionChallenges.verify` says `ok` to reaches `settleApproval`, with the phone's device id as who decided.
//   reply     No to an approval, with no challenge; or the answer to a question, in the same two steps as Allow, the
//             challenge bound to the exact answer (the package's `answerOption`), since an answer steers the agent as much
//             as an Allow does. A stolen unlocked phone can say No and Stop, and nothing else.
//   stop      stop the chat's running turn
//   notify    this phone's push address, or null to take it away (item 78d): the relay may then wake this same phone
//             with a push that carries nothing. It needs no passkey: it acts on nothing of the Mac's and reaches no one
//             but the phone that asked, and only an address on a known push service is taken (`push_address`). The
//             iPhone app sends its APNs device token with its environment instead (`apns`, item 241), taken only by the
//             relay's own rule (`push_token`).
//   status    selected machine state and agent readiness, with no paths or credentials, and what the machine is kept for (its role,
//             item 278e), whose project ids go only to a connection that may read `projects`
//   projects  known project ids and their cross-machine identity, with Work
//   start     an ordinary Ask-mode lane through openLane and the shared waiting list, with Work, in a project the machine's role
//             takes: one outside it is refused as `role` before any passkey challenge, and again just before the lane opens
//   send      words to an existing coding chat through route, with Work
//   send_file words and one text file `{ name, text }` (item 343b), at `send`'s level and passkey: checked here before any
//             challenge (machine-client `readSentFile`), checked and masked again by the shell's gate, and handed to the agent
//             as the Mac's own attach hands a file (sessions.ts `routeFile`). Served only where `work.sendFile` is, so a
//             phone learns the Mac takes one from the requests its `status` lists. The file's words are never logged
//   picture   a raster attached to a chat, selected by bubble and index, with Watch
//   revoke    the host's Unpair, at any level; a passkey each time unless removing itself
//   sim_list  this Mac's phone simulators (item 110): the tools found, and each device's id, name, system and state, with
//             Work and no passkey
//   sim_power start or shut down one of them, with Work and the session's passkey; erasing one stays on the Mac
//             (`sim_erase` is refused by name). A simulator's screen is a view: `view_open` with `simulator` for `port`.
//             In the desktop app the shell answers both and neither reaches this server (item 206i, remote_sim_acts.rs),
//             nor, since item 206j, a simulator's `view_open`, `view_input` or `view_close` (remote_sim_acts/views.rs)
//   files_list a lane's files (item 278h, files.ts): the paths its own `git ls-files` lists, naming the chat and never a
//             folder, with Work and no passkey
//   file_read one of them, read only, masked and cut by the shell as on this Mac, with Work and the session's passkey
//   editor_open a lane's chat or a listed project opened in one of item 107's editors on this Mac's own screen (item 278k,
//             editors.ts), with Work and Terminal and a passkey each time; the folder is this Mac's own for the chat or the
//             project, and the editor an id of 107's list this Mac has, never a path, a flag or a command
//   file_save whole text over one of them (item 278i), naming the hash it was opened with, written only by the shell's own
//             save, with Work, Terminal and the session's passkey. Nothing is created, renamed, moved or deleted from afar
//   set_role  what this Mac is kept for (item 278g; part 14, question 10), with Work and Manage and a passkey each time whose
//             challenge binds the exact new role; projects by the ids `projects` lists, one not listed refused as
//             `no_project` before any challenge. Kept where Settings keeps it (role.ts), and served only where `work.setRole` is
//
// Work's first start or send on each channel, and the first after 15 idle minutes, needs its device's passkey before
// acting. The challenge binds the channel and exact request; the grace period never answers a lane's asks for it. A preview's
// picture, a release of its control and its close never ask (`viewQuiet`): past the 15 minutes a picture is refused as
// `passkey_required`, and the other two are done.
//
// Always allow, Allow for the session, Kit's dial, a mode, pairing, Unpair, a road, the switch, the consent, a sign-in,
// the vault and Settings stay on the Mac whatever a phone sends (levels.ts's `STAYS_ON_MACHINE`), and an ask the card
// marks as needing an app update is answered by nothing. Who is speaking is always the channel's own device id (the
// package's `channel.deviceId`), never anything the relay or the request says.
//
// Each phone holds a level (item 108b, levels.ts): Watch may list, open, catch up, say No, stop and give its push
// address; Answer, which every phone paired before that item holds, may also Allow once and answer. Every request is
// checked against the level in that phone's own record, read by the channel's device id, before anything is done, and
// again right before anything is settled, as Unpair is; a level named in a hello or a request is never read. A request
// the level does not cover is refused whole as `level`, with no challenge issued and nothing settled.
//
// In the desktop app the shell's gate (item 206, `core`, coreGate.ts) decides each request too, from its own compiled table
// and the level in the phone's keychain record, and keeps Work's 15 minutes on its own clock: a request goes on only when
// both say yes, and the stricter passkey of the two is asked.
//
// Messages in the channel are JSON. Every request carries a number `id` the phone chose, and every answer names it:
//   phone -> Mac   {"t":"allow","id",chat,ask,revision}, then again with "option":"once" and "answer":<passkey answer>
//                  {"t":"reply","id",chat,ask,revision,"no":true}
//                  {"t":"reply","id",chat,ask,revision,"answer":<text>} or with "answers":{<question id>:<text or null>}
//                  for an interview, then again with the same answer and "passkey":<passkey answer>
//                  {"t":"notify","id","endpoint":<push address or null>}
//                  {"t":"notify","id","apns":{"token":<lower-case hex>,"env":"sandbox"|"production"} or null}
//                  since item 242 `apns` may also carry "start" and "activity", the app's Live Activity tokens
//                  (lower-case hex or null), which the Mac keeps with the token and hands the relay
//                  where a passkey answer is {challengeId,credentialId,clientDataJSON,authenticatorData,signature}
//                  (base64url, challengeId being the challenge's nonce)
//   Mac -> phone   {"t":"chats","id",chats} | {"t":"chat","id",view,cursor} | {"t":"events","id",chat,events,cursor}
//                  {"t":"changes","id",chat,changes,cursor}, only for a `catchup` with "compact":true, which a client sends
//                  only when this Mac's `status` says "compact":true (project.ts `ChatChanges`)
//                  {"t":"challenge","id",chat,ask,revision,option,nonce,expiresAt} | {"t":"done","id"}
//                  {"t":"refused","id",request,reason}
//   and, unasked, {"t":"event",chat,event,cursor} for each change to the chat in front on that channel, and for each
//   `state` change to the device's other chats (item 278b). A challenge's `option` is `once` for an Allow and
//   `answerOption(answer)` for an answer; the phone computes it itself from what it shows.
//
// Each chat a device opens or catches up on stays watched, at most `DEVICE_CHATS` a device (item 278a,
// docs/multi-machine.md part 13). When its last channel closes by itself its chats are held `HOLD_MS`, numbered and sent
// nothing, so a redial catches up from its cursor; its next request ends the hold. Unpair, Revoke and the switch close
// them at once. Each channel has one chat in front, the one its newest `open` or `catchup` named, and is sent every
// event of it but only the `state` events of the device's other chats (item 278b): every event is still numbered in its
// journal, so the catch-up on going back brings what was held back, and a device is recorded as shown only what it was
// sent, so an ask held back is answered only once a catch-up has carried it.
import {
  type QuestionAnswer,
  type RelyingParty,
  type StoredPasskey,
  DEVICE_ID,
  RemoteChannelError,
  answerOption,
  fromBase64Url,
  isRemoteEditorId,
  toBase64Url,
} from "@manut/remote-channel";
import { type Cursor, EventJournal, eventBytes } from "./journal";
import { type Grant, type Rule, REQUEST_TABLE, STAYS_ON_MACHINE, covers, ruleFor, isGrant, mayGive } from "./levels";
import { ANYTHING, readRoleWanted, roleTakes, type RoleWanted } from "./role";
import { type AskView, type ChatEvent, type ChatSource, type ChatView, Projector, askBinding, chatChanges, chatEvents, chatRow } from "./project";
import { WORK_IDLE_MS, type MachineWork, type WorkStart, type PictureRequest } from "./work";
import type { MachineManagement, ManageDevices } from "./manage";
import { CLEAR_MS, MOVE_BRANCHES_MAX, MOVE_ID, MOVE_PARTS, MOVE_REQUESTS, TERMINAL_PART, branchName, chunkText, isDigest, readSentFile, type MovePart, type MoveRoad, type SentFile } from "@manut/machine-client";
import { MachineViews, VIEW_REQUESTS, viewAction, viewQuiet, type ViewTarget } from "./views";
import { SIM_ACTIONS, SIM_ID, type SimAction, type SimDevice, type SimListing } from "@manut/machine-client";
import { SIM_REQUESTS, type MachineSimulators } from "./simulators";
import type { ViewAction } from "@manut/machine-client";
import { MachineTerminals, TERMINAL_REQUESTS, terminalSize, type TerminalOpen } from "./terminals";
import type { MachineMoves } from "./moves";
import { FILE_REQUESTS, SAVE_HASH, saveText, type FileSave, type MachineFiles } from "./files";
import { EDITOR_REQUESTS, type EditorOpen, type EditorTarget, type MachineEditors } from "./editors";
import type { Timers } from "./link";
import { type Challenges, type CoreForm, type CoreGate, stricter } from "./coreGate";
import { answerSearch } from "./search";

/** How long the chats of a device whose last channel closed by itself are held: still numbered in their journals and sent
 *  nothing, so a redial catches up from its cursor rather than taking each chat whole (docs/multi-machine.md, part 13). It
 *  is the client's `CLEAR_MS`, so a chat a client still shows greyed can always be brought up to date by a replay. */
export const HOLD_MS = CLEAR_MS;
/** The most chats one device watches or holds. Opening a ninth lets go of the one longest out of front, so what one device
 *  keeps journaled is at most eight of the journal's own bounds (8 MiB, `journal.ts`), where watched chats had no cap. */
export const DEVICE_CHATS = 8;

/** What one device watches or holds (part 13). A chat is in `chats` exactly while the device is among that chat's watchers
 *  (`Server.#watched`). */
interface DeviceWatch {
  /** Its chats, at most `DEVICE_CHATS`, in the order they last went out of front, the longest out first. A chat in front
   *  is somewhere among them and is passed over when one must go. */
  readonly chats: Set<string>;
  /** Each of its channels' chat in front: the one that channel's newest `open` or `catchup` named. That channel is sent
   *  every event of it, and only the `state` events of the device's other chats (item 278b, `publish`). */
  readonly fronts: Map<string, string>;
  /** Set while it has no channel open: when its chats are let go, and the timer that does it. Its chats are numbered all
   *  the while and sent nothing, and its next request, which comes by a channel, ends the hold. */
  held: { readonly until: number; readonly timer: unknown } | null;
}

/** The original phone requests and 108c's Work requests. Later phases add handlers for the other table entries. */
export const REQUESTS =["list", "open", "catchup", "search", "allow", "reply", "stop", "notify", "status", "projects", "start", "send", "picture", "revoke"] as const;
type RequestName = (typeof REQUESTS)[number];
const MANAGE_REQUESTS = ["update", "report", "pair_code", "pair_allow", "set_level"] as const;
/** The fields each step of a move may carry, besides `t` and `id`. A name or step outside this table, and a field outside its step's
 *  set, refuses the request whole. The passkey's words are `[name, payload]` over the first fields of `open`, in this order. */
const MOVE_FIELDS: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>> = new Map([
  ["move_list", new Map([["", ["project", "branches"]]])],
  ["move_out", new Map([["open", ["step", "project", "branches", "digest", "passkey"]], ["read", ["step", "move", "part", "index", "offset"]], ["end", ["step", "move"]]])],
  ["move_in", new Map([["open", ["step", "digest", "folder", "passkey"]], ["plan", ["step", "move", "plan", "bundle"]], ["write", ["step", "move", "part", "index", "offset", "data"]], ["finish", ["step", "move"]], ["end", ["step", "move"]]])],
]);

/** Why a request was refused. `stays_on_mac` and `unknown_request` name a request the phone may never make; `level`
 *  one its level does not cover; the rest say why this one was not done; and every `DecisionChallenges.verify` refusal
 *  is passed on by its own name. */
export type Refusal = string;

/** What a phone's `notify` asks the Mac to keep, read but not yet checked: a push address (item 78d), or the iPhone app's
 *  APNs device token and environment (item 241) with, since item 242, its Live Activity tokens, which the host checks by
 *  the relay's own rules. */
export type NotifyTarget = string | { readonly token: string; readonly env: string; readonly start?: unknown; readonly activity?: unknown };

/** A `notify` request's target: its `apns` when it names one, otherwise its `endpoint`; undefined when it cannot be read. */
function notifyTarget(request: Message): NotifyTarget | null | undefined {
  const { endpoint, apns } = request;
  if (apns === undefined) return endpoint === null || typeof endpoint === "string" ? endpoint : undefined;
  if (apns === null) return null;
  if (typeof apns !== "object" || Array.isArray(apns)) return undefined;
  const { token, env, start, activity } = apns as Record<string, unknown>;
  if (typeof token !== "string" || typeof env !== "string") return undefined;
  return { token, env, ...(start !== undefined ? { start } : {}), ...(activity !== undefined ? { activity } : {}) };
}

/** What the Mac does for a phone, each through the same store action its own buttons use (fromStore.ts). Each answers
 *  null once the runtime took it, or a reason. */
export interface MacActions {
  allowOnce(chat: string, ask: string, by: string): Promise<string | null>;
  decline(chat: string, ask: string, by: string): Promise<string | null>;
  answer(chat: string, ask: string, answer: string | Record<string, string | null>, by: string): Promise<string | null>;
  stop(chat: string): Promise<string | null>;
}

/** The chats as the store has them now, reduced for a phone (fromStore.ts). */
export interface ChatSources {
  list(): ChatSource[];
  get(chat: string): ChatSource | null;
}

/** What serving needs of the paired phones: each one's passkey, what it may do, and a place to note it was seen. */
interface PhoneRecords {
  has(id: string): boolean;
  passkey(id: string): StoredPasskey | undefined;
  /** The level its own record holds; undefined when there is no record this Mac can read, which is refused everything. */
  grant(id: string): Grant | undefined;
  seen(id: string, at: number, signCount?: number): Promise<void>;
}

export interface ServeDeps {
  readonly chats: ChatSources;
  readonly actions: MacActions;
  readonly challenges: Challenges;
  readonly phones: PhoneRecords;
  readonly rp: RelyingParty;
  now(): number;
  /** Sends an unasked message to every channel of a device: since item 278b only a chat's `state` events, a channel that
   *  has named no chat included. */
  push(deviceId: string, message: Record<string, unknown>): void;
  readonly journal?: EventJournal<ChatEvent>;
  /** The revisions and what each phone was shown, kept by the RemoteMac across this server's life (project.ts). */
  readonly projector?: Projector;
  /** Keeps a device's push address or APNs target, or forgets it with null (items 78d and 241, host.ts); null when taken,
   *  otherwise why not. Without it `notify` is not offered. */
  notify?(deviceId: string, target: NotifyTarget | null): Refusal | null;
  readonly work?: MachineWork;
  readonly terminals?: MachineTerminals;
  readonly views?: MachineViews;
  /** This Mac's phone simulators (item 110, simulators.ts). Without it `sim_list` and `sim_power` are not served. */
  readonly simulators?: MachineSimulators;
  /** Moving a project, as the source and as the target (item 108i, moves.ts). Without it the three `move_` requests are not served. */
  readonly moves?: MachineMoves;
  /** A remote lane's files (items 278h and 278i, files.ts). Without it `files_list`, `file_read` and `file_save` are not served. */
  readonly files?: MachineFiles;
  /** Opening a lane or a listed project in an editor on this Mac's screen (item 278k, editors.ts). Without it `editor_open` is not
   *  served and `status` names no editors. */
  readonly editors?: MachineEditors;
  /** The road a channel came by, so a move over the relay is held to the relay's smaller limit; null when it is not known, which
   *  counts as the relay. */
  road?(device: string, session: string): "relay" | "door" | null;
  /** The host's existing Unpair path closes every road and forgets authority before awaiting the keychain. */
  revoke?(deviceId: string): Promise<void>;
  readonly manage?: MachineManagement;
  readonly devices?: ManageDevices;
  readonly timers?: Timers;
  /** Sends an unasked message to one channel of a device: its status (`publishStatus`), a terminal's output, and since
   *  item 278b every event of the chat that channel has in front. Without it none of them is offered, and a device's
   *  channels are sent only the `state` events of its chats, by `push`. */
  pushSession?(device: string, session: string, message: Record<string, unknown>): void | Promise<void>;
  /** The gate in the desktop's Rust core (item 206, coreGate.ts): asked beside this server's own checks, so a request goes on
   *  only when both say yes. Without it this server decides alone, as before the item. */
  readonly core?: CoreGate;
}

type Message = Record<string, unknown>;

const MAX_ANSWER_CHARS = 8_000;

/** The asks among some events, for noting what a phone was sent. */
function asksOf(events: readonly ChatEvent[]): AskView[] {
  return events.flatMap((event) => (event.k === "ask" ? [event.ask] : []));
}
const MAX_ID_CHARS = 1_024;
const decoder = new TextDecoder("utf-8", { fatal: true });

function text(value: unknown, max = MAX_ID_CHARS): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= max ? value : null;
}

function bytes(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || value.length > 24_000) return null;
  try {
    return fromBase64Url(value);
  } catch {
    return null;
  }
}

/** Where a request is answered (item 110a; the host's `#read`). The host answers a session's requests one after another, so
 *  a slow one held the phone's `status` and `list` behind it past their 20-second deadline, which ends the whole session.
 *  - `tools`: beside the line, in one of the session's places for a phone simulator's tools (host.ts `BESIDE_AT_ONCE`): a
 *    Start, a Shut down and a simulator's opening. A simulator's view lists first, which runs `simctl list`, `adb devices`
 *    and a console look of up to 3 seconds for each of 16 emulators; a cold iPhone boot takes minutes and a shut down may
 *    wait a minute for adb. The phone sends them one at a time; their order against the session's other requests does not
 *    matter, since the shell takes one press at a time for each device and the view's rules hold whatever comes between.
 *    And since item 278h a lane's file list and a file's read, and since item 278i a file's save: each waits on git, up to the
 *    shell's 15 seconds (lane_files.rs `BUDGET`), which in the line would hold the phone's `status` and `list` past their 20,
 *    while a place keeps a client that asks for many at once to four running at a time.
 *  - `look`: a view's picture and the simulators' listing, beside the line with no place, so neither ever waits for one.
 *    Each only looks, and may be slow: a simulator's picture may wait 16 seconds on adb, and a listing tens of seconds on
 *    slow consoles. Neither needs a place, since each is held to one at a time elsewhere: `MachineViews` reads at most one
 *    picture of a view at a time and one a second, and a picture's later parts from memory, and a session has one view of
 *    each preview and each simulator; a session's listings share the one on its way (`#simList`, item 110b), so it runs one
 *    listing at a time, as it did in the line. In a place, a preview's picture, which runs no simulator tool, waited behind
 *    four slow simulator requests while its own 20 seconds ran (CodeRabbit on #154), and a listing waited behind four acts,
 *    or, asked while the places held listings sharing one, began a second once that one was done, outlasting its own 90
 *    seconds (CodeRabbit on #183).
 *  - `line`: everything else, a preview's opening, Take control, a click, typing, a terminal's input and every move step
 *    among them, which keeps its place in the line. */
export type Lane = "line" | "tools" | "look";
export function laneOf(request: Message): Lane {
  if (request.t === "sim_list") return "look";
  if (request.t === "sim_power" || request.t === "files_list" || request.t === "file_read" || request.t === "file_save") return "tools";
  if (request.t === "view_open") return request.simulator !== undefined ? "tools" : "line";
  if (request.t !== "view_input") return "line";
  const action = request.action;
  return action !== null && typeof action === "object" && (action as Message).kind === "picture" ? "look" : "line";
}

/** What a connection needs to read `projects`, from the levels table itself. Null only if the table lost the row, which no connection then passes. */
const READS_PROJECTS: Rule | null = ruleFor("projects", {});
/** What a connection needs to open an editor here (item 278k), and so to be told which editors this Mac has. */
const OPENS_EDITORS: Rule | null = ruleFor("editor_open", {});

/** A role as `status` tells it to a connection that may not read `projects`: its kind, without the project ids (part 14). */
function kindOnly(role: unknown): unknown {
  if (role === null || typeof role !== "object") return role;
  const { projects: _ids, ...kind } = role as Record<string, unknown>;
  return kind;
}

function cursorOf(value: unknown): Cursor | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const { journal, seq } = value as Record<string, unknown>;
  return typeof journal === "string" && journal.length <= 64 && typeof seq === "number" && Number.isSafeInteger(seq) ? { journal, seq } : null;
}

/** One channel's Work session: whose it is, when it last acted (Work's grace), and its simulators' listing on its way, which
 *  the session's other listings share (`#simList`), with the devices a Start or a Shut down of this session has ended on
 *  while that listing looked. */
interface WorkSession {
  device: string;
  last: number | null;
  listing: { acted: Set<string>; answer: Promise<SimListing> } | null;
}

export class Server {
  readonly #deps: ServeDeps;
  readonly #projector: Projector;
  readonly #journal: EventJournal<ChatEvent>;
  /** Per chat a device watches or holds: what it was last projected as, and which devices watch or hold it. Its journal
   *  is open exactly while it is here. */
  readonly #watched = new Map<string, { view: ChatView; devices: Set<string> }>();
  /** Per device, the chats it watches or holds, its channels' fronts and its hold (part 13). */
  readonly #devices = new Map<string, DeviceWatch>();
  /** One device's passkey answers (Allow and answers to questions) are checked one at a time, so its passkey counters
   *  are stored in the order checked. */
  readonly #decisionChains = new Map<string, Promise<unknown>>();
  readonly #workSessions = new Map<string, WorkSession>();
  /** Requests waiting on the shell's admission, so a channel's close can mark them. */
  readonly #admitting = new Set<{ key: string; closed: boolean }>();
  readonly #statusWatches = new Map<string, { device: string; session: string; last: number; value: string; newest: string | null; timer: unknown; reading: boolean }>();
  /** Set when the switch goes off: nothing that was awaiting acts after it. */
  #closed = false;

  constructor(deps: ServeDeps) {
    this.#deps = deps;
    this.#journal = deps.journal ?? new EventJournal<ChatEvent>();
    this.#projector = deps.projector ?? new Projector();
    // A new server knows no channel, so the shell's graces of the last one's are let go (item 206): a page that reloaded
    // asks every channel for its passkey anew, as the page's own graces, gone with it, already would.
    deps.core?.reset();
  }

  /** Work's grace begins or is renewed for this channel, here and in the shell (item 206). */
  async #renew(current: WorkSession, device: string, sessionId: string, epoch: number | null): Promise<void> {
    // An act that finished after its channel closed, or after the phone's grant changed since the shell admitted it,
    // reports what it did but renews no grace: the next Work request asks for the passkey (item 206, CodeRabbit on #429).
    if (this.#workSessions.get(JSON.stringify([device, sessionId])) !== current) return;
    const core = this.#deps.core;
    // With a shell gate the page's own grace follows the shell's: a renewal the shell refused renews neither.
    if (core && !(epoch !== null && (await core.renew(device, sessionId, epoch)))) return;
    current.last = this.#deps.now();
  }

  get journal(): EventJournal<ChatEvent> {
    return this.#journal;
  }

  get requests(): readonly string[] {
    return [...REQUESTS, ...(this.#deps.work?.sendFile ? ["send_file"] : []), ...(this.#deps.views ? VIEW_REQUESTS : []), ...(this.#deps.simulators ? SIM_REQUESTS : []), ...(this.#deps.terminals ? TERMINAL_REQUESTS : []), ...(this.#deps.moves ? MOVE_REQUESTS : []), ...(this.#deps.files ? FILE_REQUESTS : []), ...(this.#deps.editors ? EDITOR_REQUESTS : []), ...(this.#deps.manage ? ["update", "report"] : []), ...(this.#deps.devices ? ["pair_code", "pair_allow", "set_level"] : []), ...(this.#deps.work?.setRole ? ["set_role"] : [])];
  }

  /** Answers one message from `deviceId`, the device the channel's handshake proved. */
  handle(deviceId: string, message: Uint8Array, sessionId = deviceId): Promise<Message[]> {
    return this.receive(deviceId, message, sessionId).begin();
  }

  /** Reads one message from `deviceId`: where it is answered (`laneOf`), read once here so the host never reads a request
   *  itself, and `begin`, which answers it as `handle` does. Nothing of it is begun until `begin` is called, so a request the
   *  host keeps waiting for a place beside the line (host.ts `BESIDE_AT_ONCE`) has not started any of its work meanwhile
   *  (item 110a's review). */
  receive(deviceId: string, message: Uint8Array, sessionId = deviceId): { lane: Lane; begin: () => Promise<Message[]> } {
    let request: Message;
    try {
      const value: unknown = JSON.parse(decoder.decode(message));
      if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
      request = value as Message;
    } catch {
      return { lane: "line", begin: () => Promise.resolve([{ t: "refused", id: null, request: null, reason: "malformed" }]) };
    }
    return { lane: laneOf(request), begin: () => this.#answer(deviceId, request, sessionId) };
  }

  async #answer(deviceId: string, request: Message, sessionId: string): Promise<Message[]> {
    const id = typeof request.id === "number" && Number.isSafeInteger(request.id) && request.id >= 0 ? request.id : null;
    const name = typeof request.t === "string" ? request.t : null;
    const refuse = (reason: Refusal): Message[] => [{ t: "refused", id, request: name !== null && /^[a-z_.]{1,32}$/.test(name) ? name : null, reason }];
    if (name === null || id === null) return refuse("malformed");
    const replies = await this.#dispatch(deviceId, sessionId, id, name, request, refuse);
    // Every passkey answer spends the challenge it names, whatever becomes of it (item 108m). One that is checked spends it
    // in `DecisionChallenges.verify`; one refused before its check spends it here, as an Allow's step two spent its own by
    // reaching its check before anything the ask did could refuse it. Otherwise an answer to a question closed or reworded
    // while the person looked at Face ID, a move whose list changed, or a step two from a phone narrowed meanwhile left its
    // challenge to wait out its minute in the four its device may hold. An Allow carries its passkey answer as `answer`,
    // every other request as `passkey`.
    if (replies[0]?.t === "refused") this.#spendUnchecked(deviceId, name === "allow" ? request.answer : request.passkey);
    return replies;
  }

  /** `handle` for a message that is a request with a name and an id. */
  async #dispatch(deviceId: string, sessionId: string, id: number, name: string, request: Message, refuse: (r: Refusal) => Message[]): Promise<Message[]> {
    if (!this.requests.includes(name)) return refuse(STAYS_ON_MACHINE.has(name) ? "stays_on_mac" : "unknown_request");
    // A phone unpaired while its session was open is answered by nothing: the host closes its channels too.
    if (!this.#deps.phones.has(deviceId)) return refuse("unknown_device");
    // A request comes by a channel, so a device that held its chats has one again and watches them again. A hold that ran
    // out first is let go first, so a redial after it takes each chat whole even where no timer woke this server.
    this.#releaseDue();
    this.#back(deviceId);
    // What it may do, from its own record, before anything is looked up, challenged or settled.
    const own = (name === "revoke" || name === "set_level") && request.device === deviceId;
    const pageRule = ruleFor(name, request, own);
    if (pageRule === null) return refuse("unknown_request");
    const allowed = this.#covered(deviceId, pageRule);
    if (allowed !== null) return refuse(allowed);
    // The shell's gate decides as well, from its own table and the level in the phone's keychain record (item 206): a request
    // it refuses is refused, and the stricter passkey of the two is the one asked.
    let rule = pageRule;
    let epoch: number | null = null;
    if (this.#deps.core) {
      // The form this server read, by the very row it took, so the shell is never told a narrower form than was read here.
      const row = REQUEST_TABLE.get(name);
      const form: CoreForm = row?.no === pageRule ? "no" : row?.own === pageRule ? "own" : "full";
      // A channel that closes during the wait must not have this request start work afterwards: the wait is marked, and
      // endSession closes the mark (a session deleted meanwhile would otherwise be made anew by #work).
      const wait = { key: JSON.stringify([deviceId, sessionId]), closed: false };
      this.#admitting.add(wait);
      let core: Awaited<ReturnType<CoreGate["admit"]>>;
      try {
        core = await this.#deps.core.admit(deviceId, name, form);
      } finally {
        this.#admitting.delete(wait);
      }
      if (wait.closed) return refuse("unknown_device");
      if ("refused" in core) return refuse(core.refused);
      epoch = core.epoch;
      // The phone may have been unpaired or narrowed while the shell answered.
      const again = this.#mayAct(deviceId, pageRule);
      if (again !== null) return refuse(again);
      rule = { ...pageRule, passkey: stricter(pageRule.passkey, core.passkey) };
    }
    if ((MOVE_REQUESTS as readonly string[]).includes(name)) return this.#move(deviceId, sessionId, id, name, request, refuse, rule);
    if (["status", "projects", "start", "send", "send_file", "picture", "revoke", "set_role", ...MANAGE_REQUESTS, ...TERMINAL_REQUESTS, ...VIEW_REQUESTS, ...SIM_REQUESTS, ...FILE_REQUESTS, ...EDITOR_REQUESTS].includes(name)) return this.#work(deviceId, sessionId, id, name, request, refuse, rule, epoch);
    switch (name as RequestName) {
      case "list":
        return [{ t: "chats", id, chats: this.#deps.chats.list().map(chatRow) }];
      case "open":
        return this.#open(deviceId, sessionId, id, request, refuse);
      case "catchup":
        return this.#catchUp(deviceId, sessionId, id, request, refuse);
      case "search": {
        // Answered and forgotten (search.ts): the words are in this request alone, and nothing here keeps them.
        const found = answerSearch(this.#deps.chats, request, () => this.#deps.now());
        return found === "malformed" ? refuse("malformed") : [{ t: "found", id, ...found }];
      }
      case "allow":
        return this.#allow(deviceId, id, request, refuse, rule);
      case "reply":
        return this.#reply(deviceId, id, request, refuse, rule);
      case "stop":
        return this.#stop(deviceId, id, request, refuse, rule);
      case "notify":
        return this.#notify(deviceId, id, request, refuse, rule);
    }
    return refuse("unknown_request");
  }

  async #work(device: string, sessionId: string, id: number, name: string, request: Message, refuse: (r: Refusal) => Message[], rule: Rule, epoch: number | null): Promise<Message[]> {
    const fields: Record<string, string[]> = {
      view_open: ["port", "simulator", "passkey"], view_input: ["view", "action", "passkey"], view_close: ["view", "passkey"],
      term_open: ["project", "cols", "rows", "passkey"], term_input: ["terminal", "data"], term_resize: ["terminal", "cols", "rows"], term_close: ["terminal"],
      status: [], projects: [], start: ["project", "agent", "model", "effort", "title", "message", "passkey"],
      send: ["chat", "message", "passkey"], send_file: ["chat", "message", "file", "passkey"], picture: ["chat", "message", "index", "offset"], revoke: ["device", "passkey"],
      sim_list: [], sim_power: ["simulator", "action", "passkey"],
      files_list: ["chat"], file_read: ["chat", "path", "passkey"], file_save: ["chat", "path", "content", "hash", "passkey"],
      editor_open: ["chat", "project", "editor", "passkey"],
      update: ["now", "turns", "passkey"], report: [], pair_code: ["passkey"], pair_allow: ["digits", "grant", "passkey"], set_level: ["device", "grant", "passkey"],
      set_role: ["role", "passkey"],
    };
    if (Object.keys(request).some((key) => !["t", "id", ...(fields[name] ?? [])].includes(key))) return refuse("malformed");
    const work = this.#deps.work;
    if ((!["revoke", ...MANAGE_REQUESTS, ...TERMINAL_REQUESTS, ...VIEW_REQUESTS, ...SIM_REQUESTS, ...FILE_REQUESTS, ...EDITOR_REQUESTS].includes(name) && !work) || (name === "revoke" && !this.#deps.revoke)
      || (name === "send_file" && !work?.sendFile) || (name === "set_role" && !work?.setRole)) return refuse("not_offered");
    /** A `send_file`'s file as the agent will be handed it: checked, and masked by the shell where there is one. */
    let handed: SentFile | null = null;
    let payload: ViewTarget | { simulator: string; action: SimAction } | { view: string; action: ViewAction } | { view: string } | TerminalOpen | WorkStart | PictureRequest | { chat: string; message: string } | { chat: string; message: string; file: SentFile } | { chat: string; path?: string } | FileSave | EditorOpen | { device: string } | { now: boolean; turns: string[] } | { digits: string; grant: Grant } | { device: string; grant: Grant } | { role: RoleWanted } | Record<string, never> | null = name === "pair_code" ? {} : null;
    if ((FILE_REQUESTS as readonly string[]).includes(name)) {
      const chat = text(request.chat), path = request.path;
      if (!chat || name !== "files_list" && (typeof path !== "string" || !path.length || path.length > 4096)) return refuse("malformed");
      if (name === "file_save") {
        // The whole text and the hash of the bytes it was opened with: text the shell would refuse for its size is refused here,
        // so it never costs a touch, and text with half of a surrogate pair, which JSON can carry and UTF-8 cannot, is no text.
        const bad = saveText(request.content);
        if (bad) return refuse(bad);
        if (typeof request.hash !== "string" || !SAVE_HASH.test(request.hash)) return refuse("malformed");
      }
      if (!this.#deps.files) return refuse("not_offered");
      // What the machine can refuse before the person is asked to touch anything (a chat that is no lane of this app here, a path
      // no lane could list) is refused here, so such a refusal never costs a touch, as a move's does not. The read and the save
      // check both again, since the lane can go while the sheet is open.
      const why = this.#deps.files.check(chat, name === "files_list" ? null : path as string, name === "file_save");
      if (why) return refuse(why);
      // Built field by field, in the order the client signs them: the passkey binds this exact text and this exact hash.
      payload = name === "files_list" ? { chat } : name === "file_read" ? { chat, path: path as string }
        : { chat, path: path as string, content: request.content as string, hash: request.hash as string };
    } else if (name === "editor_open") {
      // Exactly one of a chat and a project, and an editor named by an id of 107's list exactly: a path, a flag, a command or any
      // other word for the editor refuses the request whole, as a field outside the set did above. The passkey binds the target
      // and the editor, so an answer for one lane or editor opens no other.
      if ((request.chat === undefined) === (request.project === undefined) || !isRemoteEditorId(request.editor)) return refuse("malformed");
      const chat = request.chat === undefined ? null : text(request.chat), project = request.project === undefined ? null : text(request.project, 128);
      if (request.chat !== undefined && !chat || request.project !== undefined && !project) return refuse("malformed");
      if (!this.#deps.editors) return refuse("not_offered");
      const target: EditorTarget = chat !== null ? { chat } : { project: project! };
      // What the machine can refuse before the person is asked to touch anything (a chat that is no lane here, a project it does
      // not list, an editor it does not have) is refused here, so such a refusal never costs a touch. `open` checks all of it
      // again after the sheet.
      // The Work session is taken before the wait and looked for after it: a channel that closed meanwhile has had it ended
      // (`endSession`), and the request is refused rather than given a new session below, which would let `may` accept a
      // launch for a phone that has gone.
      const preKey = JSON.stringify([device, sessionId]);
      const held = this.#workSessions.get(preKey);
      const preSession = held ?? { device, last: null, listing: null };
      if (!held) this.#workSessions.set(preKey, preSession);
      const why = await this.#deps.editors.check(target, request.editor);
      if (this.#workSessions.get(preKey) !== preSession) return refuse("unknown_device");
      if (why) {
        if (!held) this.#workSessions.delete(preKey);
        return refuse(why);
      }
      payload = chat !== null ? { chat, editor: request.editor } : { project: project!, editor: request.editor };
    } else if (name === "view_open") {
      // Exactly one of a preview's port and a simulator's id: the passkey binds whichever it is, as it bound the port.
      if ((request.port === undefined) === (request.simulator === undefined)) return refuse("malformed");
      if (request.simulator !== undefined) {
        if (typeof request.simulator !== "string" || !SIM_ID.test(request.simulator)) return refuse("malformed");
        payload = { simulator: request.simulator };
      } else {
        if (typeof request.port !== "number" || !Number.isInteger(request.port) || request.port < 1 || request.port > 65535) return refuse("malformed");
        payload = { port: request.port };
      }
    } else if (name === "sim_power") {
      if (typeof request.simulator !== "string" || !SIM_ID.test(request.simulator) || !SIM_ACTIONS.includes(request.action as SimAction)) return refuse("malformed");
      payload = { simulator: request.simulator, action: request.action as SimAction };
    } else if (name === "view_input" || name === "view_close") {
      const view = text(request.view, 64);
      if (!view) return refuse("malformed");
      if (name === "view_input") {
        const action = viewAction(request.action);
        if (!action) return refuse("malformed");
        payload = { view, action };
      } else payload = { view };
    } else if (name === "term_open") {
      if (!(request.project === null || text(request.project, 128)) || !terminalSize(request.cols, request.rows)) return refuse("malformed");
      payload = { project: request.project as string | null, cols: request.cols as number, rows: request.rows as number };
    } else if ((TERMINAL_REQUESTS as readonly string[]).includes(name)) {
      if (!text(request.terminal, 64) || name === "term_input" && (typeof request.data !== "string" || !request.data.length || new TextEncoder().encode(request.data).length > TERMINAL_PART)
        || name === "term_resize" && !terminalSize(request.cols, request.rows)) return refuse("malformed");
    } else if (name === "start") {
      const project = text(request.project), agent = text(request.agent, 128), title = text(request.title, 120), message = text(request.message, 32_000);
      if (!project || !agent || !title?.trim() || !message?.trim() || ["model", "effort"].some((key) => request[key] !== undefined && text(request[key], 256) === null)) return refuse("malformed");
      payload = { project, agent, title, message, ...(request.model === undefined ? {} : { model: request.model as string }), ...(request.effort === undefined ? {} : { effort: request.effort as string }) };
    } else if (name === "send") {
      const chat = text(request.chat), message = text(request.message, 32_000);
      if (!chat || !message?.trim()) return refuse("malformed");
      payload = { chat, message };
    } else if (name === "send_file") {
      // Words, which may be empty since the file says something, and one text file (item 343b). Every check that can refuse is
      // made here, before any passkey challenge, so a file the machine would not take never costs the person a touch.
      const chat = text(request.chat);
      if (!chat || typeof request.message !== "string" || request.message.length > 32_000) return refuse("malformed");
      const read = readSentFile(request.file);
      if (!read.ok) return refuse(read.why);
      // The shell checks the file again by its own limits and masks it with its own masker (remote_gate.rs `check_file`): a
      // file it refuses is refused, and what it hands back is what the agent is given. Without the shell (the web build and the
      // tests that hand in none) the page's check stands, and `sendFile` masks.
      if (this.#deps.core?.file) {
        // The Work session is taken before the shell's wait and looked for after it, as `editor_open` does: a channel that closed
        // meanwhile has had it ended (`endSession`), and the request is refused rather than given a new session below, which
        // would let `may` accept a send for a phone that has gone (CodeRabbit, PR 537).
        const preKey = JSON.stringify([device, sessionId]);
        const held = this.#workSessions.get(preKey);
        const preSession = held ?? { device, last: null, listing: null };
        if (!held) this.#workSessions.set(preKey, preSession);
        const checked = await this.#deps.core.file(read.file.name, read.file.text);
        if (this.#workSessions.get(preKey) !== preSession) return refuse("unknown_device");
        if ("refused" in checked) {
          if (!held) this.#workSessions.delete(preKey);
          return refuse(checked.refused);
        }
        handed = checked;
      } else handed = read.file;
      // Built field by field, in the order the client signs them: the passkey binds these words and this exact file.
      payload = { chat, message: request.message, file: { name: read.file.name, text: read.file.text } };
    } else if (name === "picture") {
      const chat = text(request.chat), message = text(request.message), index = request.index, offset = request.offset ?? 0;
      if (!chat || !message || typeof index !== "number" || !Number.isSafeInteger(index) || index < 0 || typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) return refuse("malformed");
      payload = { chat, message, index, offset };
    } else if (name === "revoke") {
      const target = text(request.device);
      if (!target || !DEVICE_ID.test(target)) return refuse("malformed");
      payload = { device: target };
    } else if (name === "update") {
      if (typeof request.now !== "boolean" || !Array.isArray(request.turns) || request.turns.length > 1000 || !request.turns.every((t) => text(t) !== null) || new Set(request.turns).size !== request.turns.length || !request.now && request.turns.length > 0) return refuse("malformed");
      payload = { now: request.now, turns: request.turns as string[] };
    } else if (name === "pair_allow" || name === "set_level") {
      const raw = request.grant;
      if (!isGrant(raw) || Object.keys(raw).some((k) => !["level", "terminal", "manage"].includes(k))) return refuse("malformed");
      const grant = { level: raw.level, terminal: raw.terminal, manage: raw.manage };
      if (name === "pair_allow") {
        if (typeof request.digits !== "string" || !/^\d{4}$/.test(request.digits)) return refuse("malformed");
        payload = { digits: request.digits, grant };
      } else {
        const target = text(request.device);
        if (!target || !DEVICE_ID.test(target)) return refuse("malformed");
        payload = { device: target, grant };
      }
      if (!mayGive(this.#deps.phones.grant(device)!, grant, name === "set_level" && request.device === device)) return refuse("level");
    } else if (name === "set_role") {
      // The new role, in ids `projects` lists (part 14; item 278g). It is read whole and rebuilt field by field in the order the
      // client signs it, so the passkey binds exactly the role the person was shown and no other. A project this machine does not
      // list now is refused here, before any challenge, so a role the machine would not keep never costs the person a touch;
      // `setRole` asks again after the touch, since a project can go while the sheet is open.
      const role = readRoleWanted(request.role);
      if (!role) return refuse("malformed");
      const why = await work!.checkRole?.(role);
      if (why) return refuse(why);
      payload = { role };
    }
    // A machine's role narrows the new work it takes on from afar (docs/multi-machine.md, part 14): a start in a project outside it is refused
    // here as `role`, after the level was checked (`#dispatch`) and before any passkey challenge, so that no passkey is spent on a start that
    // cannot happen. The role is read at every message, the passkey's own step too, so one changed while the person used their passkey is
    // refused at once and that step's challenge is spent (`#answer`); `fromMachine.start` asks once more just before the lane opens. `send` and
    // every other request are about work already here, and a start at the machine itself or by its webhooks never comes this way.
    if (name === "start" && !roleTakes(work!.role?.() ?? ANYTHING, (payload as WorkStart).project)) return refuse("role");
    // What a view request does to the person's authority: a picture, a release and a close never ask for a passkey (item 108l).
    const quiet = viewQuiet(name, name === "view_input" ? (payload as { action: ViewAction }).action : undefined);
    const sessionKey = JSON.stringify([device, sessionId]);
    // The version is taken from this channel's last status, never from an update request. The passkey binds it too.
    const expectedVersion = name === "update" ? this.#statusWatches.get(sessionKey)?.newest : null;
    if (name === "update" && !expectedVersion) return refuse("changed");
    let session = this.#workSessions.get(sessionKey);
    if (!session) { session = { device, last: null, listing: null }; this.#workSessions.set(sessionKey, session); }
    const current = session;
    const may = () => {
      const denied = this.#workSessions.get(sessionKey) === current ? this.#mayAct(device, rule) : "unknown_device";
      if (denied) return denied;
      if ((name === "set_level" || name === "pair_allow") && !mayGive(this.#deps.phones.grant(device)!, (payload as { grant: Grant }).grant, name === "set_level" && request.device === device)) return "level";
      return null;
    };
    // `proved` is whether this very request carried a passkey answer that checked out.
    const perform = async (proved = false): Promise<Message[]> => {
      const denied = may();
      if (denied) return refuse(denied);
      if ((VIEW_REQUESTS as readonly string[]).includes(name)) {
        const views = this.#deps.views;
        if (!views) return refuse("not_offered");
        if (name === "view_open") {
          const opened = await views.open(device, sessionId, payload as ViewTarget, may);
          // Refused by the word that says why (views.ts `OpenWord`): this session has a view of that preview or simulator
          // already, or one opening (item 110a), or the Mac's one preview window is open (item 110b). Nothing was opened, so
          // it renews nothing.
          if (typeof opened === "string") return refuse(opened);
          await this.#renew(current, device, sessionId, epoch);
          return [{ t: "done", id, view: opened.view }];
        }
        const p = payload as { view: string; action: ViewAction };
        const result = name === "view_input" ? await views.action(device, sessionId, p.view, p.action)
          : await views.closeOwned(device, sessionId, p.view) ? {} : null;
        if (may()) return refuse("level");
        // A page still loading, typing that may have arrived in part (item 110), a simulator doing another press or held by
        // another view, and typing with too many `%s` (item 110a) each took none of it: said by its own word (views.ts
        // `ViewWord`), which the viewer reads as keep your hold where the machine kept it, where `not_taken` says that none
        // stands. Like any refusal it renews nothing.
        if (typeof result === "string") return refuse(result);
        if (result === null) return refuse("not_taken");
        // Looking at a page does not extend permission to act, and neither does letting go of it, which asks nobody: only an
        // opening, Take control, a click and typing renew Work's session grace, or a release would re-arm a lapsed one.
        if (name === "view_open" || name === "view_input" && quiet === null) await this.#renew(current, device, sessionId, epoch);
        return [{ t: "done", id, ...result }];
      }
      if ((TERMINAL_REQUESTS as readonly string[]).includes(name)) {
        const terms = this.#deps.terminals;
        if (!terms || !this.#deps.pushSession) return refuse("not_offered");
        if (name === "term_open") {
          const terminal = await terms.open(device, sessionId, payload as TerminalOpen, may, (message) => this.#deps.pushSession!(device, sessionId, message));
          return [{ t: "done", id, terminal }];
        }
        const terminal = request.terminal as string;
        const ok = name === "term_input" ? await terms.input(device, sessionId, terminal, request.data as string)
          : name === "term_resize" ? await terms.resize(device, sessionId, terminal, request.cols as number, request.rows as number)
          : await terms.closeOwned(device, sessionId, terminal);
        return ok ? [{ t: "done", id }] : refuse("no_terminal");
      }
      if ((SIM_REQUESTS as readonly string[]).includes(name)) {
        const sims = this.#deps.simulators;
        if (!sims) return refuse("not_offered");
        if (name === "sim_list") {
          const simulators = await this.#simList(current, sims);
          const after = may();
          return after ? refuse(after) : [{ t: "simulators", id, simulators }];
        }
        const p = payload as { simulator: string; action: SimAction };
        let why: string | null;
        try {
          why = await sims.power(p.simulator, p.action, may);
        } finally {
          // Whatever its answer, a listing that was looking while this act ended may have seen the device before it: that
          // listing says it busy (`#simList`).
          current.listing?.acted.add(p.simulator);
        }
        if (why) return refuse(why);
        await this.#renew(current, device, sessionId, epoch);
        return [{ t: "done", id }];
      }
      if ((FILE_REQUESTS as readonly string[]).includes(name)) {
        const files = this.#deps.files;
        if (!files) return refuse("not_offered");
        const p = payload as { chat: string; path?: string };
        if (name === "files_list") {
          const listed = await files.list(p.chat, may);
          return listed.ok ? [{ t: "files_list", id, files: listed.value }] : refuse(listed.why);
        }
        if (name === "file_save") {
          const s = payload as FileSave;
          const saved = await files.save(s.chat, s.path, s.content, s.hash, may);
          if (!saved.ok) return refuse(saved.why);
          // A save acts, as a send does, so a written file keeps Work's fifteen minutes going; a conflict wrote nothing and
          // renews them only when its own passkey was proved, as a read does. The answer is the shell's: written with the
          // text's new hash, or refused as changed with the hash the file's bytes have now (item 165's conflict).
          if (saved.value.status === "saved" || proved) await this.#renew(current, device, sessionId, epoch);
          return [{ t: "done", id, saved: saved.value }];
        }
        const read = await files.read(p.chat, p.path!, may);
        if (!read.ok) return refuse(read.why);
        // Reading only looks, so a read in Work's 15 minutes does not keep them going, as a preview's picture does not; a read
        // whose own passkey was proved begins them, as any proved request does, so the next file opens with no sheet.
        if (proved) await this.#renew(current, device, sessionId, epoch);
        return [{ t: "done", id, file: read.value }];
      }
      if ((EDITOR_REQUESTS as readonly string[]).includes(name)) {
        const editors = this.#deps.editors;
        if (!editors) return refuse("not_offered");
        const p = payload as EditorOpen;
        const why = await editors.open("chat" in p ? { chat: p.chat } : { project: p.project }, p.editor, may);
        // An opening asks each time, as a terminal's does, so it neither needs nor renews Work's fifteen minutes.
        return why ? refuse(why) : [{ t: "done", id }];
      }
      if (name === "update") {
        const p = payload as { now: boolean; turns: string[] };
        const why = await this.#deps.manage!.update(p.now, p.turns, may, expectedVersion!);
        return why ? refuse(why) : [{ t: "done", id }];
      }
      if (name === "report") {
        const report = await this.#deps.manage!.report();
        const after = may();
        return after ? refuse(after) : [{ t: "report", id, report, connections: this.#deps.devices?.connections() ?? [] }];
      }
      if (name === "pair_code") {
        const pairing = await this.#deps.devices!.pairCode(may);
        const after = may();
        return after ? refuse(after) : pairing ? [{ t: "pair_code", id, pairing }] : refuse("not_taken");
      }
      if (name === "pair_allow") {
        const p = payload as { digits: string; grant: Grant };
        return await this.#deps.devices!.pairAllow(p.digits, p.grant, may) ? [{ t: "done", id }] : refuse("not_taken");
      }
      if (name === "set_level") {
        const p = payload as { device: string; grant: Grant };
        await this.#deps.devices!.setLevel(p.device, p.grant, may);
        return [{ t: "done", id }];
      }
      if (name === "set_role") {
        const why = await work!.setRole!((payload as { role: RoleWanted }).role, may);
        if (why) return refuse(why);
        // Every channel that watches the status hears the new role, so another client's chip redraws without a start refused.
        this.publishStatus();
        return [{ t: "done", id }];
      }
      if (name === "status" || name === "projects" || name === "picture") {
        const result = name === "status" ? await work!.status() : name === "projects" ? await work!.projects() : await work!.picture(payload as PictureRequest);
        const after = may();
        if (after) return refuse(after);
        if (result === null) return refuse("no_picture");
        // `compact: true` says this Mac answers a `catchup` that asks for it with the chat's changes (part 13): a client
        // sends the field only to a machine whose status says so. `publishStatus` writes the same fields in the same order.
        const reply = { t: name, id, ...(name === "status" ? { status: this.#statusFor(device, result), grant: this.#deps.phones.grant(device), requests: this.requests, binding: askBinding("machine-work", sessionKey), compact: true } : name === "projects" ? { projects: result } : { picture: result }) };
        if (name === "status") this.#watchStatus(device, sessionId, reply);
        return [reply];
      }
      if (name === "revoke") {
        await this.#deps.revoke!((payload as { device: string }).device);
      } else if (name === "start") {
        const result = await work!.start(payload as WorkStart, may);
        if (!result.ok) return refuse(result.why);
        await this.#renew(current, device, sessionId, epoch);
        return [{ t: "done", id, chat: result.chat }];
      } else {
        const { chat, message } = payload as { chat: string; message: string };
        const why = name === "send_file" ? await work!.sendFile!(chat, message, handed!, may) : await work!.send(chat, message, may);
        if (why) return refuse(why);
        await this.#renew(current, device, sessionId, epoch);
      }
      return [{ t: "done", id }];
    };
    try {
      // Letting go of control and closing a view take authority away, so they are done whenever they come and with whatever
      // passkey they carry or lack (`viewQuiet`).
      if (rule.passkey === "none" || quiet === "release") return await perform();
      // The exact request and the channel session are signed, so an assertion can authorize neither changed words nor a reconnect.
      const optionId = await answerOption(JSON.stringify(name === "update" ? [name, payload, expectedVersion] : [name, payload]));
      const bound = { chat: "machine-work", askId: sessionKey, revision: 1, optionId };
      // The device's chain holds the check, and the act runs once it is through (item 110a). The chain is there so a device's
      // passkey counters are stored in the order checked; an act inside it held every later passkey answer and every act in
      // Work's grace of that device behind it, a phone simulator's cold boot for minutes, past each one's 20-second deadline,
      // which ends the phone's session. Every act still checks the device's level again after each wait (`may`).
      if (request.passkey !== undefined) {
        const why = await this.#oneAtATime(device, () => this.#checkPasskey(device, bound, request.passkey));
        return why ? refuse(why) : await perform(true);
      }
      if (rule.passkey === "session" && current.last !== null && this.#deps.now() >= current.last && this.#deps.now() - current.last < WORK_IDLE_MS) {
        const lapsed = await this.#oneAtATime(device, async () => current.last === null || this.#deps.now() < current.last || this.#deps.now() - current.last >= WORK_IDLE_MS);
        if (lapsed) return refuse("passkey_required");
        // The shell keeps the grace too, on its own clock (item 206, coreGate.ts). Where it says the 15 minutes are over, the
        // request is challenged as one past them is, never done on the page's word alone.
        if (!this.#deps.core || await this.#deps.core.grace(device, sessionId)) return await perform();
      }
      // A picture only looks, so once the 15 minutes have passed it is refused here and never challenged: nobody answers a
      // challenge for a poll, and each one issued would hold one of the four places that this device's Allow and Start share
      // (`DECISION_DEVICE_LIMIT`) for a whole minute.
      if (quiet === "look") return refuse("passkey_required");
      const issued = await this.#deps.challenges.issue({ deviceId: device, requestId: askBinding(bound.chat, bound.askId), revision: 1, optionId }, this.#deps.now());
      return [{ t: "challenge", id, binding: askBinding(bound.chat, bound.askId), revision: 1, option: optionId, nonce: toBase64Url(issued.nonce), expiresAt: issued.expiresAt }];
    } catch {
      // Only fixed codes cross the channel; an OS or agent error may contain a path, command or credential.
      return refuse("not_taken");
    }
  }

  /** Moving a project (item 108i; docs/multi-machine.md, part 10 and rule R12). Three names, each with a fixed set of fields for each of
   *  its steps; a field outside the set refuses the request whole, as it does for every other. Only the two requests that begin a
   *  move ask for a passkey, each bound to a digest of the list shown (and, for the target, to the folder): `move_out`'s `open` at
   *  the source, `move_in`'s `open` at the target. Everything after one names the move this machine made for this device and this
   *  channel, and reads or writes only what the plan names; a move is nobody's else, and an unknown one is `no_move`. Every step is
   *  checked against this connection's Work on this channel, and again by `moves.ts` after anything it awaited. */
  async #move(device: string, sessionId: string, id: number, name: string, request: Message, refuse: (r: Refusal) => Message[], rule: Rule): Promise<Message[]> {
    const moves = this.#deps.moves;
    if (!moves) return refuse("not_offered");
    const step = name === "move_list" ? "" : request.step;
    // Maps, not objects: a step is a word the client chose, and `constructor` or `__proto__` must be no step at all.
    const fields = typeof step === "string" ? MOVE_FIELDS.get(name)?.get(step) : undefined;
    if (!fields || Object.keys(request).some((key) => key !== "t" && key !== "id" && !fields.includes(key))) return refuse("malformed");
    // Every field the step names is there and has its shape, but the passkey (read by the one that checks it) and `move_list`'s
    // optional branches. What a field means is judged by moves.ts and the shell; this only says what it is.
    const isCount = (v: unknown): boolean => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
    const shape: Record<string, (v: unknown) => boolean> = {
      project: (v) => text(v) !== null,
      folder: (v) => text(v) !== null,
      move: (v) => typeof v === "string" && MOVE_ID.test(v),
      branches: (v) => Array.isArray(v) && v.length <= MOVE_BRANCHES_MAX && v.every((b) => branchName(b)) && (name !== "move_out" || v.length > 0),
      part: (v) => MOVE_PARTS.includes(v as MovePart),
      index: isCount,
      offset: isCount,
      digest: isDigest,
      data: chunkText,
      plan: (v) => v !== null && typeof v === "object" && !Array.isArray(v),
      bundle: (v) => v !== null && typeof v === "object" && !Array.isArray(v),
    };
    for (const key of fields) {
      if (key === "passkey" || key === "step") continue;
      const value = request[key];
      if (value === undefined ? !(key === "branches" && name === "move_list") : !shape[key]?.(value)) return refuse("malformed");
    }
    const project = text(request.project) ?? "";
    const folder = text(request.folder) ?? "";
    const branches = Array.isArray(request.branches) ? (request.branches as string[]) : undefined;
    const part = request.part as MovePart;
    const sessionKey = JSON.stringify([device, sessionId]);
    let session = this.#workSessions.get(sessionKey);
    if (!session) { session = { device, last: null, listing: null }; this.#workSessions.set(sessionKey, session); }
    const current = session;
    // Asked again after every wait: the person can narrow this connection, or the channel can end, at any of them.
    const may = () => (this.#workSessions.get(sessionKey) === current ? this.#mayAct(device, rule) : "unknown_device");
    const denied = may();
    if (denied) return refuse(denied);
    const road: MoveRoad | null = this.#deps.road?.(device, sessionId) ?? null;
    try {
      if (name === "move_list") {
        const listed = await moves.list(project, branches, may);
        return listed.ok ? [{ t: "move_list", id, list: listed.list }] : refuse(listed.why);
      }
      if (step === "open") {
        const digest = request.digest as string;
        // What the machine can refuse before the person is asked to touch anything (a list that changed, a folder that exists, a
        // move too large for the road) is refused here, so a refusal never costs a touch.
        const why = name === "move_out" ? await moves.checkOut(project, branches ?? [], digest, road, may) : await moves.checkIn(digest, folder, may);
        if (why) return refuse(why);
        const payload = name === "move_out" ? { step: "open", project, branches, digest } : { step: "open", digest, folder };
        const perform = async (): Promise<Message[]> => {
          if (name === "move_out") {
            const opened = await moves.openOut(device, sessionId, project, branches ?? [], digest, road, may);
            return opened.ok ? [{ t: "done", id, move: opened.move, bundle: opened.bundle }] : refuse(opened.why);
          }
          const opened = await moves.openIn(device, sessionId, digest, folder, may);
          return opened.ok ? [{ t: "done", id, move: opened.move }] : refuse(opened.why);
        };
        // The exact request and the channel session are signed, so an assertion can authorize neither another list nor another
        // folder, and none can be carried to another connection or another reconnect.
        const optionId = await answerOption(JSON.stringify([name, payload]));
        const bound = { chat: "machine-work", askId: sessionKey, revision: 1, optionId };
        if (request.passkey !== undefined) return await this.#oneAtATime(device, async () => {
          const refused = await this.#checkPasskey(device, bound, request.passkey);
          if (refused) return refuse(refused);
          return perform();
        });
        const issued = await this.#deps.challenges.issue({ deviceId: device, requestId: askBinding(bound.chat, bound.askId), revision: 1, optionId }, this.#deps.now());
        return [{ t: "challenge", id, binding: askBinding(bound.chat, bound.askId), revision: 1, option: optionId, nonce: toBase64Url(issued.nonce), expiresAt: issued.expiresAt }];
      }
      const moveId = request.move as string;
      if (name === "move_out") {
        if (step === "end") { moves.end(device, sessionId, moveId, "out"); return [{ t: "done", id }]; }
        const read = await moves.readOut(device, sessionId, moveId, part, request.index as number, request.offset as number, may);
        return read.ok ? [{ t: "move_data", id, part, index: request.index, offset: request.offset, data: read.data, total: read.total }] : refuse(read.why);
      }
      if (step === "end") { moves.end(device, sessionId, moveId, "in"); return [{ t: "done", id }]; }
      if (step === "plan") {
        const planned = await moves.planIn(device, sessionId, moveId, request.plan, request.bundle, road, may);
        return planned.ok ? [{ t: "done", id }] : refuse(planned.why);
      }
      if (step === "write") {
        const wrote = await moves.writeIn(device, sessionId, moveId, part, request.index as number, request.offset as number, request.data as string, may);
        return wrote.ok ? [{ t: "done", id }] : refuse(wrote.why);
      }
      const finished = await moves.finishIn(device, sessionId, moveId, may);
      return finished.ok ? [{ t: "done", id, moved: { name: finished.name } }] : refuse(finished.why);
    } catch {
      // Only fixed codes cross the channel; an OS or agent error may contain a path, a command or a credential.
      return refuse("not_taken");
    }
  }

  /** A channel's Work authorization never survives its close, even when this device has another road open. Nor does its
   *  chat in front: the chat goes out of front, unless another channel of the device has it in front too. */
  endSession(device: string, session: string): void {
    const key = JSON.stringify([device, session]);
    for (const wait of this.#admitting) if (wait.key === key) wait.closed = true;
    this.#deps.terminals?.endSession(device, session);
    this.#deps.views?.endSession(device, session);
    this.#deps.moves?.endSession(device, session);
    this.#deps.core?.end(device, session);
    this.#workSessions.delete(key);
    const watch = this.#statusWatches.get(key);
    if (watch?.timer !== null && watch?.timer !== undefined) this.#deps.timers?.clear(watch.timer);
    this.#statusWatches.delete(key);
    const chats = this.#devices.get(device);
    if (chats) this.#setFront(chats, session, null);
  }

  /** The simulators as a session's listing finds them, one listing at a time for each device and session (item 110b).
   *  Listings are answered beside the line (item 110a), where a session could run one `simctl` and `adb` listing in each of
   *  its four places (host.ts `BESIDE_AT_ONCE`) against one before, so a listing asked while one is on its way is given that
   *  one's answer. It never waits for the next: one takes up to about 78 seconds, and two in a row would outlast the
   *  phone's 90 (`SIM_LIST_MS`), which ends the whole session. Nor for a Start or a Shut down, which can take minutes
   *  (item 110a), nor for a place: a listing takes none (`laneOf`), since this holds it to one at a time. What the shared listing cannot say is a device a Start or a Shut down of this session ended on while it
   *  looked, since it may have looked before the act: such a device is said busy, a state that offers nothing (the web card
   *  shows it so until its next read, five seconds on), so a read asked after an act's answer is never shown the device as
   *  it was before the act. A simulator's opening and each act read the devices again for themselves (viewsShell.ts,
   *  simulators.rs `listed`), as they must right before they act. */
  #simList(session: WorkSession, sims: MachineSimulators): Promise<SimListing> {
    if (session.listing) return session.listing.answer;
    const looking = sims.list();
    const acted = new Set<string>();
    const done = () => { if (session.listing === mine) session.listing = null; };
    const mine: NonNullable<WorkSession["listing"]> = {
      acted,
      answer: looking.then(
        (listing) => {
          done();
          return acted.size === 0 ? listing : { ...listing, devices: listing.devices.map((d): SimDevice => (acted.has(d.id) ? { ...d, state: "busy" } : d)) };
        },
        (error: unknown) => { done(); throw error; },
      ),
    };
    session.listing = mine;
    return mine.answer;
  }

  #statusFor(device: string, status: unknown): unknown {
    if (!status || typeof status !== "object") return status;
    const { pairing, role, editors, ...row } = status as Record<string, unknown>;
    const grant = this.#deps.phones.grant(device);
    const out: Record<string, unknown> = { ...row };
    if (grant?.manage && pairing) out.pairing = pairing;
    // The editors this Mac has (item 278k), ids only, go only to a connection that may open one and only while this Mac serves
    // `editor_open`: no other connection has a use for them.
    if (editors !== undefined && this.#deps.editors && grant && OPENS_EDITORS && covers(grant, OPENS_EDITORS)) out.editors = editors;
    // The project ids of a role go only to a connection that may read `projects` (part 14), by the same table row that guards that request,
    // so no connection learns from `status` what it could not read from `projects`; any other is told the kind alone.
    if (role !== undefined) out.role = grant && READS_PROJECTS && covers(grant, READS_PROJECTS) ? role : kindOnly(role);
    return out;
  }

  #watchStatus(device: string, session: string, reply: Message): void {
    const key = JSON.stringify([device, session]);
    const old = this.#statusWatches.get(key);
    if (old?.timer !== null && old?.timer !== undefined) this.#deps.timers?.clear(old.timer);
    const { id: _id, ...message } = reply;
    this.#statusWatches.set(key, { device, session, last: this.#deps.now(), value: JSON.stringify(message), newest: (reply.status as import("./work").MachineStatus).update?.newest ?? null, timer: null, reading: false });
  }

  /** Coalesce changed rows per channel, preserving its own binding and omitting the pairing code from other grants. */
  publishStatus(): void {
    this.#deps.terminals?.enforce();
    this.#deps.views?.enforce();
    if (this.#closed || !this.#deps.work || !this.#deps.pushSession) return;
    for (const [key, watch] of this.#statusWatches) {
      if (watch.reading || watch.timer !== null) continue;
      const wait = 5_000 - (this.#deps.now() - watch.last);
      if (wait > 0) {
        if (this.#deps.timers) watch.timer = this.#deps.timers.set(() => { watch.timer = null; this.publishStatus(); }, wait);
        continue;
      }
      watch.reading = true;
      void this.#deps.work.status().then((status) => {
        if (this.#closed || this.#statusWatches.get(key) !== watch || this.#mayAct(watch.device, { level: "watch", permission: null, passkey: "none" })) return;
        const message = { t: "status", status: this.#statusFor(watch.device, status), grant: this.#deps.phones.grant(watch.device), requests: this.requests, binding: askBinding("machine-work", key), compact: true };
        const value = JSON.stringify(message);
        if (value === watch.value) return;
        watch.last = this.#deps.now(); watch.value = value;
        watch.newest = status.update?.newest ?? null;
        void this.#deps.pushSession!(watch.device, watch.session, message);
      }).catch(() => { /* A transient status failure sends no stale or unmasked error. */ }).finally(() => { watch.reading = false; });
    }
  }

  /** Whether the device's own record covers `rule`: null when it does, `level` when it does not, and `unknown_device`
   *  for a record this Mac cannot read, which is never read as Answer. */
  #covered(deviceId: string, rule: Rule): Refusal | null {
    const grant = this.#deps.phones.grant(deviceId);
    if (!grant) return "unknown_device";
    return covers(grant, rule) ? null : "level";
  }

  /** This phone's push address, or its APNs token with `apns` (item 241), or null to take either away: only ever for the
   *  device the channel proved. A Mac from before item 241 reads no `apns` and answers such a request `malformed`, which
   *  the phone reads as a Mac to update. */
  #notify(deviceId: string, id: number, request: Message, refuse: (r: Refusal) => Message[], rule: Rule): Message[] {
    const target = notifyTarget(request);
    if (target === undefined) return refuse("malformed");
    if (!this.#deps.notify) return refuse("not_offered");
    const may = this.#mayAct(deviceId, rule);
    if (may !== null) return refuse(may);
    const why = this.#deps.notify(deviceId, target);
    return why === null ? [{ t: "done", id }] : refuse(why);
  }

  /** `device` watches the chat projected now as `view`, named by `session`'s newest `open` or `catchup`, so the chat is that
   *  channel's front and a ninth chat of the device lets go of the one longest out of front. The journal is brought up to
   *  now first, so the cursor this returns and the events after it meet exactly. What the device is sent is for the caller
   *  to record as shown. */
  #watch(device: string, session: string, source: ChatSource, view: ChatView): Cursor {
    const watched = this.#watched.get(source.key);
    if (watched) {
      this.#advance(source.key, watched, view);
      watched.devices.add(device);
    } else {
      this.#watched.set(source.key, { view, devices: new Set([device]) });
    }
    this.#name(device, session, source.key);
    return this.#journal.open(source.key);
  }

  #open(deviceId: string, session: string, id: number, request: Message, refuse: (r: Refusal) => Message[]): Message[] {
    const chat = text(request.chat);
    const source = chat === null ? null : this.#deps.chats.get(chat);
    if (!source) return refuse("no_chat");
    const view = this.#projector.view(source);
    const cursor = this.#watch(deviceId, session, source, view);
    this.#projector.sent(deviceId, source.key, view.asks);
    return [{ t: "chat", id, view, cursor }];
  }

  /** What a chat did since the cursor the device holds (part 13). The events since it, or with `compact: true` the chat's
   *  changes since it (`chatChanges`), if the device still has the chat and the journal still holds every event since
   *  the cursor. Otherwise, or when smaller on the wire, send the whole chat, which every client accepts. Only what is
   *  sent is recorded as shown: a held-back ask's newer revision is answerable only once a catch-up has carried it (R1). */
  #catchUp(deviceId: string, session: string, id: number, request: Message, refuse: (r: Refusal) => Message[]): Message[] {
    const chat = text(request.chat);
    const source = chat === null ? null : this.#deps.chats.get(chat);
    if (!source) return refuse("no_chat");
    const view = this.#projector.view(source);
    // Another device can keep the journal open after this device lets go. Check membership before watching again.
    const retained = this.#devices.get(deviceId)?.chats.has(source.key);
    // Watching brings the journal up to now before reading it.
    const cursor = this.#watch(deviceId, session, source, view);
    const caught = retained ? this.#journal.catchUp(source.key, cursorOf(request.cursor)) : null;
    const whole = { t: "chat", id, view, cursor };
    if (caught?.kind === "replay") {
      const events = caught.events.map((e) => e.event);
      // An older client applies a replay one event at a time with each event's cursor, so the changes go only to a client
      // that asked for them, and it asks only a machine whose `status` says `compact`.
      const changes = request.compact === true ? chatChanges(view, events) : null;
      const part = changes ? { t: "changes", id, chat: source.key, changes, cursor } : { t: "events", id, chat: source.key, events: caught.events, cursor };
      // Sizes as sent, the answers' own JSON: an answer rewritten many times replays far more than the chat holds.
      if (eventBytes(part) <= eventBytes(whole)) {
        this.#projector.sent(deviceId, source.key, changes ? changes.asks : asksOf(events));
        return [part];
      }
    }
    this.#projector.sent(deviceId, source.key, view.asks);
    return [whole];
  }

  /** `session`'s newest `open` or `catchup` named `chat`: the device watches it, and it is that channel's front. A ninth
   *  chat lets go of the one longest out of front, never one in front on any channel of the device while another can go. */
  #name(device: string, session: string, chat: string): void {
    let watch = this.#devices.get(device);
    if (!watch) this.#devices.set(device, (watch = { chats: new Set(), fronts: new Map(), held: null }));
    watch.chats.add(chat);
    this.#setFront(watch, session, chat);
    if (watch.chats.size <= DEVICE_CHATS) return;
    const fronts = new Set(watch.fronts.values());
    // Nine channels of one device, each with its own chat in front, is the only way every chat is in front: the bound
    // holds then too, by the longest out of front among the others.
    const out = [...watch.chats].find((c) => !fronts.has(c)) ?? [...watch.chats].find((c) => c !== chat);
    if (out === undefined) return;
    watch.chats.delete(out);
    this.#unwatch(device, out);
  }

  /** `session`'s chat in front becomes `chat`, or none when the channel ended. The one it replaces goes to the end of the
   *  order as the one most recently out of front, unless another channel of the device still has it in front. */
  #setFront(watch: DeviceWatch, session: string, chat: string | null): void {
    const before = watch.fronts.get(session);
    if (chat === null) watch.fronts.delete(session);
    else watch.fronts.set(session, chat);
    if (before === undefined || before === chat || !watch.chats.has(before) || [...watch.fronts.values()].includes(before)) return;
    watch.chats.delete(before);
    watch.chats.add(before);
  }

  /** `device` no longer watches or holds `chat`; a chat no device watches or holds has its journal closed, and lets go of
   *  what its asks no longer in the store showed (`Projector.retire`). */
  #unwatch(device: string, chat: string): void {
    const watched = this.#watched.get(chat);
    if (!watched) return;
    watched.devices.delete(device);
    if (watched.devices.size > 0) return;
    this.#watched.delete(chat);
    this.#journal.close(chat);
    this.#projector.retire(chat, this.#deps.chats.get(chat));
  }

  /** Lets go of every chat `device` watches or holds, at once. */
  #letGo(device: string): void {
    const watch = this.#devices.get(device);
    if (!watch) return;
    if (watch.held && watch.held.timer !== null) this.#deps.timers?.clear(watch.held.timer);
    this.#devices.delete(device);
    for (const chat of watch.chats) this.#unwatch(device, chat);
  }

  /** The device has a channel again: what it held, it watches again. It is sent the `state` events of those chats from
   *  now on, and every event of the one each channel names by `open` or `catchup` (item 278b), which a client brings up
   *  to date when it goes back to it, by `catchup` from the cursor it kept. */
  #back(device: string): void {
    const watch = this.#devices.get(device);
    if (!watch?.held) return;
    if (watch.held.timer !== null) this.#deps.timers?.clear(watch.held.timer);
    watch.held = null;
  }

  /** Lets go of each device whose hold has run out. The hold's own timer does it on time; this is for where none ran, a
   *  server with no timers, and is asked at each request and each publish. */
  #releaseDue(): void {
    const now = this.#deps.now();
    for (const [device, watch] of this.#devices) if (watch.held && now >= watch.held.until) this.#letGo(device);
  }

  /** Where an Allow or a No may go: the ask open, the revision the person saw, an option the phone may choose. */
  #approval(chat: string | null, askId: string | null): { source: ChatSource; ask: Extract<AskView, { kind: "approval" }> } | Refusal {
    const source = chat === null ? null : this.#deps.chats.get(chat);
    if (!source) return "no_chat";
    const ask = askId === null ? null : this.#projector.ask(source, askId);
    if (!ask || ask.kind !== "approval") return "no_ask";
    if (ask.needsUpdate) return "needs_update";
    if (!ask.open) return "ask_closed";
    return { source, ask };
  }

  async #allow(deviceId: string, id: number, request: Message, refuse: (r: Refusal) => Message[], rule: Rule): Promise<Message[]> {
    const option = request.option ?? "once";
    if (option !== "once") return refuse(typeof option === "string" && STAYS_ON_MACHINE.has(option) ? "stays_on_mac" : "not_offered");
    const chat = text(request.chat);
    const askId = text(request.ask);
    const revision = request.revision;
    if (chat === null || askId === null || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1) return refuse("malformed");
    if (request.answer === undefined) {
      // Step one: a challenge for this device, this ask, the revision it saw and Allow once.
      const found = this.#approval(chat, askId);
      if (typeof found === "string") return refuse(found);
      if (found.ask.revision !== revision || !this.#projector.wasShown(deviceId, chat, askId, revision)) return refuse("changed");
      if (!found.ask.offers.includes("once")) return refuse("not_offered");
      try {
        const issued = await this.#deps.challenges.issue({ deviceId, requestId: askBinding(chat, askId), revision, optionId: "once" }, this.#deps.now());
        return [{ t: "challenge", id, chat, ask: askId, revision, option: "once", nonce: toBase64Url(issued.nonce), expiresAt: issued.expiresAt }];
      } catch (error) {
        return refuse(error instanceof RemoteChannelError && error.problem === "busy" ? "busy" : "malformed");
      }
    }
    // Step two, one at a time for this device.
    return this.#oneAtATime(deviceId, async () => {
      const why = await this.#checkPasskey(deviceId, { chat, askId, revision, optionId: "once" }, request.answer);
      if (why !== null) return refuse(why);
      // The ask may have moved on while the person looked at Face ID: what is allowed must be what they saw, by a phone
      // still paired and still at a level that allows it.
      const may = this.#mayAct(deviceId, rule);
      if (may !== null) return refuse(may);
      const found = this.#approval(chat, askId);
      if (typeof found === "string") return refuse(found);
      if (found.ask.revision !== revision) return refuse("changed");
      const taken = await this.#deps.actions.allowOnce(chat, askId, deviceId);
      return taken === null ? [{ t: "done", id }] : refuse(this.#notTaken(chat, askId));
    });
  }

  /** Why an Allow or a No the Mac did not take was not. The Mac lets one answer at a time through for an ask (item 163e), so a phone
   *  that lost to its card, a notification or another window finds the ask closed now and is told so, as it is told of any closed ask,
   *  never "done" for an answer that was not its own. An ask still waiting is one the Mac could not take it for. */
  #notTaken(chat: string, askId: string): Refusal {
    const found = this.#approval(chat, askId);
    return typeof found === "string" ? found : "not_taken";
  }

  /** Spends the challenge a refused passkey answer names, when it waits for this device (`DecisionChallenges.spend`). */
  #spendUnchecked(deviceId: string, raw: unknown): void {
    const body = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as Message) : null;
    const challengeId = text(body?.challengeId, 64);
    if (challengeId !== null) this.#deps.challenges.spend(challengeId, deviceId);
  }

  /** Runs one device's step two after its earlier ones, so its passkey counters are stored in the order checked. */
  #oneAtATime<T>(deviceId: string, step: () => Promise<T>): Promise<T> {
    const previous = this.#decisionChains.get(deviceId) ?? Promise.resolve();
    const run = previous.then(step);
    this.#decisionChains.set(deviceId, run.catch(() => undefined));
    return run;
  }

  /** Checks a phone's passkey answer to the challenge issued for exactly this device, ask, revision and choice, and stores
   *  its counter. Null when it holds; otherwise why not. The challenge is spent whatever the answer brings. */
  async #checkPasskey(deviceId: string, bound: { chat: string; askId: string; revision: number; optionId: string }, raw: unknown): Promise<Refusal | null> {
    const body = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as Message) : null;
    const credentialId = bytes(body?.credentialId);
    const clientDataJSON = bytes(body?.clientDataJSON);
    const authenticatorData = bytes(body?.authenticatorData);
    const signature = bytes(body?.signature);
    const challengeId = text(body?.challengeId, 64);
    if (!credentialId || !clientDataJSON || !authenticatorData || !signature || challengeId === null) return "malformed";
    const passkey = this.#deps.phones.passkey(deviceId);
    if (!passkey) return "unknown_device";
    const answer = { challengeId, requestId: askBinding(bound.chat, bound.askId), revision: bound.revision, optionId: bound.optionId, credentialId, clientDataJSON, authenticatorData, signature };
    const now = this.#deps.now();
    const checked = await this.#deps.challenges.verify(answer, { deviceId, passkey, rp: this.#deps.rp, now });
    if (!checked.ok) return checked.refused;
    try {
      await this.#deps.phones.seen(deviceId, now, checked.signCount);
    } catch {
      // A counter the keychain would not take is not acted on.
      return "counter";
    }
    return null;
  }

  /** Where an answer may go: a question that is open. */
  #question(chat: string, askId: string): Extract<AskView, { kind: "question" }> | Refusal {
    const source = this.#deps.chats.get(chat);
    if (!source) return "no_chat";
    const ask = this.#projector.ask(source, askId);
    if (!ask || ask.kind !== "question") return "no_ask";
    if (!ask.open) return "ask_closed";
    return ask;
  }

  /** The answer a request carries for `ask`, in the form the store takes and the form the challenge binds; null when it
   *  is not exactly one text, or for an interview a text or null for each of its questions and nothing else. */
  #readAnswer(ask: Extract<AskView, { kind: "question" }>, request: Message): { answer: string | Record<string, string | null>; bound: QuestionAnswer } | null {
    if (ask.questions?.length) {
      const given = request.answers;
      if (given === null || typeof given !== "object" || Array.isArray(given)) return null;
      const entries = Object.entries(given as Record<string, unknown>);
      const ids = new Set(ask.questions.map((q) => q.id));
      if (entries.length !== ids.size || entries.some(([qid, value]) => !ids.has(qid) || (value !== null && text(value, MAX_ANSWER_CHARS) === null))) return null;
      const values = new Map(entries as [string, string | null][]);
      // In the order the ask lists its questions, which the phone shows too, never the order the phone sent them in.
      const bound = [...ids].map((qid) => [qid, values.get(qid) ?? null] as const);
      return { answer: Object.fromEntries(bound), bound };
    }
    const given = text(request.answer, MAX_ANSWER_CHARS);
    return given === null ? null : { answer: given, bound: given };
  }

  async #reply(deviceId: string, id: number, request: Message, refuse: (r: Refusal) => Message[], rule: Rule): Promise<Message[]> {
    const chat = text(request.chat);
    const askId = text(request.ask);
    const source = chat === null ? null : this.#deps.chats.get(chat);
    if (chat === null || askId === null) return refuse("malformed");
    if (!source) return refuse("no_chat");
    const ask = this.#projector.ask(source, askId);
    if (!ask) return refuse("no_ask");
    if (ask.kind === "approval") {
      // No stays free: it can only stop something, never start it.
      if (request.no !== true) return refuse("malformed");
      const found = this.#approval(chat, askId);
      if (typeof found === "string") return refuse(found);
      if (request.revision !== found.ask.revision || !this.#projector.wasShown(deviceId, chat, askId, found.ask.revision)) return refuse("changed");
      if (!found.ask.offers.includes("deny")) return refuse("not_offered");
      const may = this.#mayAct(deviceId, rule);
      if (may !== null) return refuse(may);
      const why = await this.#deps.actions.decline(chat, askId, deviceId);
      return why === null ? [{ t: "done", id }] : refuse(this.#notTaken(chat, askId));
    }
    // An answer steers the agent as much as an Allow, so it takes the same challenge, bound to the exact words.
    if (!ask.open) return refuse("ask_closed");
    const revision = request.revision;
    if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1) return refuse("malformed");
    if (revision !== ask.revision || !this.#projector.wasShown(deviceId, chat, askId, revision)) return refuse("changed");
    const read = this.#readAnswer(ask, request);
    if (read === null) return refuse("malformed");
    const optionId = await answerOption(read.bound);
    if (request.passkey === undefined) {
      // Step one: a challenge for this device, this question, the revision it saw and these words.
      try {
        const issued = await this.#deps.challenges.issue({ deviceId, requestId: askBinding(chat, askId), revision, optionId }, this.#deps.now());
        return [{ t: "challenge", id, chat, ask: askId, revision, option: optionId, nonce: toBase64Url(issued.nonce), expiresAt: issued.expiresAt }];
      } catch (error) {
        return refuse(error instanceof RemoteChannelError && error.problem === "busy" ? "busy" : "malformed");
      }
    }
    // Step two, one at a time for this device: the words sent now must be the ones challenged and signed.
    return this.#oneAtATime(deviceId, async () => {
      const why = await this.#checkPasskey(deviceId, { chat, askId, revision, optionId }, request.passkey);
      if (why !== null) return refuse(why);
      const may = this.#mayAct(deviceId, rule);
      if (may !== null) return refuse(may);
      const found = this.#question(chat, askId);
      if (typeof found === "string") return refuse(found);
      if (found.revision !== revision) return refuse("changed");
      const taken = await this.#deps.actions.answer(chat, askId, read.answer, deviceId);
      return taken === null ? [{ t: "done", id }] : refuse("not_taken");
    });
  }

  async #stop(deviceId: string, id: number, request: Message, refuse: (r: Refusal) => Message[], rule: Rule): Promise<Message[]> {
    const chat = text(request.chat);
    const source = chat === null ? null : this.#deps.chats.get(chat);
    if (!source) return refuse("no_chat");
    if (!source.working) return refuse("no_turn");
    const may = this.#mayAct(deviceId, rule);
    if (may !== null) return refuse(may);
    const why = await this.#deps.actions.stop(source.key);
    return why === null ? [{ t: "done", id }] : refuse("not_taken");
  }

  /** Checked again right before acting: the phone may have been unpaired, or narrowed to a level that no longer allows
   *  this, or the switch turned off, while this waited. Null when it may act; otherwise why not. */
  #mayAct(deviceId: string, rule: Rule): Refusal | null {
    if (this.#closed || !this.#deps.phones.has(deviceId)) return "unknown_device";
    return this.#covered(deviceId, rule);
  }

  #advance(chat: string, watched: { view: ChatView; devices: Set<string> }, view: ChatView): { event: ChatEvent; cursor: Cursor }[] {
    const out: { event: ChatEvent; cursor: Cursor }[] = [];
    for (const event of chatEvents(watched.view, view)) {
      const cursor = this.#journal.record(chat, event);
      if (cursor) out.push({ event, cursor });
    }
    watched.view = view;
    return out;
  }

  /** The store changed: each chat a device watches or holds is projected again and every one of its changes numbered in
   *  the journal, and sent as it happens by the chat in front (part 13, item 278b). A channel is sent every event of the
   *  chat its newest `open` or `catchup` named, and only the `state` events of the device's other chats, which are all a
   *  client keeps of a chat not on its screen; the catch-up on going back brings the rest, so the chat being read never
   *  waits behind the ones the person left. A device is recorded as shown only the asks it was sent: one held back is
   *  answered only once a catch-up has carried it, since recording less than was shown can only make the Mac refuse an
   *  answer as changed, never take one for an ask the device did not see (R1). A device holding its chats is sent nothing,
   *  and so is recorded as shown nothing. */
  publish(): void {
    this.publishStatus();
    this.#releaseDue();
    for (const [chat, watched] of this.#watched) {
      const source = this.#deps.chats.get(chat);
      if (!source) continue;
      for (const { event, cursor } of this.#advance(chat, watched, this.#projector.view(source))) {
        const message = { t: "event", chat, event, cursor };
        for (const device of watched.devices) {
          const watch = this.#devices.get(device);
          if (!watch || watch.held) continue;
          // A chat's state is its row in the list, which every channel of the device shows: each is sent it, a channel
          // that named no chat yet included. A state event carries no ask, so it records nothing as shown.
          if (event.k === "state") {
            this.#deps.push(device, message);
            continue;
          }
          const fronts = [...watch.fronts].filter(([, front]) => front === chat).map(([session]) => session);
          // Out of front on every channel of the device: held back, numbered all the same, and not recorded as shown.
          if (fronts.length === 0 || !this.#deps.pushSession) continue;
          this.#projector.sent(device, chat, asksOf([event]));
          for (const session of fronts) void this.#deps.pushSession(device, session, message);
        }
      }
    }
  }

  /** The device's last channel closed by itself: its terminals, previews, moves and Work sessions end at once, and its chats
   *  are held for `HOLD_MS`, still numbered in their journals and sent nothing, so a redial within it catches up from its
   *  cursor (part 13). A device no longer paired, or a switch turned off, holds nothing: its chats close at once, as
   *  `unpaired` closes them. The revisions stay (only asks gone from the store let go of what they showed), so a phone that
   *  comes back cannot answer an ask that changed while it was away at the revision it saw before. */
  left(deviceId: string): void {
    this.#endDevice(deviceId);
    const watch = this.#devices.get(deviceId);
    if (!watch) return;
    for (const session of [...watch.fronts.keys()]) this.#setFront(watch, session, null);
    if (this.#closed || !this.#deps.phones.has(deviceId) || watch.chats.size === 0) return this.#letGo(deviceId);
    // A channel that opened and closed without a request was never seen here: the first drop's hold stands, as the
    // client's own greyed view counts from the machine's last answer.
    if (watch.held) return;
    const held = { until: this.#deps.now() + HOLD_MS, timer: null as unknown };
    held.timer = this.#deps.timers?.set(() => {
      if (this.#devices.get(deviceId)?.held === held) this.#letGo(deviceId);
    }, HOLD_MS) ?? null;
    watch.held = held;
  }

  /** The device was unpaired, by Unpair at this Mac or Revoke from afar: everything of it ends at once, its chats too, which
   *  a drop would have held. */
  unpaired(deviceId: string): void {
    this.#endDevice(deviceId);
    this.#letGo(deviceId);
  }

  /** Ends at once what a device's channels had open: terminals, previews, moves, status watches and Work sessions. */
  #endDevice(deviceId: string): void {
    this.#deps.terminals?.endSession(deviceId);
    this.#deps.views?.endSession(deviceId);
    this.#deps.moves?.endSession(deviceId);
    for (const watch of this.#statusWatches.values()) if (watch.device === deviceId) this.endSession(deviceId, watch.session);
    for (const [key, session] of this.#workSessions) if (session.device === deviceId) this.#workSessions.delete(key);
  }

  /** Everything ends: the switch went off. Held chats close with the rest, and their timers go. */
  clear(): void {
    this.#closed = true;
    this.#deps.terminals?.clear();
    this.#deps.views?.clear();
    this.#deps.moves?.clear();
    for (const watch of this.#devices.values()) if (watch.held && watch.held.timer !== null) this.#deps.timers?.clear(watch.held.timer);
    this.#devices.clear();
    this.#watched.clear();
    this.#journal.clear();
    this.#decisionChains.clear();
    this.#workSessions.clear();
    for (const watch of this.#statusWatches.values()) if (watch.timer !== null) this.#deps.timers?.clear(watch.timer);
    this.#statusWatches.clear();
  }

  /** The chats a device watches or holds, the longest out of front first, for tests. */
  watching(deviceId: string): string[] {
    return [...(this.#devices.get(deviceId)?.chats ?? [])];
  }

  /** Whether a device holds its chats (its last channel closed by itself), for tests. */
  holding(deviceId: string): boolean {
    return !!this.#devices.get(deviceId)?.held;
  }
}
