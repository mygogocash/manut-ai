/// The Your Mac tab's state, apart from how it is drawn (MacTab.tsx), so the API's tests can drive the same code
/// against the real relay and the desktop's own Mac (apps/api/test/remote-phone.test.ts). It pairs, keeps one session
/// open while the tab is in use, lists the chats, shows one, and does the four things a phone may do: Allow once, No,
/// answer a question, and stop the turn (docs/remote-access.md, "What a person does", step 5). Nothing else is offered:
/// no messages are sent, and Always allow, the dial and the rest stay on the Mac.
///
/// The rules it keeps:
/// - **Allow once leaves only as a passkey answer, and so does an answer to a question once the Mac asks for one.** The
///   Mac issues a one-use challenge for this phone, this ask, the revision on the screen and the choice; the phone
///   recomputes the challenge from what its own screen shows (`decisionChallenge`), asks the passkey to sign it, and
///   sends the signature. A challenge for anything else than what the screen shows is refused here before any prompt.
///   Both go through one function (`#decide`), with their fields in decision.ts.
/// - **Catch-up.** Every event carries the journal's cursor (apps/desktop/src/remote/journal.ts). A chat keeps the cursor
///   of the last event it holds; after a reconnect, or an event that skips a number, the chat on screen asks the Mac for
///   what came after, and takes the whole chat again when the Mac says the range is gone.
/// - **Kept chats** (item 278c, docs/multi-machine.md part 13). The last `KEPT_CHATS` chats of this machine stay in this
///   object with their cursors, so going back to one shows it at once, "As of" the time the Mac last answered for it, and
///   catches it up on opening. Until the Mac has answered for it on the link that is up, its asks have no buttons, since one
///   may have been settled at the Mac meanwhile. Each answer is applied to the chat it names, view and cursor together,
///   and never moves a cursor back. A `state` event of a chat that is not on screen moves its row in the list and nothing
///   else, never its kept cursor: the Mac holds back the rest of such a chat, and a cursor moved past a held-back message
///   would never bring it.
/// - **The greyed view.** While the Mac is not connected, what the phone last had stays on screen greyed, with no
///   answer offered, and is cleared from memory 15 minutes after the Mac last confirmed it (GoSpark's `docs/remote.md`),
///   the kept chats with it.
/// - **Nothing of a chat is kept anywhere else.** Chats, asks and messages are in this object only: never in storage, the
///   address, a log or a notification.
/// - **"Tell me when my Mac needs me"** (item 78d, notify.ts). Turned on, the phone subscribes with the API's push key and
///   sends the Mac its push address inside the channel (`notify`), never to the API; the notification it gets says only
///   "Your Mac needs you". At every session the phone tells the Mac its address as it is now, or none, so a Mac that
///   missed a change, or a browser that renewed its subscription, catches up. Turned off, or Forget this Mac, ends the
///   subscription. In the iPhone app (item 241) the same switch registers with APNs instead (`NativePush`), and the
///   phone sends the Mac its device token and environment (`notify` with `apns`), offered while the relay pushes to the
///   app (the health answer's `apns`).
import { MachineTerminal, terminalBytes } from "./terminal";
import { MachinePreview, PREVIEW_ID } from "./preview";
import { SIM_ACTIONS, SIM_ID, SIM_LIST_MS, SIM_POWER_MS, readSimListing, type SimAction, type SimListing } from "./simulators";
import { answerOption, apnsTargetOf, apnsTargetOk, decisionChallenge, fromBase64Url, pushAddressOk, mayGive, isGrant, DEVICE_ID, type ApnsTarget, type Grant, type Preference, type RemoteEditorId } from "@manut/remote-channel";
import { type SignedDecision, allowDecision, answerDecision, proofOf } from "./decision";
import { ROLE_PROJECTS_MAX, mayRequest, readMachine, readProjects, startPayload, type MachineInfo, type MachineProject, type MachineRoleStatus, type WorkStart } from "./work";
import { MOVE_REQUESTS, MOVE_SLOW_MS } from "./move";
import { FILES_MS, readFileList, readFileView, readSaved, saveFits, textHash, type RemoteFile, type RemoteFiles } from "./files";
import type { NativePush, PhonePush } from "./notify";
import type { PairFailure, PairResult, PairStep } from "./pair";
import { PasskeyCancelled, type PasskeyGet, type PasskeyRole, type Passkeys } from "./passkeys";
import type { Timers } from "./relay";
import { SEARCH_MS, readFound, readLimit, readQuery, readScope, type MacSearchScope, type SearchFound } from "./search";
import { REQUEST_MS } from "./session";
import { readSentFile, type SentFile } from "./sendFile";
import type { MacLink, Message, SessionEnd } from "./session";
import type { PairedMac, PhoneVault, Road } from "./vault";
import {
  type AskView,
  type ChatRow,
  type ChatView,
  type Cursor,
  applyChanges,
  applyEvent,
  askBinding,
  readChanges,
  readCursor,
  readEvent,
  readRow,
  readView,
} from "./wire";

/// How long a view the Mac no longer confirms stays on the phone, greyed.
export const CLEAR_MS = 15 * 60_000;
/// How many chats of one machine are kept for going back to (docs/multi-machine.md, part 13). It is the machine's own bound on
/// what one device watches or holds (`DEVICE_CHATS` in serve.ts), so what is kept here is never more than the machine can bring up
/// to date by a replay.
export const KEPT_CHATS = 8;
/// How long the machine may take to answer for the chat on screen before the screen adds "Still loading" (docs/multi-machine.md,
/// part 13). Nothing else changes at that point: the session waits for as long as the machine's frames keep coming
/// (`REQUEST_MS` and `REQUEST_MAX_MS` in session.ts), so this is only the person being told, and not a lost link.
export const SLOW_MS = 3_000;
/// How often the list is read again while it is shown and the Mac is connected: the Mac sends events only for a chat
/// the phone has open.
export const LIST_MS = 5_000;
/// The highest count a Live Activity shows, as the relay's (item 242).
const MAX_ACTIVITY_COUNT = 999;
/// The wait before dialling again after a drop, doubling from the first to the last.
export const RETRY_FIRST_MS = 1_000;
export const RETRY_MAX_MS = 60_000;

/// What the tab needs from where it runs: the relay's switch, the vault, the passkey, pairing and sessions. The real
/// ones are the relay on this page's origin (setup.ts); practice mode has a pretend Mac (practice.ts).
export interface MacBackend {
  relay(): Promise<"on" | "off" | "unknown">;
  readonly vault: PhoneVault;
  readonly passkeys: Passkeys;
  pair(text: string, onStep: (step: PairStep) => void): Promise<PairResult>;
  hasLocalRoad?(hostId: string): boolean;
  connect(mac: PairedMac): Promise<{ ok: true; link: MacLink } | { ok: false; end: SessionEnd }>;
  now(): number;
  readonly timers: Timers;
  /// The push key the API offers and the browser's notifications (item 78d); absent where there are none.
  pushKey?(): Promise<string | null>;
  readonly push?: PhonePush;
  /// Whether the relay pushes to the iPhone app, and the app's own notifications (item 241); absent outside the app.
  apns?(): Promise<boolean>;
  readonly nativePush?: NativePush;
  readonly preferences?: { read(id: string): Preference; write(id: string, value: Preference): void };
}

/// Where this phone is woken: the browser's push address (item 78d), or the iPhone app's APNs token (item 241).
type PushTarget = string | ApnsTarget;

/// One way this phone is woken, as the switch drives it: the browser's Web Push with the API's key, or the iPhone app's
/// APNs. `start` asks permission and subscribes or registers, called before anything awaits, as Safari needs; `takes`
/// says whether the relay would take a target, and anything else is ended at once; `syncs` whether the Mac is told the
/// target at each session.
type Waker = {
  readonly offered: NotifyView["offered"];
  readonly syncs: boolean;
  current(): Promise<PushTarget | null>;
  start(): Promise<{ readonly ok: true; readonly target: PushTarget } | { readonly ok: false; readonly why: "denied" | "failed" }>;
  stop(): Promise<void>;
  takes(target: PushTarget): boolean;
};

/// Why "Tell me when my Mac needs me" did not go as asked, or that the Mac hears it at the next session.
export type NotifyNote = "denied" | "failed" | "refused" | "mac" | "later";

/// The switch for "Tell me when my Mac needs me".
export interface NotifyView {
  /// `yes`: the switch is shown. `install`: the API offers a push key, but this browser cannot subscribe (Safari's own
  /// tab on an iPhone, where only the app on the Home Screen can). `no`: nothing is shown (no push key, or no push here).
  readonly offered: "yes" | "install" | "no";
  readonly on: boolean;
  readonly busy: boolean;
  readonly note: NotifyNote | null;
}

/// What became of the person's answer to one ask, or why it waits on them. The tab says each in words.
export type AskNote =
  | "allowed"
  | "declined"
  | "answered"
  | "stopped"
  /// The passkey prompt was closed, or did not open: the person presses Confirm.
  | "confirm"
  | "passkey_failed"
  | "changed"
  | "closed"
  | "gone"
  | "not_offered"
  | "needs_update"
  | "busy"
  | "late"
  | "not_taken"
  | "no_turn"
  | "passkey_refused"
  | "forgotten"
  /// The Mac does not let this phone do this (item 108b: a phone set to Watch is refused Allow once and answers).
  | "level"
  | "no_answer"
  /// Typing reached a phone simulator and did not finish, so some of it may have arrived (item 110): look before sending
  /// it again.
  | "uncertain"
  /// A view or a phone simulator is in use on the machine now (item 110a): another phone has control of it, or it is busy
  /// with another press or a Start or Shut down. Try again in a moment.
  | "in_use"
  /// The machine has that screen open for this connection already, or is still opening it (item 110a). While it is shown
  /// here it stays open, since each picture read renews it, so the person closes it first; one this connection no longer
  /// shows, the machine closes once nobody has looked at it for 15 seconds (its `VIEW_LEASE_MS`), so the person tries again
  /// in a few seconds (item 110b; CodeRabbit on #183).
  | "already_open"
  /// The machine shows one preview at a time, whatever its port and whoever opened it, and one is open now (item 110b).
  | "one_preview"
  /// The text has more `%s` than one typing into a phone simulator takes (item 110a): send it in shorter parts.
  | "too_long"
  /// The chat is not one of the machine's lanes now (item 278h): its lane ended, or it never had a folder of its own.
  | "no_lane"
  /// The machine does not show that file from afar: its lane does not list it now, or it is git's own or ignored (item 278h).
  | "path_refused"
  /// The machine could not read the lane's files or that file, or sent something this client cannot show (item 278h).
  | "unread"
  /// The machine does not have that editor now (item 278k): it was removed there since its status was read.
  | "no_editor"
  /// The project is not on the machine's list now (item 278k), as a terminal's opening says of one it does not know.
  | "no_project"
  /// The machine is kept for other projects than the one a start named, and refused it (part 14, item 278f): its role changed after the pick was shown.
  | "role"
  /// The machine would show that file masked, cut or as not text, so it is not saved from afar (item 278i).
  | "not_editable"
  /// The text is over the 256 KiB a save carries (item 278i).
  | "too_large"
  /// The machine could not write the file; nothing was written (item 278i).
  | "unwritten"
  /// The save may have landed, and a newer local edit was kept in a temporary entry beside the file (item 278m).
  | "displaced_kept"
  /// The machine would not take the file sent with a message (item 343b): too long, or not a text file it can keep.
  | "bad_file";

export interface AskState {
  readonly busy: "allow" | "no" | "answer" | null;
  readonly note: AskNote | null;
  /// Set while a challenge waits for the person's Face ID: calls the passkey prompt at once, so it must be called
  /// straight from a tap.
  readonly confirm: (() => void) | null;
}

export type LinkState = "connecting" | "live" | "down";

/// Why the Mac is not connected now.
export type DownWhy = SessionEnd["why"] | "offline";

export interface Operation { readonly busy: boolean; readonly note: AskNote | "done" | null; readonly confirm: (() => void) | null }

export interface OpenChat {
  readonly view: ChatView;
  readonly asks: ReadonlyMap<string, AskState>;
  readonly stopping: boolean;
  readonly stopNote: AskNote | null;
  /// The machine has sent this chat. False for one nothing of is held yet: `view` is then only its row's title and state,
  /// with no messages and no asks, and the screen says "Loading" while the link is up and that the chat is not loaded while it
  /// is down, never an empty chat (docs/multi-machine.md, part 13).
  readonly loaded: boolean;
  /// The machine has answered for this chat on the link that is up now. False for a kept chat shown at once on going back, and
  /// for every chat while the link is down: its asks show their words without their buttons, since one may have been settled at
  /// the machine meanwhile. `allowOnce`, `no` and `answer` send nothing until it is true.
  readonly current: boolean;
  /// When the machine last answered for this chat, in the backend's clock; null before it has. The screen says "As of" it.
  readonly asOf: number | null;
  /// The machine has not answered for this chat in `SLOW_MS`, and the screen says "Still loading" until it does or the link
  /// goes (part 13). Never true for a chat the machine answered in time.
  readonly slow: boolean;
  /// The lane's files (item 278h, files.ts), once the person asked for them: in memory only, and gone with the chat. They are
  /// not part of a kept chat: going to another chat takes them, and so does opening the same chat again.
  readonly files?: FilesView;
}

