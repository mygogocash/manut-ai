// The WCAG 2 contrast the design system's rule is written in (text 4.5 to 1, a control's edge or a focus ring 3 to 1),
// for the kit's own tests. It is the formula of apps/desktop/src/theme/colour.ts, which a package cannot import; only
// these tests use it.

/** `#rrggbb` as red, green and blue from 0 to 255. */
export function channels(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`not a #rrggbb colour: ${hex}`);
  const h = m[1]!;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast ratio of two opaque colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** What `color-mix(in srgb, <colour> <share>%, <other>)` paints: each channel moved toward `other` by what is left. */
export function mixInSrgb(colour: string, share: number, other: string): string {
  const a = channels(colour);
  const b = channels(other);
  const byte = (i: 0 | 1 | 2) => Math.round(a[i] * share + b[i] * (1 - share)).toString(16).padStart(2, "0");
  return `#${byte(0)}${byte(1)}${byte(2)}`;
}

/** Alpha-composites an `rgba(r, g, b, a)` fill over an opaque `#rrggbb` background in sRGB, returning `#rrggbb`. */
export function compositeRgba(rgba: string, bgHex: string): string {
  const m = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)$/i.exec(rgba.trim());
  if (!m) throw new Error(`not an rgba() colour: ${rgba}`);
  const fg = [Number(m[1]), Number(m[2]), Number(m[3])] as const;
  const alpha = Number(m[4]);
  const bg = channels(bgHex);
  const byte = (i: 0 | 1 | 2) => Math.round(fg[i] * alpha + bg[i] * (1 - alpha)).toString(16).padStart(2, "0");
  return `#${byte(0)}${byte(1)}${byte(2)}`;
}
