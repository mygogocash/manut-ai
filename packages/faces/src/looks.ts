// What a face is drawn in: the fixed set of colours a member may wear, the six selectable cast heads (plus Manut's reserved
// head), the legacy accessories kept for backwards compatibility, Manut's own look and a person's. The colours are the
// redesign's face tokens (docs/design/redesign/design-system/tokens.json, `face-*`), each a ground, the figure drawn on it
// and the colour of the thing it wears. A face carries its own ground, so it reads the same on a light page and a dark one;
// test/looks.test.ts holds every colour to the contrast rule in both themes.

/** One colour a face may be drawn in. */
export interface Swatch {
  /** the colour's name in the look editor's words (`face.colour.<id>` in the desktop's dictionaries) */
  readonly id: SwatchId;
  /** the face's ground, the portrait's light square */
  readonly ground: string;
  /** the silhouette and the hands, drawn on the ground */
  readonly figure: string;
  /** the one thing the member wears for its job, and the laptop it works on */
  readonly wear: string;
}

export type SwatchId = "peach" | "sky" | "mint" | "lilac" | "butter" | "rose" | "aqua";

/** The fixed set, in the look editor's order. The first five are the redesign's members (Mali, Kit, Nok, Ploy and Arm), the
 *  last two its template members. Four wear colours are a few units darker than the tokens' (peach #D0573A, mint #2F9E62,
 *  butter #B8871A) or lighter (lilac #8A4FC0), the nearest of the same hue that reads at 3 to 1 on both the ground and the
 *  figure, since a thing worn sits on both (docs/decisions/322-redesign-faces.md). */
export const SWATCHES: readonly Swatch[] = [
  { id: "peach", ground: "#F6D5CB", figure: "#3A1D15", wear: "#CE5639" },
  { id: "sky", ground: "#D6E2FA", figure: "#16264A", wear: "#3D6FD8" },
  { id: "mint", ground: "#D3EEDD", figure: "#123522", wear: "#2C955D" },
  { id: "lilac", ground: "#EADCF6", figure: "#2D1840", wear: "#8B51C1" },
  { id: "butter", ground: "#F5E8C4", figure: "#3A2D0B", wear: "#A97C18" },
  { id: "rose", ground: "#F9D9E6", figure: "#3D1426", wear: "#D6487F" },
  { id: "aqua", ground: "#DCEFF3", figure: "#0F3640", wear: "#2A8CA3" },
];

export const SWATCH_IDS: readonly SwatchId[] = SWATCHES.map((s) => s.id);

/** Strict six-digit RGB hex colour pattern (`#RRGGBB`), enforced at both schema and render boundaries. */
export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** True only for an exact six-digit `#RRGGBB` hex string. */
export const isHexColor = (v: unknown): v is string => typeof v === "string" && HEX_COLOR_RE.test(v);

/** Normalizes a valid `#RRGGBB` hex string to uppercase, or returns null for any malformed input. */
export const normalizeHexColor = (v: unknown): string | null => (isHexColor(v) ? v.toUpperCase() : null);

/** The six selectable cast heads a member the owner creates may wear (five core team silhouettes plus the guest bun;
 *  Manut's curled head is reserved for Manut alone and never selectable here). */
export const CAST_HEADS = ["mali", "ploy", "arm", "nok", "kit", "guest"] as const;
export type CastHead = (typeof CAST_HEADS)[number];

/** Every valid head identity, including Manut's reserved lead head. */
export const ALL_HEADS = ["manut", ...CAST_HEADS] as const;
export type FaceHead = (typeof ALL_HEADS)[number];

/** True only for one of the six selectable cast head names. */
export const isCastHead = (v: unknown): v is CastHead => typeof v === "string" && (CAST_HEADS as readonly string[]).includes(v);

/** True only for a known head name (`manut` or one of the six selectable cast heads). */
export const isFaceHead = (v: unknown): v is FaceHead => typeof v === "string" && (ALL_HEADS as readonly string[]).includes(v);

/** The things a member may wear for its job, in the look editor's order: none, then the redesign's members' own (Mali's
 *  headset for customer replies, Kit's cap for building, Nok's glasses for research, Ploy's beret for posts, Arm's coin for
 *  payments) and its template members' (a flower, a bow tie). */
