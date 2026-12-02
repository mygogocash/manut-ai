// A preview is a raster in memory. No address, HTML, storage or executable page crosses this boundary.
import { fromBase64Url } from "@manut/remote-channel";

export const PREVIEW_MAX_BYTES = 4 * 1024 * 1024;
export const PREVIEW_PART = 32 * 1024;
export const PREVIEW_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
/** The refusals of a click or typing after which the hold stands on the machine, so it stands here too: the page was still
 *  loading (108l); typing reached a phone simulator and may have arrived in part (item 110); the simulator was busy with
 *  another press; or the text had more `%s` than one typing takes (item 110a). Any other refusal says no hold stands. */
const KEEPS_HOLD: ReadonlySet<unknown> = new Set(["loading", "uncertain", "busy", "too_long"]);
export type ViewAction = { kind: "picture"; frame: string | null; offset: number }
  | { kind: "control"; held: boolean } | { kind: "click"; x: number; y: number } | { kind: "text"; text: string };
type Message = Record<string, unknown>;

/** A MIME label alone does not prove that a machine sent a raster. The image decoder still decides if it decodes. */
export function validateRaster(mime: unknown, bytes: Uint8Array): boolean {
  if (!bytes.length || bytes.length > PREVIEW_MAX_BYTES) return false;
  if (mime === "image/png") return [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b);
  if (mime === "image/jpeg") return bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (mime === "image/webp") return bytes.length >= 12 && [82, 73, 70, 70].every((b, i) => bytes[i] === b)
    && [87, 69, 66, 80].every((b, i) => bytes[i + 8] === b);
  return false;
}

