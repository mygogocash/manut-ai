// The Mac's side of reaching it from a phone, put together (docs/remote-access.md, item 78b): the relay link (link.ts),
// one pairing at a time (pairing.ts), each paired phone's sessions on the package's handshake, and serving their
// requests (serve.ts). It is built switched off: nothing here opens a socket or makes a key until `turnOn`, which the page
// calls only after the person accepted the consent sheet and turned the switch on.
//
// The package's caller duties that are the Mac's are kept here (packages/remote-channel/README.md):
// - A session's device is the one its handshake proved (`channel.deviceId`), and a hello naming a device the Mac does not
//   hold is refused before anything is sent. The relay's `open` decides which stream it is, and a hello naming another
//   device than the one the stream was opened for is refused too (item 206e).
// - Any refusal on a stream closes its channel and the stream, and a stream the relay closes closes its channel.
// - Unpair forgets the phone's K and passkey in the page before anything awaits, closes every stream of that phone on the
//   Mac itself (open or still in its handshake), drops its waiting decision challenges (`DecisionChallenges.revoke`),
//   tells the relay `revoke` (at once while the socket is up, otherwise at the next `ready`), and then deletes K and the
//   passkey from the keychain. It needs no relay to take effect, and a relay that ignores the revoke gets that phone no
//   session, while the keychain write waits or after. Nothing is sent to a phone no longer paired, checked at the moment
//   of sending.
// - Turning the switch off ends everything: the pairing, every channel, every challenge, every journal and the socket.
//
// A phone reaches the Mac by one of two roads (roads.ts): the relay's link, and, while the person has it on, the tailnet's
// door (door.ts, item 78f-2b). Both carry the same sessions under the same pairing, K and challenges; turning the Tailscale
// road off, or the whole switch off, closes every stream that came by it.
//
// "Your Mac needs you" (item 78d, push.ts): a phone's `notify` keeps its push address here and hands it to the relay; when
// the store changes and an ask opened that no paired phone has a session to see, the relay is asked to wake the phones
// with an address (at most once an ask, never twice within two minutes). Unpair forgets the address, and the relay's
// `revoke` deletes it there. The iPhone app's APNs token (item 241) is kept and handed over the same way, as `pushToken`.
//
// Webhook addresses (item 109, workflows/hooks.ts) ride the relay's link: at every `ready` the relay lists the addresses it
// keeps, and one the workflows no longer keep is let go (`unhook`), as Unpair revokes a phone the relay still lists. Each
// delivery is handed to the workflows one at a time, in the order the relay sent them, and the relay hears `taken` once the
// workflows started its run or kept it as skipped. The card asks the relay to keep an address through `hookRoad`, and
// confirms through it a new secret it holds (item 109b). The relay also says which addresses' secrets the server can no
// longer open, which the snapshot carries for the card to ask for a secret again. Since item 109c each new secret's
// rotation is finished, by a confirm or a revert of a secret nobody was shown, from a record that outlives the app
// (`HookSettleStore`), sent again at every `ready` and on a timer until the relay acknowledges it.
import {
  type RandomBytes,
  type RelyingParty,
  DecisionChallenges,
  RemoteChannelError,
  apnsTargetOf,
  apnsTargetOk,
  pushAddressOk,
} from "@manut/remote-channel";
import { DESKTOP_NAME } from "@manut/machine-client";
import { type Keyring, type PairedPhone, RemoteVault } from "./keys";
import { type Session, type Sessions, pageSessions } from "./coreChannel";
import { type Level, OFFERED_LEVELS } from "./levels";
import type { ShellRelayEvents } from "./shellRelay";
import { type LinkState, type RelayProbe, type RelayRoad, type SocketFactory, type Timers, RelayLink, relaySocketUrl } from "./link";
import { PairingDoor, type PairingRole, type PairingView } from "./pairing";
import { DoorKeptError, DoorLink, type DoorShell } from "./door";
import { Roads } from "./roads";
import { LivePlan, liveCounts } from "./live";
import { Projector, askBinding } from "./project";
import { type PushStore, type PushTarget, PushPlan, memoryPushStore, sameTarget } from "./push";
import { askTold, toldReady } from "../lib/askTold";
import { type ChatSources, type MacActions, type NotifyTarget, Server } from "./serve";
import type { MachineViews } from "./views";
import type { MachineSimulators } from "./simulators";
import type { MachineTerminals, RemoteTerminalRow } from "./terminals";
import type { MachineMoves } from "./moves";
import type { MachineFiles } from "./files";
import type { MachineEditors } from "./editors";
import type { MachineWork } from "./work";
import type { MachineManagement } from "./manage";
import type { Challenges, CoreGate } from "./coreGate";
import { machineText } from "./manage";
import {
  type HookAnswer,
  type HookDelivery,
  type HookDesk,
  type HookKind,
  type HookRoad,
  type HookSettle,
  type HookSettleBy,
  type HookSettleStore,
  HOOK_SETTLES_MAX,
  memoryHookSettleStore,
  newHookAsk,
} from "../workflows/hooks";

/** How long the card waits for the relay to answer a `hook` before saying no answer came. */
export const HOOK_ANSWER_MS = 15_000;

/** Item 109c: how long a confirm or a revert the relay has not acknowledged waits, while the link stays up, before it is
 *  sent again. Each wait after it is twice the one before, up to SETTLE_RETRY_MAX_MS. The relay leaves one unanswered past
 *  its hour's allowance of `hook` messages (thirty), or while the server answers that it cannot do it yet (a seal no key
 *  opens now); an hour reaches the next clock hour's allowance, and holds a relay that never answers (one from before
 *  `revert`) to one message an hour for each. */
export const SETTLE_RETRY_MS = 60_000;
export const SETTLE_RETRY_MAX_MS = 60 * 60_000;

/** Item 109c: how a keep whose answer, or whose page, is lost is finished. Nobody was shown a GitHub secret, so the address
 *  goes back to the one before it; a Stripe secret is the one the person pasted from Stripe, so it is confirmed, as one
 *  kept in time is (runner.ts `keepStripeSecret`). */
const settleOf = (kind: HookKind): HookSettleBy => (kind === "github" ? "revert" : "confirm");

export interface RemoteMacDeps {
  readonly keyring: Keyring;
  /** The API origin the app is connected to, or null in Practice. */
  readonly origin: string | null;
  readonly connect: SocketFactory;
  /** Asks the API whether its relay is switched on (its public health answer, fromShell.ts). */
  readonly probe: RelayProbe;
  readonly chats: ChatSources;
  readonly actions: MacActions;
  readonly work?: MachineWork;
  readonly terminals?: MachineTerminals;
  readonly views?: MachineViews;
  /** This Mac's phone simulators for a device with Work (item 110, simulators.ts). */
  readonly simulators?: MachineSimulators;
  readonly moves?: MachineMoves;
  /** A remote lane's files, read only, for a device with Work (item 278h, files.ts). */
  readonly files?: MachineFiles;
  /** Opening a lane or a listed project in an editor on this Mac's screen, for a device with Work and Terminal (item 278k, editors.ts). */
  readonly editors?: MachineEditors;
  readonly manage?: MachineManagement;
  /** The gate in the desktop's Rust core (item 206, coreGate.ts), which the server asks beside its own checks; the desktop
   *  app only. */
  readonly core?: CoreGate;
  now(): number;
  readonly timers?: Timers;
  readonly random?: RandomBytes;
  /** The shell's Tailscale door (item 78f); absent where there is none (a browser, the tests that do not use it). */
  readonly door?: DoorShell;
  /** The shell's local-network door (item 108j, src-tauri/src/local_door.rs); absent where there is none. Its `on` answers
   *  with the private addresses it listens on. */
  readonly localDoor?: DoorShell<string[]>;
  /** Where each phone's push address is kept (item 78d, push.ts); in memory when absent. */
  readonly pushes?: PushStore;
  /** The workflows' side of webhook addresses (item 109, workflows/runner.ts `hookDesk`); absent: deliveries are taken and
   *  start nothing. */
  readonly hooks?: HookDesk;
  /** Item 109c: where the new secrets whose rotation the relay has not said is finished are kept (workflows/hooks.ts); in
   *  memory when absent. */
  readonly settles?: HookSettleStore;
}

/** The local-network road (item 108j), as Settings shows it: off; starting; on at the private addresses the door listens
 *  on; or failed. */
export type LocalRoad = { state: "off" | "starting" | "failed" } | { state: "on"; addresses: string[] };

/** The Tailscale road, as Settings shows it: off; starting; on under the Mac's tailnet name; or failed, with why. */
export type TailscaleRoad = { state: "off" } | { state: "starting" } | { state: "on"; name: string; port: number } | { state: "failed"; why: string };