export const ACCESSORIES = ["none", "headset", "cap", "glasses", "beret", "coin", "flower", "bowtie"] as const;
export type Accessory = (typeof ACCESSORIES)[number];

/** Legacy saved-look carry-over: maps each worn accessory to its cast head identity. */
export const LEGACY_ACCESSORY_HEAD: Readonly<Record<Exclude<Accessory, "none">, CastHead>> = {
  headset: "mali",
  cap: "kit",
  glasses: "nok",
  beret: "ploy",
  coin: "arm",
  bowtie: "arm",
  flower: "guest",
};

/** Default selectable cast head for a colour when a legacy saved look wore "none" (nothing worn). */
export const COLOUR_HEAD: Readonly<Record<SwatchId, CastHead>> = {
  peach: "mali",
  sky: "kit",
  mint: "nok",
  lilac: "ploy",
  butter: "arm",
  rose: "guest",
  aqua: "guest",
};

/** Default worn accessory paired with each selectable cast head so older apps reading `{ colour, accessory }` render
 *  new head picks cleanly as today's look. */
export const HEAD_DEFAULT_ACCESSORY: Readonly<Record<CastHead, Exclude<Accessory, "none">>> = {
  mali: "headset",
  ploy: "beret",
  arm: "coin",
  nok: "glasses",
  kit: "cap",
  guest: "flower",
};

/** How one face is drawn: its colours, head identity, what it wears, and whether it is a person's. */
export interface FaceLook {
  readonly ground: string;
  readonly figure: string;
  /** the thing worn and the laptop; the figure's colour when not given */
  readonly wear?: string;
  readonly accessory?: Accessory;
  /** cast head identity from the fixed allow-list; unknown values fall back safely to plain member */
  readonly head?: FaceHead;
  /** when true, draws the head without what it normally wears */
  readonly plain?: boolean;
  /** a person (the owner, a helper): the silhouette in a circle, never wearing anything, so nobody mistakes an AI member
   *  for a person. A member is a rounded square (30% portrait radius). */
  readonly round?: boolean;
}

/** A member's look as the person chose it in the look editor: a colour of the fixed set, an accessory compatible with older
 *  apps, and optionally a selectable cast head and plain toggle. */
export interface FacePick {
  readonly colour: SwatchId;
  readonly accessory: Accessory;
  readonly head?: CastHead;
  readonly plain?: boolean;
}

/** Resolves a legacy `{ colour, accessory }` pair into its cast head and plain flag. */
export function headForLegacyLook(colour: SwatchId, accessory: Accessory): { readonly head: CastHead; readonly plain: boolean } {
  const safeColour = isSwatchId(colour) ? colour : SWATCH_IDS[0]!;
  if (accessory === "none" || !isAccessory(accessory)) {
    return { head: COLOUR_HEAD[safeColour], plain: true };
  }
  return { head: LEGACY_ACCESSORY_HEAD[accessory], plain: false };
}

/** Builds a forward- and backward-compatible pick carrying both `head` and a compatible `accessory` for older apps. */
export function makePick(colour: SwatchId, head: CastHead, plain = false): FacePick {
  const safeColour = isSwatchId(colour) ? colour : SWATCH_IDS[0]!;
  if (!isCastHead(head)) {
    return { colour: safeColour, accessory: "none", plain: true };
  }
  return plain
    ? { colour: safeColour, accessory: "none", head, plain: true }
    : { colour: safeColour, accessory: HEAD_DEFAULT_ACCESSORY[head], head };
}

/** The drawing colours and cast head of a choice. An unknown colour reads as the first of the set, an unknown accessory as
 *  none, and an unknown head falls back safely to a plain member wearing nothing. */
