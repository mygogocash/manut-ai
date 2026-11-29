// Hint patterns lifted from Paradev's packages/port-scanner/src/port-manager.ts and its #3372 tests,
// 3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c (MIT, Copyright (c) 2025-2026 Superset Inc.).
// A hint requests a read only. No address or port in output is trusted as ownership evidence.
import { withoutEscapes } from "@manut/dev-url";
import { changes } from "../lib/changes";

export const portHints = changes();
const PATTERNS = [
  /listening\s+on\s+(?:port\s+)?(\d+)/i,
  /server\s+(?:started|running)\s+(?:on|at)\s+(?:http:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0)?:?(\d+)/i,
  /ready\s+on\s+(?:http:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0)?:?(\d+)/i,
  /\bLocal:\s+https?:\/\//i,
  /development\s+server\s+at\s+https?:\/\//i,
];
export const containsPortHint = (text: string): boolean => PATTERNS.some(p => p.test(withoutEscapes(text)));

/** Each output stream has its own small tail, so even a banner split across pipe messages wakes a visible reader. */
export function createPortHintReader(hint: () => void) {
  let tail = "";
  const decoder = new TextDecoder();
  return (data: string | Uint8Array): void => {
    const text = typeof data === "string" ? data : decoder.decode(data, { stream: true });
    const next = tail + text.slice(-8192);
    if (containsPortHint(next)) { tail = ""; hint(); }
    else tail = next.slice(-512);
  };
}