/** Which of the link's two modes is asked for (item 274): the whole one phones reach this Mac by, or webhooks alone. */
export type RemoteMode = "phones" | "hooks";

/** What the Settings page shows. */
export interface RemoteSnapshot {
  /** Whether phones may reach this Mac: false in the webhook-only mode, whose link is up all the same. */
  readonly on: boolean;
  /** Item 274: the link is up for webhooks alone; absent otherwise. */
  readonly hooksOnly?: true;
  readonly terminals?: readonly RemoteTerminalRow[];
  /** `no_origin`: the app is not connected to an API the page may open a socket to (Practice, or another host). */
  readonly link: LinkState | "no_origin" | "no_keychain";
  readonly pairing: PairingView;
  /** `push`: the phone turned on "Tell me when my Mac needs me", and this Mac keeps its push address. */
  readonly phones: readonly (PairedPhone & { readonly connected: boolean; readonly push: boolean })[];
  readonly tailscale: TailscaleRoad;
  /** Absent in a snapshot made before 108j, which reads as off. */
  readonly local?: LocalRoad;
  /** Item 109: the webhook addresses the relay keeps for this Mac, as its last `ready` listed them while the link is up; null
   *  while the relay takes none (webhooks are off at the server); absent while the link is not up. */
  readonly hooks?: readonly string[] | null;
  /** Item 109b: those of `hooks` whose secret the server can no longer open (its keys changed with no way back to the one
   *  that sealed it), so they turn every delivery away until the person gives them a secret again; absent while there is
   *  none, or while the link is not up. */
  readonly unreadableHooks?: readonly string[];
}

const encoder = new TextEncoder();

type StreamState =
  | { kind: "door" }
  | { kind: "hello" }
  | { kind: "finish"; session: Session }
  | { kind: "open"; channel: Session; deviceId: string }
  | { kind: "dead" };

interface Stream {
  state: StreamState;
  /** The device the relay's `open` named. Never who is speaking (that is the handshake's), but a hello must name it
   *  (item 206e), and it says which streams to end at that device's Unpair while its handshake is still under way. */
  readonly claimed: string;
  /** Frames are read one at a time, in order, and each request is begun in that order and answered before the next is
   *  begun, but for those answered beside the line (`#read`). */
  reading: Promise<void>;
  /** Messages are sent one at a time, in order. */
  sending: Promise<void>;
  /** How many of this session's requests for a simulator's tools are being answered beside its line now (`BESIDE_AT_ONCE`).
   *  Its pictures and listings are not counted (serve.ts `laneOf`). */
  beside: number;
  /** Requests for a simulator's tools that came while all the session's places were taken, in the order they came. Each is
   *  begun when a place is given back, and none once the session has ended. */
  waiting: (() => Promise<void>)[];
}

/** How many of one session's requests for a phone simulator's tools may be answered beside its line at once (item 110a,
 *  serve.ts `laneOf`): a Start, a Shut down and a simulator's opening, of which the phone's card sends one at a time (one
 *  operation at a time). Its listings and pictures take no place (item 110b): the Mac runs one listing at a time for a
 *  session, which every listing the session asks meanwhile shares (serve.ts `#simList`), and reads a view's pictures one
 *  at a time. One more that would be beside the line waits for a place, beside the line still, and is begun only when one
 *  of these has been answered (`#besideLine`): a session never has more of them running than this, however many it sends,
 *  and its line, which answers its `status` and `list`, never waits for them. */
export const BESIDE_AT_ONCE = 4;

const systemTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** The relying party a phone's passkey is bound to: the exact host of the API origin, whose `/app/` the phone runs, so a
 *  passkey made on dev never answers in production (docs/remote-access.md, "Domain"). */
function relyingParty(origin: string): RelyingParty {
  const url = new URL(origin);
  return { id: url.hostname, origin: `${url.protocol}//${url.host}` };
}

export class RemoteMac {
  readonly #deps: RemoteMacDeps;
  readonly #timers: Timers;
  readonly #listeners = new Set<(snapshot: RemoteSnapshot) => void>();
  readonly #streams = new Map<number, Stream>();
  #vault: RemoteVault | null = null;
  /** The roads a phone may take: the relay's link, and the tailnet's door while it is on. */
  #link: Roads | null = null;
  #rpOrigin: string | null = null;
  #tailscale: TailscaleRoad = { state: "off" };
  #local: LocalRoad = { state: "off" };
  #localTurn = 0;
  /** Bumped by each Tailscale start and off, so a start that an off and a newer start overtook settles nothing: it shares
   *  `#generation` and `roads` with the newer one, and its failure would otherwise take the newer door away. */
  #tailscaleTurn = 0;
  #pairing: PairingRole | null = null;
  #server: Server | null = null;
  #challenges: Challenges = new DecisionChallenges();
  /** Who answers each hello and keeps each session (item 206c, coreChannel.ts): the shell in the desktop app, made anew for
   *  each server, else the page with the K its vault holds. */
  #sessions: Sessions | null = null;
  /** Each ask's revision and what each phone was shown, for this app's life: kept across the switch going off and on,
   *  so a phone's revision binds across a reconnect (project.ts). */
  readonly #projector = new Projector();
  readonly #pushes: PushStore;
  /** Which asks were pushed for, or let go by, and when the last push went (push.ts). */
  readonly #pushPlan = new PushPlan(askTold("push"));
  /** Which counts the relay last heard for the iPhone app's Live Activity, and when (item 242, live.ts). */
  readonly #livePlan = new LivePlan();
  /** The next look at the counts, for a change inside the gap or the beat while work goes on. */
  #liveTimer: unknown = null;
  #on = false;
  /** Item 274: the link is on for webhooks alone, and nothing of a phone's rides it. */
  #hooksOnly = false;
  #linkState: LinkState | "no_origin" | "no_keychain" = "stopped";
  #pairingView: PairingView = { phase: "idle" };
  /** Bumped by each turn on or off, so work that awaited across one stops there. */
  #generation = 0;
  #statusTimer: unknown = null;
  /** Item 109: the relay's own link, for webhook addresses, which only it carries. */
  #relay: RelayRoad | null = null;
  /** The relay's last list of addresses while its link is up (see RemoteSnapshot `hooks`). */
  #hooks: readonly string[] | null | undefined = undefined;
  /** Item 109b: the relay's last word on which addresses' secrets the server cannot open, while its link is up. */
  #unreadable: readonly string[] = [];
  /** The card's `hook` waiting for the relay's answer, by address, with the version it named (item 109b): only the answer
   *  that names it ends the wait. */
  readonly #hookWaits = new Map<string, { ask: string; finish: (answer: HookAnswer) => void }>();
  /** Item 109b: by address, the version of the last `hook` the relay kept while its card still waited, which `confirm` (or,
   *  since item 109c, `revert`) names, and its kind. */
  readonly #keptAsks = new Map<string, { ask: string; kind: HookKind }>();
  /** Item 109c: by address, the keeps whose rotation the relay has not said is finished, kept where they outlive the app.
   *  Each that is known to be confirmed or reverted is sent again at every `ready`, before that address's next `hook`, and
   *  on the timer below, until the relay acknowledges it. */
  readonly #settles: HookSettleStore;
  /** Item 109c: the timer that sends them again while the link stays up, and how long its next wait is. */
  #settleTimer: unknown = null;
  #settleWait = SETTLE_RETRY_MS;
  /** Deliveries are handed to the workflows one at a time. */
  #deliveries: Promise<void> = Promise.resolve();