export function lookOf(pick: FacePick): FaceLook {
  const s = swatch(pick.colour);
  const acc: Accessory = isAccessory(pick.accessory) ? pick.accessory : "none";
  if (pick.head !== undefined) {
    if (!isCastHead(pick.head)) {
      return { ground: s.ground, figure: s.figure, wear: s.wear, accessory: "none", plain: true };
    }
    const plain = pick.plain === true || acc === "none";
    return {
      ground: s.ground,
      figure: s.figure,
      wear: s.wear,
      accessory: plain ? "none" : acc,
      head: pick.head,
      ...(plain ? { plain: true } : {}),
    };
  }
  const carried = headForLegacyLook(s.id, acc);
  const plain = pick.plain === true || carried.plain;
  return {
    ground: s.ground,
    figure: s.figure,
    wear: s.wear,
    accessory: plain ? "none" : acc,
    head: carried.head,
    ...(plain ? { plain: true } : {}),
  };
}

export function swatch(id: string): Swatch {
  return SWATCHES.find((s) => s.id === id) ?? SWATCHES[0]!;
}

export const isSwatchId = (v: unknown): v is SwatchId => typeof v === "string" && (SWATCH_IDS as readonly string[]).includes(v);
export const isAccessory = (v: unknown): v is Accessory => typeof v === "string" && (ACCESSORIES as readonly string[]).includes(v);

/** A choice read back from storage or an API payload, or null when it is not valid: only allow-listed swatch ids, accessories,
 *  and selectable cast heads pass (never "manut", raw hex strings, or unknown names), so nothing untrusted reaches drawing. */
export function parsePick(v: unknown): FacePick | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const { colour, accessory, head, plain } = v as { colour?: unknown; accessory?: unknown; head?: unknown; plain?: unknown };
  if (!isSwatchId(colour)) return null;
  if (plain !== undefined && typeof plain !== "boolean") return null;
  if (head !== undefined) {
    if (!isCastHead(head)) return null;
    if (accessory !== undefined && !isAccessory(accessory)) return null;
    const resolvedAccessory: Accessory =
      plain === true
        ? "none"
        : head === "arm" && accessory === "bowtie"
          ? "bowtie"
          : HEAD_DEFAULT_ACCESSORY[head];
    return { colour, accessory: resolvedAccessory, head, ...(plain !== undefined ? { plain } : {}) };
  }
  if (!isAccessory(accessory)) return null;
  return { colour, accessory, ...(plain !== undefined ? { plain } : {}) };
}

/** Manut's own face: Manut's curled head on the logo's ground and figure (`mark-ground`, `mark-figure`), wearing nothing.
 *  It cannot be changed. Its laptop, when it works, is a warm grey between the two, which reads on both. */
export const MANUT_LOOK: FaceLook = { ground: "#E3E1DB", figure: "#1F2022", wear: "#77756F", accessory: "none", head: "manut" };

/** The owner's face: a person, round, on the logo's ground (`face-person-ground`) in a softer ink than Manut's. */
export const OWNER_LOOK: FaceLook = { ground: "#E3E1DB", figure: "#3A3A38", round: true };

/** A person's face in one of the set's colours, round and wearing nothing. */
export function personLook(colour: SwatchId): FaceLook {
  const s = swatch(colour);
  return { ground: s.ground, figure: s.figure, round: true };
}

/** The redesign's sample family, by name: Manut, the five core members, the guest helper, template members, and sample
 *  people for the design's pages, docs and known runtime members. */
export const FAMILY: Readonly<Record<string, FaceLook>> = {
  manut: MANUT_LOOK,
  mali: lookOf({ colour: "peach", accessory: "headset", head: "mali" }),
  kit: lookOf({ colour: "sky", accessory: "cap", head: "kit" }),
  nok: lookOf({ colour: "mint", accessory: "glasses", head: "nok" }),
  ploy: lookOf({ colour: "lilac", accessory: "beret", head: "ploy" }),
  arm: lookOf({ colour: "butter", accessory: "coin", head: "arm" }),
  guest: lookOf({ colour: "aqua", accessory: "flower", head: "guest" }),
  t1: lookOf({ colour: "rose", accessory: "flower", head: "guest" }),
  t2: lookOf({ colour: "aqua", accessory: "bowtie", head: "arm" }),
  fronk: OWNER_LOOK,
  jum: personLook("aqua"),
};

/** The WCAG contrast ratio of two colours (`#rrggbb`), 1 to 21. */
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}
