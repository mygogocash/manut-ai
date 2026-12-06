// A face of the Manut family as inline SVG: the brand mark's own silhouette (its exact path, its 512 frame, its 115.2 corner
// and its 28-unit round stroke, as apps/desktop/src/assets/manut-mark.svg draws it), in a member's colours, with details cut
// out in the ground colour as the mark cuts out its tick, and one thing it wears for its job. Lifted from the redesign's
// generator (`fam()` in docs/design/redesign/flows/src/faces.js, ours), with three changes said where they are made: each
// state draws only its own parts, so a face is right with no stylesheet; paused closes the eye; and the coin's baht sign is
// a path, so it never waits on a font.
import { FAMILY, SWATCH_IDS, isAccessory, lookOf, type Accessory, type FaceLook } from "./looks";

/** The mark's silhouette, word for word. test/draw.test.ts holds it to the mark file. */
export const SILHOUETTE =
  "M186 168 C180 196 176 208 170 226 C162 244 146 256 138 270 C134 278 142 284 160 286 C164 292 158 298 158 304 C158 310 168 310 168 314 C168 320 158 322 160 330 C162 338 170 338 170 346 C172 366 178 386 204 392 C222 396 240 392 252 388 C258 410 256 430 246 444 C216 456 150 468 122 512 L512 512 L512 372 C470 366 428 356 404 330 C438 334 462 306 446 280 C478 268 482 222 452 208 C476 184 462 140 428 138 C432 104 392 76 362 92 C342 64 296 62 280 86 C252 70 212 84 208 116 C188 124 180 148 186 168 Z";
/** The mark's tick, the eye of a face at rest. */
export const TICK = "M192 232 L206 246 L232 216";
/** The mark's corner, in its 512 frame (22.5%). */
export const CORNER = 115.2;

/** What a face shows. Only work moves for as long as it lasts; done and join play once; ask and paused stand still
 *  (docs/motion.md, "Team faces"). */
export type FaceState = "idle" | "work" | "ask" | "done" | "join" | "paused";
export const FACE_STATES: readonly FaceState[] = ["idle", "work", "ask", "done", "join", "paused"];
export const isFaceState = (v: unknown): v is FaceState => typeof v === "string" && (FACE_STATES as readonly string[]).includes(v);

/** The eye each state wears: the mark's tick at rest and as it joins, a focused line at work, an open eye when it asks, a
 *  happy arc when it is done, and closed while paused. */
const EYES: Record<FaceState, (bg: string) => string> = {
  idle: (bg) => cut(bg, TICK),
  join: (bg) => cut(bg, TICK),
  work: (bg) => cut(bg, "M194 244 L230 240"),
  ask: (bg) => `<circle cx="212" cy="232" r="15" fill="${bg}"/>`,
  done: (bg) => cut(bg, "M192 240 C200 222 222 222 230 240"),
  paused: (bg) => cut(bg, "M192 230 C200 246 222 246 230 230"),
};

/** The details the mark's figure has at every size: the line of the neck, and the curls and ear of the head. */
const NECK = "M268 470 C310 482 370 474 404 448";
const CURLS = ["M372 136 C384 128 400 130 408 140", "M424 196 C436 196 446 206 446 218", "M412 262 C424 266 430 278 428 290", "M330 236 C346 230 360 244 354 262 C350 272 340 276 332 272"];
const BROW = "M188 190 C200 178 222 176 238 182";
const SMILE = "M174 318 C184 326 198 322 204 312";

/** A hand, drawn about its wrist at (0, 560) and raised by a move or a pose. */
const HAND =
  "M-46 560 L-42 420 C-48 384 -50 350 -42 322 C-38 308 -20 308 -18 322 L-16 344 L-12 304 C-11 290 8 290 9 304 L10 340 L14 310 C16 296 34 298 34 312 L33 352 L40 334 C44 322 62 326 59 342 L50 400 C46 420 44 440 46 560 Z";
const FINGERS = "M-16 352 L-16 380 M10 346 L10 378 M33 356 L33 380";

