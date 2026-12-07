import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../test/property-options";
import { detailSpans, HIDDEN, hideDetails } from "../src/chat-link-store";
import { detailSpansBefore } from "./details-before-maskline";

/// The rule item maskline keeps: the linear reader may hide more than the one pattern before it, never less
/// (docs/decisions/maskline-mask-linear.md). Strings are glued from pieces of amounts, phones, handles, addresses and what
/// follows them, which is where the two readers differ, and each character the old pattern hid must be hidden now.
const PIECES = [
  "5", "500", "234", " 234", " 234", " 567", " 12", "12345678", "1234567", "0812345678", "081", "-081", "08", "0",
  "1", "๕", "๕๖๗", "５", "²", " 234 5678",
  ".", ",", "-", "_", "+", "%", "@", "@@", " ", "\n", "x", "ab", "me", "e5", "co", "a.b", "ref", "SECRET", "_2", "-backup",
  "@example.com", "@a.co", "@a.co.th", "@ab", "@b", "@x1", ".com", ".th", "comme", "+66", "(02)", "(", ")",
  "\u0345", "a\u0345", "baht", " baht", "5 baht", "บาท", "satang", "USD", "USD ", "USD5", "THB -", "฿", "$", "5$", "$(",
];
const glued = fc.array(fc.constantFrom(...PIECES), { minLength: 1, maxLength: 14 }).map((pieces) => pieces.join(""));

function hiddenBy(spans: Array<[number, number]>, length: number): boolean[] {
  const hidden = new Array<boolean>(length).fill(false);
  for (const [start, end] of spans) hidden.fill(true, start, end);
  return hidden;
}

describe("hiding details hides nothing less than before (item maskline)", () => {
  // Where both hide the same characters, the words shown are the same. The count of `HIDDEN` marks may differ, since one
  // stretch can be found as one detail or as two side by side (`5@example.com12345678SECRET@example.com` gave three marks
  // before and two now), so runs of marks are compared as one.
  const oneMark = (words: string) => words.replaceAll(new RegExp(`(?:${HIDDEN})+`, "gu"), HIDDEN);

  it("hides every character the old pattern hid, and shows the same words where it hides the same characters", () => {
    fc.assert(fc.property(glued, (text) => {
      const before = hiddenBy(detailSpansBefore(text), text.length);
      const now = hiddenBy(detailSpans(text), text.length);
      const shown = before.flatMap((wasHidden, at) => (wasHidden && !now[at] ? [at] : []));
      expect(shown).toEqual([]);
      if (before.every((wasHidden, at) => wasHidden === now[at])) {
        const old = detailSpansBefore(text).reduceRight((words, [start, end]) => words.slice(0, start) + HIDDEN + words.slice(end), text);
        expect(oneMark(hideDetails(text))).toBe(oneMark(old));
      }
    }), { ...propertyOptions, numRuns: Math.max(propertyOptions.numRuns, 20_000) });
  });
});
