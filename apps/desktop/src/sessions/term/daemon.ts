// The page's view of the terminal helper (item 153f; src-tauri/src/term_daemon/page.rs). The helper is a process of the
// app's own that keeps the terminals through a quit and an update, and everything the page may know of it is a name and a
// number: what it keeps, how it stands, how many programs run in it. Never a path, a key, a frame or a descriptor of its
// own (rule S12), and these readers refuse an answer that is not what they expect, as the other `read*` functions do: a
// row that cannot be read whole is not shown, rather than shown wrong.
import { isObj } from "../../lib/guards";
import type { TerminalModesSnapshot } from "./daemon-attach";

/** The shell's refusal of a start for a session whose lane the terminal helper may keep, when the helper cannot be asked
 *  (src-tauri/src/agent_chat/daemon.rs `KEPT_UNREACHABLE`, item 153h). */
export const KEPT_UNREACHABLE = "kept lane unreachable";
/** The shell's refusal of an adoption-only start when the helper was asked and keeps no lane of the session at all
 *  (src-tauri/src/agent_chat/live.rs `ChatSessions::KEPT_GONE`): the one failure after which the page lets go of the session's kept
 *  flag. Any other, one partway through the helper's list or an attach included, keeps it (train 18 review). */
export const KEPT_GONE = "kept lane unavailable; Resume to continue";

/** What a quit does with what the helper keeps: ask each time (the default), or keep or stop for good. */
export type DaemonQuit = "ask" | "keep" | "stop";
export const DAEMON_QUITS: readonly DaemonQuit[] = ["ask", "keep", "stop"];
export type DaemonState = "off" | "unavailable" | "not_running" | "running";

/** One program the helper keeps. `id` is the helper's own name for it (`s12-` and 16 random digits): the page saves it so it
 *  can take the program up again, and a leftover is never taken for a new one. */
export interface DaemonHeld {
  id: string;
  /** `shell`, or the agent's id */
  label: string;
  folder: string;
  startedAtMs: number;
  cols: number;
  rows: number;
  running: boolean;
  /** how it ended, when it did and the helper knows; null after a signal, or when the helper did not start it */
  exitCode: number | null;
  /** some app holds it now */
  attached: boolean;
  /** the shell's own id for it when this app holds it (the number used with `write`, `ack`, `resize` and `close`), else null:
   *  how a terminal the page started is matched with the helper's name for it */
  local: number | null;
}

export interface DaemonStatus {
  enabled: boolean;
  state: DaemonState;
  version: string | null;
  /** how many programs run in the helper */
  sessions: number;
  quit: DaemonQuit;
  held: DaemonHeld[];
}

/** A kept terminal taken up again: the shell's id for it (used with the ordinary `write`, `ack`, `resize` and `close`), the
 *  size it had, its modes, and the replay of its screen. */
export interface DaemonAdopted {
  id: number;
  label: string;
  folder: string;
  cols: number;
  rows: number;
  startedAtMs: number;
  /** how many bytes the helper's ring had dropped before the replay */
  dropped: number;
  /** the program still ran when it was taken up: an ended one has no terminal, and is sent no size */
  running: boolean;
  /** the CLI in the terminal's foreground when the app keeps it itself: the foreground event comes only on a change, so a page that
   *  takes the terminal up after a load would not hear what already runs in it */
  fg?: string;
  modes: TerminalModesSnapshot;
  replay: Uint8Array;
}

/** What a Stop everything did: how many programs it ended, or the number that runs when that is not the one the card named
 *  (nothing was stopped), or how many did not end in time, or that there is no helper. It is the shell's `daemon_stop`, the one
 *  press a degraded helper's Restart makes too (item 153i), so both cards read the same answer. */
export type DaemonStopAnswer =
  | { result: "stopped"; ended: number }
  | { result: "count_changed"; now: number }
  | { result: "still_running"; left: number }
  | { result: "no_helper" };

/** The quit card's question: how many terminals and how many agents run in the helper. */
export interface DaemonQuitAsk {
  terminals: number;
  agents: number;
}

const ID = /^[A-Za-z0-9_-]{1,128}-[0-9a-f]{16}$/;
const STATES: readonly DaemonState[] = ["off", "unavailable", "not_running", "running"];
const count = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1_000_000;
const size = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 65_535;
/** a time in ms since the epoch, or a byte count: a whole number a double holds exactly */
const big = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

export const isDaemonId = (v: unknown): v is string => typeof v === "string" && ID.test(v);

function readHeld(v: unknown): DaemonHeld[] {
  if (!isObj(v)) return [];
  const { id, label, folder, startedAtMs, cols, rows, running, exitCode, attached, local } = v;
  if (!isDaemonId(id) || typeof label !== "string" || !label || label.length > 128 || typeof folder !== "string" || !folder) return [];
  if (!big(startedAtMs) || !size(cols) || !size(rows) || typeof running !== "boolean" || typeof attached !== "boolean") return [];
  if (!(exitCode === null || (typeof exitCode === "number" && Number.isInteger(exitCode)))) return [];
  if (!(local === null || local === undefined || count(local))) return [];
  return [{ id, label, folder, startedAtMs, cols, rows, running, exitCode, attached, local: local ?? null }];
}