/** A detail cut out of the figure in the ground colour, as the mark cuts its tick: a round stroke, 28 units by default. */
function cut(bg: string, d: string, width = 28): string {
  return `<path d="${d}" fill="none" stroke="${bg}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

/** The things a member wears, in the wear colour `ac`, with cut-outs in the ground colour `bg`. */
function wearing(acc: Accessory, ac: string, bg: string): string {
  switch (acc) {
    case "none":
      return "";
    case "headset":
      return `<path fill="none" stroke="${ac}" stroke-width="28" stroke-linecap="round" d="M236 104 C292 28 430 50 446 168"/><rect x="404" y="196" width="66" height="96" rx="30" fill="${ac}"/><path fill="none" stroke="${ac}" stroke-width="14" stroke-linecap="round" d="M418 290 C404 350 320 372 222 354"/><circle cx="214" cy="352" r="16" fill="${ac}"/>`;
    case "glasses":
      return `<circle cx="214" cy="232" r="38" fill="none" stroke="${ac}" stroke-width="16"/><path stroke="${ac}" stroke-width="16" stroke-linecap="round" d="M252 226 L372 212"/>`;
    case "cap":
      return `<path fill="${ac}" d="M198 150 C202 70 300 40 380 58 C440 72 474 112 470 168 Z"/><path fill="${ac}" d="M104 176 C146 152 220 146 300 156 L300 182 C230 180 158 186 104 202 Z"/><path fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="12" stroke-linecap="round" d="M270 76 C320 68 380 82 420 110"/>`;
    case "beret":
      return `<ellipse cx="330" cy="92" rx="150" ry="50" fill="${ac}" transform="rotate(-8 330 92)"/><rect x="318" y="20" width="22" height="34" rx="10" fill="${ac}"/><path fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="12" stroke-linecap="round" d="M230 84 C280 62 360 58 410 70"/>`;
    case "flower":
      return `<g transform="translate(430 120)">${[0, 72, 144, 216, 288].map((a) => `<ellipse rx="24" ry="42" cy="-38" fill="${ac}" transform="rotate(${a})"/>`).join("")}<circle r="22" fill="${bg}"/></g>`;
    case "coin":
      // The generator writes the baht sign as text in IBM Plex Sans Thai; a path draws the same sign with no font to wait for.
      return `<circle cx="410" cy="440" r="54" fill="${ac}"/>${cut(bg, "M392 412 V468 M392 412 H410 C424 412 424 438 410 438 H392 M392 438 H413 C429 438 429 468 413 468 H392 M403 400 V480", 9)}`;
    case "bowtie":
      return `<path fill="${ac}" d="M300 452 L234 420 L234 488 Z M300 452 L366 420 L366 488 Z"/><circle cx="300" cy="454" r="18" fill="${ac}"/>`;
  }
}

/** A hand at `x`, the left one mirrored. Down, it waits 240 units below the frame, out of sight, for a move to raise it
 *  (done's cheer, join's wave); up, it is raised and still, tilted 4 degrees (ask). The move turns the group about the wrist,
 *  so the wrist is the group's own origin and no transform-origin is needed. */
function hand(side: "l" | "r", x: number, up: boolean, fg: string, bg: string): string {
  const pose = up ? `rotate(${side === "l" ? 4 : -4})` : "translate(0 240)";
  const mirror = side === "l" ? "scale(-1 1) " : "";
  return `<g transform="translate(${x} 560)"><g class="mf-h${side}" transform="${pose}"><g transform="${mirror}translate(0 -560)"><path paint-order="stroke" stroke="${bg}" stroke-width="9" stroke-linejoin="round" fill="${fg}" d="${HAND}"/>${cut(bg, FINGERS, 8)}</g></g></g>`;
}

/** The face's parts for one state, on top of the silhouette. */
function parts(st: FaceState, acc: Accessory, fg: string, bg: string, ac: string, lt: string): string {
  const brow = st === "ask" ? cut(bg, BROW, 14) : "";
  const smile = st === "done" || st === "join" ? cut(bg, SMILE, 12) : "";
  const laptop = st === "work" ? `<rect x="150" y="410" width="250" height="140" rx="18" fill="${lt}"/>${cut(bg, "M250 470 L250 470", 18)}` : "";
  const hands =
    st === "ask" ? hand("r", 462, true, fg, bg) : st === "done" ? hand("l", 70, false, fg, bg) + hand("r", 462, false, fg, bg) : st === "join" ? hand("r", 462, false, fg, bg) : "";
  return `${EYES[st](bg)}${brow}${smile}${wearing(acc, ac, bg)}${laptop}${hands}`;
}

/** What `face` takes besides the look, the state and the size. */
export interface FaceOptions {
  /** A name for the face's clip and gradients, unique in the page: a page that draws more than one face must give each its
   *  own (React's `useId`), since two elements of one id resolve to the first, and one inside a hidden part of the page
   *  would leave the others undrawn. Letters, digits, `_` and `-`; anything else is dropped. */
  readonly id?: string;
}

/**
 * A member's or a person's face as an SVG element's markup, `size` pixels square, showing `state`.
 *
 * `member` is a look (`FaceLook`), or a name of the redesign's family (`FAMILY`: manut, mali, kit...); any other name is
 * drawn in a colour of the set chosen by the name, wearing nothing. The colours are read as `#rrggbb` only, and a colour
 * that is not one is the figure's or Manut's own, so nothing but this module's own markup ever reaches the page.
 */
export function face(member: string | FaceLook, state: FaceState = "idle", size = 32, opts: FaceOptions = {}): string {
  const look = typeof member === "string" ? familyLook(member) : member;
  const st: FaceState = isFaceState(state) ? state : "idle";
  const figure = hex(look.figure) ?? FAMILY.manut!.figure;
  const ground = hex(look.ground) ?? FAMILY.manut!.ground;
  const wear = hex(look.wear) ?? figure;
  const round = look.round === true;
  // A person wears nothing, so nobody mistakes an AI member for a person.
  const acc: Accessory = round ? "none" : isAccessory(look.accessory) ? look.accessory : "none";
  // Paused is greyed as the design's filter greys it (grayscale .85, opacity .7), worked out here so it holds without CSS.
  const paused = st === "paused";
  const [bg, fg, ac] = paused ? [grey(ground), grey(figure), grey(wear)] : [ground, figure, wear];
  // The laptop is the wear colour, or the figure's where a look wears its ground (the generator's own rule).
  const lt = ac === bg ? fg : ac;
  const id = idOf(opts.id, `${ground}${figure}${wear}${acc}${round ? 1 : 0}${st}`);
  const side = Number.isFinite(size) && size > 0 ? Math.round(size * 100) / 100 : 32;
  const frame = round ? `<circle cx="256" cy="256" r="256"/>` : `<rect width="512" height="512" rx="${CORNER}"/>`;
  const curls = CURLS.map((d) => cut(bg, d, 12)).join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${side}" height="${side}" class="mf" data-s="${st}" aria-hidden="true" focusable="false">` +
    `<defs><clipPath id="c${id}">${frame}</clipPath>` +
    `<radialGradient id="g${id}" cx=".25" cy=".2" r=".9"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset=".7" stop-color="#fff" stop-opacity="0"/></radialGradient>` +
    `<linearGradient id="s${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${fg}" stop-opacity=".86"/><stop offset=".5" stop-color="${fg}"/></linearGradient></defs>` +
    `<g clip-path="url(#c${id})"${paused ? ` opacity=".7"` : ""}><rect width="512" height="512" fill="${bg}"/><rect width="512" height="512" fill="url(#g${id})"/>` +
    `<g class="mf-body"><path fill="url(#s${id})" d="${SILHOUETTE}"/>${cut(bg, NECK, 14)}${curls}${parts(st, acc, fg, bg, ac, lt)}</g>` +
    `</g></svg>`
  );
}