  constructor(deps: RemoteMacDeps) {
    this.#deps = deps;
    this.#timers = deps.timers ?? systemTimers;
    this.#pushes = deps.pushes ?? memoryPushStore();
    this.#settles = deps.settles ?? memoryHookSettleStore();
    this.#finishEarlierLife();
    deps.terminals?.subscribe(() => this.#changed());
    // the asks that opened before the ledger of earlier lives was read are weighed once it is (push.ts `consider`)
    void toldReady().then(() => this.#maybePush());
  }

  /** Whether phones may reach this Mac: the link is up in its whole mode, not the webhook-only one (item 274). */
  get isOn(): boolean {
    return this.#on && !this.#hooksOnly;
  }

  /** Whether the link is on for webhooks alone (item 274). */
  get hooksOnly(): boolean {
    return this.#on && this.#hooksOnly;
  }

  /** For tests: the challenges waiting now. */
  get challenges(): Challenges {
    return this.#challenges;
  }

  get server(): Server | null {
    return this.#server;
  }

  get hostId(): string | null {
    return this.#vault?.identity?.hostId ?? null;
  }

  snapshot(): RemoteSnapshot {
    const connected = this.#connected();
    const book = this.#pushes.read();
    return {
      on: this.isOn,
      ...(this.hooksOnly ? { hooksOnly: true } : {}),
      terminals: this.#deps.terminals?.list() ?? [],
      link: this.#linkState,
      pairing: this.#pairingView,
      phones: (this.#vault?.phones() ?? []).map((p) => ({ ...p, connected: connected.has(p.id), push: p.id in book })),
      tailscale: this.#tailscale,
      local: this.#local,
      ...(this.#hooks !== undefined ? { hooks: this.#hooks } : {}),
      ...(this.#unreadable.length > 0 ? { unreadableHooks: this.#unreadable } : {}),
    };
  }

  /** Item 109: asks the relay to keep webhook address `id` with `secret`, and answers what it said. Only while the relay's link
   *  is up and the relay takes addresses. `ask` is this keep's own version (item 109b), which the relay's answer names, and
   *  which the caller's `confirm` names once its secret was shown; one is made when the caller names none.
   *
   *  Item 109c: a keep whose caller names its version is a new secret beside the one before it, and is recorded until its
   *  rotation is finished (`HookSettleStore`): by its caller's `confirm` or `revert`, or, when its answer is lost (no
   *  answer in time, the link gone, `hook_failed`), as its kind is (`settleOf`), since the server may have kept it all the
   *  same. A keep the relay refused (`hooks_off`, `hook_limit`, `hook_taken`), or that was never sent, left nothing to
   *  finish. A keep that names no version is an address's first secret (runner.ts `makeHook`), with nothing before it. */
  keepHook(id: string, kind: HookKind, secret: string, ask?: string): Promise<HookAnswer> {
    const relay = this.#relay;
    if (!relay?.isReady || this.#hooks === undefined) return Promise.resolve("down");
    if (this.#hooks === null) return Promise.resolve("hooks_off");
    const version = ask ?? newHookAsk();
    return new Promise((resolve) => {
      // What the relay has not acknowledged for this address goes first (items 109b, 109c), so a secret a confirm names is
      // settled before this one replaces it, and is the one kept beside it; the relay handles them in the order they came.
      this.#sendSettles(id);
      // A second ask for the same address ends the first's wait, which finishes that one as its kind is. The version kept
      // last stays the one a confirm may name until this one is kept (CodeRabbit on #161): one refused leaves the secret
      // kept before it as the server holds it.
      this.#hookWaits.get(id)?.finish("timeout");
      if (ask !== undefined) this.#putSettle(id, { ask, kind });
      let timer: unknown = null;
      let sent = false;
      const finish = (answer: HookAnswer) => {
        if (this.#hookWaits.get(id)?.finish !== finish) return;
        this.#hookWaits.delete(id);
        if (timer !== null) this.#timers.clear(timer);
        if (answer === "kept") this.#keptAsks.set(id, { ask: version, kind });
        if (ask !== undefined) this.#afterKeep(id, ask, kind, answer, sent);
        resolve(answer);
      };
      this.#hookWaits.set(id, { ask: version, finish });
      timer = this.#timers.set(() => finish("timeout"), HOOK_ANSWER_MS);
      sent = relay.keepHook(id, kind, secret, version);
      if (!sent) finish("down");
    });
  }

  /** Item 109: lets webhook address `id` go at the relay now while its link is up; otherwise its next `ready` does. Nothing
   *  of its secrets is left to finish (item 109c): the server forgets them with it. */
  dropHook(id: string): boolean {
    this.#keptAsks.delete(id);
    this.#dropSettles(id, () => true);
    // item 271d: false says the link was down, so the relay lets the address go at its next `ready` instead
    return this.#relay?.dropHook(id) ?? false;
  }

  /** Item 109b: the person was shown the new secret the relay kept for address `id` under version `ask`; see HookRoad
   *  `confirm`. Only the version of the last `hook` kept in time is sent (CodeRabbit on #161): the caller names its own
   *  keep, so one that showed an older secret settles nothing a later keep replaced it with. It is kept until the relay
   *  says `confirmed` (item 109c, `#decide`), across a quit too. */
  confirmHook(id: string, ask: string): void {
    this.#settleKept(id, ask, "confirm");
  }

  /** Item 109c: nobody was shown the new secret the relay kept for address `id` under version `ask`; see HookRoad `revert`.
   *  Guarded and kept as `confirmHook` is, and at most one of the two is done for a keep. */
  revertHook(id: string, ask: string): void {
    this.#settleKept(id, ask, "revert");
  }

  #settleKept(id: string, ask: string, by: HookSettleBy): void {
    const kept = this.#keptAsks.get(id);
    if (kept?.ask !== ask) return;
    this.#keptAsks.delete(id);
    this.#decide(id, { ask, kind: kept.kind, by });
  }

  /** The road the Workflows card asks the relay through (item 109). */
  hookRoad(): HookRoad {
    return {
      keep: (id, kind, secret, ask) => this.keepHook(id, kind, secret, ask),
      drop: (id) => this.dropHook(id),
      confirm: (id, ask) => this.confirmHook(id, ask),
      revert: (id, ask) => this.revertHook(id, ask),
    };
  }

  /** Item 109c: what the answer to a keep that named its version leaves to finish. Kept in time: its caller confirms or
   *  reverts it now, and the address's keeps before it have nothing left to do, since the server holds this one's version
   *  and the secret before them all beside it. Refused, or never sent: the server kept nothing of it. Anything else may
   *  have come after the server kept it, so it is finished as its kind is. */
  #afterKeep(id: string, ask: string, kind: HookKind, answer: HookAnswer, sent: boolean): void {
    if (answer === "kept") this.#dropSettles(id, (settle) => settle.ask !== ask);
    else if (!sent || answer === "hooks_off" || answer === "hook_limit" || answer === "hook_taken") this.#dropSettles(id, (settle) => settle.ask === ask);
    else this.#decide(id, { ask, kind, by: settleOf(kind) });
  }

  /** Item 109c: keeps an earlier life of the app left without knowing how to finish them (their answer, or the page that
   *  would have shown their secret, went with it) are finished as their kind is, once, as this Mac is made. */
  #finishEarlierLife(): void {
    const all = this.#settles.read();
    const open = Object.values(all).flat().filter((settle) => settle.by === undefined);
    for (const settle of open) settle.by = settleOf(settle.kind);
    if (open.length > 0) this.#settles.write(all);
  }

  /** Item 109c: records `settle` for address `id`, in its place if its version is there already, else after the others. */
  #putSettle(id: string, settle: HookSettle): void {
    const all = this.#settles.read();
    const list = all[id] ?? [];
    const at = list.findIndex((s) => s.ask === settle.ask);
    if (at === -1) list.push(settle);
    else list[at] = settle;
    all[id] = list.slice(-HOOK_SETTLES_MAX);
    this.#settles.write(all);
  }

  /** Item 109c: a keep of address `id` is to be finished as `settle.by` says: recorded, sent now while the link is up, and
   *  sent again until the relay acknowledges it. */
  #decide(id: string, settle: HookSettle): void {
    this.#putSettle(id, settle);
    this.#sendSettle(id, settle);
    this.#armSettleRetry();
  }

  /** Item 109c: forgets the keeps of address `id` that `which` picks; the timer stops once nothing is left to send. */
  #dropSettles(id: string, which: (settle: HookSettle) => boolean): void {
    const all = this.#settles.read();
    const list = all[id];
    if (list === undefined) return;
    const left = list.filter((settle) => !which(settle));
    if (left.length === list.length) return;
    if (left.length > 0) all[id] = left;
    else delete all[id];
    this.#settles.write(all);
    if (!this.#anyDecided()) this.#stopSettleRetry();
  }

  #anyDecided(): boolean {
    return Object.values(this.#settles.read()).some((list) => list.some((settle) => settle.by !== undefined));
  }

  #sendSettle(id: string, settle: HookSettle): void {
    if (settle.by === "confirm") this.#relay?.confirmHook(id, settle.ask);
    else if (settle.by === "revert") this.#relay?.revertHook(id, settle.ask);
  }

  /** Item 109c: sends each keep known to be confirmed or reverted, of address `only` or of every address, once, in the order
   *  they were kept. */
  #sendSettles(only?: string): void {
    for (const [id, list] of Object.entries(this.#settles.read())) {
      if (only === undefined || id === only) for (const settle of list) this.#sendSettle(id, settle);
    }
  }

  /** Item 109c: while the link is up and the relay takes addresses, one timer sends again whatever it has not acknowledged:
   *  first after SETTLE_RETRY_MS, then after twice as long each time, up to SETTLE_RETRY_MAX_MS. It stops when nothing is
   *  left, and with the link; the next `ready` sends each once and starts the waits over, so however long the Mac was away
   *  it sends one of each, not one for every wait it missed. */
  #armSettleRetry(): void {
    if (this.#settleTimer !== null || !this.#relay?.isReady || !this.#hooks || !this.#anyDecided()) return;
    const wait = this.#settleWait;
    this.#settleTimer = this.#timers.set(() => {
      this.#settleTimer = null;
      this.#settleWait = Math.min(wait * 2, SETTLE_RETRY_MAX_MS);
      this.#sendSettles();
      this.#armSettleRetry();
    }, wait);
  }

