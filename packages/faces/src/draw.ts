// A face of the Manut family as inline SVG: the approved Cast heads (mali, ploy, arm, nok, kit, guest, and Manut's own
// curled head; matching the 55 owner-approved SVGs under `packages/faces/assets/cast/`) drawn at three size crops
// (<28px, 28-55px including 36px side menu, and >=56px up to 144px) on a 30% portrait ground (`rx = viewWidth * 0.3`,
// while the brand mark keeps its own 22.5% `CORNER = 115.2`).
//
// Strict render-boundary safety: all head names are checked against the fixed allow-list (`isFaceHead`) and all colours
// are read as exact 6-digit `#RRGGBB` hex only (`normalizeHexColor`). An unknown face or head falls back safely to a plain
// member wearing nothing, and no arbitrary SVG or network URL ever reaches the page.
import {
  FAMILY,
  LEGACY_ACCESSORY_HEAD,
  MANUT_LOOK,
  SWATCH_IDS,
  isAccessory,
  isFaceHead,
  normalizeHexColor,
  swatch,
  type Accessory,
  type FaceHead,
  type FaceLook,
} from "./looks";

/** The brand mark's silhouette, word for word. test/draw.test.ts holds it to `apps/desktop/src/assets/manut-mark.svg`. */
export const SILHOUETTE =
  "M186 168 C180 196 176 208 170 226 C162 244 146 256 138 270 C134 278 142 284 160 286 C164 292 158 298 158 304 C158 310 168 310 168 314 C168 320 158 322 160 330 C162 338 170 338 170 346 C172 366 178 386 204 392 C222 396 240 392 252 388 C258 410 256 430 246 444 C216 456 150 468 122 512 L512 512 L512 372 C470 366 428 356 404 330 C438 334 462 306 446 280 C478 268 482 222 452 208 C476 184 462 140 428 138 C432 104 392 76 362 92 C342 64 296 62 280 86 C252 70 212 84 208 116 C188 124 180 148 186 168 Z";
/** The mark's tick, the eye of a face at rest. */
export const TICK = "M192 232 L206 246 L232 216";
/** The brand mark's own corner in its 512 frame (22.5%). Kept for brand-mark parity; portraits use `PORTRAIT_CORNER`. */
export const CORNER = 115.2;
/** The portrait ground's corner in its 512 frame (30% of 512). */
export const PORTRAIT_CORNER = 153.6;

/** Size-driven drawing detail tiers: small (<28px), medium (28-55px, including 36px side menu), and large (>=56px). */
export type FaceDetail = "sm" | "md" | "lg";

/** Picks the level of detail for `size` px so portraits stay legible at 16-24px and rich at 56-144px. */
export function faceDetail(size: number): FaceDetail {
  if (size < 28) return "sm";
  if (size < 56) return "md";
  return "lg";
}

/** What a face shows. Only work moves for as long as it lasts; done and join play once; ask and paused stand still
 *  (docs/motion.md, "Team faces"). */
export type FaceState = "idle" | "work" | "ask" | "done" | "join" | "paused";
export const FACE_STATES: readonly FaceState[] = ["idle", "work", "ask", "done", "join", "paused"];
export const isFaceState = (v: unknown): v is FaceState => typeof v === "string" && (FACE_STATES as readonly string[]).includes(v);

type RenderedHead = FaceHead | "plain";

interface Tones {
  readonly g: string;
  readonly f: string;
  readonly w: string;
  readonly k: string;
  readonly l: string;
  readonly d: string;
  readonly h: string;
  readonly r: string;
}

