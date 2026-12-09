// "Reach this Mac from your phone" for the whole app: one RemoteMac (host.ts), built switched off, the person's consent
// and the switch kept on this computer, and the Settings page's view of it.
//
// The switch turns on only after the consent sheet was accepted, at the version of its words the person read
// (`CONSENT_VERSION`, as GoSpark's `RemoteRelayConsent`): when the promise those words make changes, the version goes
// up and everyone is asked again. Until then no key is made and no socket opened. The choice is kept in
// `manut.remote` (the switch and when consent was given, nothing secret), so the app turns it back on at launch
// (`resumeRemote`, from main.tsx) only for a person who turned it on.
import { useSyncExternalStore } from "react";
import { readRuntimeSetting } from "../runtime/setting";
import { getStore } from "../state/store";
import { fromStore, storeActions } from "./fromStore";
import { healthProbe, pageSocket, shellKeyring } from "./fromShell";
import { RemoteMac, type RemoteMacDeps, type RemoteSnapshot } from "./host";
import { localPushStore } from "./push";
import { changes } from "../lib/changes";
import { inTauri } from "../lib/tauri";
import { DOOR_KEPT, DoorKeptError, openInOrder, type DoorAttached, type DoorShell } from "./door";
import { MachineViews } from "./views";
import { previewViewHost } from "./viewsShell";
import { machineSimulators } from "./simulators";
import { simulatorShell } from "../simulators/shell";
import { MachineTerminals } from "./terminals";
import { getShellHost } from "../terminal/host";
import { fromMachine, machineActivity, knownMachineProjects, terminalFolder } from "./fromMachine";
import { readRole, writeRole } from "./role";
import { localMoves } from "./localMoves";
import { shellGate } from "./coreGate";
import { machineFiles } from "./filesHost";
import { machineEditors } from "./editorsHost";
import { MachineUpdater, machineUpdateHost } from "./update";
import { reserveMachineUpdate } from "./updateGate";
import { holdResumeForMachineUpdate } from "../app/resumeBoot";
import { awakeEnabled } from "../lib/power";
import { gather, systemFacts } from "../report/gather";
import { buildReport } from "../report/report";
import { machineText } from "./manage";
import { getSessions } from "../sessions/sessions";
import { getHost } from "../sessions/host";
import { accountHost } from "../settings/accounts/native";
import { accountGroups } from "../settings/accounts/useAccounts";
import { ACCOUNT_CLI, accountFor } from "../sessions/sessionPure";
import type { ProjectIdentity } from "./work";
import { appHookDesk, localHookSettleStore } from "../workflows/hooks";
import { HOOKS_ONLY_CONSENT_VERSION, linkMode, readKept } from "./mode";

const REMOTE_KEY = "manut.remote";
/** The version of the consent sheet's words. Raise it whenever their promise changes. */
export const CONSENT_VERSION = 1;

export interface RemoteChoice {
  readonly on: boolean;
  readonly consent: { readonly at: number; readonly version: number } | null;
}

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
const browserStore = (): Storage | undefined => (typeof localStorage === "undefined" ? undefined : localStorage);

/** The kept choice. Anything unreadable is off with no consent: the safe reading of "we do not know" is "ask". */
export function readChoice(store: Storage | undefined = browserStore()): RemoteChoice {
  try {
    const raw = store?.getItem(REMOTE_KEY);
    const saved = raw ? (JSON.parse(raw) as { on?: unknown; consent?: { at?: unknown; version?: unknown } | null }) : null;
    const consent = saved?.consent;
    const given = consent && typeof consent.at === "number" && typeof consent.version === "number" ? { at: consent.at, version: consent.version } : null;
    return { on: saved?.on === true, consent: given };
  } catch {
    return { on: false, consent: null };
  }
}

export function writeChoice(choice: RemoteChoice, store: Storage | undefined = browserStore()): void {
  try {
    store?.setItem(REMOTE_KEY, JSON.stringify(choice));
  } catch {
    // Not kept: the switch reads as off at the next launch, which asks nothing it should not.
  }
}

/** Whether the person accepted the sheet as it reads now. */
export function consentCovers(choice: RemoteChoice, version = CONSENT_VERSION): boolean {
  return choice.consent !== null && choice.consent.version >= version;
}

/** The webhook-only link's own choice (item 274): on or off, and the version of its sheet the person accepted. */
const HOOKS_ONLY_KEY = "manut.remote.hooksOnly";

export function readHooksOnlyChoice(store: Storage | undefined = browserStore()): RemoteChoice {
  try {
    return readKept(store?.getItem(HOOKS_ONLY_KEY));
  } catch {
    return { on: false, consent: null };
  }
}

