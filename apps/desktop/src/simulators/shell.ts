// Phone simulators on this Mac, as the Code page's band and a paired phone see them (item 110, docs/phone-simulators.md).
// The shell's `simulators_*` commands (src-tauri/src/simulators.rs) find Xcode's and Android's tools by their files, list
// the simulators, start, shut down and erase them, take a picture of one's screen, and tap and type on an Android device.
// Nothing here can name a program, a flag or a real device: a request names a device by the id the shell listed.
//
// The page checks every answer again instead of trusting its shape: a device whose id, name, system or state it does not
// know is left out, a tool word it does not know is `failed`, and a picture is kept only when it is a PNG within 108g's
// caps (`validateRaster`).
//
// In a plain browser (dev, e2e) with `window.__manutSimulators` set, that object stands in for the shell.
import { PREVIEW_MAX_BYTES, SIM_ID, readSimListing, readToolVersions, type ToolVersions, simTextRefusal, simTypable, validateRaster, type SimDevice, type SimListing, type SimPlatform, type SimPower, type SimTool } from "@manut/machine-client";
import { fromBase64Url } from "@manut/remote-channel";
import { inTauri } from "../lib/tauri";

export type Platform = SimPlatform;
export type Power = SimPower;
export type Tool = SimTool;
export type Device = SimDevice;
export type Listing = SimListing;
export interface Found { ios: boolean; android: boolean }
export interface SimPicture { bytes: Uint8Array; width: number; height: number }
export type SimInput = { kind: "click"; x: number; y: number } | { kind: "text"; text: string };

/** What the band and the phone's view host need of the shell. */
export interface SimulatorShell {
  found(): Promise<Found>;
  /** The tools' versions from their own files, plain numbers only (item 277b); nothing when none can be read. */
  versions(): Promise<ToolVersions | undefined>;
  list(): Promise<Listing>;
  start(id: string): Promise<void>;
  stop(id: string): Promise<void>;
  erase(id: string): Promise<void>;
  picture(id: string): Promise<SimPicture>;
  input(id: string, input: SimInput): Promise<void>;
}

export { SIM_ID };
/** The shell's listing, each device checked as a phone's is (`readSimListing`, shared with every client). */
export const readListing = readSimListing;

const record = (raw: unknown): Record<string, unknown> | null => (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null);

export function readFound(raw: unknown): Found {
  const r = record(raw);
  return { ios: r?.ios === true, android: r?.android === true };
}

/** The shell's picture, or a refusal when it is not a PNG within 108g's caps. */
export function readPicture(raw: unknown): SimPicture {
  const r = record(raw);
  const side = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 4096;
  if (!r || r.mime !== "image/png" || typeof r.data !== "string" || r.data.length > Math.ceil(PREVIEW_MAX_BYTES / 3) * 4 || !side(r.width) || !side(r.height)) throw new Error("no_picture");
  let bytes: Uint8Array;
  try { bytes = fromBase64Url(r.data); } catch { throw new Error("no_picture"); }
  if (!validateRaster("image/png", bytes)) throw new Error("no_picture");
  return { bytes, width: r.width as number, height: r.height as number };
}

/** What an Android device can be given to type from here: printable ASCII, as simulators.rs `text_ok` takes, with no more
 *  `%s` than one typing takes (`MAX_PARTS`, item 110a); shared with every client as `simTypable`. */
export const typable = simTypable;
/** Why not, as a word (`ascii` or `too_long`), so the band can say which. */
export const typingRefusal = simTextRefusal;

/** How long status waits for the tools' versions before it goes without them (item 277b). */
const VERSIONS_WAIT_MS = 2000;
/** The versions read now running, shared because `simulatorShell()` makes a new object at each status. */
let inFlight: Promise<ToolVersions | undefined> | null = null;

/** The fixed word a shell refusal carries, or `not_taken` for anything else. */
export function refusal(error: unknown): string {
  const word = typeof error === "string" ? error : error instanceof Error ? error.message : "";
  return /^[a-z_]{1,32}$/.test(word) ? word : "not_taken";
}

/** The browser's stand-in answers as the shell does, on the wire (a picture as `{mime, data, width, height}`), and every
 *  answer is read again by the same readers as the shell's. */
export type SimulatorStandIn = { [K in keyof SimulatorShell]?: (...args: Parameters<SimulatorShell[K]>) => Promise<unknown> };
type Globals = { __manutSimulators?: SimulatorStandIn };
const standIn = (): SimulatorStandIn | undefined => (typeof window === "undefined" ? undefined : (window as unknown as Globals).__manutSimulators);

/** The shell, the browser's stand-in, or null where there is neither (the web demo), which shows no band at all. */
export function simulatorShell(): SimulatorShell | null {
  const mock = standIn();
  if (!inTauri()) {
    if (!mock) return null;
    const call = async (k: keyof SimulatorShell, ...args: unknown[]): Promise<unknown> => {
      const f = mock[k] as ((...a: unknown[]) => Promise<unknown>) | undefined;
      if (typeof f !== "function") throw new Error("not_taken");
      return f.apply(mock, args);
    };
    return {
      found: async () => readFound(await call("found")),
      versions: async () => readToolVersions(await call("versions")),
      list: async () => readListing(await call("list")),
      start: async (id) => { await call("start", id); },
      stop: async (id) => { await call("stop", id); },
      erase: async (id) => { await call("erase", id); },
      picture: async (id) => readPicture(await call("picture", id)),
      input: async (id, input) => { await call("input", id, input); },
    };
  }
  const invoke = async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
    try {
      return await (await import("@tauri-apps/api/core")).invoke<T>(command, args);
    } catch (error) {
      throw new Error(refusal(error), { cause: error });
    }
  };
  return {
    found: async () => readFound(await invoke("simulators_found")),
    versions: () => {
      // The files are read on the shell's own thread, which a stalled volume can hold for a long time. Status waits at most
      // a moment for them and goes without, and a read still running is waited on again rather than started a second time.
      inFlight ??= invoke("simulators_versions").then(readToolVersions).finally(() => { inFlight = null; });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), VERSIONS_WAIT_MS); });
      return Promise.race([inFlight, late]).finally(() => clearTimeout(timer));
    },
    list: async () => readListing(await invoke("simulators_list")),
    start: (id) => invoke("simulators_start", { id }),
    stop: (id) => invoke("simulators_stop", { id }),
    erase: (id) => invoke("simulators_erase", { id }),
    picture: async (id) => readPicture(await invoke("simulators_picture", { id })),
    input: (id, input) => invoke("simulators_input", { id, input }),
  };
}
