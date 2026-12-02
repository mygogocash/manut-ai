// A viewer owns one native preview, or one phone simulator's screen (item 110), on one authenticated channel. Nothing here
// accepts an address or executable page.
import { fromBase64Url, toBase64Url } from "@manut/remote-channel";
import { PREVIEW_MAX_BYTES, PREVIEW_PART, validateRaster, type ViewAction } from "@manut/machine-client";
import type { Timers } from "./link";

export const VIEW_REQUESTS = ["view_open", "view_input", "view_close"] as const;
export const VIEW_LEASE_MS = 15_000;
export interface ViewPicture { mime: string; data: string; width: number; height: number }
/** What a view shows: a preview by its port (108g), or a phone simulator by the id the machine listed (item 110). */
export type ViewTarget = { port: number } | { simulator: string };
export interface ViewHost {
  open(target: ViewTarget): Promise<{ view: string }>;
  picture(view: string): Promise<ViewPicture | null>;
  control(view: string, held: boolean): Promise<void>;
  input(view: string, input: Extract<ViewAction, { kind: "click" | "text" }>): Promise<boolean>;
  close(view: string): Promise<void>;
}
interface Frame { id: string; bytes: Uint8Array; mime: string; width: number; height: number }
interface Live {
  view: string; native: string; device: string; session: string; held: boolean; active: boolean;
  may(): string | null; timer: unknown; last: number | null; frame: Frame | null; reading: boolean;
  // Window input and title changes are ordered even when two requests arrive before the first native call finishes.
  io: Promise<unknown>;
  /** The device, session and target it shows (`viewKey`): one view of each per session (item 110a). */
  key: string;
}
type Message = Record<string, unknown>;
/** The words a view's host may refuse one request with that leave the view standing, each said to the viewer as it is, where
 *  any other failure is `not_taken`:
 *  - `loading`: a preview's page could not take a click or typing yet (108l); a Take control it refuses arms nothing.
 *  - `uncertain`: typing into a phone simulator reached it and did not finish, so some of it may have arrived (item 110).
 *  - `busy`: the phone simulator was doing another press, or another view holds its control (item 110a); a Take control it
 *    refuses arms nothing, and the view goes on showing pictures.
 *  - `too_long`: the typing had more `%s` than one typing into a phone simulator takes (item 110a).
 *  After a click or typing refused with any of them the hold stands, here and for the viewer. Tauri hands the shell's word
 *  back as the rejection itself, and the page's own code throws it as an Error, so both are read. */
export type ViewWord = "loading" | "uncertain" | "busy" | "too_long";
const VIEW_WORDS: readonly unknown[] = ["loading", "uncertain", "busy", "too_long"] satisfies ViewWord[];
const wordOf = (error: unknown): ViewWord | null => {
  const word = typeof error === "string" ? error : error instanceof Error ? error.message : null;
  return VIEW_WORDS.includes(word) ? (word as ViewWord) : null;
};
/** Why an opening opened nothing, each said to the viewer as it is, where any other failure is thrown and said as
 *  `not_taken`, the words for an act the Mac did not take (item 110b):
 *  - `busy`: this session has a view of that preview or simulator open or still opening (item 110a).
 *  - `one_preview`: the Mac shows one preview at a time, whatever its port and whoever opened it, and one is open now. The
 *    shell refuses such an opening with `busy` (`prepare` in preview_view.rs), the word a simulator doing another press has. */
export type OpenWord = "busy" | "one_preview";
/** What a view is of, for one device on one session: each view keeps a picture of up to 4 MiB and asks its host for a new
 *  one each second (`simctl io` or `adb screencap` for a phone simulator), so a session holds one view of each target and no
 *  more (item 110a), as 108g's preview window is one. */
const viewKey = (device: string, session: string, target: ViewTarget): string =>
  JSON.stringify([device, session, "port" in target ? `port:${target.port}` : `simulator:${target.simulator}`]);
const fields = (p: Message, names: string[]) => Object.keys(p).length === names.length && names.every((k) => Object.hasOwn(p, k));
export function viewAction(raw: unknown): ViewAction | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const a = raw as Message;
  if (a.kind === "control" && fields(a, ["kind", "held"]) && typeof a.held === "boolean") return { kind: "control", held: a.held };
  if (a.kind === "click" && fields(a, ["kind", "x", "y"]) && [a.x, a.y].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 1))
    return { kind: "click", x: a.x as number, y: a.y as number };
  if (a.kind === "text" && fields(a, ["kind", "text"]) && typeof a.text === "string" && a.text.length > 0 && new TextEncoder().encode(a.text).length <= 4096)
    return { kind: "text", text: a.text };
  if (a.kind === "picture" && fields(a, ["kind", "frame", "offset"]) && (a.frame === null || typeof a.frame === "string" && a.frame.length <= 64)
    && typeof a.offset === "number" && Number.isSafeInteger(a.offset) && a.offset >= 0 && a.offset < PREVIEW_MAX_BYTES
    && (a.frame === null ? a.offset === 0 : a.offset > 0 && a.offset % PREVIEW_PART === 0))
    return { kind: "picture", frame: a.frame, offset: a.offset };
  return null;
}