/// A remote lane's files as the open chat shows them, read only.
export interface FilesView {
  /// The lane's paths as the machine last listed them; null before a list came.
  readonly list: RemoteFiles | null;
  /// A list on its way.
  readonly listing: boolean;
  /// The file shown, and the path on its way.
  readonly file: RemoteFile | null;
  readonly reading: string | null;
  /// Why the last list came to nothing, or a read the machine answered with no file this client can show. A read's refusal
  /// and its passkey are the operation's (`Operation`), as for every request a passkey answers.
  readonly note: AskNote | null;
}

const NO_FILES: FilesView = { list: null, listing: false, file: null, reading: null, note: null };

/// The person's unsaved edits of one file on the machine (item 278i; docs/multi-machine.md, part 15, "What is kept where"). They
/// are the person's own typing, so they are kept apart from what was read: the greyed view's clear, Back, another chat and a
/// lower level leave them, and only Save, Discard, Forget, Revoke and the window closing take them. In memory only.
export interface RemoteDraft {
  readonly chat: string;
  readonly path: string;
  /// The edited text, whole.
  readonly text: string;
  /// The hash of the bytes the edits are made against: the hash the file was opened with, or the one Overwrite or Look again
  /// moved it to. A save names it, and the machine writes only while the file's bytes still have it.
  readonly base: string;
  /// `saving`: a save on its way. `unknown`: the link dropped while a save was on its way, so whether it landed is not known
  /// and it is never sent again by itself. `looking`: Look again reading the file. `conflict`: the file changed on the
  /// machine since it was opened (item 165's banner).
  readonly state: "editing" | "saving" | "unknown" | "looking" | "conflict";
  /// In a conflict, the hash the file's bytes have now, which only the person's Overwrite saves against; null when the file
  /// can no longer be saved from afar (it now reads masked or cut).
  readonly theirs: string | null;
  /// What Look again found the file holds, never what became of the save: the edits, the text as opened, or something else.
  readonly found: "edits" | "opened" | "changed" | null;
  /// The lane is no longer on the machine: the edits stay for the person to copy.
  readonly gone: boolean;
}

export type MacView =
  | { readonly phase: "checking" }
  /// The relay is switched off, or this page cannot reach one.
  | { readonly phase: "unavailable" }
  | { readonly phase: "unpaired"; readonly failed: PairFailure | null }
  | { readonly phase: "pairing"; readonly step: PairStep }
  | {
      readonly phase: "paired";
      readonly link: LinkState;
      readonly down: DownWhy | null;
      /// When the Mac last confirmed what is shown, in ms; null before anything arrived.
      readonly road?: "relay" | "tailnet" | "local" | null;
      readonly confirmedAt: number | null;
      /// The view was cleared after 15 minutes without the Mac.
      readonly cleared: boolean;
      /// The Mac unpaired this phone.
      readonly forgotten: boolean;
      readonly chats: readonly ChatRow[] | null;
      /// The Mac has answered `list` on the link that is up, with the app in view (item 330). `chats` is no proof of it: a drop
      /// keeps the list for the greyed view, and time out of view leaves it unrefreshed, so a list can be on the page that the Mac
      /// has not confirmed since. False from the moment a link opens or the app leaves view until the next answer, and while no
      /// link is up; an answer to a request sent before the app left view or came back does not count, and is dropped. A page
      /// that says nothing needs the person must go by this, not by `chats`.
      readonly listed: boolean;
      /// The Mac's newest list holds only some of its chats (item 222b): it answered from its core while its window was closed or
      /// reloading, and the chats the core does not record (a kept lane, another agent) come back with the window. A page must
      /// then say so, and never that nothing needs the person, since one of those may. Absent or false: the list is whole.
      readonly partial?: boolean;
      readonly open: OpenChat | null;
      /// The chat on screen is no longer on the machine (`no_chat`): its kept copy was dropped and the person is back at the
      /// list, which says so until the next chat is opened.
      readonly chatGone: boolean;
      readonly forgetting: boolean;
      readonly notify: NotifyView;
      readonly machine: MachineInfo | null;
      readonly projects: readonly MachineProject[];
      readonly operation: Operation;
      /// The person's unsaved edits of files on the machine (item 278i), which outlive the greyed view's clear.
      readonly drafts?: readonly RemoteDraft[];
    };

type Paired = Extract<MacView, { phase: "paired" }>;

const IDLE: AskState = { busy: null, note: null, confirm: null };

/// One chat kept for going back to (docs/multi-machine.md, part 13): what the machine last sent of it and where in its journal
/// that was. The view and the cursor change together or not at all, so a cursor is never ahead of the chat it belongs to.
interface Kept {
  /// The chat as the machine last sent it; null for a chat asked about that has not been answered yet.
  view: ChatView | null;
  /// Where `view` stands in the chat's journal; null exactly when `view` is.
  cursor: Cursor | null;
  /// When the machine last answered for this chat, in the backend's clock; null before it has.
  answeredAt: number | null;
  /// The chat is on screen and the machine has answered for it on the link that is up now.
  current: boolean;
  /// Counts the times chats were on screen, so the chat longest unseen is the one a ninth pushes out.
  seen: number;
}

/// Whether an answer's cursor stands before the one a kept chat holds, in the same journal. A cursor of another journal is
/// not before or after: the machine started that chat's journal again, and the answer says where it stands now.
const behind = (held: Cursor | null, answer: Cursor): boolean => held !== null && held.journal === answer.journal && answer.seq < held.seq;

/// The requests whose `busy` is a view or a simulator in use (item 110a), where an opening's is a view this connection has
/// already (item 110b) and any other request's is too many answers waiting for a passkey.
const IN_USE: ReadonlySet<string> = new Set(["view_input", "sim_power"]);

/// The Mac's refusal reasons (serve.ts, and every `DecisionChallenges.verify` refusal), as what the phone says. `request` is
/// the name of the request refused, when the caller knows it.
export function noteFor(reason: unknown, request?: string): AskNote {
  switch (reason) {
    case "changed":
      return "changed";
    case "ask_closed":
      return "closed";
    case "no_ask":
    case "no_chat":
      return "gone";
    case "not_offered":
    case "stays_on_mac":
    case "unknown_request":
      return "not_offered";
    case "needs_update":
      return "needs_update";
    case "busy":
      // An opening the machine calls busy is of a view this connection has open or opening already (item 110a): said so
      // (item 110b), not as one in use, whose words are for another phone's control. A machine built before item 110b says
      // the same of this alone, since it answered its one preview window as `not_taken`.
      if (request === "view_open") return "already_open";
      // A view or a simulator the machine says is busy: another phone holds its control, or it is doing another press or
      // act (item 110a). Said as such, never as answers waiting, which it is not.
      return request !== undefined && IN_USE.has(request) ? "in_use" : "busy";
    case "one_preview":
      return "one_preview";
    case "too_long":
      return "too_long";
    case "expired":
    case "unknown":
      return "late";
    case "not_taken":
    // A preview's page that could not take a click or typing yet (item 108l): the words this case always had, and never the
    // default's, which are a passkey's.
    case "loading":
      return "not_taken";
    case "no_turn":
      return "no_turn";
    case "unknown_device":
      return "forgotten";
    case "level":
      return "level";
    case "malformed":
      return "no_answer";
    case "uncertain":
      return "uncertain";
    // A remote lane's files (item 278h): the machine's own fixed words.
    case "no_lane":
      return "no_lane";
    case "path_refused":
      return "path_refused";
    case "unread":
      return "unread";
    // Opening in an editor on the machine (item 278k).
    case "no_editor":
      return "no_editor";
    case "no_project":
      return "no_project";
    // A start outside what the machine is kept for (part 14, item 278f): said in its own words, never as a passkey's.
    case "role":
      return "role";
    // A save's refusals (item 278i): each wrote nothing.
    case "not_editable":
      return "not_editable";
    case "too_large":
      return "too_large";
    case "unwritten":
      return "unwritten";
    case "displaced_kept":
      return "displaced_kept";
    // A file sent with a message (item 343b): sending the same file again cannot change either.
    case "bad_file":
    case "file_too_long":
      return "bad_file";
    default:
      // Every passkey refusal (wrong_credential, no_verification, counter, bad_signature, ...).
      return "passkey_refused";
  }
}

/// A terminal's name is the UUID the machine made for it, never a number the shell uses.
const TERMINAL_ID = /^[a-f0-9-]{36}$/i;

export class MacRemote {
  readonly #previews = new Map<string, MachinePreview>();
  #openingPreview = false;
  #previewGeneration = 0;
  /** The simulators' listing on its way, which whatever asks for one meanwhile shares (item 110a's review). The card reads
   *  one every five seconds, again each time it is opened, and after each Start or Shut down, and one takes tens of seconds
   *  when Android consoles are slow: each would otherwise take one more of the four places a session has beside the
   *  machine's line (desktop host.ts `BESIDE_AT_ONCE`), though the machine runs one listing at a time for a session (desktop
   *  serve.ts `#simList`, item 110b). It is kept with the link it went on, and with how many of this phone's Starts and Shut
   *  downs had been answered when it was asked (`#simActs`): one asked after a newer act is asked again, so a read after the
   *  act is never given a listing that may have looked before it. The machine may answer that one from its own listing on
   *  its way, with each device an act of this connection ended on while it looked said busy. A listing asked before the act
   *  can still be answered after the act's answer; the web card, which numbers its listings and its acts' answers, never
   *  shows such a one (web `Simulators.tsx`). */
  #listing: { link: MacLink; acts: number; answer: Promise<SimListing | null> } | null = null;
  /// The chat whose `open` or `catchup` has been waiting `SLOW_MS` with no answer, and the turn of that wait, so a timer or an answer
  /// of an earlier wait cannot mark or clear a later one.
  #slow: { readonly chat: string; readonly turn: number } | null = null;
  #fetchTurn = 0;
  #simActs = 0;
  readonly #terminals = new Map<string, MachineTerminal>();
  #openingTerminal = false;
  readonly #earlyTerminals = new Map<string, MachineTerminal>();
  readonly #backend: MacBackend;
  readonly #listeners = new Set<(view: MacView) => void>();
  #view: MacView = { phase: "checking" };
  #mac: PairedMac | null = null;
  #link: MacLink | null = null;
  /// The chats kept for going back to, by chat id: at most `KEPT_CHATS`, the chat on screen among them.
  readonly #kept = new Map<string, Kept>();
  /// The chat on screen, which is the one the next `catchup` after a drop is for; null at the list.
  #front: string | null = null;
  #seenCount = 0;
  #retry: unknown = null;
  #retryMs = RETRY_FIRST_MS;
  #clearTimer: unknown = null;
  #listTimer: unknown = null;
  #handshakeRefusals = 0;
  #projectsRead = false;
  #operationGeneration = 0;
  #operationRead: number | null = null;
  #pendingOperation: (() => void) | null = null;
  /// Moved on whenever the open chat's files go while that chat can still be on screen (it was opened again, or the level fell
  /// below Work), so a list or a read on its way lands in none; `#readTurn` when the person leaves one file. Back to the list,
  /// the greyed view cleared and Forget need neither: with no chat open, `#setFiles` finds none to change.
  #filesTurn = 0;
  #readTurn = 0;
  /// The save or Look again on its way (item 278i), with whether the request that writes may have gone (`#operate`'s `sent`),
  /// and a turn moved on whenever its answer must land nowhere: the link dropped (the edits then say not known), or Forget.
  #saving: { chat: string; path: string; sent: { maybe: boolean } } | null = null;
  #saveTurn = 0;
  #visible = true;
  /// Counts the app's going out of view and coming back, so a list read that began before either is told from one that began
  /// after: what it answers is the Mac's word from before the change, and says nothing of now.
  #views = 0;
  #online = true;
  #disposed = false;
  #generation = 0;
  /// The API's push key, read when the tab opens; null while the relay or its push key is off.
  #pushKey: string | null = null;
  /// Whether the relay pushes to the iPhone app (item 241), read when the tab opens in the app.
  #apnsOn = false;
  #notify: NotifyView = { offered: "no", on: false, busy: false, note: null };
  /// Counts the person's turns of the switch, so the session's catch-up never sends an address read before one.
  #notifyTurns = 0;
  /// Whether a sync runs now, and whether another was asked for meanwhile, or while the switch turned (item 242: a Live
  /// Activity token that came then), which runs once that ends, reading the target then.
  #syncing = false;
  #syncAgain = false;
  /// Stops listening to the app's Live Activity tokens (item 242).
  readonly #unwatchLive: (() => void) | null;

