// How a session terminal's screen travels to its display in the second window (item 163j), over the protocol's one `terminal` view.
//
// The shell holds one snapshot at a time and every snapshot is limited (types.ts `LIMITS`), while a terminal's screen can be several
// megabytes. So each message the owner sends (a screen, a run of output, a state, an end) is written as JSON, then UTF-8, then base64,
// and cut into pages of the view's `data`; each page is published as its own snapshot, and the next goes out only after the display
// said (`terminal-delivered`) it took this one in. Base64 because a program's output is bytes, not text, and a byte that is half of a
// multi-byte character must reach the display's parser exactly as it left the program's.
//
// This file is the one place both ends read and write that form, and it imports nothing of either end: the display (secondary
// window) reaches it, and a window that is not main must not reach an owner (windows/secondary.test.ts keeps the import graph so).
import type { Carried } from "../sessions/term/park";
import { LIMITS } from "./types";

/** What the owner keeps for a display (sessions/termOwner.ts `TransferFrame`, which this is structurally the same as). */
export type WireFrame =
  | { kind: "snapshot"; generation: number; sequence: number; data: string; carried: Carried; cols: number; rows: number }
  | { kind: "output"; generation: number; sequence: number; data: string | Uint8Array };

/** Why a display ended: the person or the display's own failure returned it, the terminal itself went, the terminal's state cannot
 *  be shown there (`reason` says which, as the owner's capture words it), or main stopped hearing from the display. */
export type EndWhy = "returned" | "removed" | "refused" | "lost";

export type Message =
  | { t: "frames"; frames: WireFrame[] }
  /** The display holds the keys and the size at `generation` (`live`), and the program takes them (`input`: not once it ended). */
  | { t: "state"; generation: number; live: boolean; input: boolean }
  | { t: "end"; why: EndWhy; reason?: string };

/** One page of a message, which is what a `terminal` view carries. Base64 is ASCII, so its length is its byte count. */
export interface Page {
  readonly offset: number;
  readonly totalBytes: number;
  readonly data: string;
}

/** A page's length: under the view's own limit with room to spare, so a page can never be refused for its size alone. */
export const PAGE_BYTES = 30 * 1024;

// ---- base64 ----------------------------------------------------------------------------------------------------------------

const CHUNK = 0x2000;
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += CHUNK) binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK));
  return btoa(binary);
}
export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ---- messages --------------------------------------------------------------------------------------------------------------

/** The message as the wire writes it: JSON, with a byte-array's bytes as base64, then UTF-8, then base64. Throws when it would not
 *  fit the view's total (`LIMITS.viewBytes`), which the owner reports as a screen too large to copy. */
export function encode(message: Message): string {
  const json = JSON.stringify(message, (_key, value: unknown) => (value instanceof Uint8Array ? { $bytes: toBase64(value) } : value));
  const wire = toBase64(new TextEncoder().encode(json));
  if (wire.length > LIMITS.viewBytes) throw new Error("terminal_message_too_large");
  return wire;
}

/** The pages of an encoded message, in order: at least one, each within `PAGE_BYTES`. */
export function pagesOf(wire: string): Page[] {
  const pages: Page[] = [];
  for (let offset = 0; offset < wire.length; offset += PAGE_BYTES) pages.push({ offset, totalBytes: wire.length, data: wire.slice(offset, offset + PAGE_BYTES) });
  return pages.length ? pages : [{ offset: 0, totalBytes: 0, data: "" }];
}

const count = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= max;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const numbers = (v: unknown, max: number): v is number[] => Array.isArray(v) && v.length <= max && v.every(finite);

// A colour is xterm's packed attribute word, which may carry a sign, so only that it is a number is checked.
function bufferExtra(v: unknown): boolean {
  if (!record(v)) return false;
  return finite(v.savedX) && finite(v.savedRow) && finite(v.savedFg) && finite(v.savedBg) && numbers(v.tabs, LIMITS.dimension * 4) && (v.savedCharset === undefined || v.savedCharset === null || record(v.savedCharset));
}
function carried(v: unknown): v is Carried {
  if (!record(v) || !bufferExtra(v.normal) || !bufferExtra(v.alt) || !count(v.scrolledUp)) return false;
  if (v.kitty === null) return true;
  const k = v.kitty;
  return record(k) && count(k.flags) && count(k.mainFlags) && count(k.altFlags) && numbers(k.mainStack, 64) && numbers(k.altStack, 64);
}

function frame(v: unknown): WireFrame | null {
  if (!record(v) || !count(v.generation) || !count(v.sequence)) return null;
  if (v.kind === "output") {
    if (typeof v.data === "string") return { kind: "output", generation: v.generation, sequence: v.sequence, data: v.data };
    const bytes = record(v.data) && typeof v.data.$bytes === "string" ? v.data.$bytes : null;
    if (bytes === null) return null;
    try {
      return { kind: "output", generation: v.generation, sequence: v.sequence, data: fromBase64(bytes) };
    } catch {
      return null;
    }
  }
  if (v.kind === "snapshot") {
    if (typeof v.data !== "string" || !carried(v.carried) || !count(v.cols, LIMITS.dimension) || !count(v.rows, LIMITS.dimension) || v.cols < 1 || v.rows < 1) return null;
    return { kind: "snapshot", generation: v.generation, sequence: v.sequence, data: v.data, carried: v.carried, cols: v.cols, rows: v.rows };
  }
  return null;
}

/** The message a whole wire text says, or null for anything this form does not write: nothing a display receives is taken on trust. */
export function decode(wire: string): Message | null {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(fromBase64(wire)));
  } catch {
    return null;
  }
  if (!record(value)) return null;
  switch (value.t) {
    case "frames": {
      if (!Array.isArray(value.frames) || value.frames.length === 0 || value.frames.length > 64) return null;
      const frames: WireFrame[] = [];
      for (const raw of value.frames) {
        const one = frame(raw);
        if (!one) return null;
        frames.push(one);
      }
      return { t: "frames", frames };
    }
    case "state":
      return count(value.generation) && typeof value.live === "boolean" && typeof value.input === "boolean" ? { t: "state", generation: value.generation, live: value.live, input: value.input } : null;
    case "end":
      if (value.why !== "returned" && value.why !== "removed" && value.why !== "refused" && value.why !== "lost") return null;
      if (value.reason !== undefined && (typeof value.reason !== "string" || value.reason.length > 64)) return null;
      return { t: "end", why: value.why, ...(value.reason === undefined ? {} : { reason: value.reason }) };
    default:
      return null;
  }
}

// ---- the display's side of paging -----------------------------------------------------------------------------------------

export type Taken = { readonly kind: "more" } | { readonly kind: "whole"; readonly wire: string } | { readonly kind: "bad" };

/** Puts the pages of one message back together. The first page (offset 0) always starts a message afresh; any other must continue
 *  the one being read, at the offset it stopped at and with the same total, or the message is bad and what was read is dropped. */
export class Assembler {
  #parts: string[] = [];
  #have = 0;
  #total = 0;

  take(page: Page): Taken {
    if (page.offset === 0) {
      this.#parts = [];
      this.#have = 0;
      this.#total = page.totalBytes;
    } else if (page.offset !== this.#have || page.totalBytes !== this.#total) {
      this.#parts = [];
      this.#have = 0;
      return { kind: "bad" };
    }
    this.#parts.push(page.data);
    this.#have += page.data.length;
    if (this.#have > this.#total) return { kind: "bad" };
    if (this.#have < this.#total) return { kind: "more" };
    const wire = this.#parts.join("");
    this.#parts = [];
    this.#have = 0;
    return { kind: "whole", wire };
  }
}
