/// What a member's display name and face must be before the shop keeps them (item 238h, docs/connected-writes.md, 6). The
/// Worker checks a request with these and the shop's object checks again, so the two refuse the same things. A name and a
/// face only change how the owner's own app draws the team: no prompt, draft or message to a customer reads either.

import { maskSecrets } from "@manut/mask-secrets";

/// Characters, as code points, a member's name may have once trimmed.
export const MAX_NAME_CHARS = 64;
/// A picture's size once decoded: more than the 256-pixel square PNG the desktop makes can be.
export const MAX_FACE_BYTES = 320 * 1024;
/// A data URL of that many bytes in base64, with its prefix and some slack. The face route's body limit, since the
/// ingress limit of 256 KiB is too small for a picture this size.
export const MAX_FACE_BODY_BYTES = Math.ceil(MAX_FACE_BYTES / 3) * 4 + 256;

/// A line break or any other control character, which makes a name more than one line.
const NOT_ONE_LINE = /[\p{Cc}\u2028\u2029]/u;

/// The name to keep: trimmed, one line, masked by the app's one masker and cut again since a mask can be longer than what
/// it hides. `""` is a name taken away (the roster's own comes back). Null when the value is not a name.
export function cleanName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if ([...trimmed].length > MAX_NAME_CHARS || NOT_ONE_LINE.test(trimmed)) return null;
  return [...maskSecrets(trimmed)].slice(0, MAX_NAME_CHARS).join("").trim();
}

const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

/// What a picture's first bytes say it is, never what its label says. SVG is none of these on purpose: it is a program
/// the page would run, not a picture.
function sniff(bytes: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | null {
  const at = (offset: number, ...expected: number[]) => expected.every((byte, i) => bytes[offset + i] === byte);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  // "RIFF", four bytes of length, then "WEBP".
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

export type FaceCheck = { ok: true; data: string } | { ok: false; error: "invalid_face" | "face_too_large" };

/// A face as a data URL, checked by its decoded first bytes, whose kind must be the one the URL claims, and its size.
/// What is kept is the URL rebuilt from the bytes' own kind.
export function checkFace(value: unknown): FaceCheck {
  if (typeof value !== "string") return { ok: false, error: "invalid_face" };
  // A text this long cannot decode to a permitted size, so it is refused before anything is decoded.
  if (value.length > MAX_FACE_BODY_BYTES) return { ok: false, error: "face_too_large" };
  const match = DATA_URL.exec(value);
  if (!match) return { ok: false, error: "invalid_face" };
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(match[2]!), (char) => char.charCodeAt(0));
  } catch {
    return { ok: false, error: "invalid_face" };
  }
  if (bytes.length > MAX_FACE_BYTES) return { ok: false, error: "face_too_large" };
  const kind = sniff(bytes);
  if (kind === null || kind !== match[1]) return { ok: false, error: "invalid_face" };
  return { ok: true, data: `data:${kind};base64,${match[2]}` };
}
