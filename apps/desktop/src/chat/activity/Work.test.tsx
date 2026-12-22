// A file edit's change as the timeline draws it (src/chat/activity/Work.tsx, `DiffView`), and the two ways the pane beside a lane
// draws it differently: with ids of its own, so the timeline's own diffs are the only ones its specs count, and without scrolling
// itself into view when it opens, since the pane is not opened by a click. The scroll is an effect, which no server render runs, so
// the two hooks it uses are stood in for here: a ref whose element records the scroll, and a layout effect that runs at once.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DICT, LANGS, setLang } from "../../i18n";
import type { DiffFile } from "../../lib/protocol";
import { readBlocks, type ElLike, type TextLike } from "../find/read";

const scrolled = vi.fn();
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useRef: () => ({ current: { scrollIntoView: scrolled } }),
    useLayoutEffect: (effect: () => void) => {
      effect();
    },
  };
});

const { DiffView } = await import("./Work");

const KEY = "sk-FAKE0000000000000000TEST";
const file = (path: string, lines: string[], added: number, removed = 0): DiffFile => ({ path, kind: "update", lines: ["@@ -12,3 +12,9 @@", ...lines], added, removed });
const CHECKOUT = file("src/checkout.tsx", ["   const total = invoice.items.reduce(sum, 0);", "-  return <PayByTransfer amount={total} />;", "+  const qr = promptPayQR(PAYEE_ID, total);"], 6, 1);
const html = (props: Parameters<typeof DiffView>[0]) => renderToString(createElement(DiffView, props));

beforeEach(() => scrolled.mockClear());
afterEach(() => setLang("en"));