/** A name's look: the family's own, or a colour of the set from the name's letters, wearing nothing. */
export function familyLook(name: string): FaceLook {
  // Only the family's own entries: a name such as "constructor" or "__proto__" would otherwise read through to what every
  // object inherits, and draw that instead of a look.
  if (Object.prototype.hasOwnProperty.call(FAMILY, name)) return FAMILY[name]!;
  let h = 7;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return lookOf({ colour: SWATCH_IDS[h % SWATCH_IDS.length]!, accessory: "none" });
}

const hex = (v: string | undefined): string | null => (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toUpperCase() : null);

/** The colour as CSS's grayscale(.85) leaves it: 85% of the way to its own grey, by the filter's own matrix. */
export function grey(c: string): string {
  const n = Number.parseInt(c.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const k = 1 - 0.85;
  const out = [
    (0.2126 + 0.7874 * k) * r + (0.7152 - 0.7152 * k) * g + (0.0722 - 0.0722 * k) * b,
    (0.2126 - 0.2126 * k) * r + (0.7152 + 0.2848 * k) * g + (0.0722 - 0.0722 * k) * b,
    (0.2126 - 0.2126 * k) * r + (0.7152 - 0.7152 * k) * g + (0.0722 + 0.9278 * k) * b,
  ];
  return `#${out.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

/** The face's own name for its clip and gradients: the caller's, cleaned, or one made from what the face looks like. */
function idOf(given: string | undefined, what: string): string {
  const clean = (given ?? "").replace(/[^\w-]/g, "");
  if (clean) return `mf${clean}`;
  let h = 5381;
  for (const ch of what) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return `mf${h.toString(36)}`;
}