function writeHooksOnlyChoice(choice: RemoteChoice, store: Storage | undefined = browserStore()): void {
  try {
    store?.setItem(HOOKS_ONLY_KEY, JSON.stringify(choice));
  } catch {
    // Not kept: the link reads as off at the next launch, which opens nothing it should not.
  }
}

/** The mode the kept choices ask for now (mode.ts). */
function keptMode() {
  return linkMode(readChoice(), CONSENT_VERSION, readHooksOnlyChoice());
}

/** The Tailscale road's own choice (item 78f-2b): on or off, and the version of its consent sheet the person accepted. */
const TAILSCALE_KEY = "manut.remote.tailscale";
/** Raise it whenever the Tailscale sheet's promise changes. */
export const TAILSCALE_CONSENT_VERSION = 1;

export function readTailscaleChoice(store: Storage | undefined = browserStore()): RemoteChoice {
  try {
    const raw = store?.getItem(TAILSCALE_KEY);
    const saved = raw ? (JSON.parse(raw) as { on?: unknown; consent?: { at?: unknown; version?: unknown } | null }) : null;
    const consent = saved?.consent;
    const given = consent && typeof consent.at === "number" && typeof consent.version === "number" ? { at: consent.at, version: consent.version } : null;
    return { on: saved?.on === true, consent: given };
  } catch {
    return { on: false, consent: null };
  }
}

function writeTailscaleChoice(choice: RemoteChoice, store: Storage | undefined = browserStore()): void {
  try {
    store?.setItem(TAILSCALE_KEY, JSON.stringify(choice));
  } catch {
    // Not kept: the road reads as off at the next launch, which opens nothing it should not.
  }
}

/** The shell's door (src-tauri/src/remote_door.rs), in the desktop app only. */
function shellDoor(): DoorShell | undefined {
  if (!inTauri()) return undefined;
  const invoke = async <T>(cmd: string, args?: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args);
  return {
    async on(hostId, origin, onEvent) {
      const { Channel } = await import("@tauri-apps/api/core");
      // The shell answers each paired phone's session itself (item 206g); a door a reload left running is attached to, and
      // what it hands back comes before what the channel said meanwhile.
      try {
        const { name, port } = await openInOrder((listen) => {
          const channel = new Channel<unknown>();
          channel.onmessage = listen;
          return invoke<{ name: string; port: number; attached?: DoorAttached }>("tailscale_door_on", { hostId, origin, onEvent: channel });
        }, onEvent);
        return { name, port };
      } catch (e) {
        // Tauri rejects with the shell's string. A refused reuse keeps the running door, and the host is told so.
        const why = e instanceof Error ? e.message : String(e);
        throw why.startsWith(DOOR_KEPT) ? new DoorKeptError(why.slice(DOOR_KEPT.length)) : e;
      }
    },
    off: () => invoke<void>("tailscale_door_off"),
    devices: (devices) => invoke<boolean>("door_devices", { devices }),
    status: (state) => invoke<boolean>("door_status", { state }),
    close: (stream) => invoke<boolean>("door_close", { stream }),
    message: (stream, session, message) => invoke<void>("door_message", { stream, session, message }),
  };
}

/** The local-network road's own choice (item 108j, R9): on or off, and the version of its consent sheet the person accepted.
 *  Kept apart from the main switch and from Tailscale's, and with no address in it: where the door listens is read from the
 *  machine each time it opens. */
export const LOCAL_KEY = "manut.remote.local";
/** The version of the local road's consent sheet, which the shell asks for again when the door opens (`local_door.rs`).
 *  Raise both together whenever the promise its words make changes. */
export const LOCAL_CONSENT_VERSION = 1;

/** The kept choice. Anything unreadable is off with no consent: the safe reading of "we do not know" is "ask". */
export function readLocalChoice(store: Storage | undefined = browserStore()): RemoteChoice {
  try {
    const value = JSON.parse(store?.getItem(LOCAL_KEY) ?? "null");
    const consent = value?.consent;
    return { on: value?.on === true, consent: Number.isSafeInteger(consent?.at) && consent.at >= 0 && Number.isSafeInteger(consent?.version)
      ? { at: consent.at, version: consent.version } : null };
  } catch { return { on: false, consent: null }; }
}

function writeLocalChoice(choice: RemoteChoice): void {
  try { browserStore()?.setItem(LOCAL_KEY, JSON.stringify(choice)); } catch { /* Not kept: the road reads as off at the next launch, which opens nothing it should not. */ }
}