describe("a file edit's change in the timeline", () => {
  it("has the ids the timeline's own specs look for", () => {
    const out = html({ files: [CHECKOUT, file("src/promptpay.ts", ["+export const a = 1;"], 1)] });
    expect(out).toContain('data-testid="diff-view"');
    expect(out.match(/data-testid="diff-file"/g)).toHaveLength(2);
    expect(out.match(/data-testid="diff-body"/g)).toHaveLength(2);
  });

  it("scrolls itself into view when it opens, as it always did", () => {
    html({ files: [CHECKOUT] });
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrolled).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("draws each file's path, counts and lines, and hides a key in a line", () => {
    const out = html({ files: [file("src/config.ts", [`+export const PROMPTPAY_KEY = "${KEY}";`], 1), CHECKOUT] });
    expect(out).toContain("src/checkout.tsx");
    expect(out).toContain('class="dv-l add"');
    expect(out).toContain('class="dv-l del"');
    expect(out).not.toContain(KEY);
    expect(out).toContain("••••");
  });
});

describe("a file edit's change in the pane beside a lane", () => {
  it("has ids of its own, and none of the timeline's", () => {
    const out = html({ files: [CHECKOUT], testId: "lane-diff", scroll: false });
    expect(out).toContain('data-testid="lane-diff-view"');
    expect(out).toContain('data-testid="lane-diff-file"');
    expect(out).toContain('data-testid="lane-diff-body"');
    for (const own of ["diff-view", "diff-file", "diff-body"]) expect(out.includes(`data-testid="${own}"`), own).toBe(false);
  });

  it("does not scroll itself into view, and still scrolls when it is only given its ids", () => {
    html({ files: [CHECKOUT], testId: "lane-diff", scroll: false });
    expect(scrolled).not.toHaveBeenCalled();
    html({ files: [CHECKOUT], testId: "lane-diff" });
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it("draws the same lines in the same way, and hides a key the same", () => {
    const keyed = file("src/config.ts", [`+export const PROMPTPAY_KEY = "${KEY}";`, ` const k = "${KEY}";`], 1);
    const plain = html({ files: [keyed, CHECKOUT] }).replace(/data-testid="diff-/g, 'data-testid="x-');
    const lane = html({ files: [keyed, CHECKOUT], testId: "x", scroll: false });
    expect(lane).toBe(plain);
    expect(lane).not.toContain(KEY);
  });
});

/** Tiny element helper for feeding `DiffView`'s rendered spans to `readBlocks` (chat/find/read.ts). */
function el(tag: string, attrs: Record<string, string>, children: (ElLike | TextLike)[]): ElLike {
  return {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    childNodes: children,
    hasAttribute: (n) => Object.prototype.hasOwnProperty.call(attrs, n),
    getAttribute: (n) => attrs[n] ?? null,
  };
}
const txt = (data: string): TextLike => ({ nodeType: 3, data });

describe("screen-reader announcements for diff lines (item 367)", () => {
  it("announces added and removed lines in plain, unified numbered and split layouts, and leaves context lines silent", () => {
    for (const [label, opts] of [
      ["plain", {}],
      ["unified numbered", { numbered: true, layout: "unified" as const }],
      ["split", { numbered: true, layout: "split" as const }],
    ] as const) {
      const out = html({ files: [CHECKOUT], scroll: false, ...opts });
      // added and removed rows carry a visually hidden spoken cue marked data-find-skip; context rows do not
      expect(out, label).toMatch(/data-kind="add"[^>]*>.*?<span class="dv-say" data-find-skip="true">added(?:<!-- -->)? <\/span>/);
      expect(out, label).toMatch(/data-kind="del"[^>]*>.*?<span class="dv-say" data-find-skip="true">removed(?:<!-- -->)? <\/span>/);
      const ctxSegments = out.split('data-kind="ctx"').slice(1).map((part) => part.slice(0, part.indexOf("</div>")));
      expect(ctxSegments.length, label).toBeGreaterThan(0);
      for (const seg of ctxSegments) expect(seg, label).not.toContain("dv-say");
      // the visual + and minus symbols stay aria-hidden in numbered layouts so screen readers do not say "plus added"
      if ("numbered" in opts) {
        expect(out, label).toContain('<span class="dv-m"><span aria-hidden="true">+</span><span class="dv-say" data-find-skip="true">added');
        expect(out, label).toContain('<span class="dv-m"><span aria-hidden="true">−</span><span class="dv-say" data-find-skip="true">removed');
      }
    }
  });

  it("localises the spoken added and removed words in all four languages", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const out = html({ files: [CHECKOUT], scroll: false, numbered: true });
      expect(out, lang).toContain(`<span class="dv-say" data-find-skip="true">${DICT[lang]["diff.lineAdded"]}<!-- --> </span>`);
      expect(out, lang).toContain(`<span class="dv-say" data-find-skip="true">${DICT[lang]["diff.lineRemoved"]}<!-- --> </span>`);
    }
  });

  it("keeps the spoken cue out of Find in chat via data-find-skip", () => {
    const row = el("div", { "data-row": "r1" }, [
      el("div", { class: "dv-l add", "data-kind": "add" }, [
        el("span", { class: "dv-say", "data-find-skip": "" }, [txt("added ")]),
        el("span", { class: "dv-t" }, [txt("const qr = 1;")]),
      ]),
    ]);
    const blocks = readBlocks(el("div", {}, [row]));
    expect(blocks.map((b) => b.text)).toEqual(["const qr = 1;"]);
  });

  it("hides .dv-say visually and from user selection, and silences CSS ::before symbols in work.css", () => {
    const css = readFileSync(join(__dirname, "work.css"), "utf8");
    const say = /\.dv-say\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(say).toContain("position: absolute;");
    expect(say).toContain("clip-path: inset(50%);");
    expect(say).toContain("user-select: none;");
    expect(css).toContain('content: "+" / "";');
    expect(css).toContain('content: "−" / "";');
  });
});

describe("optional read-only reply attribution footer on DiffView (#1123)", () => {
  it("renders inspect-reply and full-diff triggers when attribution is provided, and omits them otherwise", () => {
    const plain = html({ files: [CHECKOUT], scroll: false });
    expect(plain).not.toContain('data-testid="diff-reply-bar"');

    const withAttr = html({
      files: [CHECKOUT],
      scroll: false,
      attribution: {
        shortRevision: "3f2a1bc",
        partial: true,
        onInspectReply: () => undefined,
        onOpenFullDiff: () => undefined,
      },
    });
    expect(withAttr).toContain('data-testid="diff-reply-bar"');
    expect(withAttr).toContain('data-testid="diff-reply-inspect"');
    expect(withAttr).toContain('data-testid="diff-reply-full"');
    expect(withAttr).toContain("3f2a1bc");
    expect(withAttr).toContain(DICT.en["replyDiff.coveragePartial"]);
  });
});