  #stopSettleRetry(): void {
    if (this.#settleTimer !== null) this.#timers.clear(this.#settleTimer);
    this.#settleTimer = null;
    this.#settleWait = SETTLE_RETRY_MS;
  }

  /** The relay's answer to a `hook`. A `kept` one adds its address to the relay's list as this page holds it (item 109a):
   *  the list otherwise changes only at a `ready`, so a card whose address was made, or given Stripe's secret, a moment ago
   *  read as lost at the server, and one who followed its advice stopped a working address. The workflows hear the list
   *  again, so a binding whose answer came after its card stopped waiting is marked kept too.
   *
   *  A `kept` that comes for an address the workflows no longer keep is let go at once (item 109b): a new address whose
   *  answer came after the card stopped waiting was forgotten here, and nobody holds the secret it was kept with. Left, it
   *  would stay at the server until the next `ready`.
   *
   *  Only the answer that names the waiting ask's version ends that wait (item 109b): one that came late for an earlier
   *  ask is not taken as this one's, or the card would show a secret the server may not keep. An answer naming no
   *  version, which only a relay from before item 109b gives, is that relay's answer to the ask waiting. And a `kept` does not take
   *  the address off the list of those whose card asks for a secret: the relay does, once the Mac confirms the person was
   *  shown the new one, since a late one showed nobody anything. */
  #onHookAnswer(id: string, answer: HookAnswer, ask: string | null): void {
    const listed = this.#hooks;
    const desk = this.#deps.hooks;
    if (answer === "kept" && desk && !desk.wanted().has(id)) {
      this.#relay?.dropHook(id);
    } else if (answer === "kept" && !!listed && !listed.includes(id)) {
      this.#hooks = [...listed, id];
      desk?.listed(this.#hooks);
      this.#changed();
    }
    // An answer that names no version comes only from a relay older than item 109b, which names none for any ask, so it is
    // taken as that relay's answer to the ask waiting, as it was then: otherwise every keep would wait its 15 seconds out
    // while the server replaced the secret (CodeRabbit on #161). A relay of now names the version of every answer to a
    // `hook` that named one, and this Mac names one in every `hook`.
    const wait = this.#hookWaits.get(id);
    if (wait !== undefined && (ask === null || wait.ask === ask)) wait.finish(answer);
  }

