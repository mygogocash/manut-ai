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
}
type Message = Record<string, unknown>;
/** The shell answers a Take control it cannot arm yet with the word `loading`; Tauri hands it back as the rejection itself. */
const stillLoading = (error: unknown) => error === "loading" || error instanceof Error && error.message === "loading";
/** A phone simulator's typing that reached the device and did not finish (item 110): some of it may have arrived. */
const uncertainTyping = (error: unknown) => error === "uncertain" || error instanceof Error && error.message === "uncertain";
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
  async open(device: string, session: string, target: ViewTarget, may: () => string | null): Promise<string> {
    if (may()) throw new Error("level");
    // The native host resolves a port from live Previews roots and their listeners, and constructs loopback itself; a
    // simulator only from the shell's own list of this Mac's devices that are on.
    const { view: native } = await this.host.open(target);
    if (may()) { await this.host.close(native); throw new Error("closed"); }
    const view = crypto.randomUUID();
    const t: Live = { view, native, device, session, held: false, active: true, may, timer: null, last: null, frame: null, reading: false, io: Promise.resolve() };
    this.#live.set(view, t); this.#arm(t);
    return view;
  }
  /** What a view request leaves: the fields of its answer; `null` when nothing was done, because the view, or the hold it
   *  needed, is not there (refused as not taken); or `"loading"` when the page could not take a click or typing yet, which
   *  leaves the hold as it was, in the window and for the viewer, and is refused under its own word so that the viewer keeps
   *  its own hold too, where not taken tells it that none stands. */
  async action(device: string, session: string, view: string, action: ViewAction): Promise<Message | "loading" | "uncertain" | null> {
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
        // A page that is still loading cannot be armed yet, and the person may press again; any other failure ends the view.
        if (!stillLoading(error)) await this.close(view);
        throw error;
      }
    } else {
      // Input with no hold is dropped, and said to be: `done` would tell the viewer a click or typing landed that nothing saw.
      if (!t.held) return null;
      let delivered = false, loading = false, uncertain = false;
      const input = t.io.then(async () => {
        // The hold can go down while this waits behind an earlier native call, so it is read again here, and what was
        // dropped for it is refused as well.
        if (!t.active || t.may() || !t.held) return;
        let sent: boolean;
        try { sent = await this.host.input(t.native, action); } catch (error) {
          // Typing into a phone simulator that did not finish may have typed some of it (item 110): the hold stands, and the
          // viewer is told to look before sending it again rather than told nothing arrived.
          if (uncertainTyping(error)) { uncertain = true; return; }
          // A page that is loading again (right after a click that navigated, say) cannot take input yet. The person has not
          // let go and the page will finish, so the hold stands here and in the window, and only this input is lost.
          if (!stillLoading(error)) throw error;
          loading = true; return;
        }
        if (!sent) {
          t.held = false;
          await this.close(t.view);
          throw new Error("input_dropped");
        }
        delivered = true;
      });
      t.io = input.catch(() => undefined); await input;
      // Loading says that the hold stands, so it is said only while the view does: one that ended meanwhile has none.
      if (loading) return this.#owns(device, session, view) ? "loading" : null;
      if (uncertain) return this.#owns(device, session, view) ? "uncertain" : null;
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
