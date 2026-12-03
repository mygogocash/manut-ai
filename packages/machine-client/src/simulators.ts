/// Phone simulators on a machine (item 110, docs/phone-simulators.md): what `sim_list` answers, read as `unknown` and kept
/// only with its shape, shared by the machine's own band (apps/desktop/src/simulators/) and every client. A device is named
/// by the id its machine listed and by nothing else, so no client can name a program, a flag or a real phone.

export type SimPlatform = "ios" | "android";
/** Off, starting, on and stopping; busy is a state the machine does not know, which offers nothing. */
export type SimPower = "off" | "starting" | "on" | "stopping" | "busy";
/** Not on that machine, listed its devices, or installed but did not list them. */
export type SimTool = "missing" | "ready" | "failed";
export interface SimDevice { id: string; name: string; platform: SimPlatform; system: string; state: SimPower }
export interface SimListing { ios: SimTool; android: SimTool; devices: SimDevice[] }
/** What `sim_power` asks: a phone may start or shut down a simulator; erasing one stays on the machine. */
export type SimAction = "boot" | "shutdown";

/** The ids a machine gives: an upper-case UUID for an iPhone simulator, a virtual device's name for Android (the shell's
 *  `udid_ok` and `avd_ok`), so an id is never a word `simctl` reads as many devices, nor one of the emulator's options. */
export const SIM_ID = /^(?:ios:[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}|android:[A-Za-z0-9][A-Za-z0-9._-]{0,99})$/;
export const SIM_ACTIONS: readonly SimAction[] = ["boot", "shutdown"];
/** How long a client waits for `sim_list`, and for a simulator's view to open (which lists first): the shell's listing
 *  is at most three commands of 10 seconds and a 3-second console look for each of at most 16 emulators. A request that
 *  outlasts its deadline ends the whole session, so it must outlast the machine's own limits. */
export const SIM_LIST_MS = 90_000;
/** How long a client waits for `sim_power`: a listing, then a cold iPhone boot of up to 180 seconds, or a shut down that
 *  waits up to a minute for adb to list a device it is starting. */
export const SIM_POWER_MS = 5 * 60_000;
const POWERS: readonly SimPower[] = ["off", "starting", "on", "stopping", "busy"];
const TOOLS: readonly SimTool[] = ["missing", "ready", "failed"];

type Message = Record<string, unknown>;
const record = (raw: unknown): Message | null => (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Message) : null);
/** A name as the machine gives it: at most `max` characters counted as the shell counts them (Unicode code points, not
 *  JavaScript's UTF-16 units, so a name of letters outside the basic plane is not dropped), with no control character. */
const shown = (s: unknown, max: number): string | null => (typeof s === "string" && s.length > 0 && [...s].length <= max && !/\p{Cc}/u.test(s) ? s : null);

export function readSimDevice(raw: unknown): SimDevice | null {
  const r = record(raw);
  if (!r || typeof r.id !== "string" || !SIM_ID.test(r.id)) return null;
  const platform: SimPlatform = r.id.startsWith("ios:") ? "ios" : "android";
  const name = shown(r.name, 100), system = shown(r.system, 40);
  if (r.platform !== platform || !name || !system || !POWERS.includes(r.state as SimPower)) return null;
  return { id: r.id, name, platform, system, state: r.state as SimPower };
}

/** A listing with each device checked; a tool word it does not know is `failed`, never `ready`. */
export function readSimListing(raw: unknown): SimListing {
  const r = record(raw);
  const tool = (t: unknown): SimTool => (TOOLS.includes(t as SimTool) ? (t as SimTool) : "failed");
  const devices = Array.isArray(r?.devices) ? r.devices.slice(0, 200).map(readSimDevice).filter((d): d is SimDevice => d !== null) : [];
  return { ios: tool(r?.ios), android: tool(r?.android), devices };
}

/** Whether a device takes taps and typing: an Android device does; `simctl` has no command for either. */
export function simTakesInput(id: string): boolean {
  return id.startsWith("android:");
}

/** The most parts one typing is split into, as the shell's `MAX_PARTS`: `input text` reads `%s` inside one argument as a
 *  space, so the shell splits a text before each `s` that follows a `%` and types each part by itself. That is at most seven
 *  `%s` in one typing; a text with more is refused as `too_long` before anything is typed. */
export const SIM_TEXT_PARTS = 8;

/** Why a text cannot be typed into an Android device from here, as the shell would refuse it, or null when it can: `ascii`
 *  for anything but printable ASCII of 1 to 4,096 bytes (`text_ok`), and `too_long` for more parts than one typing takes
 *  (`text_parts`, item 110a). `input text` types with the virtual keyboard's key map, which has no key for a Thai letter or an
 *  emoji, so a client says why before sending rather than leave the machine to refuse it. */
export function simTextRefusal(text: string): "ascii" | "too_long" | null {
  if (!(text.length > 0 && text.length <= 4096 && /^[\x20-\x7e]+$/.test(text))) return "ascii";
  // Each `%s` is one split, and `%s` cannot overlap itself, so the parts are one more than the `%s` in the text.
  return text.split("%s").length > SIM_TEXT_PARTS ? "too_long" : null;
}

/** Whether a text can be typed into an Android device from here (`simTextRefusal`). */
export function simTypable(text: string): boolean {
  return simTextRefusal(text) === null;
}