  constructor(backend: MacBackend) {
    this.#backend = backend;
    // Item 242: a Live Activity token that changes while a session is open (an activity started by push gave its token,
    // say) reaches the Mac now, in the same `notify` as the device token, not at the next session.
    this.#unwatchLive = backend.nativePush?.activity?.watch(() => {
      if (!this.#disposed) void this.#syncNotify();
    }) ?? null;
  }

  get deviceId(): string | null { return this.#mac?.deviceId ?? null; }

  get hostId(): string | null { return this.#mac?.hostId ?? null; }

  /// The passkey's credential id for this machine, which a client that shows its own sheet names the machine by.
  get credentialId(): Uint8Array | null { return this.#mac?.credentialId ?? null; }

  may(name: string, request: Message = {}, own = false): boolean {
    return this.#view.phase === "paired" && this.#view.link === "live" && mayRequest(this.#view.machine, name, request, own);
  }

  get view(): MacView {
    return this.#view;
  }

  subscribe(listener: (view: MacView) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #show(view: MacView): void {
    this.#view = view;
    for (const listener of this.#listeners) listener(view);
  }

  #paired(change: (view: Paired) => Paired): void {
    if (this.#view.phase === "paired") this.#show(change(this.#view));
  }

  /// Opens the tab: whether the relay is on, and whether this phone has paired. With the relay off, a phone that knows its
  /// Mac's tailnet door still connects, and a phone not yet paired is still offered the code, since a code that names the
  /// Mac's tailnet pairs over it (item 78f-2d); only a paired phone with no tailnet door has no way to its Mac.
  async start(): Promise<void> {
    const generation = this.#generation;
    const relay = await this.#backend.relay().catch(() => "unknown" as const);
    if (generation !== this.#generation || this.#disposed) return;
    this.#pushKey = relay === "on" ? ((await this.#backend.pushKey?.().catch(() => null)) ?? null) : null;
    if (generation !== this.#generation || this.#disposed) return;
    this.#apnsOn = relay === "on" && this.#backend.nativePush ? ((await this.#backend.apns?.().catch(() => false)) ?? false) : false;
    if (generation !== this.#generation || this.#disposed) return;
    let mac: PairedMac | null = null;
    try {
      mac = await this.#backend.vault.load();
    } catch {
      mac = null;
    }
    if (generation !== this.#generation || this.#disposed) return;
    this.#mac = mac;
    if (relay !== "on" && mac && !mac.tailnet && !this.#backend.hasLocalRoad?.(mac.hostId)) return this.#show({ phase: "unavailable" });
    if (!mac) return this.#show({ phase: "unpaired", failed: null });
    this.#mac = mac;
    await this.#readNotify();
    if (generation !== this.#generation || this.#disposed) return;
    this.#show(this.#fresh());
    void this.#connect();
  }

  #fresh(): Paired {
    return { phase: "paired", link: "connecting", down: null, confirmedAt: null, cleared: false, forgotten: false, chats: null, listed: false, open: null, chatGone: false, forgetting: false, notify: this.#notify, machine: null, projects: [], operation: { busy: false, note: null, confirm: null } };
  }

  /// How this phone is woken: the iPhone app's APNs where the app gives it (item 241), otherwise the browser's Web Push;
  /// null where there is neither.
  #waker(): Waker | null {
    const native = this.#backend.nativePush;
    if (native) {
      return {
        offered: this.#apnsOn ? "yes" : "no",
        syncs: true,
        current: () => native.current(),
        start: () => native.register(),
        stop: () => native.unregister(),
        takes: (target) => typeof target !== "string" && apnsTargetOk(target),
      };
    }
    const push = this.#backend.push;
    if (!push) return null;
    const key = this.#pushKey;
    return {
      offered: key === null ? "no" : push.supported() ? "yes" : "install",
      syncs: push.supported(),
      current: () => push.current(),
      start: () => push.subscribe(key ?? "").then((result) => (result.ok ? { ok: true, target: result.endpoint } : result)),
      stop: () => push.unsubscribe(),
      takes: (target) => typeof target === "string" && pushAddressOk(target),
    };
  }

  /// Whether the switch is offered here, and whether this app holds a subscription now.
  async #readNotify(): Promise<void> {
    const waker = this.#waker();
    const offered = waker?.offered ?? "no";
    const on = offered === "yes" && waker ? (await waker.current().catch(() => null)) !== null : false;
    this.#notify = { offered, on, busy: false, note: null };
  }

  async refreshNotify(): Promise<void> {
    await this.#readNotify();
    if (this.#disposed) return;
    this.#paired((v) => ({ ...v, notify: this.#notify }));
    await this.#syncNotify();
  }

  #setNotify(change: Partial<NotifyView>): void {
    const wasBusy = this.#notify.busy;
    this.#notify = { ...this.#notify, ...change };
    this.#paired((v) => ({ ...v, notify: this.#notify }));
    // The switch has turned, by whichever way the turn ended: a sync asked for meanwhile runs now.
    if (wasBusy && !this.#notify.busy && this.#syncAgain && !this.#disposed) void this.#syncNotify();
  }

  /// Tells the Mac this phone's push address or APNs token, or none: "done", "refused" with one the Mac will not take,
  /// "mac" for a Mac that keeps none (one not yet updated, which answers a token `malformed`), or "later" while no
  /// session is open. None goes as `endpoint: null`, which every Mac reads, and takes either kind away.
  async #tellMac(target: PushTarget | null): Promise<"done" | "refused" | "mac" | "later"> {
    if (!this.#link) return "later";
    // An APNs target goes with its Live Activity tokens (item 242), which a Mac from before ignores.
    const request = target === null || typeof target === "string" ? { t: "notify", endpoint: target } : { t: "notify", apns: apnsTargetOf(target) };
    const answer = await this.#ask(request);
    if (!answer) return "later";
    if (answer.t === "done") return "done";
    return answer.reason === "push_address" || answer.reason === "push_token" ? "refused" : "mac";
  }

  /// "Tell me when my Mac needs me" turned on. Called straight from the person's tap: the permission prompt opens
  /// before anything awaits. The address goes to the Mac now, or at the next session.
  async notifyOn(): Promise<void> {
    const waker = this.#waker();
    if (this.#view.phase !== "paired" || !waker || waker.offered !== "yes" || this.#notify.offered !== "yes" || this.#notify.busy) return;
    const asked = waker.start();
    this.#notifyTurns += 1;
    this.#setNotify({ busy: true, note: null });
    const result = await asked;
    if (!result.ok) return this.#setNotify({ busy: false, on: false, note: result.why });
    // Only what the relay sends to (Edge's push service, for one, is not among them): anything else is ended here.
    const told = waker.takes(result.target) ? await this.#tellMac(result.target) : "refused";
    if (told === "refused" || told === "mac") {
      await waker.stop().catch(() => undefined);
      return this.#setNotify({ busy: false, on: false, note: told });
    }
    this.#setNotify({ busy: false, on: true, note: told === "later" ? "later" : null });
  }

  /// Turned off: the subscription ends, so its address reaches this phone no more, and the Mac forgets it now or at the
  /// next session.
  async notifyOff(): Promise<void> {
    const waker = this.#waker();
    if (this.#view.phase !== "paired" || !waker || this.#notify.busy) return;
    this.#notifyTurns += 1;
    this.#setNotify({ busy: true, note: null });
    await waker.stop().catch(() => undefined);
    const told = await this.#tellMac(null);
    this.#setNotify({ busy: false, on: false, note: told === "later" ? "later" : null });
  }

  /// At each session, and whenever the app's Live Activity tokens change (item 242): the Mac hears this phone's push
  /// address or token as it is now, or none. One it refuses is ended. One at a time, and one asked for while another runs
  /// or the switch turns runs once that ends, so a token that changed meanwhile is not lost and an older read never
  /// follows a newer one.
  async #syncNotify(): Promise<void> {
    if (this.#syncing || this.#notify.busy) {
      this.#syncAgain = true;
      return;
    }
    this.#syncing = true;
    try {
      do {
        this.#syncAgain = false;
        await this.#syncOnce();
      } while (this.#syncAgain && !this.#notify.busy && !this.#disposed);
    } finally {
      this.#syncing = false;
    }
  }

  async #syncOnce(): Promise<void> {
    const waker = this.#waker();
    if (!waker || !waker.syncs) return;
    const turned = this.#notifyTurns;
    const target = await waker.current().catch(() => null);
    // The person turned it on or off meanwhile: that told the Mac, and what was read here is old.
    if (turned !== this.#notifyTurns || this.#notify.busy) return;
    const told = await this.#tellMac(target);
    if (told === "refused" && target !== null) {
      await waker.stop().catch(() => undefined);
      return this.#setNotify({ on: false, note: "refused" });
    }
    if (told === "done") this.#setNotify({ on: target !== null, note: this.#notify.note === "later" ? null : this.#notify.note });
  }

  /// Pairs with the code the person scanned or pasted. One try: whatever happens, this code is not used again.
  async pair(text: string): Promise<void> {
    if (this.#view.phase !== "unpaired") return;
    this.#show({ phase: "pairing", step: { step: "connecting" } });
    const result = await this.#backend.pair(text, (step) => {
      if (this.#view.phase === "pairing") this.#show({ phase: "pairing", step });
    });
    if (this.#disposed) return;
    if (!result.ok) return this.#show({ phase: "unpaired", failed: result.why });
    this.#mac = result.mac;
    await this.#readNotify();
    if (this.#disposed) return;
    this.#show(this.#fresh());
    void this.#connect();
  }

  /// Back to the code form after a failed pairing.
  again(): void {
    if (this.#view.phase === "unpaired" && this.#view.failed !== null) this.#show({ phase: "unpaired", failed: null });
  }

  async #connect(): Promise<void> {
    const mac = this.#mac;
    if (!mac || this.#link || this.#disposed || this.#view.phase !== "paired") return;
    if (this.#retry !== null) {
      this.#backend.timers.clear(this.#retry);
      this.#retry = null;
    }
    if (!this.#online) return this.#paired((v) => ({ ...v, link: "down", down: "offline" }));
    const generation = ++this.#generation;
    this.#paired((v) => ({ ...v, link: "connecting" }));
    const opened = await this.#backend.connect(mac);
    if (generation !== this.#generation || this.#disposed || this.#mac !== mac) {
      if (opened.ok) opened.link.close();
      return;
    }
    if (!opened.ok) {
      if (opened.end.why === "refused") this.#handshakeRefusals += 1;
      return this.#down(opened.end.why === "refused" && this.#handshakeRefusals < 2 ? "lost" : opened.end.why);
    }
    this.#handshakeRefusals = 0;
    this.#projectsRead = false;
    this.#retryMs = RETRY_FIRST_MS;
    const link = opened.link;
    this.#link = link;
    link.onEvent = (message) => this.#onEvent(message);
    this.#paired((v) => ({ ...v, road: link.road ?? null }));
    link.onRoad = (road) => this.#onRoad(road);
    link.onEnd = (end) => {
      if (this.#link !== link) return;
      this.#link = null;
      this.#down(end.why);
    };
    // Live, with whatever list the greyed view held until the Mac answers this link's `list`: `listed` says which it is.
    this.#paired((v) => ({ ...v, link: "live", down: null, cleared: false, forgotten: false, listed: false, machine: null, projects: [], operation: { busy: false, note: null, confirm: null } }));
    this.#confirmed();
    await this.#refresh();
    if (this.#link === link) await this.#syncNotify();
  }

  /// The Mac said where its door over the person's tailnet is, or that it has none (item 78f-2c): kept with the paired
  /// Mac, so the next session tries that road first. Saved only when it changed.
  #onRoad(road: Road | null): void {
    const mac = this.#mac;
    if (!mac) return;
    const had = mac.tailnet ?? null;
    if (had?.name === road?.name && had?.port === road?.port) return;
    const { tailnet: _old, ...rest } = mac;
    const next: PairedMac = road ? { ...rest, tailnet: road } : rest;
    this.#mac = next;
    void this.#backend.vault.road(next.hostId, road).catch(() => undefined);
  }

  /// The Mac answered: what is shown is current now.
  #confirmed(): void {
    if (this.#clearTimer !== null) {
      this.#backend.timers.clear(this.#clearTimer);
      this.#clearTimer = null;
    }
    this.#paired((v) => ({ ...v, confirmedAt: this.#backend.now() }));
  }

  /// The session ended: the view greys, is cleared 15 minutes after the Mac last confirmed it, and the phone dials
  /// again after a wait. A phone the relay or the Mac no longer knows (Unpair on the Mac revokes its door, and the
  /// relay refuses it from then on) says so, and dials only once a minute: the relay also forgets a Mac it has not seen
  /// for 30 days, and that Mac registers its phones again when it comes back.
  #down(why: DownWhy): void {
    this.#clearPreviews();
    this.#clearTerminals();
    if (this.#view.phase !== "paired") return;
    this.#operationGeneration += 1;
    this.#pendingOperation?.(); this.#pendingOperation = null;
    const forgotten = why === "revoked" || why === "unknown_door" || (why === "refused" && this.#handshakeRefusals >= 2);
    // A save on its way when the link dropped: if the request that writes may have gone, whether it landed is not known, and
    // it is never sent again by itself; if it was still waiting for the passkey, nothing went and the edits are as they were.
    // The save's own answer, which can come no more, is dropped (`#saveTurn`). Revoked by the machine, the edits go, as
    // part 15 says of Revoke.
    const saving = this.#saving;
    this.#saving = null;
    this.#saveTurn += 1;
    if (why === "revoked") this.#paired((v) => ({ ...v, drafts: [] }));
    // Look again, cut by the drop, leaves the save as not known, as it was before the look.
    else if (saving) this.#setDraft(saving.chat, saving.path, (d) => (d.state === "looking" || d.state === "saving" && saving.sent.maybe ? { ...d, state: "unknown" } : d.state === "saving" ? { ...d, state: "editing" } : d));
    // No chat is current once the link is gone: the one on screen is kept as of the last word the machine said on it. A machine
    // that no longer knows this phone lets go of every kept chat at once, as Forget does (part 13: "on Forget and Revoke").
    // A greyed chat is told by its own words, so a wait that went with the link no longer says it is still loading.
    this.#slow = null;
    this.#freeze();
    if (forgotten) {
      this.#kept.clear();
      this.#front = null;
    }
    this.#paired((v) => {
      const open = this.#frontOf(v);
      return {
        ...v,
        link: "down",
        down: why,
        forgotten,
        listed: false,
        operation: { busy: false, note: null, confirm: null },
        open: open ? { ...open, asks: new Map([...open.asks].map(([id, a]) => [id, { ...a, busy: null, confirm: null }])), stopping: false } : null,
      };
    });
    this.#armClear();
    if (this.#listTimer !== null) {
      this.#backend.timers.clear(this.#listTimer);
      this.#listTimer = null;
    }
    if (!this.#visible || !this.#online) return;
    const wait = forgotten || why === "replaced" ? RETRY_MAX_MS : this.#retryMs;
    this.#retryMs = Math.min(RETRY_MAX_MS, this.#retryMs * 2);
    this.#retry = this.#backend.timers.set(() => {
      this.#retry = null;
      void this.#connect();
    }, wait);
  }

  #armClear(): void {
    if (this.#clearTimer !== null || this.#view.phase !== "paired") return;
    const at = this.#view.confirmedAt;
    if (at === null || this.#view.cleared) return;
    this.#clearTimer = this.#backend.timers.set(() => {
      this.#clearTimer = null;
      this.#checkClear();
    }, Math.max(0, at + CLEAR_MS - this.#backend.now()));
  }

  /// Clears what the Mac has not confirmed for 15 minutes. Also run when the app comes back into view, since a phone may
  /// not have run the timer while it slept.
  #checkClear(): void {
    const v = this.#view;
    if (v.phase !== "paired" || v.link === "live" || v.cleared || v.confirmedAt === null) return;
    if (this.#backend.now() - v.confirmedAt < CLEAR_MS) return this.#armClear();
    // The kept chats go with the greyed view: the machine holds a dropped device's chats for the same 15 minutes (`HOLD_MS`).
    this.#kept.clear();
    this.#front = null;
    this.#show({ ...v, cleared: true, chats: null, open: null, chatGone: false, machine: null, projects: [], operation: { busy: false, note: null, confirm: null } });
  }

  /// The app came into view or went out of it. In view, a dropped session is dialled again at once.
  setVisible(visible: boolean): void {
    const wasVisible = this.#visible;
    this.#visible = visible;
    if (visible !== wasVisible) this.#views += 1;
    if (!visible) {
      this.#clearPreviews(true);
      if (this.#listTimer !== null) this.#backend.timers.clear(this.#listTimer);
      this.#listTimer = null;
      this.#paired((v) => ({ ...v, listed: false }));
      return;
    }
    this.#checkClear();
    if (this.#view.phase === "paired" && !this.#link) void this.#connect();
    else if (!wasVisible && this.#link) void this.#refresh();
  }

  /// The phone said it went offline or came back.
  setOnline(online: boolean): void {
    this.#online = online;
    if (!online) {
      const link = this.#link;
      this.#link = null;
      link?.close();
      if (this.#view.phase === "paired") this.#down("offline");
      return;
    }
    if (this.#view.phase === "paired" && !this.#link) void this.#connect();
  }

  async #ask(message: Message, ms?: number): Promise<Message | null> {
    const link = this.#link;
    if (!link) return null;
    const answer = await link.request(message, ms);
    if (this.#link !== link || this.#disposed) return null;
    if (answer) this.#confirmed();
    return answer;
  }

  /// Reads the machine's own words, catches the chat on screen up (just what it missed when the Mac still holds it, the whole
  /// chat again when not), and reads the list. The machine's words come first because they say whether it takes `compact`,
  /// which the catch-up after a redial is the one to use (docs/multi-machine.md, part 13).
  async #refresh(): Promise<void> {
    await this.#readMachine();
    if (this.#front !== null) await this.#fetch(this.#front);
    await this.#readList(false);
  }

  async #readList(machine = true): Promise<void> {
    if (this.#listTimer !== null) {
      this.#backend.timers.clear(this.#listTimer);
      this.#listTimer = null;
    }
    if (machine) await this.#readMachine();
    const views = this.#views;
    const answer = await this.#ask({ t: "list" });
    // A read that crossed the app's leaving view or coming back is over: the read the return starts is the one that counts,
    // and this older answer must neither confirm the list nor land over a newer one (the return re-arms the timer too).
    if (views !== this.#views) return;
    if (answer?.t === "chats" && Array.isArray(answer.chats)) {
      const chats = answer.chats.map(readRow).filter((r): r is ChatRow => r !== null);
      // A chat nothing of is held yet is drawn from its row, so it follows the list. Out of view nothing keeps the list
      // current, so an answer that comes then is the new list but not yet a confirmed one: the read on coming back is.
      const partial = answer.partial === true;
      this.#paired((v) => { const next = { ...v, chats, listed: this.#visible, partial }; return { ...next, open: this.#frontOf(next) }; });
      this.#showActivity(chats);
    }
    if (this.#link && this.#view.phase === "paired" && this.#visible) {
      this.#listTimer = this.#backend.timers.set(() => {
        this.#listTimer = null;
        void this.#readList();
      }, LIST_MS);
    }
  }

  /// Item 242: where iOS cannot let the relay start the Live Activity (17.0 and 17.1), the app keeps its own while it is
  /// open with its switch on, from the list's own states: the counts of chats that need the person and that work. The
  /// relay updates it by push from then on, once the Mac has its token.
  #showActivity(chats: readonly ChatRow[]): void {
    const live = this.#backend.nativePush?.activity;
    if (!live || live.pushToStart || !this.#notify.on) return;
    const count = (state: ChatRow["state"]) => Math.min(chats.filter((c) => c.state === state).length, MAX_ACTIVITY_COUNT);
    void live.show({ needsYou: count("needs_you"), working: count("working") }).catch(() => undefined);
  }

  /// Asks the Mac for the chat on screen: the whole chat when nothing of it is kept, and what it did since the kept cursor
  /// when something is, in the compact form (the chat's changes) when this machine says it knows it. Only ever for the chat
  /// on screen, since the Mac puts in front the chat its newest `open` or `catchup` names: a request for any other chat would
  /// take that place from the one being read, and the Mac would then send only `state` events of it (part 13).
  async #fetch(chat: string, whole = false): Promise<void> {
    const kept = this.#kept.get(chat);
    const compact = this.#view.phase === "paired" && this.#view.machine?.compact === true;
    const message: Message = !whole && kept?.view && kept.cursor ? { t: "catchup", chat, cursor: kept.cursor, ...(compact ? { compact: true } : {}) } : { t: "open", chat };
    // The timer belongs to this ask: it marks the chat slow once SLOW_MS pass with no answer, and the answer, a refusal or the
    // session ending (which gives every waiting request null) takes the mark away again.
    const turn = ++this.#fetchTurn;
    const timer = this.#backend.timers.set(() => this.#setSlow(chat, turn), SLOW_MS);
    let answer: Message | null;
    try {
      answer = await this.#ask(message);
    } finally {
      this.#backend.timers.clear(timer);
      this.#unslow(turn);
    }
    this.#take(chat, answer);
  }

  #setSlow(chat: string, turn: number): void {
    if (this.#front !== chat || turn !== this.#fetchTurn) return;
    this.#slow = { chat, turn };
    this.#showFront();
  }

  #unslow(turn: number): void {
    if (this.#slow?.turn !== turn) return;
    this.#slow = null;
    this.#showFront();
  }

  /// Takes the Mac's answer to `open` or `catchup`, applied to the kept copy of the chat it names wherever the person is by
  /// now (a switch can come between the asking and the answer): a whole view with its cursor, the events since the cursor
  /// held, or the chat's changes since it. A chat on screen is brought up to date and its asks offered again; one that is
  /// not is only updated, for the next time the person goes back to it.
  #take(chat: string, answer: Message | null): void {
    if (this.#view.phase !== "paired") return;
    const kept = this.#kept.get(chat);
    if (!kept || !answer) return;
    if (answer.t === "chat") {
      const view = readView(answer.view);
      const cursor = readCursor(answer.cursor);
      if (view && cursor && view.chat === chat) this.#adopt(chat, kept, view, cursor);
      return;
    }
    if (answer.t === "events" && Array.isArray(answer.events)) {
      // Events are applied to a copy that is there; a copy dropped and made again meanwhile is another asking's.
      if (kept.view === null) return;
      let gap = false;
      for (const item of answer.events) {
        const entry = item as { event?: unknown; cursor?: unknown } | null;
        const event = readEvent(entry?.event);
        const cursor = readCursor(entry?.cursor);
        if (!event || !cursor) continue;
        if (this.#step(kept, event, cursor) === "gap") {
          gap = true;
          break;
        }
      }
      // A chat on screen asks again for what an answer's gap left out; a chat that is not waits for the person to go back,
      // and is not claimed to be as of now.
      if (gap && this.#front === chat) void this.#fetch(chat);
      if (!gap) this.#answered(chat, kept);
      if (kept.view) this.#row(kept.view);
      return;
    }
    if (answer.t === "changes") {
      const changes = readChanges(answer.changes);
      const cursor = readCursor(answer.cursor);
      const built = changes && kept.view ? applyChanges(kept.view, changes) : null;
      if (built && cursor) return this.#adopt(chat, kept, built, cursor);
      // The kept copy was not what its cursor said, or the answer does not read: only the whole chat is sure. The chat on screen
      // asks for it with `open`; any other is let go, and asked for whole when the person goes back to it, since a request for
      // it now would take the place in front from the chat being read.
      if (this.#front === chat) void this.#fetch(chat, true);
      else this.#kept.delete(chat);
      return;
    }
    if (answer.t === "refused" && answer.reason === "no_chat") {
      // The chat is gone at the machine: nothing of it is kept, and the person is back at the list, which says so.
      this.#kept.delete(chat);
      if (this.#front !== chat) return;
      this.#front = null;
      this.#paired((v) => ({ ...v, open: null, chatGone: true }));
      void this.#readList();
    }
  }

  /// The Mac's whole view of a chat and its cursor, taken together or not at all. One that stands behind the cursor kept for
  /// the chat is let go: an answer that crossed a switch, or came late, must never move a chat backwards.
  #adopt(chat: string, kept: Kept, view: ChatView, cursor: Cursor): void {
    if (behind(kept.cursor, cursor)) return;
    kept.view = view;
    kept.cursor = cursor;
    this.#answered(chat, kept);
    this.#row(view);
  }

  /// The Mac has answered for `chat`: when, and, if the chat is on screen, that its asks may be offered again.
  #answered(chat: string, kept: Kept): void {
    kept.answeredAt = this.#backend.now();
    kept.current = this.#front === chat;
  }

  /// One event for a kept chat, in order: applied, with the cursor moved to it; a repeat, which is skipped; or a gap, which is
  /// not applied since the event does not follow the kept cursor. The cursor moves only here and in `#adopt`, so it is never
  /// ahead of the view it belongs to.
  #step(kept: Kept, event: NonNullable<ReturnType<typeof readEvent>>, cursor: Cursor): "applied" | "repeat" | "gap" {
    const held = kept.cursor;
    if (!kept.view || !held) return "gap";
    if (cursor.journal === held.journal && cursor.seq <= held.seq) return "repeat";
    if (cursor.journal !== held.journal || cursor.seq !== held.seq + 1) return "gap";
    kept.cursor = cursor;
    kept.view = applyEvent(kept.view, event);
    return "applied";
  }

  /// A chat's row in the list follows its state: from a view, or from a `state` event of a chat that is not on screen.
  #row(view: Pick<ChatView, "chat" | "title" | "state">): void {
    this.#paired((v) => {
      const next = { ...v, chats: v.chats?.map((r) => (r.chat === view.chat ? { ...r, title: view.title, state: view.state } : r)) ?? null };
      return { ...next, open: this.#frontOf(next) };
    });
  }

  /// One event for the chat on screen, in order: a repeat is skipped, and a gap asks the Mac for what was missed.
  #apply(chat: string, event: ReturnType<typeof readEvent>, cursor: Cursor | null): boolean {
    const kept = this.#kept.get(chat);
    if (!event || !cursor || this.#front !== chat || !kept?.view) return false;
    const step = this.#step(kept, event, cursor);
    if (step === "gap") {
      void this.#fetch(chat);
      return false;
    }
    if (step === "applied") {
      if (event.k === "state") this.#row(kept.view);
      else this.#showFront();
    }
    return true;
  }

  #onEvent(message: Message): void {
    this.#confirmed();
    if (message.t === "term_output" || message.t === "term_closed") {
      const id = message.terminal;
      if (typeof id !== "string" || !TERMINAL_ID.test(id)) return;
      // Output can come before the answer that names the terminal, so up to four unknown ones are held until it does.
      const term = this.#terminals.get(id) ?? (this.#openingTerminal && this.#earlyTerminals.size < 4 ? this.#earlyTerminal(id) : null);
      if (!term) return;
      if (message.t === "term_closed") { term.ended(); this.#terminals.delete(id); return; }
      const bytes = terminalBytes(message.data);
      if (bytes) term.receive(bytes);
      return;
    }
    if (message.t === "status") {
      const machine = readMachine(message);
      if (machine && !mayRequest(machine, "projects")) this.#projectsRead = false;
      if (machine && !mayRequest(machine, "term_input")) this.#clearTerminals();
      if (machine && !mayRequest(machine, "view_input")) this.#clearPreviews();
      if (machine && !mayRequest(machine, "files_list")) this.#clearFiles();
      if (machine) this.#paired((v) => ({ ...v, machine, projects: mayRequest(machine, "projects") ? v.projects : [] }));
      return;
    }
    const chat = typeof message.chat === "string" ? message.chat : null;
    const event = readEvent(message.event);
    if (!chat || !event) return;
    if (this.#front === chat && this.#kept.get(chat)?.view) this.#apply(chat, event, readCursor(message.cursor));
    else if (event.k === "state") {
      // A chat that is not on screen, or one not answered yet, only has its row follow it: never its kept copy, and never its
      // cursor. The Mac holds back every other event of such a chat, so a cursor moved by this one would skip a message held
      // back before it, and the catch-up on going back would never bring it (part 13).
      this.#row({ chat, title: event.title, state: event.state });
    }
  }

  /// What the screen is given of the chat on screen, made from its kept copy, with what the screen alone holds of it (the
  /// state of each ask, a Stop in flight, the lane's files) carried over from `v` while it is the same chat. A chat with
  /// nothing kept yet is its row and no more.
  #frontOf(v: Paired): OpenChat | null {
    const chat = this.#front;
    const kept = chat === null ? undefined : this.#kept.get(chat);
    if (chat === null || !kept) return null;
    const row = v.chats?.find((r) => r.chat === chat);
    const view: ChatView = kept.view ?? { chat, title: row?.title ?? "", state: row?.state ?? "done", step: null, messages: [], asks: [] };
    const same = v.open?.view.chat === chat ? v.open : null;
    return { view, asks: same?.asks ?? new Map(), stopping: same?.stopping ?? false, stopNote: same?.stopNote ?? null, loaded: kept.view !== null, current: kept.current, asOf: kept.answeredAt, slow: this.#slow?.chat === chat, ...(same?.files ? { files: same.files } : {}) };
  }

  /// Shows the chat on screen again after its kept copy changed.
  #showFront(): void {
    this.#paired((v) => ({ ...v, open: this.#frontOf(v) }));
  }

  /// The chat on screen was current while the link was up and now is not (the link dropped, or the person left it): it is kept
  /// as of the last word the Mac said on that link, which is what "As of" then says. A chat that was never current keeps the
  /// time of its last answer.
  #freeze(): void {
    const kept = this.#front === null ? undefined : this.#kept.get(this.#front);
    if (!kept?.current) return;
    kept.current = false;
    if (this.#view.phase === "paired" && this.#view.confirmedAt !== null) kept.answeredAt = this.#view.confirmedAt;
  }

  /// Makes the kept copy of `chat` when there is none, and marks it as seen last. A ninth chat pushes out the one longest
  /// unseen, which is how the Mac lets go of the chat longest out of front (`DEVICE_CHATS` in serve.ts).
  #keep(chat: string): void {
    let kept = this.#kept.get(chat);
    if (!kept) {
      kept = { view: null, cursor: null, answeredAt: null, current: false, seen: 0 };
      this.#kept.set(chat, kept);
    }
    kept.seen = ++this.#seenCount;
    while (this.#kept.size > KEPT_CHATS) {
      let oldest: [string, Kept] | null = null;
      for (const entry of this.#kept) if (entry[0] !== chat && (oldest === null || entry[1].seen < oldest[1].seen)) oldest = entry;
      if (!oldest) break;
      this.#kept.delete(oldest[0]);
    }
  }

  /// The chat on screen goes off it. It is kept, as the Mac last confirmed it, and counts as the chat seen last. It is no
  /// longer current, so when the person goes back to it its asks wait for the Mac's answer: one may have been settled meanwhile.
  #leave(): void {
    const kept = this.#front === null ? undefined : this.#kept.get(this.#front);
    if (!kept) return;
    this.#freeze();
    kept.seen = ++this.#seenCount;
  }

  /// Shows one chat: its messages, its current step and its asks. A chat kept from before shows at once as it was left, and is
  /// brought up to date by a `catchup` from its cursor when the link is up; any other shows its row and is asked for whole.
  async openChat(chat: string): Promise<void> {
    if (this.#view.phase !== "paired") return;
    this.#leave();
    this.#keep(chat);
    this.#front = chat;
    // The lane's files are not kept with the chat (item 278h): a chat opened again starts without them, whichever chat was on
    // screen, and a list or a read on its way for the chat left lands in none.
    this.#filesTurn += 1;
    this.#paired((v) => {
      let bare = v.open;
      if (bare?.files) {
        const { files: _gone, ...rest } = bare;
        bare = rest;
      }
      const next = { ...v, chatGone: false, open: bare };
      return { ...next, open: this.#frontOf(next) };
    });
    await this.#fetch(chat);
  }

  /// Back to the list. The chat stays kept.
  closeChat(): void {
    if (this.#view.phase !== "paired" || !this.#view.open) return;
    this.#leave();
    this.#front = null;
    this.#paired((v) => ({ ...v, open: null }));
    void this.#readList();
  }

  #askState(id: string): AskState {
    return (this.#view.phase === "paired" && this.#view.open?.asks.get(id)) || IDLE;
  }

  #setAsk(chat: string, id: string, change: Partial<AskState>): void {
    this.#paired((v) => {
      if (v.open?.view.chat !== chat) return v;
      const asks = new Map(v.open.asks);
      asks.set(id, { ...(asks.get(id) ?? IDLE), ...change });
      return { ...v, open: { ...v.open, asks } };
    });
  }

  /// The ask as the screen shows it now, if it may be answered from here: the link is up, and the Mac has answered for this
  /// chat on it. A kept chat shown on going back has its asks without buttons until then, since one may have been settled at
  /// the Mac meanwhile (part 13).
  #shown(id: string): { chat: string; ask: AskView } | null {
    const v = this.#view;
    if (v.phase !== "paired" || v.link !== "live" || !v.open || !v.open.current) return null;
    const ask = v.open.view.asks.find((a) => a.id === id);
    return ask && ask.open ? { chat: v.open.view.chat, ask } : null;
  }

  /// Allow once: the Mac's challenge for this phone, this ask, the revision shown and Allow once, signed with the
  /// passkey. Nothing but that signature allows.
  async allowOnce(id: string): Promise<void> {
    const shown = this.#shown(id);
    if (!this.may("allow") || !shown || shown.ask.kind !== "approval" || !shown.ask.offers.includes("once") || shown.ask.needsUpdate) return;
    await this.#decide(shown.chat, id, allowDecision(shown.chat, id, shown.ask.revision));
  }

  /// No: needs no passkey, as the package's README says.
  async no(id: string): Promise<void> {
    const shown = this.#shown(id);
    if (!this.may("reply", { no: true }) || !shown || shown.ask.kind !== "approval" || !shown.ask.offers.includes("deny") || this.#askState(id).busy) return;
    const { chat, ask } = shown;
    this.#setAsk(chat, id, { busy: "no", note: null, confirm: null });
    const answer = await this.#ask({ t: "reply", chat, ask: id, revision: ask.revision, no: true });
    this.#setAsk(chat, id, { busy: null, note: !answer ? "no_answer" : answer.t === "done" ? "declined" : noteFor(answer.reason) });
  }

  /// The answer to a question: one text, or one per question of an interview (null for one skipped). It goes through
  /// the same challenge and passkey as Allow once, bound to the exact answer (decision.ts).
  async answer(id: string, given: string | Record<string, string | null>): Promise<void> {
    const shown = this.#shown(id);
    if (!this.may("reply") || !shown || shown.ask.kind !== "question") return;
    const interview = !!shown.ask.questions?.length;
    if (interview !== (typeof given !== "string")) return;
    await this.#decide(shown.chat, id, await answerDecision(shown.chat, id, shown.ask.revision, given, shown.ask.questions?.map((q) => q.id) ?? []));
  }

  /// The one path for an answer the passkey signs (Allow once, and an answer to a question): step one asks; a Mac that
  /// needs no signature for it answers `done`; otherwise its challenge must be for exactly what the screen shows (this
  /// chat, this ask, the revision shown and this choice), or no prompt opens. The phone computes what the passkey signs
  /// from its own screen, never from the challenge, and sends the signature in step two.
  async #decide(chat: string, id: string, decision: SignedDecision): Promise<void> {
    const mac = this.#mac;
    const link = this.#link;
    const revision = decision.request.revision;
    if (!mac || this.#askState(id).busy || typeof revision !== "number") return;
    this.#setAsk(chat, id, { busy: decision.busy, note: null, confirm: null });
    const first = await this.#ask(decision.request);
    if (this.#link !== link) return;
    if (!first) return this.#setAsk(chat, id, { busy: null, note: "no_answer" });
    if (first.t === "done") return this.#setAsk(chat, id, { busy: null, note: decision.done });
    if (first.t === "refused") return this.#setAsk(chat, id, { busy: null, note: noteFor(first.reason) });
    const nonce = typeof first.nonce === "string" ? first.nonce : null;
    let nonceBytes: Uint8Array | null = null;
    try {
      nonceBytes = nonce ? fromBase64Url(nonce) : null;
    } catch {
      nonceBytes = null;
    }
    if (
      first.t !== "challenge" ||
      first.chat !== chat ||
      first.ask !== id ||
      first.revision !== revision ||
      first.option !== decision.optionId ||
      !nonce ||
      !nonceBytes ||
      nonceBytes.length !== 32
    ) {
      return this.#setAsk(chat, id, { busy: null, note: "no_answer" });
    }
    const signed = await decisionChallenge(nonceBytes, { deviceId: mac.deviceId, requestId: askBinding(chat, id), revision, optionId: decision.optionId });
    const settle = (answer: Message | null) =>
      this.#setAsk(chat, id, { busy: null, confirm: null, note: !answer ? "no_answer" : answer.t === "done" ? decision.done : noteFor(answer.reason) });
    const stillAllowed = (): boolean => {
      if (this.#link !== link || !this.#shown(id)) return false;
      // A level narrowed while the person's sheet was open must also stop this client from sending its proof.
      if (!this.may(decision.request.t as string, decision.request)) {
        this.#setAsk(chat, id, { busy: null, confirm: null, note: "level" });
        return false;
      }
      return true;
    };
    // What the person's tap started is over when the ask can no longer be answered from here before the prompt opens or while it
    // is open (the Mac settled it, or the chat left the screen): nothing is sent for it, and nothing may go on saying an answer
    // is on its way, which would hold the ask's sheet shut. On another link `#down` has cleared it, and that link's state is not
    // this one's.
    const letGo = (): void => {
      if (this.#link === link) this.#setAsk(chat, id, { busy: null, confirm: null });
    };
    const prompt = (): void => {
      // No prompt opens past this guard, so nothing later could clear the busy state it leaves: the ask can have been settled
      // at the Mac while the challenge was being worked out, or a Confirm can be pressed after it was.
      if (!stillAllowed()) return letGo();
      // Started inside the person's tap when it comes from Confirm: the prompt opens before anything awaits.
      const asked = this.#backend.passkeys.get({ rpId: mac.rpId, challenge: signed, credentialId: mac.credentialId, purpose: decision.busy === "allow" ? "allow" : "answer" });
      this.#setAsk(chat, id, { busy: decision.busy, confirm: null });
      asked.then(
        async (passkey) => { if (stillAllowed()) settle(await this.#ask({ ...decision.request, ...decision.second, [decision.proofField]: proofOf(nonce, passkey) })); else letGo(); },
        (error: unknown) => {
          if (!stillAllowed()) return letGo();
          // A closed prompt, or one the browser would not open without a fresh tap: the challenge still holds, so the
          // person can confirm again while it lasts. The Mac refuses it once it ran out.
          if (error instanceof PasskeyCancelled) this.#setAsk(chat, id, { busy: null, note: "confirm", confirm: prompt });
          else this.#setAsk(chat, id, { busy: null, note: "passkey_failed", confirm: null });
        },
      );
    };
    prompt();
  }

  /// Stops the open chat's running turn.
  async stop(): Promise<void> {
    const v = this.#view;
    if (!this.may("stop") || v.phase !== "paired" || v.link !== "live" || !v.open || v.open.stopping || v.open.view.state === "done") return;
    const chat = v.open.view.chat;
    this.#paired((p) => (p.open?.view.chat === chat ? { ...p, open: { ...p.open, stopping: true, stopNote: null } } : p));
    const answer = await this.#ask({ t: "stop", chat }, REQUEST_MS);
    const note: AskNote = !answer ? "no_answer" : answer.t === "done" ? "stopped" : noteFor(answer.reason);
    this.#paired((p) => (p.open?.view.chat === chat ? { ...p, open: { ...p.open, stopping: false, stopNote: note } } : p));
  }

  async #readMachine(): Promise<void> {
    const answer = await this.#ask({ t: "status" });
    if (!answer) return;
    if (answer.t === "refused" && answer.reason === "unknown_request") {
      this.#projectsRead = false;
      this.#paired((v) => ({ ...v, machine: null, projects: [] }));
      return;
    }
    const machine = readMachine(answer);
    if (!machine) return;
    if (!mayRequest(machine, "view_input")) this.#clearPreviews();
    if (!mayRequest(machine, "files_list")) this.#clearFiles();
    this.#paired((v) => ({ ...v, machine, projects: mayRequest(machine, "projects") ? v.projects : [] }));
    if (!this.may("projects")) this.#projectsRead = false;
    if (this.may("projects") && !this.#projectsRead) {
      const listed = await this.#ask({ t: "projects" });
      const projects = listed?.t === "projects" ? readProjects(listed.projects) : null;
      if (projects) { this.#projectsRead = true; this.#paired((v) => ({ ...v, projects })); }
    }
  }

  async refreshProjects(): Promise<void> { this.#projectsRead = false; await this.#readMachine(); }

  #clearPreviews(tell = false): void {
    this.#previewGeneration++;
    for (const p of this.#previews.values()) {
      if (tell) void p.close().catch(() => undefined); else p.ended();
    }
    this.#previews.clear();
  }
  async openPreview(port: number): Promise<MachinePreview | null> {
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return this.#openView({ port });
  }
  /** A phone simulator's screen on the machine (item 110), as a preview's is: pictures, and Take control for an Android
   *  device. The machine opens it only on one of its own simulators that is on. */
  async openSimulator(id: string): Promise<MachinePreview | null> {
    if (!SIM_ID.test(id)) return null;
    return this.#openView({ simulator: id }, SIM_LIST_MS);
  }
  /** The machine's phone simulators (item 110), or null when it has none to offer or this connection lacks Work. */
  async listSimulators(): Promise<SimListing | null> {
    if (!this.may("sim_list")) return null;
    const link = this.#link;
    if (!link) return null;
    const shared = this.#listing;
    if (shared && shared.link === link && shared.acts === this.#simActs) return shared.answer;
    const answer = this.#ask({ t: "sim_list" }, SIM_LIST_MS).then((m) => (m?.t === "simulators" ? readSimListing(m.simulators) : null));
    const mine = { link, acts: this.#simActs, answer };
    this.#listing = mine;
    const settled = () => { if (this.#listing === mine) this.#listing = null; };
    answer.then(settled, settled);
    return answer;
  }
  /** Starts or shuts down one of the machine's simulators, with Work's passkey; erasing one stays on the machine. */
  async powerSimulator(id: string, action: SimAction): Promise<Message | null> {
    if (!SIM_ID.test(id) || !SIM_ACTIONS.includes(action)) return null;
    try {
      // Both legs wait as long: within Work's session grace the first request is the one that acts.
      return await this.#operate("sim_power", { simulator: id, action }, false, SIM_POWER_MS, SIM_POWER_MS);
    } finally {
      // Whatever its answer, a listing asked before it is shared no more (`#listing`).
      this.#simActs += 1;
    }
  }
  async #openView(target: { port: number } | { simulator: string }, ms?: number): Promise<MachinePreview | null> {
    if (!this.#visible || this.#openingPreview) return null;
    this.#openingPreview = true;
    const link = this.#link, generation = this.#previewGeneration;
    try {
      const answer = await this.#operate("view_open", target, false, ms, ms);
      if (answer?.t !== "done" || typeof answer.view !== "string" || !PREVIEW_ID.test(answer.view)) return null;
      const id = answer.view;
      if (this.#link !== link || !this.#visible || generation !== this.#previewGeneration || !this.may("view_input")) {
        if (link && this.#link === link) await this.#ask({ t: "view_close", view: id });
        return null;
      }
      const p = new MachinePreview(id, async (name, fields) => {
        if (!link || link !== this.#link || !this.may(name)) return null;
        if (name === "view_close") {
          this.#previews.delete(id);
          return this.#ask({ t: name, view: id });
        }
        if (!this.#visible || p.closed) return null;
        const action = fields.action as { kind?: string; held?: boolean } | undefined;
        if (action?.kind === "picture" || action?.kind === "control" && action.held === false) return this.#ask({ t: name, view: id, ...fields });
        return this.#operate(name, { view: id, ...fields });
      });
      this.#previews.set(id, p); return p;
    } finally { this.#openingPreview = false; }
  }

  #earlyTerminal(id: string): MachineTerminal {
    let term = this.#earlyTerminals.get(id);
    if (!term) { term = this.#makeTerminal(id); this.#earlyTerminals.set(id, term); }
    return term;
  }
  #makeTerminal(id: string): MachineTerminal {
    const link = this.#link;
    return new MachineTerminal(id, async (name, fields) => {
      if (!link || link !== this.#link || !this.may(name)) return false;
      return (await this.#ask({ t: name, terminal: id, ...fields }))?.t === "done";
    });
  }
  #clearTerminals(): void {
    for (const t of [...this.#terminals.values(), ...this.#earlyTerminals.values()]) t.ended();
    this.#terminals.clear(); this.#earlyTerminals.clear();
  }
  async openTerminal(project: string | null, cols = 80, rows = 24): Promise<MachineTerminal | null> {
    if (this.#openingTerminal || project !== null && (this.#view.phase !== "paired" || !this.#view.projects.some((p) => p.id === project))) return null;
    this.#openingTerminal = true;
    const link = this.#link;
    try {
      const answer = await this.#operate("term_open", { project, cols, rows });
      if (this.#link !== link || answer?.t !== "done" || typeof answer.terminal !== "string" || !TERMINAL_ID.test(answer.terminal)) return null;
      const term = this.#earlyTerminals.get(answer.terminal) ?? this.#makeTerminal(answer.terminal);
      this.#earlyTerminals.delete(answer.terminal);
      if (term.closed) return null;
      this.#terminals.set(term.id, term); return term;
    } finally {
      this.#openingTerminal = false;
      for (const term of this.#earlyTerminals.values()) term.ended();
      this.#earlyTerminals.clear();
    }
  }

  async startThread(payload: WorkStart): Promise<Message | null> {
    return this.#operate("start", { ...startPayload(payload) });
  }
  /// Words to the open coding chat, and with `file` one text file (item 343b), sent as `send_file` only to a machine that lists
  /// it. A file the machine would refuse is never sent, so it never costs the person a passkey; the payload is built field by
  /// field in the order the machine signs it.
  async sendMessage(message: string, file?: SentFile): Promise<Message | null> {
    const open = this.#view.phase === "paired" ? this.#view.open : null;
    if (!open || !open.view.chat.startsWith("agent:")) return null;
    if (!file) return message.trim() ? this.#operate("send", { chat: open.view.chat, message }) : null;
    const read = readSentFile(file);
    if (!read.ok) return null;
    return this.#operate("send_file", { chat: open.view.chat, message, file: { name: read.file.name, text: read.file.text } });
  }
  async revoke(device: string): Promise<Message | null> {
    const own = device === this.#mac?.deviceId;
    const answer = await this.#operate("revoke", { device }, own);
    // This device revoked itself: the person's unsaved edits on that machine go with its access (part 15).
    if (own && answer?.t === "done") this.#paired((v) => ({ ...v, drafts: [] }));
    return answer;
  }
  async update(now: boolean, turns: readonly string[]): Promise<Message | null> {
    return this.#operate("update", { now, turns: [...turns] });
  }
  async details(): Promise<Message | null> {
    if (!this.may("report")) return null;
    const result = await this.#ask({ t: "report" });
    if (!this.may("report") || result?.t !== "report" || typeof result.report !== "string" || !Array.isArray(result.connections) || result.connections.length > 7) return null;
    const connections = [];
    for (const raw of result.connections) {
      if (!raw || typeof raw !== "object") return null;
      const c = raw as Message;
      if (typeof c.id !== "string" || !DEVICE_ID.test(c.id) || typeof c.name !== "string" || !isGrant(c.grant) || typeof c.lastSeen !== "number" || !Number.isSafeInteger(c.lastSeen) || c.lastSeen < 0) return null;
      connections.push({ id: c.id, name: c.name, grant: { level: c.grant.level, terminal: c.grant.terminal, manage: c.grant.manage }, lastSeen: c.lastSeen });
    }
    return { t: "report", report: result.report, connections };
  }
  /// Finds words in this machine's chats (item 348b, search.ts): its answer, or null when the words are not a query the
  /// machine takes, the connection is down, this machine does not offer `search` (one from before it), or the answer was not
  /// one. The words go to the machine inside the encrypted session and nowhere else: nothing here keeps them or the hits,
  /// which are the caller's to show and forget.
  async search(q: string, opts: { limit?: number; scope?: MacSearchScope } = {}): Promise<SearchFound | null> {
    const query = readQuery(q);
    const limit = readLimit(opts.limit);
    const scope = readScope(opts.scope);
    if (query === null || limit === null || scope === null || !this.may("search")) return null;
    const base: Message = { t: "search", q: query, ...(opts.limit === undefined ? {} : { limit }) };
    const payload: Message = scope === "all" ? base : { ...base, scope };
    let answer = await this.#ask(payload, SEARCH_MS);
    // Older Macs from before scoped search accept only `q` and `limit` and refuse `scope` as `malformed`: fall back once
    // without `scope` so searching Chats or Waiting still works against an older paired Mac.
    if (scope !== "all" && answer?.t === "refused" && answer.reason === "malformed") {
      answer = await this.#ask(base, SEARCH_MS);
      const found = readFound(answer);
      // An older Mac lists waiting asks first and stops at the limit as not partial, so for Chats a full answer may have hidden
      // chat history behind those asks: report it as incomplete rather than as no matches.
      if (!found) return found;
      const full = found.hits.length >= limit;
      // An older Mac ignores the scope, so its answer mixes waiting asks and chat texts: keep only what the scope asked for.
      // The completeness check above reads the unfiltered count, since that is what the Mac stopped at.
      const hits = found.hits.filter((hit) => (scope === "waiting") === (hit.waiting === true));
      return { ...found, hits, ...(scope === "chats" && full ? { partial: true } : {}) };
    }
    return readFound(answer);
  }
  async pairCode(): Promise<Message | null> { return this.#operate("pair_code", {}); }
  async pairAllow(digits: string, grant: Grant): Promise<Message | null> {
    const info = this.#view.phase === "paired" ? this.#view.machine : null;
    if (!info || !mayGive(info.grant, grant, false)) return null;
    return this.#operate("pair_allow", { digits, grant: { level: grant.level, terminal: grant.terminal, manage: grant.manage } });
  }
  async setLevel(device: string, grant: Grant): Promise<Message | null> {
    const info = this.#view.phase === "paired" ? this.#view.machine : null;
    const own = device === this.#mac?.deviceId;
    if (!info || !mayGive(info.grant, grant, own)) return null;
    const answer = await this.#operate("set_level", { device, grant: { level: grant.level, terminal: grant.terminal, manage: grant.manage } }, own);
    if (answer?.t === "done") await this.#readMachine();
    return answer;
  }
  /// Changes what this machine is kept for (item 278g; docs/multi-machine.md, part 14, question 10), through the one path every request that asks
  /// for a passkey takes. The machine asks for the passkey every time and binds its challenge to this exact role, so the sheet is handed the role
  /// in the names this client was shown for its projects. Only projects this machine listed to this connection can be named, at most twenty, none
  /// twice; anything else is not sent. Null when it was not sent or not answered.
  async setRole(role: MachineRoleStatus): Promise<Message | null> {
    const view = this.#view;
    if (view.phase !== "paired" || !view.machine) return null;
    let wanted: MachineRoleStatus;
    let words: PasskeyRole;
    if (role.kind === "projects") {
      const names: string[] = [];
      for (const id of role.projects) {
        const listed = view.projects.find((p) => p.id === id);
        if (!listed) return null;
        names.push(listed.name);
      }
      if (role.projects.length > ROLE_PROJECTS_MAX || new Set(role.projects).size !== role.projects.length) return null;
      wanted = { kind: "projects", projects: [...role.projects] };
      words = { kind: "projects", names };
    } else if (role.kind === "any" || role.kind === "named") {
      wanted = { kind: role.kind };
      words = { kind: role.kind };
    } else return null;
    const answer = await this.#operate("set_role", { role: wanted }, false, undefined, undefined, null, undefined, { role: words });
    if (answer?.t === "done") await this.#readMachine();
    return answer;
  }
  /// Moving a project (item 108i, move.ts). `moveOpen` is the request that asks for a passkey, so it goes through the one path every
  /// such request takes; `moveAsk` carries the rest, which name a move this machine made after one and need none. Neither sends a
  /// name but the three of the request table, and neither while this connection may not (Work, and the machine serves it).
  async moveOpen(name: "move_out" | "move_in", payload: Message): Promise<Message | null> {
    return this.#operate(name, payload, false, MOVE_SLOW_MS);
  }
  async moveAsk(message: Message, ms?: number): Promise<Message | null> {
    return typeof message.t === "string" && (MOVE_REQUESTS as readonly string[]).includes(message.t) && this.may(message.t, message) ? this.#ask(message, ms) : null;
  }
  /// A remote lane's files (item 278h, files.ts): the open coding chat's paths, with no passkey, read again each time the
  /// person asks. Kit's and Buddy's chats have no lane, and the machine says so of one whose lane ended (`no_lane`).
  async listFiles(): Promise<void> {
    const open = this.#view.phase === "paired" ? this.#view.open : null;
    if (!open || !open.view.chat.startsWith("agent:") || open.files?.listing || !this.may("files_list")) return;
    const chat = open.view.chat, turn = this.#filesTurn;
    this.#setFiles(chat, turn, { listing: true, note: null });
    const answer = await this.#ask({ t: "files_list", chat }, FILES_MS);
    const list = answer?.t === "files_list" ? readFileList(answer.files) : null;
    if (list) return this.#setFiles(chat, turn, { listing: false, list, note: null });
    const note = !answer ? "no_answer" : answer.t === "refused" ? noteFor(answer.reason, "files_list") : "unread";
    // A lane that ended at the machine takes what was read of it, as a read that finds it gone does; any other failure leaves
    // the last list, which the person may still open files from.
    if (note === "no_lane") {
      if (turn !== this.#filesTurn || this.#view.phase !== "paired" || this.#view.open?.view.chat !== chat) return;
      this.#cancelFileRead();
      return this.#setFiles(chat, turn, { listing: false, note, list: null, file: null, reading: null });
    }
    this.#setFiles(chat, turn, { listing: false, note });
  }
  /// One file the machine listed, read only, through the one path every request a passkey answers takes (the session's
  /// passkey, as `file_read` asks). A path the list does not hold is never asked for.
  async openFile(path: string): Promise<void> {
    const open = this.#view.phase === "paired" ? this.#view.open : null;
    const files = open?.files;
    if (!open || !files?.list?.paths.includes(path) || files.reading !== null || !this.may("file_read")) return;
    const chat = open.view.chat, turn = this.#filesTurn, read = ++this.#readTurn;
    this.#setFiles(chat, turn, { reading: path, note: null });
    const answer = await this.#operate("file_read", { chat, path }, false, FILES_MS, FILES_MS, read);
    if (read !== this.#readTurn) return;
    // The lane ended at the machine: its files close, and the operation's note says why (part 15, "What fails").
    if (answer?.t === "refused" && answer.reason === "no_lane") return this.#setFiles(chat, turn, { list: null, file: null, reading: null });
    const file = answer?.t === "done" ? readFileView(answer.file, path) : null;
    this.#setFiles(chat, turn, { reading: null, ...(file ? { file } : answer?.t === "done" ? { note: "unread" as const } : {}) });
  }
  /// The editors the machine says it has (item 278k, its `status`), in 107's order; none while this connection may not open one.
  editors(): readonly RemoteEditorId[] {
    const info = this.#view.phase === "paired" ? this.#view.machine : null;
    return info && this.may("editor_open") ? info.status.editors ?? [] : [];
  }
  /// Opens a coding chat's lane, or a project the machine listed, in one of the editors it says it has, on the machine's own
  /// screen (item 278k; docs/multi-machine.md, part 15). It asks for the passkey each time, through the one path every request a
  /// passkey answers takes, and the sheet names the opening. Nothing is sent for a chat that is not a coding chat, a project
  /// the machine did not list or an editor it did not name: the machine would refuse each, and the person would have touched
  /// for nothing. The request is built in the machine's own order, the target and then the editor, which the passkey binds.
  async openInEditor(target: { chat: string } | { project: string }, editor: RemoteEditorId): Promise<Message | null> {
    const view = this.#view;
    if (view.phase !== "paired" || !this.editors().includes(editor)) return null;
    if ("chat" in target) {
      if (!target.chat.startsWith("agent:")) return null;
      return this.#operate("editor_open", { chat: target.chat, editor });
    }
    if (!view.projects.some((p) => p.id === target.project)) return null;
    return this.#operate("editor_open", { project: target.project, editor });
  }
  /// Back to the list: the file shown, or the one on its way, goes from memory.
  closeFile(): void {
    const open = this.#view.phase === "paired" ? this.#view.open : null;
    if (!open?.files) return;
    const turn = this.#filesTurn;
    this.#cancelFileRead();
    this.#setFiles(open.view.chat, turn, { file: null, reading: null });
  }
  /// The person's unsaved edits of `path` in `chat`, if any (item 278i).
  draftOf(chat: string, path: string): RemoteDraft | null {
    return (this.#view.phase === "paired" ? this.#view.drafts?.find((d) => d.chat === chat && d.path === path) : undefined) ?? null;
  }
  /// The person typed in the open file (item 278i): kept as its draft, against the hash it was opened with. Only a file the
  /// machine gave a hash (a whole text the masker left as it was) takes edits, and only with Work and Terminal; a draft takes
  /// typing only while nothing is on its way, it is not in a conflict or not known, and its lane is still there.
  editFile(text: string): void {
    const open = this.#view.phase === "paired" ? this.#view.open : null;
    const file = open?.files?.file;
    if (!open || !file?.hash || !this.may("file_save")) return;
    const chat = open.view.chat, path = file.path, draft = this.draftOf(chat, path);
    if (draft ? draft.state !== "editing" || draft.gone : text === file.content) return;
    this.#setDraft(chat, path, (d) => ({ ...d, text, found: null }), { chat, path, text, base: file.hash, state: "editing", theirs: null, found: null, gone: false });
  }
  /// Save, by the person's press: the open file's draft, against the hash its edits are made against. Also from a save that is
  /// not known, since the press is the person's own and the machine writes only over the bytes that hash names.
  async saveFile(): Promise<void> {
    const draft = this.#openDraft();
    if (!draft || (draft.state !== "editing" && draft.state !== "unknown")) return;
    await this.#save(draft, draft.base);
  }
  /// Overwrite, in 165's banner: saves against the hash the file has now, only by the person's press.
  async overwriteFile(): Promise<void> {
    const draft = this.#openDraft();
    if (!draft || draft.state !== "conflict" || !draft.theirs) return;
    await this.#save(draft, draft.theirs);
  }
  /// Keep editing, in 165's banner: the edits stay, and the next Save is refused again until Overwrite or Load.
  keepEditing(): void {
    const draft = this.#openDraft();
    if (draft?.state === "conflict") this.#setDraft(draft.chat, draft.path, (d) => ({ ...d, state: "editing", theirs: null, found: null }));
  }
  /// Load from the machine, in 165's banner: the file is read again as it is there now, and the edits go only once that read
  /// has installed it. A read that fails (a cancelled confirmation, a lost link) leaves the edits, the only copy, in place.
  async loadFromMachine(): Promise<void> {
    const draft = this.#openDraft();
    if (!draft || draft.state !== "conflict") return;
    // The shown file stays until the new read replaces it, so a failed read leaves the banner and its edits to try again.
    const before = (this.#view.phase === "paired" ? this.#view.open : null)?.files?.file;
    await this.openFile(draft.path);
    const open = this.#view.phase === "paired" ? this.#view.open : null;
    if (open?.view.chat === draft.chat && open.files?.file && open.files.file !== before && open.files.file.path === draft.path) this.#setDraft(draft.chat, draft.path, () => null);
  }
  /// Discard: the edits go from memory. Never while a save or a look is on its way, whose answer is still the edits'.
  discardDraft(chat: string, path: string): void {
    const draft = this.draftOf(chat, path);
    if (draft && draft.state !== "saving" && draft.state !== "looking") this.#setDraft(chat, path, () => null);
  }
  /// Look again, once the link is back after a save it cut: reads the file and says what it holds now, never what became of the
  /// save. The edits (its hash is theirs), the text as it was opened (the hash the edits were made against), or something else,
  /// which shows 165's banner, since the save may have landed and the lane's agent written after it. The edits stay in every
  /// case. Nothing is saved here.
  async lookAgain(path: string): Promise<void> {
    const open = this.#view.phase === "paired" ? this.#view.open : null;
    const draft = open ? this.draftOf(open.view.chat, path) : null;
    if (!open || !draft || draft.state !== "unknown" || draft.gone || this.#saving || !open.files?.list?.paths.includes(path) || open.files.reading !== null || !this.may("file_read")) return;
    const chat = draft.chat, turn = ++this.#saveTurn;
    this.#saving = { chat, path, sent: { maybe: false } };
    this.#setDraft(chat, path, (d) => ({ ...d, state: "looking", found: null }));
    // What was shown goes first, so the file found after the read is the one this look read.
    this.#setFiles(chat, this.#filesTurn, { file: null });
    await this.openFile(path);
    if (turn !== this.#saveTurn) return;
    this.#saving = null;
    const v = this.#view.phase === "paired" ? this.#view : null;
    const file = v?.open?.view.chat === chat && v.open.files?.file?.path === path ? v.open.files.file : null;
    if (!file) return this.#setDraft(chat, path, (d) => ({ ...d, state: "unknown", gone: v?.operation.note === "no_lane" }));
    const mine = await textHash(draft.text);
    if (turn !== this.#saveTurn) return;
    if (file.hash === mine) return this.#setDraft(chat, path, (d) => ({ ...d, state: "editing", base: mine, found: "edits" }));
    if (file.hash !== undefined && file.hash === draft.base) return this.#setDraft(chat, path, (d) => ({ ...d, state: "editing", found: "opened" }));
    this.#setDraft(chat, path, (d) => ({ ...d, state: "conflict", theirs: file.hash ?? null, found: "changed" }));
  }
  #openDraft(): RemoteDraft | null {
    const open = this.#view.phase === "paired" ? this.#view.open : null;
    const path = open?.files?.file?.path;
    return open && path !== undefined ? this.draftOf(open.view.chat, path) : null;
  }
  async #save(draft: RemoteDraft, base: string): Promise<void> {
    if (draft.gone || this.#saving || !this.may("file_save")) return;
    // Text the machine would refuse is refused here, before the passkey, so it never costs a touch.
    const unfit = saveFits(draft.text);
    if (unfit) return this.#paired((v) => ({ ...v, operation: { busy: false, note: unfit === "too_large" ? "too_large" : "unwritten", confirm: null } }));
    const { chat, path, text } = draft, sent = { maybe: false }, turn = ++this.#saveTurn;
    this.#saving = { chat, path, sent };
    this.#setDraft(chat, path, (d) => ({ ...d, state: "saving", found: null }));
    const answer = await this.#operate("file_save", { chat, path, content: text, hash: base }, false, FILES_MS, FILES_MS, null, sent);
    // The link dropped meanwhile (`#down` said what the edits are now), or Forget: this answer lands nowhere.
    if (turn !== this.#saveTurn) return;
    this.#saving = null;
    const saved = answer?.t === "done" ? readSaved(answer.saved) : null;
    if (saved?.status === "saved") {
      // Written: the edits go, and the file, if it is still the one shown, shows the text as saved with its new hash.
      this.#setDraft(chat, path, () => null);
      this.#paired((v) => {
        const files = v.open?.view.chat === chat ? v.open.files : undefined;
        return files?.file?.path === path ? { ...v, open: { ...v.open!, files: { ...files, file: { ...files.file, content: text, hash: saved.hash } } } } : v;
      });
      return;
    }
    if (saved?.status === "conflict") return this.#setDraft(chat, path, (d) => ({ ...d, state: "conflict", theirs: saved.hash }));
    if (answer?.t === "refused" && answer.reason === "no_lane") {
      // The lane ended at the machine: its files close, and the edits stay for the person to copy.
      this.#setDraft(chat, path, (d) => ({ ...d, state: "editing", gone: true }));
      return this.#setFiles(chat, this.#filesTurn, { list: null, file: null, reading: null });
    }
    // No answer to a request that may have written, or an answer this client cannot read to one that did act: not known, and
    // never sent again by itself. Anything else (a refusal, a passkey not given) wrote nothing.
    const unknown = (!answer && sent.maybe) || (answer?.t === "done" && !saved);
    this.#setDraft(chat, path, (d) => ({ ...d, state: unknown ? "unknown" : "editing" }));
  }
  /// Changes one draft in place, adds `fresh` when there is none, or removes it when `change` gives null.
  #setDraft(chat: string, path: string, change: (draft: RemoteDraft) => RemoteDraft | null, fresh?: RemoteDraft): void {
    this.#paired((v) => {
      const drafts = v.drafts ?? [];
      const at = drafts.findIndex((d) => d.chat === chat && d.path === path);
      const was = at >= 0 ? drafts[at] : fresh;
      if (!was) return v;
      const next = change(was);
      if (at < 0) return next ? { ...v, drafts: [...drafts, next] } : v;
      return { ...v, drafts: next ? drafts.map((d, i) => (i === at ? next : d)) : drafts.filter((_, i) => i !== at) };
    });
  }
  #cancelFileRead(): void {
    const read = this.#readTurn++;
    const operation = this.#view.phase === "paired" ? this.#view.operation : null;
    if (this.#operationRead === read && (operation?.busy || operation?.confirm)) this.clearOperation();
  }
  #setFiles(chat: string, turn: number, change: Partial<FilesView>): void {
    if (turn !== this.#filesTurn) return;
    this.#paired((v) => (v.open?.view.chat === chat ? { ...v, open: { ...v.open, files: { ...(v.open.files ?? NO_FILES), ...change } } } : v));
  }
  /// The machine no longer offers this connection a lane's files (a level below Work): what was read under Work goes.
  #clearFiles(): void {
    this.#filesTurn += 1;
    this.#paired((v) => {
      if (!v.open?.files) return v;
      const { files: _gone, ...open } = v.open;
      return { ...v, open };
    });
  }

  clearOperation(): void { this.#operationGeneration += 1; this.#pendingOperation?.(); this.#pendingOperation = null; this.#paired((v) => ({ ...v, operation: { busy: false, note: null, confirm: null } })); }
  /// `ms` is how long the answer to the request that does the thing (the one with the passkey) may take, for the few that
  /// work a whole project (a move's bundle, item 108i); the challenge before it is always asked within the usual time.
  /** `ms` bounds the request that carries the passkey's answer; `firstMs` the first request, which within Work's session
   *  grace is the one that acts (simulators, item 110), so a slow act there does not end the session at the default. */
  /** `sent`, for a save (item 278i), says whether a request that may write has gone without an answer this call used: set as
   *  each request that could act goes, and cleared when the first is answered with a challenge, which acted on nothing. A
   *  null result with it set is a save whose fate is not known. */
  /** `words`, for a role (item 278g), is handed to the passkey sheet beside its purpose, so a sheet that shows its own words names what it binds. */
  async #operate(name: string, payload: Message, own = false, ms?: number, firstMs?: number, read: number | null = null, sent?: { maybe: boolean }, words?: Pick<PasskeyGet, "role">): Promise<Message | null> {
    const view = this.#view, mac = this.#mac, link = this.#link;
    if (!mac || !link || view.phase !== "paired" || view.operation.busy || view.operation.confirm || !this.may(name, payload, own)) return null;
    const info = view.machine;
    if (!info) return null;
    const expectedVersion = name === "update" ? info.status.update?.newest : null;
    if (name === "update" && !expectedVersion) return null;
    const generation = ++this.#operationGeneration;
    this.#operationRead = read;
    const current = () => {
      const machine = this.#view.phase === "paired" ? this.#view.machine : null;
      return generation === this.#operationGeneration && this.#link === link && this.#mac?.hostId === mac.hostId && this.#mac.deviceId === mac.deviceId && this.#mac.k === mac.k && !this.#disposed && this.may(name, payload, own)
        && !!machine && machine.binding === info.binding
        && (name !== "update" || machine.status.update?.newest === expectedVersion)
        && (!["pair_allow", "set_level"].includes(name) || isGrant(payload.grant) && mayGive(machine.grant, payload.grant, own));
    };
    const state = (operation: Operation) => { if (this.#link === link) this.#paired((v) => ({ ...v, operation })); };
    state({ busy: true, note: null, confirm: null });
    const request = { t: name, ...payload };
    const finish = (answer: Message | null) => {
      if (generation === this.#operationGeneration && this.#link === link) state({ busy: false, note: answer?.t === "done" || answer?.t === "pair_code" ? "done" : !answer ? "no_answer" : noteFor(answer.reason, name), confirm: null });
      return answer;
    };
    if (sent) sent.maybe = true;
    const first = await this.#ask(request, firstMs ?? (name === "revoke" ? REQUEST_MS : undefined));
    if (sent && first?.t === "challenge") sent.maybe = false;
    if (!current()) return finish(null);
    if (first?.t !== "challenge") return finish(first);
    const option = await answerOption(JSON.stringify(name === "update" ? [name, payload, expectedVersion] : [name, payload]));
    let nonce: Uint8Array;
    try { nonce = fromBase64Url(String(first.nonce)); } catch { return finish(null); }
    if (!current() || first.binding !== info.binding || first.revision !== 1 || first.option !== option || nonce.length !== 32
      || typeof first.expiresAt !== "number" || first.expiresAt <= this.#backend.now()) return finish(null);
    const signed = await decisionChallenge(nonce, { deviceId: mac.deviceId, requestId: info.binding, revision: 1, optionId: option });
    const prompt = async (): Promise<Message | null> => {
      if (!current() || this.#backend.now() >= (first.expiresAt as number)) return finish(null);
      state({ busy: true, note: null, confirm: null });
      try {
        const passkey = await this.#backend.passkeys.get({ rpId: mac.rpId, challenge: signed, credentialId: mac.credentialId, ...(name === "send_file" ? { purpose: "send" as const } : ["start", "send", "view_open", "view_input", "term_open", "move_out", "move_in", "revoke", "update", "pair_code", "pair_allow", "set_level", "set_role", "file_read", "file_save", "editor_open"].includes(name) ? { purpose: name as import("./passkeys").PasskeyPurpose } : {}), ...words });
        if (!current()) return finish(null);
        if (sent) sent.maybe = true;
        return finish(await this.#ask({ ...request, passkey: proofOf(first.nonce as string, passkey) }, ms ?? (name === "revoke" ? REQUEST_MS : undefined)));
      } catch (error) {
        if (!current()) return finish(null);
        if (!(error instanceof PasskeyCancelled)) { state({ busy: false, note: "passkey_failed", confirm: null }); return null; }
        return new Promise<Message | null>((resolve) => {
          const expired = this.#backend.timers.set(() => { this.#pendingOperation = null; state({ busy: false, note: "late", confirm: null }); resolve(null); }, Math.max(0, (first.expiresAt as number) - this.#backend.now()));
          const cancel = () => { this.#backend.timers.clear(expired); resolve(null); };
          this.#pendingOperation = cancel;
          state({ busy: false, note: "confirm", confirm: () => {
            if (this.#pendingOperation !== cancel) return;
            this.#backend.timers.clear(expired); this.#pendingOperation = null;
            void prompt().then(resolve);
          } });
        });
      }
    };
    return prompt();
  }

  /// Pictures are fetched by bubble and attachment index, as bounded chunks, and live only in the caller's memory.
  async picture(message: string, index: number): Promise<Blob | null> {
    const view = this.#view, link = this.#link;
    if (view.phase !== "paired" || !view.open || !this.may("picture")) return null;
    const chat = view.open.view.chat;
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let offset = 0, total = 0, mime = "";
    do {
      const answer = await this.#ask({ t: "picture", chat, message, index, offset });
      if (this.#link !== link || this.#view.phase !== "paired" || this.#view.open?.view.chat !== chat) return null;
      const p = answer?.t === "picture" ? answer.picture as Message | null : null;
      if (!p || !["image/png", "image/jpeg", "image/webp"].includes(String(p.mime)) || typeof p.data !== "string"
        || typeof p.total !== "number" || !Number.isSafeInteger(p.total) || p.total <= 0 || p.total > 4 * 1024 * 1024 || p.offset !== offset) return null;
      if (offset && (p.total !== total || p.mime !== mime)) return null;
      total = p.total; mime = p.mime as string;
      let data: Uint8Array<ArrayBuffer>;
      try { data = fromBase64Url(p.data) as Uint8Array<ArrayBuffer>; } catch { return null; }
      if (data.length !== Math.min(32 * 1024, total - offset)) return null;
      chunks.push(data); offset += data.length;
    } while (offset < total);
    return new Blob(chunks, { type: mime });
  }

  /// Forget this Mac: the session closes, the vault's record goes (K, the door token and the ids), and what was shown
  /// goes from memory. The Mac still lists this phone until it is unpaired there.
  async forget(): Promise<boolean> {
    if (!this.#mac || (this.#view.phase !== "paired" && this.#view.phase !== "unavailable") || (this.#view.phase === "paired" && this.#view.forgetting)) return false;
    this.#paired((v) => ({ ...v, forgetting: true }));
    try {
      // Local forgetting must work offline too. A live machine also drops this device on every road.
      if (this.#mac && this.may("revoke", {}, true)) await this.#ask({ t: "revoke", device: this.#mac.deviceId }, REQUEST_MS);
      await this.#backend.vault.forget(this.#mac?.hostId);
    } catch {
      this.#paired((v) => ({ ...v, forgetting: false }));
      return false;
    }
    this.#stopAll();
    this.#mac = null;
    this.#kept.clear();
    this.#front = null;
    // No Mac to be told for: the subscription (or the app's registration) ends too, and the next pairing starts with
    // notifications off.
    const waker = this.#waker();
    if (waker?.syncs) void this.#backend.vault.list().then((records) => records.length === 0 ? waker.stop() : undefined).catch(() => undefined);
    this.#notify = { ...this.#notify, on: false, busy: false, note: null };
    this.#show({ phase: "unpaired", failed: null });
    return true;
  }

  #stopAll(): void {
    this.#clearPreviews(true);
    this.#clearTerminals();
    this.#operationGeneration += 1;
    this.#pendingOperation?.(); this.#pendingOperation = null;
    // A save's answer after Forget or the window closing lands nowhere; the edits went with the view.
    this.#saving = null;
    this.#saveTurn += 1;
    this.#generation += 1;
    const link = this.#link;
    this.#link = null;
    link?.close();
    for (const timer of [this.#retry, this.#clearTimer, this.#listTimer]) if (timer !== null) this.#backend.timers.clear(timer);
    this.#retry = null;
    this.#clearTimer = null;
    this.#listTimer = null;
  }

  /// The tab went away: the session closes and nothing is kept.
  dispose(): void {
    this.#disposed = true;
    this.#unwatchLive?.();
    this.#stopAll();
    this.#listeners.clear();
    this.#view = { phase: "unpaired", failed: null };
    this.#mac = null;
    this.#kept.clear();
    this.#front = null;
  }
}