  /** Items 109b, 109c: the relay has done what it can with a confirm or a revert, which is sent no more. */
  #onSettled(id: string, ask: string, by: HookSettleBy): void {
    this.#dropSettles(id, (settle) => settle.ask === ask && settle.by === by);
  }

  /** Item 109b: the relay's whole list of addresses whose secret the server cannot open, at a `ready` and when it changes. */
  #onUnreadable(ids: readonly string[]): void {
    this.#unreadable = ids;
    this.#changed();
  }

  /** The relay's list at a `ready`: an address the workflows no longer keep is let go there, then the workflows hear the list.
   *  Each confirm or revert the relay has not acknowledged is sent again, once (items 109b, 109c), and the timer's waits
   *  start over; one for an address it no longer lists has nothing left to finish. */
  #onHooks(ids: readonly string[] | null): void {
    this.#hooks = ids;
    const desk = this.#deps.hooks;
    if (ids && desk) {
      const wanted = desk.wanted();
      for (const id of ids) if (!wanted.has(id)) this.#relay?.dropHook(id);
    }
    if (ids) {
      for (const id of Object.keys(this.#settles.read())) if (!ids.includes(id)) this.#dropSettles(id, () => true);
      this.#stopSettleRetry();
      this.#sendSettles();
      this.#armSettleRetry();
    }
    desk?.listed(ids);
    this.#changed();
  }

  /** One delivery: handed to the workflows after the ones before it, and `taken` once they are done with it, started or
   *  skipped. A delivery the workflows could not handle is taken all the same: it was noted before anything started, so
   *  sending it again would start nothing. */
  #onDelivery(relay: RelayRoad, delivery: HookDelivery): void {
    const desk = this.#deps.hooks;
    this.#deliveries = this.#deliveries.then(async () => {
      try {
        await desk?.deliver(delivery);
      } catch {
        // kept as taken: see above
      }
      relay.taken(delivery.hook, delivery.id);
    });
  }

  #endHookWaits(): void {
    for (const { finish } of [...this.#hookWaits.values()]) finish("down");
  }

  subscribe(listener: (snapshot: RemoteSnapshot) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #changed(): void {
    const snapshot = this.snapshot();
    for (const listener of this.#listeners) listener(snapshot);
    this.#server?.publishStatus();
  }

  /** Reads the paired phones without making anything, for the page while the switch is off. */
  async loadPhones(): Promise<void> {
    if (this.#on) return;
    this.#hold(await RemoteVault.open(this.#deps.keyring, false));
    this.#changed();
  }

  /** The switch went on, after consent: the relay key is made the first time, and the socket opens. `hooks` is the
   *  webhook-only mode (item 274), after its own consent: the same link, carrying webhook addresses and their deliveries
   *  and nothing of a phone's. No phone is let in (the relay hears no device, and revokes those it still lists at
   *  `ready`), the Mac tells it it is off, so it turns every phone away, nothing is pushed, nothing can be paired, no
   *  other road opens and a stream the relay opens anyway is closed at once. Turning on in the other mode while on ends
   *  the link and starts it again in that one. */
  async turnOn(mode: RemoteMode = "phones"): Promise<void> {
    const hooksOnly = mode === "hooks";
    if (this.#on && this.#hooksOnly === hooksOnly) return;
    if (this.#on) {
      this.turnLocalOff();
      this.#stop();
    }
    this.#on = true;
    this.#hooksOnly = hooksOnly;
    const generation = ++this.#generation;
    // Where the page may not reach the relay (Practice, another host), nothing could connect, so no key is made either.
    if (!this.#deps.origin || relaySocketUrl(this.#deps.origin, "A".repeat(43)) === null) {
      this.#linkState = "no_origin";
      this.#changed();
      return;
    }
    // The shell's own switch goes on first: until then it makes no key and gives no K.
    const vault = await this.#deps.keyring
      .setSwitch(true, this.#deps.origin)
      .then(() => RemoteVault.open(this.#deps.keyring, true))
      .catch(() => null);
    if (generation !== this.#generation) return;
    if (!vault?.identity) {
      // No keychain (not macOS, the browser preview) or one that refused: nothing can be kept, so nothing is opened.
      this.#linkState = "no_keychain";
      this.#changed();
      return;
    }
    this.#hold(vault);
    const identity = vault.identity;
    const origin = this.#deps.origin;
    const url = identity && origin ? relaySocketUrl(origin, identity.hostId) : null;
    if (!origin || !url) {
      this.#linkState = "no_origin";
      this.#changed();
      return;
    }
    const rp = relyingParty(origin);
    // In the desktop app the shell issues and checks every passkey challenge (item 206b, coreGate.ts `shellChallenges`), told
    // this origin first so it checks each answer against this relying party; elsewhere the page keeps its own, as before.
    this.#challenges = this.#deps.core?.challenges?.() ?? new DecisionChallenges(this.#deps.random ? { random: this.#deps.random } : {});
    // In the desktop app the shell holds K and every session (item 206c, coreGate.ts `shellSessions`), ending what an
    // earlier server held; elsewhere the page answers with the K its vault holds, as before.
    this.#sessions = this.#deps.core?.sessions?.(!hooksOnly) ?? pageSessions(() => this.#vault?.identity?.hostId ?? null, (id) => this.#vault?.secretFor(id));
    const link = new Roads({
      onOpen: (stream, device) => this.#onOpen(stream, device),
      onFrame: (stream, payload) => this.#onFrame(stream, payload),
      onClose: (stream) => this.#onClose(stream),
      onSession: (stream, device, session) => this.#onSession(stream, device, session),
      onMessage: (stream, message) => this.#onMessage(stream, message),
    });
    const relayEvents: ShellRelayEvents = {
        ...link.eventsFor("relay"),
        onState: (state) => {
          this.#linkState = state;
          // the relay's list of addresses holds only while its link is up, and so does the timer that sends again what it
          // has not acknowledged (item 109c): the next `ready` sends it
          if (state !== "ready") {
            this.#hooks = undefined;
            this.#unreadable = [];
            this.#stopSettleRetry();
            this.#endHookWaits();
          }
          this.#changed();
          // Item 242: the counts changed while the link was down, or the beat came due, are sent now that it is up,
          // after the tokens `ready` handed the relay again.
          if (state === "ready") this.#maybeLive();
        },
        onPushGone: (device, kind) => this.#pushGone(device, kind),
        onActivityRefused: () => this.#liveRefused(),
        onHooks: (ids) => this.#onHooks(ids),
        onDelivery: (delivery) => this.#onDelivery(relay, delivery),
        onHookAnswer: (id, answer, ask) => this.#onHookAnswer(id, answer, ask),
        onConfirmed: (id, ask) => this.#onSettled(id, ask, "confirm"),
        onReverted: (id, ask) => this.#onSettled(id, ask, "revert"),
        onUnreadable: (ids) => this.#onUnreadable(ids),
    };
    // In the desktop app the shell holds the relay's socket (item 206d, shellRelay.ts): it signs the hello, answers every
    // phone's session and outlives a reload of this page. Elsewhere the page dials the relay itself, as before.
    const relay: RelayRoad = this.#deps.core?.relay?.(mode, relayEvents) ?? new RelayLink({
      url,
      identity,
      connect: this.#deps.connect,
      probe: this.#deps.probe,
      timers: this.#timers,
      events: relayEvents,
    });
    link.setRoad("relay", relay);
    this.#relay = relay;
    this.#link = link;
    this.#rpOrigin = rp.origin;
    if (hooksOnly) {
      // Item 274: no device is allowed, so the relay's `ready` list of devices is revoked and no phone token opens there;
      // no push address or token is handed over, no server answers a phone and no pairing door is made. "off" is what the
      // relay turns a phone away with, and it still hands this socket every delivery.
      link.setPresence("off", Math.floor(this.#deps.now() / 1000));
      link.start();
      this.#changed();
      return;
    }
    for (const [id, hash] of vault.tokenHashes()) link.allowDevice(id, hash);
    // Each paired phone's push address or APNs token goes to the relay with its device; that of a phone no longer paired
    // goes.
    const book = this.#pushes.read();
    for (const id of Object.keys(book)) if (!vault.has(id)) delete book[id];
    this.#pushes.write(book);
    for (const [id, target] of Object.entries(book)) {
      if (typeof target === "string") link.setWebPush(id, target);
      else link.setApnsToken(id, target);
    }
    // Asks open as the switch turns on are not pushed for: the person is at the Mac.
    this.#pushPlan.seed(this.#openAsks());
    this.#server = new Server({
      chats: this.#deps.chats,
      actions: this.#deps.actions,
      challenges: this.#challenges,
      phones: vault,
      rp,
      now: () => this.#deps.now(),
      push: (deviceId, message) => this.#push(deviceId, message),
      projector: this.#projector,
      notify: (deviceId, endpoint) => this.#notify(deviceId, endpoint),
      work: this.#deps.work ? { ...this.#deps.work, status: async () => {
        const status = await this.#deps.work!.status();
        const pairing = this.#pairingView;
        return { ...status, tailscale: this.#tailscale.state, roads: { relay: this.#linkState === "ready", tailnet: this.#tailscale.state === "on", local: this.#local.state === "on" },
          pairing: pairing.phase === "showing" ? { phase: pairing.phase, link: pairing.link, expiresAt: pairing.expiresAt } : { phase: pairing.phase } };
      } } : undefined,
      terminals: this.#deps.terminals,
      views: this.#deps.views,
      simulators: this.#deps.simulators,
      files: this.#deps.files,
      editors: this.#deps.editors,
      revoke: (deviceId) => this.unpair(deviceId),
      manage: this.#deps.manage,
      devices: {
        connections: () => vault.phones().map((p) => ({ id: p.id, name: machineText(p.name), grant: p.grant, lastSeen: p.lastSeen ?? p.pairedAt })),
        setLevel: async (id, grant, may) => {
          const setting = vault.setLevel(id, grant, may);
          // A narrower grant is held at once, so a terminal it no longer allows closes now, not at the next thing the shell
          // prints or the device types.
          this.#changed();
          try { await setting; } finally { this.#changed(); }
        },
        pairCode: async (may) => {
          if (may() || !await this.#pairing?.start(may)) return null;
          const view = this.#pairingView;
          return view.phase === "showing" ? { phase: view.phase, link: view.link, expiresAt: view.expiresAt } : null;
        },
        pairAllow: async (digits, grant, may) => !may() && (await this.#pairing?.typeCode(digits, grant, may)) === true,
      },
      timers: this.#timers,
      // A move over the relay is held to the relay's limit: the machine reads the road its own roads table says, never the client.
      moves: this.#deps.moves,
      road: (_device, session) => {
        const road = this.#link?.roadOf(Number(session));
        return road === "local" || road === "door" ? "door" : road === "relay" ? "relay" : null;
      },
      pushSession: (device, session, message) => {
        const stream = Number(session), s = this.#streams.get(stream);
        if (s?.state.kind === "open" && s.state.deviceId === device) return this.#send(stream, s, message);
      },
      core: this.#deps.core,
    });
    const tailnet = () => (this.#tailscale.state === "on" ? this.#tailscale.name : null);
    const onView = (view: PairingView) => {
      this.#pairingView = view;
      this.#changed();
    };
    // In the desktop app the shell pairs a phone (item 206h, shellPairing.ts): it reads the pairing door's stream on every road
    // and makes K, and the page is told only what it draws. Elsewhere the page pairs itself, as before.
    this.#pairing = this.#deps.core?.pairing?.({
      vault,
      allowDevice: (id, hash) => link.allowDevice(id, hash),
      revokeDevice: (id) => link.revokeDevice(id),
      tailnet,
      onView,
      onPaired: () => this.#changed(),
    }) ?? new PairingDoor({
      hostId: identity.hostId,
      appUrl: `${rp.origin}/app/`,
      rp,
      vault,
      allowDevice: (id, hash) => link.allowDevice(id, hash),
      revokeDevice: (id) => link.revokeDevice(id),
      sendFrame: (stream, payload) => void link.sendFrame(stream, payload),
      closeStream: (stream) => this.#endStream(stream),
      now: () => this.#deps.now(),
      timers: this.#timers,
      ...(this.#deps.random ? { random: this.#deps.random } : {}),
      tailnet,
      onView,
      onPaired: () => this.#changed(),
    });
    link.setPresence("available", Math.floor(this.#deps.now() / 1000));
    link.start();
    const statusTick = () => {
      if (!this.#on || generation !== this.#generation) return;
      this.#server?.publishStatus();
      this.#statusTimer = this.#timers.set(statusTick, 5_000);
    };
    this.#statusTimer = this.#timers.set(statusTick, 5_000);
    this.#changed();
  }

  /** The switch went off: the pairing ends, every channel and challenge with it, the journals are dropped and the socket
   *  closes. The paired phones stay paired, so turning it on again needs no new pairing. */
  turnOff(): void {
    this.turnLocalOff();
    if (!this.#on) return;
    this.#stop();
    // The shell's switch goes off too: no K, no signature and no new phone until it is turned on again.
    void this.#deps.keyring.setSwitch(false).catch(() => undefined);
    this.#changed();
  }

  /** Everything `turnOff` ends but the shell's switch, which a change of mode (item 274) turns on again at once: turned off
   *  there, its write could land after the new mode's turn on and leave the shell refusing to sign the hello. */
  #stop(): void {
    this.#on = false;
    this.#hooksOnly = false;
    this.#generation += 1;
    if (this.#statusTimer !== null) this.#timers.clear(this.#statusTimer);
    this.#statusTimer = null;
    if (this.#liveTimer !== null) this.#timers.clear(this.#liveTimer);
    this.#liveTimer = null;
    this.#livePlan.reset();
    this.#pairing?.cancel();
    this.#pairing = null;
    for (const stream of [...this.#streams.keys()]) this.#endStream(stream);
    this.#server?.clear();
    this.#server = null;
    this.#challenges = new DecisionChallenges();
    // The shell's sessions end here too, not only when the next server begins (item 206e): a handshake the page has
    // forgotten must not keep its place in the shell's table while the switch is off or the mode changes.
    this.#sessions?.reset();
    this.#sessions = null;
    const link = this.#link;
    this.#link = null;
    this.#relay = null;
    this.#hooks = undefined;
    this.#unreadable = [];
    this.#stopSettleRetry();
    this.#endHookWaits();
    if (link) {
      // The relay turns phones away with "off" rather than "offline" while the socket closes.
      link.setPresence("off", Math.floor(this.#deps.now() / 1000));
      link.stop();
    }
    this.#linkState = "stopped";
    this.#tailscale = { state: "off" };
    this.#pairingView = { phase: "idle" };
  }

  /** The Tailscale road switched on, after its own consent: only while the main switch is on, the shell's door starts
   *  and Tailscale serves it, and it is told the same devices and state the relay is. A door that did not start says why. */
  async turnTailscaleOn(): Promise<boolean> {
    const roads = this.#link;
    const hostId = this.hostId;
    const origin = this.#rpOrigin;
    if (!this.isOn || !roads || !hostId || !origin) return false;
    if (!this.#deps.door) {
      this.#tailscale = { state: "failed", why: "no door here" };
      this.#changed();
      return false;
    }
    if (roads.has("door")) return true;
    const generation = this.#generation;
    const turn = ++this.#tailscaleTurn;
    this.#tailscale = { state: "starting" };
    this.#changed();
    const door = new DoorLink({ shell: this.#deps.door, hostId, origin, events: roads.eventsFor("door") });
    // The road is in place before the door opens (item 206g): a door a reload of this page left running hands back its
    // phones' sessions with its answer, and the host answers each at once, down this road.
    roads.setRoad("door", door);
    try {
      const served = await door.open();
      // Turned off, or the switch went, while it opened: whatever did so took the road away, which stopped the door.
      if (turn !== this.#tailscaleTurn || generation !== this.#generation || this.#link !== roads || this.#tailscale.state !== "starting") return false;
      this.#tailscale = { state: "on", name: served.name, port: served.port };
      this.#announceRoad();
    } catch (e) {
      if (turn !== this.#tailscaleTurn || generation !== this.#generation || this.#link !== roads || this.#tailscale.state !== "starting") return false;
      // A refused reuse leaves the door and its phones' sessions running; only a door this turn started is stopped.
      if (e instanceof DoorKeptError) door.keep();
      roads.removeRoad("door");
      this.#tailscale = { state: "failed", why: e instanceof Error ? e.message : String(e) };
    }
    this.#changed();
    return this.#tailscale.state === "on";
  }

  /** The `road` message (item 78f-2c) for `deviceId`: the Mac's tailnet name and the door's port while the Tailscale road is
   *  on, else none, so a phone tries the tailnet first only while it can work. A tailnet name is no secret: turning on
   *  HTTPS for a tailnet publishes it in public certificate logs. A paired desktop also hears `local`, where this machine's
   *  local door listens or null (item 108j); a phone never does, since only the desktop's shell can dial that road and the
   *  design gives the address to a paired desktop alone. Which one a device is, is the name it paired by (`DESKTOP_NAME`). */
  #road(deviceId: string): Record<string, unknown> {
    const road = this.#tailscale;
    const base = road.state === "on" ? { t: "road", name: road.name, port: road.port } : { t: "road", name: null };
    const desktop = this.#vault?.phones().some((p) => p.id === deviceId && p.name === DESKTOP_NAME) ?? false;
    return desktop ? { ...base, local: this.#local.state === "on" ? this.#local.addresses : null } : base;
  }

  /** Every open session hears the road as it is now, each as its device may. */
  #announceRoad(): void {
    for (const [stream, s] of this.#streams) if (s.state.kind === "open") void this.#send(stream, s, this.#road(s.state.deviceId));
  }

  /** The Tailscale road switched off: every stream that came by it closes, Tailscale stops serving the door, and the
   *  relay's road goes on as it was. */
  turnTailscaleOff(): void {
    this.#tailscaleTurn += 1;
    this.#link?.removeRoad("door");
    if (this.#tailscale.state !== "off") {
      // a door that failed to start may still have been left half made: off is asked of the shell either way
      if (!this.#link?.has("door")) void this.#deps.door?.off().catch(() => undefined);
    }
    const was = this.#tailscale.state;
    this.#tailscale = { state: "off" };
    if (was === "on") this.#announceRoad();
    this.#changed();
  }

  /** The local-network road switched on, after its own consent (item 108j, R9): only while the main switch is on, and only
   *  where the shell has a door. The shell opens the door on this machine's private addresses and is told the same devices
   *  and state the relay is; a session that comes by it is served exactly as one by the relay, by the same server, which reads
   *  each device's level from the channel and never from the road. Until this is asked for, no door is made. */
  async turnLocalOn(): Promise<boolean> {
    const roads = this.#link, hostId = this.hostId, origin = this.#rpOrigin, shell = this.#deps.localDoor;
    if (!this.isOn || !roads || !hostId || !origin) return false;
    if (!shell) {
      this.#local = { state: "failed" };
      this.#changed();
      return false;
    }
    if (this.#local.state === "on") return true;
    if (this.#local.state === "starting") return false;
    const turn = ++this.#localTurn;
    this.#local = { state: "starting" };
    this.#changed();
    const door = new DoorLink({ shell, hostId, origin, events: roads.eventsFor("local") });
    // In place before the door opens, as the tailnet's door is (item 206g): a reload's sessions come with the answer.
    roads.setRoad("local", door);
    try {
      const addresses = await door.open();
      // Off already queued shell.off after this on, even when the IPC reply is still pending, and took the road away.
      if (turn !== this.#localTurn || this.#link !== roads) return false;
      this.#local = { state: "on", addresses };
      this.#announceRoad();
    } catch {
      if (turn === this.#localTurn) {
        this.#local = { state: "failed" };
        // Taking the road away stops the door, which asks the shell to close it.
        if (this.#link?.has("local")) this.#link.removeRoad("local");
        else void shell.off().catch(() => undefined);
      }
    }
    this.#changed();
    return this.#local.state === "on";
  }

  /** The local-network road switched off, or taken with the main switch: every stream that came by it closes, and the shell
   *  closes every socket its door holds, the ones still waiting for a hello too. Whatever the road was doing, an `on` still
   *  under way is voided, and the shell is asked to close after it. */
  turnLocalOff(): void {
    ++this.#localTurn;
    const was = this.#local.state;
    this.#local = { state: "off" };
    if (this.#link?.has("local")) this.#link.removeRoad("local");
    else if (was !== "off") void this.#deps.localDoor?.off().catch(() => undefined);
    if (was === "on") this.#announceRoad();
    this.#changed();
  }

  async startPairing(): Promise<boolean> {
    return (await this.#pairing?.start()) ?? false;
  }

  cancelPairing(): void {
    this.#pairing?.cancel();
  }

  typeCode(code: string): Promise<boolean> {
    return this.#pairing?.typeCode(code) ?? Promise.resolve(false);
  }

  /** Unpairs a phone, on the Mac's own side first and before anything awaits: its K and passkey go from the page (so no
   *  new session of it opens and nothing it asks is served), every stream of it closes, its challenges go, and the relay
   *  is told `revoke` now or at its next `ready`; then the keychain forgets it. A relay that ignores the revoke gets that
   *  phone nothing, even while the keychain write waits. */
  async unpair(id: string): Promise<void> {
    const vault = this.#vault ?? (await RemoteVault.open(this.#deps.keyring, false));
    if (!this.#vault) this.#hold(vault);
    // `remove` forgets the phone in the page before its first await, which ends its streams (`#dropDevice`).
    const removing = vault.remove(id);
    this.#dropDevice(id);
    this.#link?.revokeDevice(id);
    try {
      await removing;
    } finally {
      this.#changed();
    }
  }

  /** Sets what a paired phone may do from afar, from Settings: Watch, Answer or Work. Serving reads each phone's level
   *  from the vault at every request, so it applies
   *  to that phone's next request on any session it has open; a narrower level is held before the keychain write is
   *  awaited (keys.ts). */
  async setLevel(id: string, level: Level): Promise<void> {
    if (!OFFERED_LEVELS.includes(level)) throw new Error("not_offered");
    const vault = this.#vault ?? (await RemoteVault.open(this.#deps.keyring, false));
    if (!this.#vault) this.#hold(vault);
    const setting = vault.setLevel(id, { level, terminal: false, manage: false });
    // Shown at once: a narrower level is already held.
    this.#changed();
    try {
      await setting;
    } finally {
      this.#changed();
    }
  }

  /** Only the local Settings screen can bootstrap Manage; a remote grant always passes the manager's ceiling. */
  async setManage(id: string, on: boolean): Promise<void> {
    const vault = this.#vault ?? (await RemoteVault.open(this.#deps.keyring, false));
    if (!this.#vault) this.#hold(vault);
    const grant = vault.grant(id);
    if (!grant || grant.level !== "work") throw new Error("not_offered");
    const setting = vault.setLevel(id, { ...grant, manage: on });
    this.#changed();
    try { await setting; } finally { this.#changed(); }
  }

  /** Only the local Settings screen gives Terminal, to a connection that already holds Work: a connection with Manage can
   *  give it only up to what it holds itself (`mayGive`). Off closes that device's open terminals at once. */
  async setTerminal(id: string, on: boolean): Promise<void> {
    const vault = this.#vault ?? (await RemoteVault.open(this.#deps.keyring, false));
    if (!this.#vault) this.#hold(vault);
    const grant = vault.grant(id);
    if (!grant || grant.level !== "work") throw new Error("not_offered");
    const setting = vault.setLevel(id, { ...grant, terminal: on });
    this.#changed();
    try { await setting; } finally { this.#changed(); }
  }

  /** Close, from the machine's own window. The person's press is the only way in, and the device is told why. */
  closeTerminal(id: string): Promise<void> { return this.#deps.terminals?.close(id, "machine") ?? Promise.resolve(); }

  /** Keeps the vault the page reads its phones from, and ends a phone's sessions the moment the vault forgets it, by
   *  Unpair or by a pairing cancelled while the keychain wrote. */
  #hold(vault: RemoteVault): void {
    this.#vault = vault;
    vault.onRemoved = (id) => this.#dropDevice(id);
  }

  /** Ends everything of a device on the Mac's side: every stream it has open or under way, its challenges, what it
   *  watched. Its chats close at once (`unpaired`), where a stream that only dropped holds them (`left`, item 278a). */
  #dropDevice(id: string): void {
    for (const [stream, s] of this.#streams) {
      if ((s.state.kind === "open" && s.state.deviceId === id) || s.claimed === id) this.#endStream(stream);
    }
    this.#challenges.revoke(id);
    this.#server?.unpaired(id);
    this.#projector.forgetDevice(id);
    // Its push address goes too; the relay's `revoke`, sent by whoever forgot it, deletes it there.
    this.#forgetPush(id);
  }

  /** The store changed: phones watching a chat hear what moved, phones away from it are woken for a new ask, and the
   *  iPhone app's Live Activity hears the counts (item 242). */
  publish(): void {
    this.#server?.publish();
    this.#maybePush();
    this.#maybeLive();
  }

  /** Every device with a session open now, by either road. */
  #connected(): Set<string> {
    return new Set([...this.#streams.values()].flatMap((s) => (s.state.kind === "open" ? [s.state.deviceId] : [])));
  }

  /** Every ask waiting on the person now, in every chat, as `askBinding` names it. */
  #openAsks(): string[] {
    return this.#deps.chats.list().flatMap((chat) => chat.items.flatMap((item) => (item.kind !== "message" && item.open ? [askBinding(chat.key, item.id)] : [])));
  }

  /** An ask opened: when no paired phone has a session open, the relay is asked to wake every paired phone with a push
   *  address, at most once for each ask and never twice within `PUSH_GAP_MS` (push.ts). */
  #maybePush(): void {
    const link = this.#link;
    const vault = this.#vault;
    if (!this.isOn || !link || !vault) return;
    const devices = Object.keys(this.#pushes.read()).filter((id) => vault.has(id));
    const canPush = devices.length > 0 && this.#connected().size === 0;
    if (this.#pushPlan.consider(this.#openAsks(), this.#deps.now(), canPush)) link.push(devices);
  }

  /** The relay did not take the last counts, or their push did not go out (item 242): they go again later (live.ts
   *  `refused`), so an end that did not reach the phone is sent once more. */
  #liveRefused(): void {
    this.#livePlan.refused(this.#deps.now());
    this.#maybeLive();
  }

  /** The iPhone app's Live Activity (item 242, live.ts): the counts go to the relay when they change, on the beat while
   *  work goes on, and at once with `force`, only while a paired phone gave this Mac Live Activity tokens. A send the link
   *  could not take waits for its `ready`, a forced one included. */
  #maybeLive(force = false): void {
    if (this.#liveTimer !== null) this.#timers.clear(this.#liveTimer);
    this.#liveTimer = null;
    const link = this.#link;
    const vault = this.#vault;
    if (!this.isOn || !link || !vault) return;
    const wanted = Object.entries(this.#pushes.read())
      .some(([id, target]) => vault.has(id) && typeof target !== "string" && !!(target.start || target.activity));
    if (!wanted) return;
    const counts = liveCounts(this.#deps.chats.list());
    const now = this.#deps.now();
    const decision = this.#livePlan.consider(counts, now, force);
    let wait = decision.wait;
    if (decision.send) {
      if (!link.activity(counts)) return;
      this.#livePlan.sent(counts, now);
      wait = this.#livePlan.after(counts);
    }
    if (wait === null) return;
    const generation = this.#generation;
    this.#liveTimer = this.#timers.set(() => {
      this.#liveTimer = null;
      if (generation === this.#generation) this.#maybeLive();
    }, wait);
  }

  /** A phone's `notify` (serve.ts): its push address, or the iPhone app's APNs token and environment (item 241) with its
   *  Live Activity tokens (item 242), kept and handed to the relay, or forgotten with null. Each is taken only by the rule
   *  the relay checks: an address on a known push service, tokens of lower-case hex for sandbox or production. New Live
   *  Activity tokens are followed by the counts at once, so an activity started by push shows the counts of now as soon
   *  as its token comes. */
  #notify(deviceId: string, target: NotifyTarget | null): string | null {
    if (!this.#vault?.has(deviceId)) return "unknown_device";
    let next: PushTarget | null = null;
    if (typeof target === "string") {
      if (!pushAddressOk(target)) return "push_address";
      next = target;
    } else if (target !== null) {
      if (!apnsTargetOk(target)) return "push_token";
      next = apnsTargetOf(target);
    }
    const book = this.#pushes.read();
    const before = book[deviceId] ?? null;
    if (!sameTarget(before, next)) {
      if (next === null) delete book[deviceId];
      else book[deviceId] = next;
      this.#pushes.write(book);
      this.#tellRelay(deviceId, before, next);
      this.#changed();
      if (next !== null && typeof next !== "string" && (next.start || next.activity)) this.#maybeLive(true);
    }
    return null;
  }

  /** Hands the relay a phone's new target: an address as `webpush`, a token as `pushToken`; the kind it had before is taken
   *  away there when the phone moved from one to the other. */
  #tellRelay(deviceId: string, before: PushTarget | null, next: PushTarget | null): void {
    const link = this.#link;
    if (!link) return;
    const apns = (target: PushTarget | null) => target !== null && typeof target !== "string";
    if (typeof before === "string" && typeof next !== "string") link.setWebPush(deviceId, null);
    if (apns(before) && !apns(next)) link.setApnsToken(deviceId, null);
    if (typeof next === "string") link.setWebPush(deviceId, next);
    else if (next !== null) link.setApnsToken(deviceId, next);
  }

  /** The relay forgot a phone's push address because its push service said it is gone, or its APNs token because APNs
   *  said it is no longer active (item 241): forgotten here too, unless the phone has the other kind now. The phone sends
   *  a new one at its next session if it still has notifications on. */
  #pushGone(deviceId: string, kind: "webpush" | "pushToken"): void {
    const target = this.#pushes.read()[deviceId];
    if (target !== undefined && (typeof target === "string") === (kind === "webpush")) this.#forgetPush(deviceId);
    if (kind === "webpush") this.#link?.setWebPush(deviceId, null);
    else this.#link?.setApnsToken(deviceId, null);
  }

  #forgetPush(deviceId: string): void {
    const book = this.#pushes.read();
    if (!(deviceId in book)) return;
    delete book[deviceId];
    this.#pushes.write(book);
    this.#changed();
  }

  #onOpen(stream: number, device: string): void {
    // Item 274: in the webhook-only mode no phone is served, whatever a relay that ignored the revokes opens.
    if (this.#hooksOnly) {
      this.#link?.closeStream(stream);
      return;
    }
    const door = this.#pairing?.takeStream(stream, device) ?? false;
    this.#streams.set(stream, { state: door ? { kind: "door" } : { kind: "hello" }, claimed: device, reading: Promise.resolve(), sending: Promise.resolve(), beside: 0, waiting: [] });
  }

  /** A paired phone's session the shell opened on its own socket (item 206d): the hello and the finish were the shell's, so
   *  the stream begins open. The shell answered only a phone its record keeps; the page's own record is checked again
   *  here, as after a finish. */
  #onSession(stream: number, device: string, session: number): void {
    const vault = this.#vault;
    if (this.#hooksOnly || !vault?.has(device)) {
      this.#link?.closeStream(stream);
      return;
    }
    const s: Stream = {
      state: { kind: "open", channel: this.#shellSession(stream, session), deviceId: device },
      claimed: device, reading: Promise.resolve(), sending: Promise.resolve(), beside: 0, waiting: [],
    };
    this.#streams.set(stream, s);
    // the phone learns, inside the channel, where this Mac's door over the tailnet is, or that it has none (78f-2c)
    void this.#send(stream, s, this.#road(device));
    void vault.seen(device, this.#deps.now()).catch(() => undefined);
    this.#changed();
  }

  /** A session the shell holds, as the host's streams hold one: each message goes whole to the shell, which seals it for
   *  exactly this session and sends its frames; nothing is opened here, since each message arrives opened. */
  #shellSession(stream: number, session: number): Session {
    const closed = () => Promise.reject(new RemoteChannelError("closed"));
    return {
      finish: closed,
      open: closed,
      seal: async (message) => {
        const link = this.#link;
        if (!link) throw new RemoteChannelError("closed");
        await link.sendMessage(stream, session, message);
        return [];
      },
      // The host's own ending of the stream closes it at the road (`#endStream`), and the shell ends the session there.
      close: () => undefined,
    };
  }

  /** One whole message of a session the shell holds, read in order as a frame of the page's own session is. */
  #onMessage(stream: number, message: Uint8Array): void {
    const s = this.#streams.get(stream);
    if (s?.state.kind !== "open") return;
    const generation = this.#generation;
    s.reading = s.reading
      .then(() => (generation === this.#generation ? this.#receive(stream, s, message) : undefined))
      .catch(() => this.#endStream(stream));
  }

  #onFrame(stream: number, payload: Uint8Array): void {
    const s = this.#streams.get(stream);
    if (!s) return;
    if (s.state.kind === "door") return this.#pairing?.onFrame(stream, payload);
    const generation = this.#generation;
    s.reading = s.reading
      .then(() => (generation === this.#generation ? this.#read(stream, s, payload) : undefined))
      .catch(() => this.#endStream(stream));
  }

  async #read(stream: number, s: Stream, payload: Uint8Array): Promise<void> {
    const state = s.state;
    const vault = this.#vault;
    const identity = vault?.identity;
    if (!vault || !identity) throw new Error("off");
    switch (state.kind) {
      case "hello": {
        s.state = { kind: "dead" };
        const sessions = this.#sessions;
        if (!sessions) throw new Error("off");
        const { welcome, session } = await sessions.hello(payload, s.claimed);
        if (this.#streams.get(stream) !== s) {
          session.close();
          return;
        }
        s.state = { kind: "finish", session };
        this.#link?.sendFrame(stream, welcome);
        return;
      }
      case "finish": {
        s.state = { kind: "dead" };
        let deviceId: string;
        try {
          deviceId = await state.session.finish(payload);
        } catch (error) {
          state.session.close();
          throw error;
        }
        // Unpaired between the hello and the finish: the session is not taken.
        if (!vault.has(deviceId) || this.#streams.get(stream) !== s) {
          state.session.close();
          throw new Error("unpaired");
        }
        s.state = { kind: "open", channel: state.session, deviceId };
        // the phone learns, inside the channel, where this Mac's door over the tailnet is, or that it has none (78f-2c)
        void this.#send(stream, s, this.#road(deviceId));
        void vault.seen(deviceId, this.#deps.now()).catch(() => undefined);
        this.#changed();
        return;
      }
      case "open": {
        // Opened in order, as the channel's records must be.
        const message = await state.channel.open(payload);
        if (message === null) return;
        return this.#receive(stream, s, message);
      }
      default:
        throw new Error("closed");
    }
  }

  /** One whole message from an open session, opened by the page's own session or by the shell's (item 206d). */
  async #receive(stream: number, s: Stream, message: Uint8Array): Promise<void> {
    const state = s.state;
    if (state.kind !== "open") return;
    // Ended while it was being opened (its phone's socket closed in that turn, say): the channel checks that it is open
    // when it has decrypted a frame, but the session can end before this reads what it handed over. Begun anyway, it would
    // find its Work session gone with the stream (`#forget`) and make one anew, and an act carrying its own passkey would
    // act for a phone that has gone, with nothing to carry its answer (item 110b).
    if (this.#streams.get(stream) !== s) return;
    const server = this.#server;
    if (!server) throw new Error("off");
    const { lane, begin } = server.receive(state.deviceId, message, String(stream));
    const answer = () => begin().then((list) => { for (const reply of list) void this.#send(stream, s, reply); });
    // A request that waits on a phone simulator's tools, or only looks (serve.ts `laneOf`), is answered beside the line
    // (item 110a): the ones after it do not wait for it, so a cold boot never holds the phone's `status` and `list` past
    // their 20-second deadline, which ends its session. Its own answer is sent when it is done; the phone matches each
    // answer to its request by id.
    if (lane === "tools") return this.#besideLine(stream, s, answer);
    if (lane === "look") {
      // A picture or a listing takes no place and waits for none: it is begun at once (`laneOf`).
      void answer().catch(() => this.#endStream(stream));
      return;
    }
    await answer();
  }

  /** Answers a request beside its session's line: at once while fewer than `BESIDE_AT_ONCE` are being answered so, or else
   *  when a place is given back, after the ones that came before it. One that waits is not begun meanwhile: begun at once and
   *  then awaited in the line, as it was (CodeRabbit on #154), it was a fifth running beside four, and it held the line, so
   *  the phone's `status` waited for a slow listing. */
  #besideLine(stream: number, s: Stream, answer: () => Promise<void>): void {
    if (s.beside >= BESIDE_AT_ONCE) {
      s.waiting.push(answer);
      return;
    }
    s.beside += 1;
    void answer()
      .catch(() => this.#endStream(stream))
      .finally(() => {
        s.beside -= 1;
        const next = s.waiting.shift();
        if (next) this.#besideLine(stream, s, next);
      });
  }

  #send(stream: number, s: Stream, message: Record<string, unknown>): Promise<void> {
    if (s.state.kind !== "open") return Promise.resolve();
    const { channel, deviceId } = s.state;
    s.sending = s.sending
      .then(async () => {
        // Checked again at the moment of sending: a phone unpaired since this was queued is sent nothing more, and its
        // stream ends.
        if (s.state.kind !== "open" || !this.#vault?.has(deviceId)) throw new Error("unpaired");
        const frames = await channel.seal(encoder.encode(JSON.stringify(message)));
        // A road hands a stream's number to the next stream once it closes, so frames sealed for this one are sent, and
        // its failure ends a stream, only while the number still names it.
        if (this.#streams.get(stream) !== s) return;
        for (const frame of frames) this.#link?.sendFrame(stream, frame);
      })
      .catch(() => {
        if (this.#streams.get(stream) === s) this.#endStream(stream);
      });
    return s.sending;
  }

  #push(deviceId: string, message: Record<string, unknown>): void {
    // A phone no longer paired is told nothing, and whatever of it is still open ends.
    if (!this.#vault?.has(deviceId)) return this.#dropDevice(deviceId);
    for (const [stream, s] of this.#streams) if (s.state.kind === "open" && s.state.deviceId === deviceId) void this.#send(stream, s, message);
  }

  #onClose(stream: number): void {
    if (this.#pairing?.ownsStream(stream)) this.#pairing.streamClosed(stream);
    this.#forget(stream);
  }

  /** Ends a stream on the Mac's side and asks the relay to close it. */
  #endStream(stream: number): void {
    this.#link?.closeStream(stream);
    this.#forget(stream);
  }

  #forget(stream: number): void {
    const s = this.#streams.get(stream);
    if (!s) return;
    this.#streams.delete(stream);
    const state = s.state;
    s.state = { kind: "dead" };
    // Requests still waiting for a place beside the line are never begun: nothing would carry their answers.
    s.waiting.length = 0;
    // A handshake under way ends with its stream, so the shell lets go of what it holds for it.
    if (state.kind === "finish") state.session.close();
    if (state.kind === "open") {
      this.#server?.endSession(state.deviceId, String(stream));
      state.channel.close();
      // Its last stream closed: the server holds its chats a while for a redial (item 278a). Unpair and the switch reach
      // here too, and close them at once after (`#dropDevice`, `turnOff`).
      const still = [...this.#streams.values()].some((o) => o.state.kind === "open" && o.state.deviceId === state.deviceId);
      if (!still) this.#server?.left(state.deviceId);
      this.#changed();
    }
  }
}