/** The shell's local-network door (src-tauri/src/local_door.rs), in the desktop app only. */
function shellLocalDoor(): DoorShell<string[]> | undefined {
  if (!inTauri()) return undefined;
  const invoke = async <T>(cmd: string, args?: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args);
  // Serialize on and off so a late IPC reply cannot reopen a road after its switch went off.
  let changes: Promise<unknown> = Promise.resolve();
  const change = <T,>(run: () => Promise<T>): Promise<T> => {
    const result = changes.catch(() => undefined).then(run);
    changes = result;
    return result;
  };
  return {
    on: (hostId, _origin, onEvent) => change(async () => {
      const { Channel } = await import("@tauri-apps/api/core");
      const { addresses } = await openInOrder((listen) => {
        const channel = new Channel<unknown>();
        channel.onmessage = listen;
        return invoke<{ addresses: string[]; attached?: DoorAttached }>("local_door_on", { hostId, consent: LOCAL_CONSENT_VERSION, onEvent: channel });
      }, onEvent);
      return addresses;
    }),
    off: () => change(() => invoke<void>("local_door_off")),
    devices: (devices) => invoke<boolean>("local_door_devices", { devices }),
    status: (state) => invoke<boolean>("local_door_status", { state }),
    close: (stream) => invoke<boolean>("local_door_close", { stream }),
    message: (stream, session, message) => invoke<void>("local_door_message", { stream, session, message }),
  };
}

/** The person accepted the local road's sheet and turned the road on. */
export async function acceptLocalAndTurnOn(now = Date.now()): Promise<boolean> {
  writeLocalChoice({ on: true, consent: { at: now, version: LOCAL_CONSENT_VERSION } });
  return remoteMac().turnLocalOn();
}

/** The local road went on with its consent already given; refused (false) without it, and the page shows the sheet. */
export async function turnLocalOn(): Promise<boolean> {
  const choice = readLocalChoice();
  if (!consentCovers(choice, LOCAL_CONSENT_VERSION)) return false;
  writeLocalChoice({ ...choice, on: true });
  return remoteMac().turnLocalOn();
}

export function turnLocalOff(): void {
  writeLocalChoice({ ...readLocalChoice(), on: false });
  remote?.turnLocalOff();
}

let remote: RemoteMac | null = null;
let snapshot: RemoteSnapshot | null = null;
const listeners = changes();

