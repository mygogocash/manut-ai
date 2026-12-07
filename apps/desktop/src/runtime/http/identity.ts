// A member's name and face on the connected runtime (item 238h; docs/connected-writes.md, 6): the routes, what is checked here
// before anything is sent, and the words a refusal is told in. The ops are the host's (host.ts `renameMember`, `setFace`,
// `faceOf`); this is what they share with the reads and the tests.
//
// Rules this module keeps:
// - A name and a face change how this app draws the team and nothing else: the API sends no prompt, draft or message to a customer
//   with either, and the roster's names stay in the words the app says about a job (view.ts `memberName`).
// - The checks here only spare a trip: the API checks the same things from the bytes it is sent, and its answer is the one believed.
//   A picture is judged by its label here, since the page's bytes are the API's to read (a picture labelled one kind that is another
//   is the API's 400).
// - Manut keeps his name and face: the app's words name him everywhere, so a request for him is refused here with nothing sent.
import { t } from "../../i18n";
import { isObj } from "../../lib/guards";

/** The API's routes (docs/connected-writes.md, 6): `POST` a name with exactly `{ member, name }`, `POST` a face with exactly
 *  `{ member, face }`, and `GET` a face with `?member=`. */
export const TEAM_NAME_PATH = "/v1/team/name";
export const TEAM_FACE_PATH = "/v1/team/face";
export const faceReadPath = (member: string): string => `${TEAM_FACE_PATH}?member=${encodeURIComponent(member)}`;

/** A name's longest, in characters, as Practice keeps it and the API checks it. */
export const MAX_NAME = 64;
/** A picture's largest once decoded, as the API checks it: 320 KiB. */
export const MAX_FACE_BYTES = 320 * 1024;

const FACE_LABEL = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

/** The name to send, trimmed, or the code it is refused with: `too_long`, or `not_one_line` for a break or another control
 *  character. `""` is a name taken away. */
export function nameToSend(value: unknown): { ok: true; name: string } | { ok: false; code: "bad_request" | "name_too_long" | "name_not_one_line" } {
  if (typeof value !== "string") return { ok: false, code: "bad_request" };
  const name = value.trim();
  if ([...name].length > MAX_NAME) return { ok: false, code: "name_too_long" };
  if (/[\p{Cc}\u2028\u2029]/u.test(name)) return { ok: false, code: "name_not_one_line" };
  return { ok: true, name };
}

/** The code a picture is refused with before it is sent, or null: a data URL of a PNG, JPEG or WebP, whose size once decoded is
 *  within the API's. Its first bytes are the API's to judge. */
export function faceRefusal(data: unknown): "invalid_face" | "face_too_large" | null {
  if (typeof data !== "string") return "invalid_face";
  const match = FACE_LABEL.exec(data);
  if (!match) return data.length > MAX_FACE_BYTES * 2 ? "face_too_large" : "invalid_face";
  const base64 = match[1]!;
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return (base64.length * 3) / 4 - padding > MAX_FACE_BYTES ? "face_too_large" : null;
}

/** What a refusal says in words, by the API's code or one of this module's; any other is "did not make this change"
 *  (host.ts `changeRefused`). */
export function identityWords(code: string): string | null {
  switch (code) {
    case "name_too_long":
      return t("rt.name.tooLong", { max: MAX_NAME });
    case "name_not_one_line":
      return t("rt.name.oneLine");
    case "invalid_face":
      return t("rt.face.invalid");
    case "face_too_large":
    case "body_too_large":
      return t("rt.face.tooLarge");
    case "member_off":
      return t("rt.face.memberOff");
    case "buddy_keeps":
      return t("rt.face.buddyKeeps");
    default:
      return null;
  }
}

/** `{ rev, data }` as `GET /v1/team/face` answers it, or null when it is anything else. */
export function decodeFace(json: unknown): { rev: number; data: string } | null {
  if (!isObj(json) || typeof json.rev !== "number" || !Number.isSafeInteger(json.rev) || typeof json.data !== "string") return null;
  return FACE_LABEL.test(json.data) ? { rev: json.rev, data: json.data } : null;
}