function mixHex(a: string, b: string, t: number): string {
  const parts = [1, 3, 5].map((i) => {
    const av = Number.parseInt(a.slice(i, i + 2), 16);
    const bv = Number.parseInt(b.slice(i, i + 2), 16);
    return Math.round(av * (1 - t) + bv * t)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${parts.join("").toUpperCase()}`;
}

function buildTones(g: string, f: string, w: string, paused: boolean): Tones {
  const base: Tones = {
    g,
    f,
    w,
    k: mixHex(w, f, 0.42),
    l: mixHex(g, "#FFFFFF", 0.62),
    d: mixHex(w, f, 0.3),
    h: mixHex(w, "#FFFFFF", 0.38),
    r: mixHex(f, w, 0.34),
  };
  if (!paused) return base;
  return {
    g: grey(base.g),
    f: grey(base.f),
    w: grey(base.w),
    k: grey(base.k),
    l: grey(base.l),
    d: grey(base.d),
    h: grey(base.h),
    r: grey(base.r),
  };
}

const line = (d: string, c: string, w: number, x = "") =>
  `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${x}/>`;
const fill = (d: string, c: string, x = "") =>
  `<path d="${d}" fill="${c}"${/stroke|opacity/.test(x) || !c.startsWith("#") ? "" : ` stroke="${c}" stroke-width="7" stroke-linejoin="round"`}${x}/>`;

// ---- Approved Cast geometry (matches `packages/faces/assets/cast/*.svg`, parameterized for all 7 swatch colours) ----

const MANUT_HEAD =
  "M186 168 C180 196 176 208 170 226 C162 244 146 256 138 270 C134 278 142 284 160 286 C164 292 158 298 158 304 C158 310 168 310 168 314 C168 320 158 322 160 330 C162 338 170 338 170 346 C172 366 178 386 204 392 C222 396 240 392 252 388 C262 424 290 440 326 436 C372 430 400 390 404 330 C438 334 462 306 446 280 C478 268 482 222 452 208 C476 184 462 140 428 138 C432 104 392 76 362 92 C342 64 296 62 280 86 C252 70 212 84 208 116 C188 124 180 148 186 168 Z";
const BODY_PATH =
  "M252 388 C258 410 256 430 246 444 C214 455 134 474 112 552 C102 596 98 650 98 700 L640 700 C640 620 638 560 628 512 C616 436 574 382 512 372 C470 366 428 356 404 330 C380 296 270 320 252 388 Z";
const NECK_FILL =
  "M252 388 C258 410 256 430 246 444 C262 500 400 490 446 350 C430 346 414 340 404 330 C380 296 270 320 252 388 Z";
const NECKLINE = "M244 440 C268 500 404 492 436 344 L700 300 L700 660 L60 660 L60 470 Z";
const MANUT_NECK_CUT = "M268 470 C310 482 370 474 404 448";

const CURL = {
  top: "M372 136 C384 128 400 130 408 140",
  back: "M424 196 C436 196 446 206 446 218",
  low: "M412 262 C424 266 430 278 428 290",
};
const EAR = "M330 236 C346 230 360 244 354 262 C350 272 340 276 332 272";
const REST =
  " C262 424 290 440 326 436 C372 430 400 390 404 330 C430 292 442 246 436 196 C428 122 376 84 312 84 C240 84 188 116 186 168 Z";

const FRONT: Readonly<Record<Exclude<FaceHead, "manut">, string>> = {
  mali: "C182 192 180 212 176 230 C170 244 154 250 147 260 C142 271 150 283 164 285 C167 292 157 297 156 304 C156 311 167 311 168 315 C168 320 158 323 159 331 C161 339 171 340 170 348 C167 374 186 395 214 396 C230 396 242 392 252 388",
  ploy: "C184 194 183 210 180 226 C174 244 156 260 150 271 C147 279 154 284 167 285 C170 292 162 297 162 304 C162 310 170 311 171 315 C171 320 163 323 164 330 C166 337 175 339 176 346 C179 366 194 383 218 388 C232 391 243 390 252 388",
  arm: "C188 188 174 200 170 214 C160 240 134 262 124 277 C121 286 138 290 159 289 C163 295 157 300 157 306 C157 312 166 312 166 316 C166 321 157 324 158 332 C159 339 167 341 165 349 C160 376 160 402 186 407 C214 412 246 404 270 388 L252 388",
  nok: "C182 196 182 212 178 228 C172 242 148 246 140 260 C134 273 144 286 163 287 C166 293 156 298 155 305 C155 312 167 312 168 316 C168 321 157 324 158 332 C160 340 171 341 171 348 C173 369 186 389 210 392 C226 394 240 391 252 388",
  kit: "C186 188 168 200 162 214 C160 226 146 248 137 266 C131 279 142 289 160 288 C164 294 158 299 158 305 C158 311 168 311 168 315 C168 320 158 322 160 330 C162 338 170 338 170 346 C172 366 178 386 204 392 C222 396 240 392 252 388",
  guest: "C181 194 179 210 174 228 C166 246 150 254 143 266 C139 275 147 283 162 285 C166 292 159 297 159 304 C159 310 168 311 169 315 C169 320 160 323 161 330 C163 338 172 339 172 346 C174 366 184 388 210 392 C226 394 241 391 252 388",
};

const PLAIN_HEAD = `M186 168 ${FRONT.guest}${REST}`;

const CLOTHES: Readonly<Record<RenderedHead, (c: Tones) => string>> = {
  mali: (c) =>
    fill(NECKLINE, c.k) +
    fill("M244 436 C262 478 300 494 330 492 L296 548 L226 474 Z", c.w) +
    fill("M330 492 C392 484 426 420 438 344 L486 362 C478 440 432 520 372 548 Z", c.w) +
    `<circle cx="334" cy="540" r="8" fill="${c.g}"/>`,
  ploy: (c) =>
    fill(NECKLINE, c.l) +
    (
      [
        [250, "w"],
        [222, "l"],
        [178, "w"],
        [150, "l"],
        [106, "w"],
        [78, "l"],
      ] as const
    )
      .map(([w, k]) => line("M236 420 C262 502 404 494 440 336", c[k], w))
      .join("") +
    fill("M200 380 L236 420 C262 502 404 494 440 336 L420 300 L240 300 Z", c.f) +
    line("M236 420 C262 502 404 494 440 336", c.w, 20),
  arm: (c) =>
    fill(NECKLINE, c.k) +
    fill("M244 434 C258 470 292 492 322 494 L286 560 L214 482 Z", c.l) +
    fill("M322 494 C392 488 428 420 438 342 L480 356 C474 440 424 528 366 560 Z", c.l) +
    fill("M306 490 L344 490 L352 520 L336 536 L314 536 L298 520 Z", c.w) +
    fill("M314 536 L336 536 L358 660 L292 660 Z", c.w),
  nok: (c) =>
    fill(NECKLINE, c.k) +
    fill("M240 420 C262 470 398 464 420 338 L456 356 C444 500 268 526 232 456 Z", c.w) +
    line("M250 452 C290 494 404 478 436 372", c.d, 8),
  kit: (c) =>
    fill(NECKLINE, c.k) +
    fill("M238 438 C262 496 396 492 430 338 C470 330 520 352 520 396 C500 500 360 560 262 520 C232 506 222 462 238 438 Z", c.w) +
    line("M262 478 C318 516 420 486 452 380", c.d, 9) +
    line("M296 488 L290 566", c.l, 10) +
    line("M342 490 L346 556", c.l, 10),
  guest: (c) =>
    fill(NECKLINE, c.l) +
    line("M252 440 L318 566 L432 352", c.w, 15) +
    `<g transform="rotate(-4 318 590)"><rect x="266" y="556" width="104" height="76" rx="12" fill="${c.f}"/><rect x="278" y="568" width="80" height="60" rx="14" fill="#FFFFFF"/><circle cx="298" cy="592" r="11" fill="${c.w}"/></g>`,
  manut: (c) => line(MANUT_NECK_CUT, c.g, 14),
  plain: (c) => line(MANUT_NECK_CUT, c.g, 14),
};

interface HairParts {
  readonly back: (c: Tones) => string;
  readonly top: (c: Tones) => string;
  readonly ear?: boolean;
}

const LOCKS: Readonly<Record<Exclude<FaceHead, "manut">, HairParts>> = {
  mali: {
    back: (c) =>
      `<g class="tail">${fill("M418 128 C430 82 486 66 502 118 C514 164 488 212 500 262 C504 286 498 306 484 322 C450 300 436 262 442 218 C446 188 440 164 418 156 Z", c.r)}${line("M468 118 C480 160 460 214 472 268", c.g, 8)}</g>`,
    top: (c) =>
      fill("M176 184 C164 116 222 58 316 58 C398 58 450 108 446 184 C444 226 426 258 402 282 C396 240 372 204 330 184 C300 170 268 156 244 136 C236 160 206 182 176 184 Z", c.r) +
      line("M268 104 C312 132 366 144 408 142", c.g, 8) +
      `<g class="tie">${line("M424 116 L432 160", c.w, 20)}</g>`,
    ear: false,
  },
  ploy: {
    back: () => "",
    top: (c) =>
      `<g class="bob">${fill("M194 170 C200 110 260 80 330 80 C420 80 482 134 486 232 C488 290 484 340 478 384 C424 398 352 396 298 378 C312 322 306 256 274 196 C250 190 222 188 196 190 Z", c.r)}${line("M342 236 C352 284 350 324 342 360", c.g, 8)}${line("M428 220 C438 276 436 324 430 362", c.g, 8)}</g>`,
    ear: false,
  },
  arm: {
    back: () => "",
    top: (c) =>
      fill("M186 172 C174 150 164 122 170 96 C174 74 196 62 214 66 C222 46 262 40 306 44 C388 50 448 100 446 186 C445 234 432 270 408 302 C400 292 398 268 384 244 C372 220 344 212 328 226 L324 268 C310 270 298 256 298 234 L296 200 C284 180 268 172 252 152 C234 158 206 158 186 172 Z", c.r) +
      line("M252 152 C258 124 274 104 298 90", c.g, 8) +
      line("M206 128 C204 110 210 98 222 92", c.g, 8) +
      line("M330 122 C366 126 396 142 414 166", c.g, 8),
    ear: true,
  },
  nok: {
    back: () => "",
    top: (c) =>
      fill("M180 182 C172 112 232 58 316 58 C404 58 470 116 474 214 C475 262 478 300 480 340 L412 340 L386 262 C376 226 356 212 334 204 C304 194 282 164 278 128 C258 162 220 184 180 182 Z", c.r) +
      `<g class="tail">${fill("M384 262 C396 330 388 410 364 478 C402 496 462 498 502 478 C488 390 480 320 474 232 Z", c.r)}${line("M432 262 C438 334 444 398 452 456", c.g, 8)}${line("M410 330 C412 380 410 420 406 458", c.g, 8)}</g>` +
      line("M284 92 C304 150 352 176 398 188", c.g, 8),
    ear: true,
  },
  kit: {
    back: (c) =>
      fill("M372 170 L474 170 C478 196 480 214 500 236 C486 244 476 246 468 244 C470 266 476 282 490 300 C474 306 462 306 452 302 C452 322 454 336 462 354 C428 362 396 346 382 312 C366 270 362 220 372 170 Z", c.r),
    top: (c) =>
      fill("M171 347 C163 362 156 384 166 404 C180 430 226 426 262 408 C306 384 334 326 336 250 L306 214 C304 274 296 330 252 350 C226 360 194 356 171 347 Z", c.r),
    ear: true,
  },
  guest: {
    back: () => "",
    top: (c) =>
      fill("M184 170 C176 108 236 60 320 60 C402 58 456 112 451 194 C448 244 430 280 404 312 C400 262 384 226 352 208 C310 190 262 190 230 164 C214 154 198 160 184 170 Z", c.r) +
      line("M262 118 C316 130 372 124 410 104", c.g, 8) +
      line("M306 164 C352 168 394 156 424 134", c.g, 8),
    ear: true,
  },
};

function crown(h: RenderedHead, c: Tones): string {
  if (h === "manut") {
    return fill(MANUT_HEAD, c.f) + [CURL.top, CURL.back, CURL.low, EAR].map((d) => line(d, c.g, 12)).join("");
  }
  if (h === "plain") {
    return fill(PLAIN_HEAD, c.f) + line(EAR, c.g, 12);
  }
  const l = LOCKS[h];
  return l.back(c) + fill(`M186 168 ${FRONT[h]}${REST}`, c.f) + l.top(c) + (l.ear ? line(EAR, c.g, 12) : "");
}

const CAST_WEAR: Readonly<Record<FaceHead, (c: Tones) => string>> = {
  mali: (c) =>
    line("M344 214 C352 162 350 112 334 68", c.w, 28) +
    line("M345 196 C350 160 347 118 337 84", c.h, 7) +
    `<g class="cup"><rect x="300" y="204" width="86" height="104" rx="38" fill="${c.w}"/><rect x="322" y="228" width="42" height="56" rx="20" fill="${c.d}"/></g>` +
    `<g class="boom">${line("M318 298 C296 346 250 362 208 356", c.w, 13)}<rect x="176" y="340" width="46" height="30" rx="15" fill="${c.w}"/></g>`,
  ploy: (c) =>
    `<g class="hat">${line("M340 40 C342 28 348 20 356 14", c.w, 16)}${fill("M182 156 C168 92 236 34 336 32 C444 30 512 84 492 144 C484 170 450 176 414 164 C346 142 262 142 208 172 C192 180 186 172 182 156 Z", c.w)}${line("M206 158 C262 130 350 130 428 154", c.d, 16)}${line("M236 92 C272 66 330 58 376 64", c.h, 11)}</g>`,
  arm: (c) =>
    `<g class="pencil"><g transform="translate(26 -6) rotate(-29 340 200)"><path d="M290 187 L246 201 L290 215 Z" fill="${c.l}" stroke="${c.l}" stroke-width="8" stroke-linejoin="round"/><circle cx="247" cy="201" r="7" fill="${c.w}"/><rect x="284" y="184" width="150" height="34" rx="7" fill="${c.w}"/><path d="M294 201 H424" stroke="${c.h}" stroke-width="10" stroke-linecap="round"/><rect x="424" y="184" width="40" height="34" rx="16" fill="${c.d}"/><rect x="420" y="184" width="16" height="34" rx="6" fill="${c.l}"/></g></g>` +
    line(EAR, c.g, 12),
  nok: (c) =>
    `<g class="specs">${line("M262 226 L322 222 C346 222 356 234 356 252", c.w, 14)}<rect x="158" y="184" width="106" height="92" rx="42" fill="${c.g}" fill-opacity=".16" stroke="${c.w}" stroke-width="15"/><path class="glint" d="M186 206 L176 226" stroke="${c.l}" stroke-width="8" stroke-linecap="round" fill="none"/></g>`,
  kit: (c) =>
    `<g class="hat">${fill("M184 176 C172 96 240 40 334 40 C428 40 488 98 482 176 C480 192 466 194 452 190 C366 168 276 166 200 186 C188 188 186 184 184 176 Z", c.w)}${line("M334 42 C316 78 310 122 312 168", c.d, 7)}<rect x="318" y="28" width="34" height="18" rx="18" fill="${c.d}"/>${fill("M250 150 C190 146 122 160 84 188 C72 198 80 212 96 208 C156 192 222 188 292 190 C312 190 314 168 298 160 C284 154 268 151 250 150 Z", c.d)}${line("M224 100 C250 72 286 62 316 62", c.h, 11)}</g>`,
  guest: (c) =>
    `<g class="hat">${fill("M372 100 C352 58 380 14 424 14 C470 14 496 58 474 98 C460 124 392 128 372 100 Z", c.r)}${line("M352 104 C384 128 436 136 480 118", c.w, 20)}${line("M404 44 C414 36 430 34 442 40", c.g, 9)}</g>`,
  manut: () => "",
};

/** Legacy bow-tie ornament kept distinct from Arm's pencil when the look editor selects `bowtie`. */
const BOWTIE = (c: Tones) =>
  `<path fill="${c.w}" d="M300 452 L234 420 L234 488 Z M300 452 L366 420 L366 488 Z"/><circle cx="300" cy="454" r="18" fill="${c.w}"/>`;

/** Eyes redrawn per size tier: small (<28px), medium (28-55px), and large (>=56px). */
const SMALL_EYES: Readonly<Record<Exclude<FaceState, "ask">, readonly [readonly [string, number], readonly [string, number], readonly [string, number]]>> = {
  idle: [
    ["M187 231 L205 249 L240 209", 24],
    ["M190 231 L206 247 L236 213", 23],
    [TICK, 26],
  ],
  join: [
    ["M187 231 L205 249 L240 209", 24],
    ["M190 231 L206 247 L236 213", 23],
    [TICK, 26],
  ],
  work: [
    ["M187 243 L238 237", 26],
    ["M190 243 L234 238", 25],
    ["M194 242 L230 238", 26],
  ],
  done: [
    ["M185 246 C194 214 230 214 239 246", 22],
    ["M188 244 C196 218 228 218 236 244", 20],
    ["M190 242 C198 220 224 220 232 242", 22],
  ],
  paused: [
    ["M185 227 C196 249 228 249 239 227", 20],
    ["M188 230 C198 248 226 248 236 230", 17],
    ["M190 232 C200 246 222 246 232 232", 16],
  ],
};

function eyeMarkup(st: FaceState, c: Tones, detail: FaceDetail): string {
  const tier = detail === "sm" ? 0 : detail === "md" ? 1 : 2;
  if (st === "ask") {
    const [rx, ry] = tier === 0 ? [20, 24] : tier === 1 ? [17, 20] : [15, 18];
    return `<ellipse cx="212" cy="230" rx="${rx}" ry="${ry}" fill="${c.g}"/>`;
  }
  const [d, w] = SMALL_EYES[st][tier];
  return line(d, c.g, w);
}

const BROW_UP = "M193 186 C204 172 224 168 243 177";
const SMILE_PATH = "M182 322 C191 335 208 331 216 314";

/** Open hand from the Cast design, placed in the `mf-hl` / `mf-hr` group moved by `faces.css`. */
const PALM =
  "M-17 8 C-18 -8 -31 -18 -33 -38 C-34 -54 -30 -66 -20 -71 C-6 -77 12 -77 24 -70 C33 -64 35 -52 32 -36 C29 -18 18 -8 17 8 Z";
const OPEN_FINGERS: readonly (readonly [string, number])[] = [
  ["M23 -58 C27 -72 31 -80 35 -89", 19],
  ["M10 -64 C13 -84 14 -94 16 -106", 21],
  ["M-6 -66 C-7 -88 -8 -98 -8 -111", 21.5],
  ["M-21 -62 C-25 -80 -28 -88 -31 -99", 21],
];
const OPEN_THUMB: readonly [string, number] = ["M-16 -20 C-34 -26 -48 -38 -57 -56", 22];

function openHand(c: Tones, mirror: 1 | -1): string {
  const halo =
    `<path d="${PALM}" fill="${c.g}" stroke="${c.g}" stroke-width="13" stroke-linejoin="round"/>` +
    [...OPEN_FINGERS, OPEN_THUMB].map(([d, w]) => line(d, c.g, w + 13)).join("");
  const fingers = OPEN_FINGERS.map(([d, w]) => line(d, c.g, w + 7) + line(d, c.f, w)).join("");
  const inner =
    halo +
    fingers +
    `<path d="${PALM}" fill="${c.f}"/>` +
    line(OPEN_THUMB[0], c.f, OPEN_THUMB[1]) +
    `<path d="M-14 2 C-24 -12 -40 -22 -50 -34 L-28 -52 L0 -20 Z" fill="${c.f}"/>`;
  return mirror < 0 ? `<g transform="scale(-1 1)">${inner}</g>` : inner;
}

function castHand(side: "l" | "r", x: number, y: number, up: boolean, detail: FaceDetail, c: Tones): string {
  const mirror: 1 | -1 = side === "l" ? -1 : 1;
  const scale = detail === "sm" ? 1.5 : detail === "md" ? 1.3 : 1.15;
  const pose = up ? `rotate(${side === "l" ? 4 : -4})` : "translate(0 240)";
  return (
    `<g transform="translate(${x} ${y})">` +
    `<g class="mf-h${side}" transform="${pose}">` +
    `<g transform="scale(${scale})">${line(`M0 0 L${mirror * 6} 130`, c.f, 46)}${openHand(c, mirror)}</g>` +
    `</g></g>`
  );
}

const SMALL_STRIP_WIDTHS = new Set(["7", "8", "9", "11", "12"]);

function isSmallDetailPath(tag: string): boolean {
  if (!tag.startsWith("<path ") || !tag.endsWith("/>")) return false;
  if (tag.startsWith('<path class="glint"')) return true;
  if (!tag.startsWith('<path d="')) return false;
  const dEnd = tag.indexOf('"', 9);
  if (dEnd === -1) return false;
  const midPrefix = '" fill="none" stroke="';
  if (!tag.startsWith(midPrefix, dEnd)) return false;
  const strokeStart = dEnd + midPrefix.length;
  const strokeEnd = tag.indexOf('"', strokeStart);
  if (strokeEnd === -1) return false;
  const widthPrefix = '" stroke-width="';
  if (!tag.startsWith(widthPrefix, strokeEnd)) return false;
  const widthStart = strokeEnd + widthPrefix.length;
  const widthEnd = tag.indexOf('"', widthStart);
  if (widthEnd === -1) return false;
  return SMALL_STRIP_WIDTHS.has(tag.slice(widthStart, widthEnd));
}

/** Strips hair-strand detail strokes and lens glints at small (<28px) sizes in strict O(n) time so faces stay clean at 16-24px. */
export function simplifySmall(markup: string, detail: FaceDetail): string {
  if (detail !== "sm") return markup;
  let out = "";
  let cursor = 0;
  let nextGt = -1;
  while (cursor < markup.length) {
    const lt = markup.indexOf("<", cursor);
    if (lt === -1) {
      out += markup.slice(cursor);
      break;
    }
    if (lt > cursor) out += markup.slice(cursor, lt);
    const nextLt = markup.indexOf("<", lt + 1);
    if (nextGt <= lt) nextGt = markup.indexOf(">", lt + 1);
    if (nextGt === -1) {
      out += markup.slice(lt);
      break;
    }
    if (nextLt !== -1 && nextLt < nextGt) {
      out += markup.slice(lt, nextLt);
      cursor = nextLt;
      continue;
    }
    const tag = markup.slice(lt, nextGt + 1);
    if (!isSmallDetailPath(tag)) out += tag;
    cursor = nextGt + 1;
  }
  return out;
}

/** Resolves a look's head and worn state strictly at the render boundary. Any unrecognised head fails closed to a plain
 *  member wearing nothing, never interpolating untrusted input into SVG. */
function resolveHead(look: FaceLook, round: boolean): { readonly head: RenderedHead; readonly worn: boolean; readonly acc: Accessory } {
  if (round) return { head: "plain", worn: false, acc: "none" };
  const rawAcc: Accessory = isAccessory(look.accessory) ? look.accessory : "none";
  if (look.head !== undefined) {
    if (!isFaceHead(look.head)) {
      return { head: "plain", worn: false, acc: "none" };
    }
    const worn = look.head !== "manut" && look.plain !== true;
    return { head: look.head, worn, acc: worn ? rawAcc : "none" };
  }
  if (look.plain === true) {
    return { head: "plain", worn: false, acc: "none" };
  }
  if (rawAcc !== "none") {
    return { head: LEGACY_ACCESSORY_HEAD[rawAcc], worn: true, acc: rawAcc };
  }
  if (normalizeHexColor(look.ground) === MANUT_LOOK.ground && normalizeHexColor(look.figure) === MANUT_LOOK.figure) {
    return { head: "manut", worn: false, acc: "none" };
  }
  return { head: "plain", worn: false, acc: "none" };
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
 * `member` is a look (`FaceLook`), or a name of the family (`FAMILY`: manut, mali, kit, nok, ploy, arm, guest...); any
 * unknown name falls back safely to a plain member wearing nothing. All head names and `#RRGGBB` colours are re-validated
 * here at the render boundary so no arbitrary SVG or untrusted text ever reaches the page.
 */
export function face(member: string | FaceLook, state: FaceState = "idle", size = 32, opts: FaceOptions = {}): string {
  const look = typeof member === "string" ? familyLook(member) : member;
  const st: FaceState = isFaceState(state) ? state : "idle";
  const figure = normalizeHexColor(look.figure) ?? MANUT_LOOK.figure;
  const ground = normalizeHexColor(look.ground) ?? MANUT_LOOK.ground;
  const wear = normalizeHexColor(look.wear) ?? figure;
  const round = look.round === true;
  const { head, worn, acc } = resolveHead(look, round);
  const paused = st === "paused";
  const c = buildTones(ground, figure, wear, paused);
  const side = Number.isFinite(size) && size > 0 ? Math.round(size * 100) / 100 : 32;
  const detail = faceDetail(side);
  const id = idOf(opts.id, `${ground}${figure}${wear}${head}${worn ? 1 : 0}${acc}${round ? 1 : 0}${st}${detail}`);

  // A person is always a plain round circle in 512x512 wearing nothing, never mistaken for an AI member.
  if (round) {
    const eye = eyeMarkup(st, c, detail);
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${side}" height="${side}" class="mf" data-s="${st}" data-head="plain" data-d="${detail}" aria-hidden="true" focusable="false">` +
      `<defs><clipPath id="c${id}"><circle cx="256" cy="256" r="256"/></clipPath></defs>` +
      `<g clip-path="url(#c${id})"${paused ? ` opacity=".7"` : ""}><rect width="512" height="512" fill="${c.g}"/>` +
      `<g class="mf-body">${fill(BODY_PATH, c.f)}${fill(PLAIN_HEAD, c.f)}${detail === "sm" ? "" : line(MANUT_NECK_CUT, c.g, 14) + line(EAR, c.g, 12)}${eye}</g>` +
      `</g></svg>`
    );
  }

  // Three portrait crops inside a uniform 512x512 frame (30% corner = 153.6 at every size): close crop under 28px and
  // 28-55px so heads stay legible at 16-36px, full 512x512 at >=56px. Keeping the 512x512 frame ensures faces.css keyframe
  // offsets (4px bob, 240px hand rise) and ground rects stay uniform across all sizes.
  const [vx, vy, vw, vh] = detail === "sm" ? [86, 14, 420, 420] : detail === "md" ? [74, 4, 446, 446] : [0, 0, 512, 512];
  const cropTransform =
    detail === "lg" ? null : `scale(${(512 / vw).toFixed(4)}) translate(${-vx} ${-vy})`;
  const dx = head === "ploy" ? (detail === "sm" ? -3 : 0) : detail === "sm" ? 6 : detail === "md" ? 2 : 0;
  const eyeScale = head === "nok" && worn ? 0.84 : head === "ploy" && detail === "sm" ? 0.86 : 1;
  const rawEye = eyeMarkup(st, c, detail);
  const movedEye = st === "work" ? `<g transform="translate(-4 8)">${rawEye}</g>` : rawEye;
  const positionedEye = `<g transform="translate(${212 + dx} 230) scale(${eyeScale}) translate(-212 -230)">${movedEye}</g>`;

  const bodyClipDef = `<clipPath id="b${id}"><path d="${BODY_PATH}"/></clipPath>`;
  const bodyBase = head === "manut" || head === "plain" ? fill(BODY_PATH, c.f) : "";
  const bodyInner = `${head === "manut" || head === "plain" ? "" : fill(NECK_FILL, c.f)}${CLOTHES[head](c)}`;
  const bodyMarkup = `${bodyBase}<g clip-path="url(#b${id})">${bodyInner}</g>`;
  const crownMarkup = crown(head, c);
  const wearMarkup =
    !worn || head === "plain"
      ? ""
      : head === "arm" && acc === "bowtie"
        ? BOWTIE(c)
        : CAST_WEAR[head](c);

  const brow = st === "ask" && detail !== "sm" ? line(BROW_UP, c.g, 13) : "";
  const smile = (st === "done" || st === "join") && detail !== "sm" ? line(SMILE_PATH, c.g, 11) : "";
  const laptopColor = c.w === c.g ? c.f : c.w;
  const bottom = vy + vh;
  const laptop =
    st === "work"
      ? `<rect x="${vx + vw * 0.12}" y="${bottom - vh * 0.2}" width="${vw * 0.58}" height="${vh * 0.4}" rx="${vh * 0.05}" fill="${laptopColor}" stroke="${c.g}" stroke-width="${detail === "sm" ? 20 : 14}"/>`
      : "";
  const hands =
    st === "ask"
      ? castHand("r", vx + vw * 0.86, bottom - vh * 0.04, true, detail, c)
      : st === "done"
        ? castHand("l", vx + vw * 0.14, bottom - vh * 0.02, false, detail, c) +
          castHand("r", vx + vw * 0.86, bottom - vh * 0.02, false, detail, c)
        : st === "join"
          ? castHand("r", vx + vw * 0.86, bottom - vh * 0.02, false, detail, c)
          : "";

  const figureMarkup =
    simplifySmall(bodyMarkup, detail) +
    simplifySmall(crownMarkup, detail) +
    positionedEye +
    brow +
    smile +
    simplifySmall(wearMarkup, detail) +
    laptop +
    hands;
  const croppedBody = cropTransform ? `<g transform="${cropTransform}">${figureMarkup}</g>` : figureMarkup;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${side}" height="${side}" class="mf" data-s="${st}" data-head="${head}" data-d="${detail}" aria-hidden="true" focusable="false">` +
    `<defs><clipPath id="c${id}"><rect width="512" height="512" rx="${PORTRAIT_CORNER}"/></clipPath>${bodyClipDef}</defs>` +
    `<g clip-path="url(#c${id})"${paused ? ` opacity=".7"` : ""}><rect width="512" height="512" fill="${c.g}"/>` +
    `<g class="mf-body">${croppedBody}</g>` +
    `</g></svg>`
  );
}

/** A name's look: the family's own, or a safe plain member in a deterministic swatch colour wearing nothing. */
export function familyLook(name: string): FaceLook {
  // Only the family's own entries: a name such as "constructor" or "__proto__" would otherwise read through to what every
  // object inherits, and draw that instead of a look.
  if (typeof name === "string" && Object.prototype.hasOwnProperty.call(FAMILY, name)) return FAMILY[name]!;
  let h = 7;
  if (typeof name === "string") {
    for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  }
  const s = swatch(SWATCH_IDS[h % SWATCH_IDS.length]!);
  return { ground: s.ground, figure: s.figure, wear: s.wear, accessory: "none", plain: true };
}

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
