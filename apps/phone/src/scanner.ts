// The phone's camera QR reader (item 347, docs/remote-access.md, "The phone's side"), over the scanner plugin's Swift
// side (src-tauri/scanner/ios/Sources/ScannerPlugin.swift). The plugin opens a native full-screen reader for one code,
// asks for the camera only then, stops it as soon as a code is read or Cancel is pressed, and keeps no frame.
//
// The text it answers goes one place: `pairingFromScan`, which hands it to `readPairingLink`. Nothing else in the app
// reads a scanned text, so a code on a poster can never be anything but a pairing offer or a refusal.
import { invoke } from "@tauri-apps/api/core";
import { readPairingLink, type PairingOffer } from "@manut/remote-channel";

/** Tauri's `invoke`, or a test's stand-in. */
export type PluginCall = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

/** What a scan came to: a code's text, the person's Cancel (or an abort), or the camera not being allowed. */
export type ScanResult = { text: string } | { cancelled: true } | { refused: true };

export interface NativeScanner {
  /** False where there is no reader (a browser, Practice on the Mac): the page then offers paste only. */
  readonly available: boolean;
  /** Opens the reader. An aborted signal dismisses it and answers cancelled; a plugin that fails answers cancelled. */
  scan(signal?: AbortSignal): Promise<ScanResult>;
}

const command = (name: string) => `plugin:manut-scanner|${name}`;

function resultOf(answer: unknown): ScanResult {
  const a = answer !== null && typeof answer === "object" ? (answer as Record<string, unknown>) : {};
  if (typeof a.text === "string") return { text: a.text };
  if (a.refused === true) return { refused: true };
  return { cancelled: true };
}

/** True inside the app's web view, where Tauri's bridge is present. */
function insideTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function nativeScanner(call: PluginCall = invoke, available: boolean = insideTauri()): NativeScanner {
  return {
    available,
    async scan(signal) {
      if (!available || signal?.aborted) return { cancelled: true };
      // The scan's own name, so an abort's dismiss can only end the scan that asked and never one that opened since.
      const id = crypto.randomUUID();
      const dismiss = () => void call(command("dismiss"), { id }).then(undefined, () => undefined);
      signal?.addEventListener("abort", dismiss, { once: true });
      try {
        const result = resultOf(await call(command("scan"), { id }));
        // The native side may have answered with a text just before the abort reached it: the abort wins, so an aborted
        // scan never becomes a pairing offer.
        return signal?.aborted ? { cancelled: true } : result;
      } catch {
        return { cancelled: true };
      } finally {
        signal?.removeEventListener("abort", dismiss);
      }
    },
  };
}

/** What a scan means for pairing: the Mac's offer, or why there is none. `refused` is the camera; `unreadable` is a code that is not a pairing link. */
export type PairingScan = { offer: PairingOffer } | { cancelled: true } | { refused: true } | { unreadable: true };

/** The one reader of a scanned text: `readPairingLink` decides, and what it refuses is `unreadable`. */
export async function pairingFromScan(scanner: NativeScanner, signal?: AbortSignal): Promise<PairingScan> {
  const result = await scanner.scan(signal);
  if (!("text" in result)) return result;
  try {
    return { offer: readPairingLink(result.text) };
  } catch {
    return { unreadable: true };
  }
}

/** What the pairing screen asks of a reader (apps/web `Scanner`), said here so this file imports nothing from the web app: Scan with a picture element
 *  the browser's reader fills and the native one has no use for, and an answer of the text, null (stopped), or one of two words the screen
 *  says in its own voice: "refused" (the camera) and "unreadable" (a code that is not a pairing link). */
export interface PairingScanner {
  readonly available: boolean;
  scan(video: unknown, signal: AbortSignal): Promise<string | null>;
}

/** The phone's reader for the pairing screen. A code reaches the screen only after `pairingFromScan` has had `readPairingLink` accept it, so the
 *  screen never meets a poster's text; the screen then pairs with the text as it was read, as it does for the browser's reader. */
export function pairingScanner(native: NativeScanner = nativeScanner()): PairingScanner {
  return {
    available: native.available,
    async scan(_video, signal) {
      const read: { text: string | null } = { text: null };
      const tap: NativeScanner = {
        available: native.available,
        scan: async (s) => {
          const result = await native.scan(s);
          if ("text" in result) read.text = result.text;
          return result;
        },
      };
      const scanned = await pairingFromScan(tap, signal);
      if ("offer" in scanned && read.text !== null) return read.text;
      if ("refused" in scanned) return "refused";
      if ("unreadable" in scanned) return "unreadable";
      return null;
    },
  };
}