/** The app's RemoteMac, made the first time it is asked for. Making it opens nothing. */
export function remoteMac(deps?: RemoteMacDeps): RemoteMac {
  if (remote) return remote;
  let made: RemoteMac;
  if (deps) made = new RemoteMac(deps);
  else {
    const setting = readRuntimeSetting();
    const origin = setting.mode === "connected" ? setting.origin : null;
    const store = getStore();
    const sessions = getSessions();
    const readActivity = () => machineActivity({ store, sessions });
    const updater = new MachineUpdater({
      host: machineUpdateHost(), read: readActivity,
      stop: async (token) => {
        if (!readActivity().turns.some((turn) => turn.id === token)) return "changed";
        const [key, revision] = JSON.parse(token) as [string, string];
        // Only a turn that is still exactly the one shown may be interrupted by this confirmation.
        if (store.getState().chats[key]?.turn?.id !== revision) return "not_taken";
        return storeActions(store).stop(key);
      },
      acquireIdle: () => {
        const release = reserveMachineUpdate();
        if (!release) return null;
        const current = readActivity();
        if (current.turns.length || current.asks) { release(); return null; }
        return release;
      },
      holdResume: holdResumeForMachineUpdate,
      now: () => Date.now(),
      timers: { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) },
      changed: () => { if (made?.isOn) made.publish(); },
    });
    let facts: ReturnType<typeof systemFacts> | null = null;
    const projectFolder = terminalFolder(knownMachineProjects({ sessions, host: getHost() }));
    const terminals = new MachineTerminals(getShellHost(), projectFolder,
      { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) });
    // Opening a lane or a listed project in an editor on this machine's screen (item 278k): the folder from the same list a
    // terminal from afar starts in, and the shell's own list of editors and its one launcher (item 107).
    const editors = machineEditors({ sessions, folder: (project) => projectFolder(project), host: getHost() });
    made = new RemoteMac({
      keyring: shellKeyring(),
      origin,
      connect: pageSocket,
      probe: origin ? healthProbe(origin) : async () => "unknown",
      terminals,
      // A preview's window (108g) is a view this page answers. A phone simulator's screen (item 110) is answered by the shell
      // since item 206j (remote_sim_acts/views.rs), which claims every such request on every road, so this page is handed
      // no simulator view host: an opening of one that reached it anyway opens nothing, since the preview host refuses any
      // target but a port. The simulators' own list and power are served beside them while the shell has the tools'
      // commands.
      ...(inTauri() ? { views: new MachineViews(previewViewHost(), { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) }) } : {}),
      ...(inTauri() ? { simulators: machineSimulators() } : {}),
      ...(localMoves() ? { moves: localMoves()! } : {}),
      // A remote lane's files (items 278h and 278i): the same host commands the local Files pane reads and saves with, so a
      // shell without them answers `not_offered` rather than the list being left out.
      files: machineFiles({ sessions, host: getHost() }),
      editors,
      chats: fromStore(store),
      actions: storeActions(store),
      manage: {
        report: async () => machineText(buildReport(await gather())),
        update: (now, turns, may, version) => updater.request(now, turns, may, version),
      },
      work: fromMachine({
        sessions, store, host: getHost(),
        // What this machine is for (part 14, item 278e): set in Settings, kept in page storage as `manut.remote.role`, and read at each use.
        role: () => readRole(),
        // Changed from afar by a connection with Manage and a passkey each time (item 278g), into the same place Settings writes, which
        // Settings reads again when its window comes back.
        keepRole: (role) => writeRole(role),
        editors: () => editors.installed(),
        // Names of the simulator tools only, from the shell's look that starts no tool (item 277); outside the app there is none.
        // The versions come from the tools' own files and are left out when they cannot be read (item 277b).
        tools: async () => {
          const shell = inTauri() ? simulatorShell() : null;
          const found = await shell?.found();
          return found ? { ...found, versions: await shell?.versions().catch(() => undefined) } : null;
        },
        telemetry: async () => {
          // A slow release feed must not hold status past the client's request timeout.
          void updater.refresh();
          facts ??= systemFacts().catch(() => ({ app: "", macos: "", chip: "" }));
          // Reuse the shell's existing read-only system-name command, without exposing an address or a path.
          const name = inTauri() ? await (await import("@tauri-apps/api/core")).invoke<string>("host_name").catch(() => "") : "";
          return { name, version: (await facts).app, keepAwake: awakeEnabled(), update: updater.snapshot() };
        },
        identity: async (cwd) => {
          if (!inTauri()) return null;
          const { invoke } = await import("@tauri-apps/api/core");
          return invoke<ProjectIdentity | null>("machine_project", { cwd });
        },
        signedIn: async (agent) => {
          const cli = ACCOUNT_CLI[agent];
          return cli ? (await accountHost().status(cli, accountFor(accountGroups(), agent) ?? "default"))?.logged_in === true
            : (await getHost().providerSignin?.(agent))?.logged_in === true;
        },
      }),
      now: () => Date.now(),
      door: shellDoor(),
      localDoor: shellLocalDoor(),
      // The gate in the Rust core (item 206): every phone request is admitted by it as well as by the page.
      // Since item 206d the relay's socket is the shell's too, and its events come over a Tauri channel.
      ...(inTauri() ? { core: shellGate(async (cmd, args) => (await import("@tauri-apps/api/core")).invoke(cmd, args), async (onEvent) => {
        const { Channel } = await import("@tauri-apps/api/core");
        const channel = new Channel<unknown>();
        channel.onmessage = onEvent;
        return channel;
      }) } : {}),
      pushes: localPushStore(),
      // Webhook addresses (item 109): a delivery the relay held starts its workflow only through the workflows' own checks.
      hooks: appHookDesk,
      // Item 109c: the new secrets whose rotation the relay has not said is finished, kept across a quit.
      settles: localHookSettleStore(),
    });
    let wasOn = false;
    made.subscribe((value) => {
      if (value.on === wasOn) return;
      wasOn = value.on;
      if (value.on) void updater.refresh();
      else updater.dispose();
    });
    // Phones watching a chat hear what moved, a quarter of a second at most after the store changed.
    let pending: ReturnType<typeof setTimeout> | null = null;
    const publish = () => {
      if (pending !== null || !made.isOn) return;
      pending = setTimeout(() => {
        pending = null;
        made.publish();
      }, 250);
    };
    store.subscribe(publish);
    sessions.subscribe(publish);
  }
  remote = made;
  snapshot = made.snapshot();
  made.subscribe((next) => {
    snapshot = next;
    listeners.emit();
  });
  return made;
}

/** For tests: forget the app's RemoteMac. */
export function resetRemoteForTests(): void {
  remote?.turnOff();
  remote = null;
  snapshot = null;
}