/** The shell's `daemon_status`, or null when it is not an answer: a shell older than the item says nothing, and the page then
 *  behaves as it always has. */
export function readStatus(v: unknown): DaemonStatus | null {
  if (!isObj(v)) return null;
  const { enabled, state, version, sessions, quit, held } = v;
  if (typeof enabled !== "boolean" || !STATES.includes(state as DaemonState) || !count(sessions)) return null;
  if (!(version === null || version === undefined || typeof version === "string")) return null;
  if (!DAEMON_QUITS.includes(quit as DaemonQuit) || !Array.isArray(held)) return null;
  return { enabled, state: state as DaemonState, version: version ?? null, sessions, quit: quit as DaemonQuit, held: held.flatMap(readHeld) };
}

export function readStop(v: unknown): DaemonStopAnswer | null {
  if (!isObj(v)) return null;
  if (v.result === "stopped" && count(v.ended)) return { result: "stopped", ended: v.ended };
  if (v.result === "count_changed" && count(v.now)) return { result: "count_changed", now: v.now };
  if (v.result === "still_running" && count(v.left)) return { result: "still_running", left: v.left };
  return v.result === "no_helper" ? { result: "no_helper" } : null;
}

export function readQuitAsk(v: unknown): DaemonQuitAsk | null {
  return isObj(v) && count(v.terminals) && count(v.agents) ? { terminals: v.terminals, agents: v.agents } : null;
}

export function readSwitch(v: unknown): { enabled: boolean; quit: DaemonQuit } | null {
  return isObj(v) && typeof v.enabled === "boolean" && DAEMON_QUITS.includes(v.quit as DaemonQuit) ? { enabled: v.enabled, quit: v.quit as DaemonQuit } : null;
}

const MODE_KEYS = ["version", "decModes", "insert", "mouseMode", "mouseEncoding", "alternate", "keyboard", "parser", "cursorStyle", "cursorBlink"] as const;

/** The shell's answer to `daemon_adopt`: the length of the JSON as four big-endian bytes, the JSON, then the replay's bytes to
 *  the end (`term_daemon/page.rs`). Throws on anything else. */
export function readAdopted(answer: ArrayBuffer | Uint8Array): DaemonAdopted {
  const bytes = answer instanceof Uint8Array ? answer : new Uint8Array(answer);
  if (bytes.byteLength < 4) throw new Error("adopt: short answer");
  const length = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, false);
  if (length > 64 * 1024 || 4 + length > bytes.byteLength) throw new Error("adopt: bad length");
  const meta: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length)));
  if (!isObj(meta)) throw new Error("adopt: not an object");
  const { id, label, folder, cols, rows, startedAtMs, dropped, running, modes, fg } = meta;
  if (!count(id) || typeof label !== "string" || typeof folder !== "string" || !size(cols) || !size(rows) || !big(startedAtMs) || !big(dropped) || typeof running !== "boolean") throw new Error("adopt: bad fields");
  if (!isObj(modes) || modes.version !== 1 || MODE_KEYS.some((k) => !(k in modes))) throw new Error("adopt: bad modes");
  return { id, label, folder, cols, rows, startedAtMs, dropped, running, ...(typeof fg === "string" && fg ? { fg } : {}), modes: modes as unknown as TerminalModesSnapshot, replay: bytes.slice(4 + length) };
}

/** The mode snapshot of a terminal that has set nothing, for a stand-in. */
export function plainModes(): TerminalModesSnapshot {
  return {
    version: 1,
    decModes: [7, 25],
    insert: false,
    mouseMode: 0,
    mouseEncoding: 0,
    alternate: false,
    keyboard: { flags: 0, mainFlags: 0, altFlags: 0, mainStack: [], altStack: [] },
    parser: { state: "ground", sequence: null, utf8Remaining: 0, utf8Lead: 0 },
    reclaimer: null,
    cursorStyle: null,
    cursorBlink: null,
  };
}

/** A row's "kept while closed" line is only said for a stay of at least this long: a page that reloaded while the app ran
 *  was not "closed". */
export const KEPT_LINE_MIN_MS = 60_000;

/** How long a kept program ran while the app was closed, in whole minutes, or null when that was not long enough to say. */
export function keptMinutes(closedAt: number | undefined, now: number): number | null {
  if (closedAt === undefined || !Number.isFinite(closedAt)) return null;
  const ms = now - closedAt;
  return ms >= KEPT_LINE_MIN_MS ? Math.floor(ms / 60_000) : null;
}

/** The terminals and agents among the programs that run, as the quit card and Settings count them: a program that is the
 *  person's shell is a terminal, any other is an agent. */
export function runningCounts(held: readonly DaemonHeld[]): DaemonQuitAsk {
  const running = held.filter((h) => h.running);
  const terminals = running.filter((h) => h.label === "shell").length;
  return { terminals, agents: running.length - terminals };
}
