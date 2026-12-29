// A computer use card's fields read from an ask's tool data, as a leaf module (item 221c): a lane's own window draws the same card words
// as main's card from its own fold of the core (windows/askRows.ts), and must not load computer.ts, which calls the shell's computer
// commands. computer.ts re-exports it.
import type { ComputerAsk } from "../lib/protocol";

/** What a computer use card can be about: a first look at an app, or one of the actions (typing is `set` into an
 *  empty field, `append` to add at the end without replacing, or `replace` for a field that holds anything). */
const ACTS: readonly ComputerAsk["act"][] = ["look", "click", "set", "append", "replace", "key", "menu", "scroll"];

/** Invisible format characters (Unicode's general category Cf: bidi overrides and isolates, zero-width spaces). The
 *  shell takes them out of what an app says and refuses text to type that holds any (room.rs `clean`); the page takes
 *  them out again, so a card can never read otherwise than what it names. */
const FORMAT = /\p{Cf}/gu;
const clean = (t: string) => t.replace(FORMAT, "");

/** The largest picture of a control a card draws (base64 of the shell's 256 KB cap), and the shape of base64. */
const PICTURE_CHARS = 350_000;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** `v` as a computer use card's fields, or null when it is not one this page can draw whole. */
export function computerAsk(v: unknown): ComputerAsk | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const c = v as Record<string, unknown>;
  const text = (x: unknown) => (typeof x === "string" ? clean(x) : undefined);
  if (!ACTS.includes(c.act as ComputerAsk["act"]) || typeof c.app !== "string" || !clean(c.app)) return null;
  const menu = Array.isArray(c.menu) && c.menu.every((m) => typeof m === "string") ? (c.menu).map(clean) : undefined;
  if (c.menu !== undefined && !menu) return null;
  for (const k of ["window", "control", "text", "keys"]) if (c[k] !== undefined && text(c[k]) === undefined) return null;
  // typing that replaces what a field holds is drawn only with how much it holds, and that count rides on nothing else
  const replaces = typeof c.replaces === "number" && Number.isInteger(c.replaces) && c.replaces >= 1 ? c.replaces : undefined;
  if ((c.act === "replace") !== (replaces !== undefined) || (c.act !== "replace" && c.replaces !== undefined)) return null;
  if (c.rich !== undefined && typeof c.rich !== "boolean") return null;
  const rich = c.act === "replace" && c.rich === true ? true : undefined;
  if (c.bringsFront !== undefined && typeof c.bringsFront !== "boolean") return null;
  const bringsFront = c.act === "key" && c.bringsFront === true ? true : undefined;
  // a picture that is not a small base64 PNG is left out: the card is whole without it
  const picture = typeof c.picture === "string" && c.picture.length <= PICTURE_CHARS && BASE64.test(c.picture) ? c.picture : undefined;
  return {
    act: c.act as ComputerAsk["act"],
    app: clean(c.app),
    ...(text(c.window) !== undefined ? { window: text(c.window) } : {}),
    ...(text(c.control) !== undefined ? { control: text(c.control) } : {}),
    ...(text(c.text) !== undefined ? { text: text(c.text) } : {}),
    ...(text(c.keys) !== undefined ? { keys: text(c.keys) } : {}),
    ...(menu ? { menu } : {}),
    ...(replaces !== undefined ? { replaces } : {}),
    ...(rich ? { rich } : {}),
    ...(bringsFront ? { bringsFront } : {}),
    ...(picture ? { picture } : {}),
  };
}