/** What a view request does to the person's authority, which decides whether it may ever ask for a passkey (item 108l).
 *  A close and letting go of control only take authority away, so they are done whenever they come: a refusal would leave
 *  control held until the viewer's lease ran out. A picture only looks, so past Work's 15 minutes it is refused plainly:
 *  nobody answers a challenge for a poll, and each one unanswered holds one of the four places that the device's Allow and
 *  Start share for a whole minute. An opening, taking control, a click and typing are acts, and ask as `start` does. */
export type Quiet = "release" | "look";
export function viewQuiet(name: string, action?: ViewAction): Quiet | null {
  if (name === "view_close") return "release";
  if (name !== "view_input" || !action) return null;
  if (action.kind === "picture") return "look";
  return action.kind === "control" && !action.held ? "release" : null;
}

export class MachineViews {
  readonly #live = new Map<string, Live>();
  /** The views still being opened, by `viewKey`, so a second opening of the same thing is refused while the first awaits. */
  readonly #opening = new Set<string>();
  constructor(readonly host: ViewHost, readonly timers: Timers, readonly now: () => number = Date.now) {}
  #arm(t: Live): void {
    if (t.timer !== null) this.timers.clear(t.timer);
    // A vanished client cannot leave an unattended window or a held control behind, even if its final close is lost.
    t.timer = this.timers.set(() => { void this.close(t.view).catch(() => undefined); }, VIEW_LEASE_MS);
  }
  #owns(device: string, session: string, view: string): Live | null {
    const t = this.#live.get(view);
    if (!t || !t.active || t.device !== device || t.session !== session) return null;
    if (t.may()) { void this.close(view).catch(() => undefined); return null; }
    return t;
  }
  /** Opens a view of `target` for `device` on `session`: its name, or the word for why nothing was opened (`OpenWord`),
   *  which the server refuses the opening with. */
  async open(device: string, session: string, target: ViewTarget, may: () => string | null): Promise<{ view: string } | OpenWord> {
    if (may()) throw new Error("level");
    // Looked at and reserved with nothing awaited between, so two openings that arrive together cannot both pass.
    const key = viewKey(device, session, target);
    if (this.#opening.has(key) || [...this.#live.values()].some((t) => t.key === key)) return "busy";
    this.#opening.add(key);
    try {
      // The native host resolves a port from live Previews roots and their listeners, and constructs loopback itself; a
      // simulator only from the shell's own list of this Mac's devices that are on.
      let native: string;
      try {
        ({ view: native } = await this.host.open(target));
      } catch (error) {
        // The Mac's one preview window is open: through the server's catch this was `not_taken`, which tells the person the
        // Mac could not do it, where a second opening of the same view was `busy` (item 110b). Only a preview's host says
        // this; a simulator's opening refused so is not one this knows, and stays thrown. Asked again first, as after every
        // wait: a device narrowed while the shell answered is refused as any failure is, and learns nothing of the window
        // (CodeRabbit on #183).
        if ("port" in target && wordOf(error) === "busy" && !may()) return "one_preview";
        throw error;
      }
      if (may()) { await this.host.close(native); throw new Error("closed"); }
      const view = crypto.randomUUID();
      const t: Live = { view, native, device, session, held: false, active: true, may, timer: null, last: null, frame: null, reading: false, io: Promise.resolve(), key };
      this.#live.set(view, t); this.#arm(t);
      return { view };
    } finally {
      this.#opening.delete(key);
    }
  }
  /** What a view request leaves: the fields of its answer; `null` when nothing was done, because the view, or the hold it
   *  needed, is not there (refused as not taken); or one of `ViewWord`'s words, refused under its own word so the viewer can
   *  say why and keeps its own hold when the machine kept this one, where not taken tells it that none stands. */
  async action(device: string, session: string, view: string, action: ViewAction): Promise<Message | ViewWord | null> {
    const t = this.#owns(device, session, view);
    if (!t) return null;
    if (action.kind === "picture") return this.#picture(t, action.frame, action.offset);
    if (action.kind === "control") {
      // Release takes effect before any await. Already queued input will also see it and be dropped.
      t.held = action.held;
      const change = t.io.then(async () => {
        if (!t.active || t.may()) return;
        await this.host.control(t.native, t.held);
      });
      t.io = change.catch(() => undefined);
      try { await change; } catch (error) {
        t.held = false;
        const word = wordOf(error);
        // Another view holds this phone simulator's control (item 110a): this one is armed with nothing and goes on showing
        // pictures, and its viewer is told so, to press again once the other has let go.
        if (word === "busy") return this.#owns(device, session, view) ? "busy" : null;
        // A page that is still loading cannot be armed yet, and the person may press again; any other failure ends the view.
        if (word !== "loading") await this.close(view);
        throw error;
      }
    } else {
      // Input with no hold is dropped, and said to be: `done` would tell the viewer a click or typing landed that nothing saw.
      if (!t.held) return null;
      // Set by the input below; typed here so the check after it is not read as never set.
      let delivered = false, word = null as ViewWord | null;
      const input = t.io.then(async () => {
        // The hold can go down while this waits behind an earlier native call, so it is read again here, and what was
        // dropped for it is refused as well.
        if (!t.active || t.may() || !t.held) return;
        let sent: boolean;
        try { sent = await this.host.input(t.native, action); } catch (error) {
          // A page loading again (right after a click that navigated, say), typing into a phone simulator that may have typed
          // part of it (item 110), a simulator doing another press and typing with too many `%s` (item 110a) each lose only
          // this input: the person has not let go, so the hold stands here and in the window, and the viewer is told why.
          word = wordOf(error);
          if (word) return;
          // Any other failure is refused as not taken, which tells the viewer that no hold stands, and it lets go of its own;
          // so does the machine (item 110a), or the band and the preview's title would go on saying a phone has control.
          t.held = false;
          await this.host.control(t.native, false).catch(() => undefined);
          throw error;
        }
        if (!sent) {
          t.held = false;
          await this.close(t.view);
          throw new Error("input_dropped");
        }
        delivered = true;
      });
      t.io = input.catch(() => undefined); await input;
      // A word says that the hold stands, so it is said only while the view does: one that ended meanwhile has none.
      if (word) return this.#owns(device, session, view) ? word : null;
      if (!delivered) return null;
    }
    return this.#owns(device, session, view) ? {} : null;
  }
  async #picture(t: Live, frame: string | null, offset: number): Promise<Message | null> {
    this.#arm(t);
    if (frame === null) {
      const now = this.now();
      if (t.reading || t.last !== null && now - t.last < 1000) return { picture: null };
      t.last = now; t.reading = true;
      try {
        const picture = await this.host.picture(t.native);
        t.last = this.now();
        if (!this.#owns(t.device, t.session, t.view)) return null;
        if (picture === null) return { picture: null };
        // Native snapshots scale before encoding. This independent boundary refuses a broken or substituted host.
        if (typeof picture.data !== "string" || picture.data.length > Math.ceil(PREVIEW_MAX_BYTES / 3) * 4
          || ![picture.width, picture.height].every((n) => Number.isInteger(n) && n > 0 && n <= 4096)) throw new Error("invalid_picture");
        const bytes = fromBase64Url(picture.data);
        if (!validateRaster(picture.mime, bytes)) throw new Error("invalid_picture");
        if (t.frame && t.frame.mime === picture.mime && t.frame.width === picture.width && t.frame.height === picture.height
          && t.frame.bytes.length === bytes.length && bytes.every((b, i) => t.frame!.bytes[i] === b)) return { picture: null };
        t.frame = { id: crypto.randomUUID(), bytes, mime: picture.mime, width: picture.width, height: picture.height };
      } finally { t.reading = false; }
    }
    const p = t.frame;
    if (!p || frame !== null && frame !== p.id || offset >= p.bytes.length) return null;
    return { picture: { frame: p.id, mime: p.mime, data: toBase64Url(p.bytes.subarray(offset, offset + PREVIEW_PART)),
      total: p.bytes.length, offset, width: p.width, height: p.height } };
  }
  async closeOwned(device: string, session: string, view: string): Promise<boolean> {
    if (!this.#owns(device, session, view)) return false;
    await this.close(view); return true;
  }
  async close(view: string): Promise<void> {
    const t = this.#live.get(view);
    if (!t) return;
    t.active = false; t.held = false; t.frame = null;
    this.#live.delete(view); this.timers.clear(t.timer);
    await this.host.close(t.native);
  }
  endSession(device: string, session?: string): void {
    for (const t of this.#live.values()) if (t.device === device && (session === undefined || t.session === session)) void this.close(t.view).catch(() => undefined);
  }
  clear(): void { for (const t of this.#live.values()) void this.close(t.view).catch(() => undefined); }
  enforce(): void { for (const t of this.#live.values()) if (t.may()) void this.close(t.view).catch(() => undefined); }
}
