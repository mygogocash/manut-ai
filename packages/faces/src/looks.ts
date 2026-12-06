// What a face is drawn in: the fixed set of colours a member may wear, the things it may wear for its job, Manut's own look
// and a person's. The colours are the redesign's face tokens (docs/design/redesign/design-system/tokens.json, `face-*`),
// each a ground, the figure drawn on it and the colour of the thing it wears. A face carries its own ground, so it reads
// the same on a light page and a dark one; test/looks.test.ts holds every colour to the contrast rule in both themes.

/** One colour a face may be drawn in. */
export interface Swatch {
  /** the colour's name in the look editor's words (`face.colour.<id>` in the desktop's dictionaries) */
  readonly id: SwatchId;
  /** the face's ground, the logo's light square */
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

/** The things a member may wear for its job, in the look editor's order: none, then the redesign's members' own (Mali's
 *  headset for customer replies, Kit's cap for building, Nok's glasses for research, Ploy's beret for posts, Arm's coin for
 *  payments) and its template members' (a flower, a bow tie). */
export const ACCESSORIES = ["none", "headset", "cap", "glasses", "beret", "coin", "flower", "bowtie"] as const;
export type Accessory = (typeof ACCESSORIES)[number];

/** How one face is drawn: its colours, what it wears, and whether it is a person's. */
export interface FaceLook {
  readonly ground: string;
  readonly figure: string;
  /** the thing worn and the laptop; the figure's colour when not given */
  readonly wear?: string;
  readonly accessory?: Accessory;
  /** a person (the owner, a helper): the silhouette in a circle, never wearing anything, so nobody mistakes an AI member
   *  for a person. A member is a rounded square, the logo's own frame. */
  readonly round?: boolean;
}

/** A member's look as the person chose it in the look editor: a colour of the fixed set and a thing to wear. */
export interface FacePick {
  readonly colour: SwatchId;
  readonly accessory: Accessory;
}

/** The drawing colours of a choice. An unknown colour reads as the first of the set, an unknown thing worn as none, so a
 *  choice kept by an older or newer app still draws. */
export function lookOf(pick: FacePick): FaceLook {
  const s = swatch(pick.colour);
  return { ground: s.ground, figure: s.figure, wear: s.wear, accessory: isAccessory(pick.accessory) ? pick.accessory : "none" };
}

export function swatch(id: string): Swatch {
  return SWATCHES.find((s) => s.id === id) ?? SWATCHES[0]!;
}

export const isSwatchId = (v: unknown): v is SwatchId => typeof v === "string" && (SWATCH_IDS as readonly string[]).includes(v);
export const isAccessory = (v: unknown): v is Accessory => typeof v === "string" && (ACCESSORIES as readonly string[]).includes(v);

/** A choice read back from storage, or null when it is not one: only a colour of the set and a thing of the list pass, so
 *  nothing typed elsewhere ever reaches the drawing. */
export function parsePick(v: unknown): FacePick | null {
  if (!v || typeof v !== "object") return null;
  const { colour, accessory } = v as { colour?: unknown; accessory?: unknown };
  return isSwatchId(colour) && isAccessory(accessory) ? { colour, accessory } : null;
}

/** Manut's own face: the logo itself, its ground and figure (`mark-ground`, `mark-figure`), wearing nothing. It cannot be
 *  changed. Its laptop, when it works, is a warm grey between the two, which reads on both (the figure's own colour would
 *  vanish into the body it sits on). */
export const MANUT_LOOK: FaceLook = { ground: "#E3E1DB", figure: "#1F2022", wear: "#77756F", accessory: "none" };

/** The owner's face: a person, round, on the logo's ground (`face-person-ground`) in a softer ink than Manut's. */
export const OWNER_LOOK: FaceLook = { ground: "#E3E1DB", figure: "#3A3A38", round: true };

/** A person's face in one of the set's colours, round and wearing nothing. */
export function personLook(colour: SwatchId): FaceLook {
  const s = swatch(colour);
  return { ground: s.ground, figure: s.figure, round: true };
}

/** The redesign's sample family, by name, as its generator draws them (`FACES` in docs/design/redesign/flows/src/faces.js):
 *  for the design's own pages, the docs and a member the app knows by one of these names. */
export const FAMILY: Readonly<Record<string, FaceLook>> = {
  manut: MANUT_LOOK,
  mali: lookOf({ colour: "peach", accessory: "headset" }),
  kit: lookOf({ colour: "sky", accessory: "cap" }),
  nok: lookOf({ colour: "mint", accessory: "glasses" }),
  ploy: lookOf({ colour: "lilac", accessory: "beret" }),
  arm: lookOf({ colour: "butter", accessory: "coin" }),
  t1: lookOf({ colour: "rose", accessory: "flower" }),
  t2: lookOf({ colour: "aqua", accessory: "bowtie" }),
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