/** The person accepted the sheet and turned the switch on. */
export async function acceptAndTurnOn(now = Date.now()): Promise<void> {
  writeChoice({ on: true, consent: { at: now, version: CONSENT_VERSION } });
  await remoteMac().turnOn();
}

/** The switch went on with consent already given. Refused (false) without it: the page shows the sheet instead. */
export async function turnOn(): Promise<boolean> {
  const choice = readChoice();
  if (!consentCovers(choice)) return false;
  writeChoice({ ...choice, on: true });
  await remoteMac().turnOn();
  return true;
}

export function turnOff(): void {
  writeChoice({ ...readChoice(), on: false });
  // The local road goes with the main switch and stays off when the main switch comes back: a door on a shared network is
  // opened again only by the person's own press, never by a switch they turned off a day ago (R9).
  writeLocalChoice({ ...readLocalChoice(), on: false });
  // Item 274: a person who also turned on the webhook-only link keeps their webhooks, with phones out.
  if (keptMode() === "hooks") void remoteMac().turnOn("hooks").catch(() => undefined);
  else remote?.turnOff();
}

/** Item 274: the person accepted the webhook-only sheet on a workflow's webhook card. The link starts in that mode unless
 *  the phone switch is on, whose link carries webhooks already. */
export async function acceptHooksOnlyAndTurnOn(now = Date.now()): Promise<void> {
  writeHooksOnlyChoice({ on: true, consent: { at: now, version: HOOKS_ONLY_CONSENT_VERSION } });
  if (keptMode() === "hooks") await remoteMac().turnOn("hooks");
}

/** Item 274: the webhook-only link turned off. It ends the link only while that is the mode it runs in. */
export function turnHooksOnlyOff(): void {
  writeHooksOnlyChoice({ ...readHooksOnlyChoice(), on: false });
  if (remote?.hooksOnly) remote.turnOff();
}

/** The person accepted the Tailscale sheet and turned the road on. */
export async function acceptTailscaleAndTurnOn(now = Date.now()): Promise<boolean> {
  writeTailscaleChoice({ on: true, consent: { at: now, version: TAILSCALE_CONSENT_VERSION } });
  return remoteMac().turnTailscaleOn();
}

/** The Tailscale road went on with its consent already given; refused (false) without it, and the page shows the sheet. */
export async function turnTailscaleOn(): Promise<boolean> {
  const choice = readTailscaleChoice();
  if (!consentCovers(choice, TAILSCALE_CONSENT_VERSION)) return false;
  writeTailscaleChoice({ ...choice, on: true });
  return remoteMac().turnTailscaleOn();
}

export function turnTailscaleOff(): void {
  writeTailscaleChoice({ ...readTailscaleChoice(), on: false });
  remote?.turnTailscaleOff();
}

/** At launch: turns the switch back on only for a person who turned it on, under the sheet as it reads now, and then the
 *  Tailscale road, and the local-network road, only for a person who turned each on too, under its own sheet. */
export function resumeRemote(): void {
  const mode = keptMode();
  // Item 274: the webhook-only link comes back alone; no road a phone uses comes back with it.
  if (mode === "hooks") {
    void remoteMac().turnOn("hooks").catch(() => undefined);
    return;
  }
  if (mode !== "phones") return;
  const ts = readTailscaleChoice();
  const local = readLocalChoice();
  void remoteMac()
    .turnOn()
    .then(() => (ts.on && consentCovers(ts, TAILSCALE_CONSENT_VERSION) ? remoteMac().turnTailscaleOn() : false))
    .then(() => local.on && consentCovers(local, LOCAL_CONSENT_VERSION) ? remoteMac().turnLocalOn() : false)
    .catch(() => undefined);
}

function subscribe(listener: () => void): () => void {
  return listeners.subscribe(listener);
}

/** What a page drawn away from the app (react-dom/server, as Settings' own tests draw every page) is given: switched off, with
 *  nothing made. Item 109's Workflows page reads the relay link too, and is drawn that way. */
const SERVER_SNAPSHOT: RemoteSnapshot = { on: false, link: "stopped", pairing: { phase: "idle" }, phones: [], tailscale: { state: "off" } };

/** The Settings page's view, kept the same object until something changes. */
export function useRemote(): RemoteSnapshot {
  return useSyncExternalStore(
    subscribe,
    () => {
      if (!snapshot) remoteMac();
      return snapshot as RemoteSnapshot;
    },
    () => SERVER_SNAPSHOT,
  );
}