export class MachinePreview {
  #closed = false;
  #held = false;
  #controlTurn = 0;
  #reading = false;
  #listeners = new Set<() => void>();
  width = 0;
  height = 0;
  constructor(readonly id: string, readonly send: (name: string, fields: Message) => Promise<Message | null>) {}
  get closed(): boolean { return this.#closed; }
  get held(): boolean { return this.#held; }
  subscribe(run: () => void): () => void { this.#listeners.add(run); return () => this.#listeners.delete(run); }
  #changed(): void { for (const run of this.#listeners) run(); }
  ended(): void { this.#closed = true; this.#held = false; this.#controlTurn++; this.width = 0; this.height = 0; this.#changed(); }
  async control(held: boolean): Promise<boolean> {
    if (this.#closed) return false;
    const turn = ++this.#controlTurn;
    // Release stops local input before the network can answer, even when it is slow or gone.
    if (!held) { this.#held = false; this.#changed(); }
    const result = await this.send("view_input", { action: { kind: "control", held } });
    if (this.#closed || turn !== this.#controlTurn) {
      // Taking control can wait behind a passkey sheet that outlasts the person's hold (they let go or pressed again, or the
      // view ended, while it was open). A `done` means the machine armed the hold all the same, so a release goes after it to
      // take it down. The release asks for no passkey (item 108l) and so goes through whatever state Work's 15 minutes are
      // in; it does not renew them either.
      if (held && result?.t === "done") await this.send("view_input", { action: { kind: "control", held: false } });
      return false;
    }
    this.#held = held && result?.t === "done"; this.#changed();
    return result?.t === "done";
  }
  click(x: number, y: number): Promise<boolean> {
    if (this.#closed || !this.#held || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x >= 1 || y < 0 || y >= 1) return Promise.resolve(false);
    return this.#input({ kind: "click", x, y });
  }
  text(text: string): Promise<boolean> {
    if (this.#closed || !this.#held || !text.length || new TextEncoder().encode(text).length > 4096) return Promise.resolve(false);
    return this.#input({ kind: "text", text });
  }
  /** Click and typing. A machine refuses an input of this shape when no hold stands there (it was dropped or the view
   *  ended), so a refusal drops the local hold to match and the screen stops offering a hold that does nothing. The
   *  refusals that do not are `KEEPS_HOLD`'s: the machine kept the hold, so it stands here too and the person tries again
   *  (once the page has loaded, the simulator is free, or the text is shorter). An answer that comes after the person
   *  pressed Take control or let go again is of an older hold and changes nothing; no answer at all says nothing either way.
   *
   *  Dropping the hold here also lets go of it on the machine (item 110a): a refusal that never reached the view (a passkey,
   *  a level), or an older machine that kept its hold through a refusal, would otherwise leave the machine showing the person
   *  there that a phone is in control. A release asks for no passkey (item 108l), so it goes whatever the refusal was. */
  async #input(action: Message): Promise<boolean> {
    const turn = this.#controlTurn;
    const reply = await this.send("view_input", { action });
    if (reply?.t === "done") return true;
    if (reply?.t === "refused" && !KEEPS_HOLD.has(reply.reason) && !this.#closed && turn === this.#controlTurn && this.#held) {
      // A new turn, so an answer to a Take control sent before this is of the hold that ended here.
      this.#held = false; this.#controlTurn++; this.#changed();
      void this.send("view_input", { action: { kind: "control", held: false } }).catch(() => undefined);
    }
    return false;
  }
  async close(): Promise<void> {
    if (this.#closed) return;
    this.ended(); await this.send("view_close", {});
  }
  /** Every chunk must belong to one frame, with one size and type. Nothing is kept on this object after the call. */
  async nextPicture(): Promise<Blob | null> {
    if (this.#closed || this.#reading) return null;
    this.#reading = true;
    try {
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let offset = 0, total = 0, mime = "", frame: string | null = null, width = 0, height = 0;
      do {
        const reply = await this.send("view_input", { action: { kind: "picture", frame, offset } });
        if (this.#closed) return null;
        // A picture the machine will not give for want of a passkey means Work's 15 minutes without an act have passed;
        // watching alone does not renew them. A machine now says it as a plain `passkey_required` and never asks, and one built
        // before item 108l asked with a challenge: both are the same end.
        if (reply?.t !== "done") throw new Error(reply?.t === "challenge" || reply?.t === "refused" && reply.reason === "passkey_required" ? "preview_idle" : "preview_unavailable");
        if (offset === 0 && reply.picture === null) return null;
        const p = reply.picture as Message | null;
        if (!p || typeof p.frame !== "string" || !PREVIEW_ID.test(p.frame) || !["image/png", "image/jpeg", "image/webp"].includes(String(p.mime))
          || typeof p.data !== "string" || p.data.length > Math.ceil(PREVIEW_PART / 3) * 4
          || typeof p.total !== "number" || !Number.isSafeInteger(p.total) || p.total <= 0 || p.total > PREVIEW_MAX_BYTES || p.offset !== offset
          || typeof p.width !== "number" || !Number.isInteger(p.width) || p.width < 1 || p.width > 4096
          || typeof p.height !== "number" || !Number.isInteger(p.height) || p.height < 1 || p.height > 4096) throw new Error("preview_invalid");
        if (offset && (p.total !== total || p.mime !== mime || p.frame !== frame || p.width !== width || p.height !== height)) throw new Error("preview_invalid");
        total = p.total; mime = p.mime as string; frame = p.frame; width = p.width; height = p.height;
        let bytes: Uint8Array<ArrayBuffer>;
        try { bytes = fromBase64Url(p.data) as Uint8Array<ArrayBuffer>; } catch { throw new Error("preview_invalid"); }
        if (bytes.length !== Math.min(PREVIEW_PART, total - offset)) throw new Error("preview_invalid");
        chunks.push(bytes); offset += bytes.length;
      } while (offset < total);
      const bytes = new Uint8Array(total); let at = 0;
      for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
      if (!validateRaster(mime, bytes)) throw new Error("preview_invalid");
      this.width = width; this.height = height;
      return new Blob([bytes], { type: mime });
    } finally { this.#reading = false; }
  }
}
