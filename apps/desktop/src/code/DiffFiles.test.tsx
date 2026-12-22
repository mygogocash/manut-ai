// The Diff's file column (src/code/DiffFiles.tsx, item 367): tree roles, M/A/D marks with spoken words in all four languages,
// roving tab stop, commit groupings, click and keyboard picking, and safe escaping of file paths.
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DICT, LANGS, setLang } from "../i18n";
import type { DiffFile } from "../lib/protocol";
import { entriesOf, type Section } from "./paneReview";
import { DiffFiles, type DiffFilesProps } from "./DiffFiles";

const file = (path: string, kind: DiffFile["kind"], from?: string): DiffFile => ({
  path,
  kind,
  ...(from ? { from } : {}),
  lines: ["@@ -1 +1 @@", "+x"],
  added: 1,
  removed: 0,
});
const sec = (id: string, files: DiffFile[], commit?: Section["commit"]): Section => ({ id, files, moreFiles: 0, ...(commit ? { commit } : {}) });
const ENTRIES = entriesOf([
  sec("all", [
    file("src/checkout.tsx", "update"),
    file("src/promptpay.ts", "add"),
    file("src/legacy.ts", "delete"),
    file("README.md", "update", "OLD.md"),
  ]),
]);
const draw = (over: Partial<DiffFilesProps> = {}) =>
  renderToStaticMarkup(createElement(DiffFiles, { entries: ENTRIES, selected: -1, onPick: () => undefined, heading: (s) => s.commit?.subject ?? s.id, ...over }));

const rowsOf = (html: string) =>
  [...html.matchAll(/<div role="treeitem"([^>]*)>(.*?)<\/div>/g)].map((m) => ({
    attrs: m[1],
    html: m[2],
    attr: (name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(m[1])?.[1] ?? null,
  }));
const byPath = (html: string, path: string) => rowsOf(html).find((r) => r.attr("data-path") === path)!;

const text = (html: string) => {
  let out = "";
  let inTag = false;
  for (const ch of html) {
    if (ch === "<") inTag = true;
    else if (ch === ">" && inTag) inTag = false;
    else if (!inTag) out += ch;
  }
  return out;
};

afterEach(() => setLang("en"));

describe("DiffFiles", () => {
  it("draws a tree of files with M, A and D marks for the eye and spoken status words for screen readers", () => {
    const html = draw();
    expect(html).toContain('role="tree"');
    expect(html).toContain('aria-label="Changed files"');
    expect(html).toContain('data-testid="lane-diff-files"');
    const rows = rowsOf(html);
    expect(rows.map((r) => [r.attr("data-path"), r.attr("data-mark"), r.attr("aria-posinset"), r.attr("aria-setsize"), r.attr("aria-level")])).toEqual([
      ["src/checkout.tsx", "M", "1", "4", "1"],
      ["src/promptpay.ts", "A", "2", "4", "1"],
      ["src/legacy.ts", "D", "3", "4", "1"],
      ["README.md", "M", "4", "4", "1"],
    ]);
    for (const [path, letter, kind, word] of [
      ["src/checkout.tsx", "M", "update", "Modified"],
      ["src/promptpay.ts", "A", "add", "Added"],
      ["src/legacy.ts", "D", "delete", "Deleted"],
    ] as const) {
      const row = byPath(html, path);
      expect(row.html, path).toContain(`<span class="pd-fi-mark" data-kind="${kind}" aria-hidden="true" title="${word}">${letter}</span>`);
      expect(row.html, path).toContain(`<span class="dv-say" data-find-skip="true">${word}</span>`);
    }
    // words are separated by spaces so assistive tech does not run file name, folder and status into one token
    expect(text(byPath(html, "src/checkout.tsx").html)).toBe("checkout.tsx src/M Modified");
    expect(text(byPath(html, "README.md").html)).toBe("README.mdM Modified renamed from OLD.md");
    expect(byPath(html, "README.md").attr("title")).toBe("renamed from OLD.md");
    expect(byPath(html, "src/checkout.tsx").attr("title")).toBe("src/checkout.tsx");
  });

  it("marks only the selected row aria-selected and keeps exactly one row in the tab order", () => {
    const list = draw({ selected: -1 });
    expect(rowsOf(list).map((r) => r.attr("aria-selected"))).toEqual(["false", "false", "false", "false"]);
    expect(rowsOf(list).map((r) => r.attr("tabindex"))).toEqual(["0", "-1", "-1", "-1"]);

    const picked = draw({ selected: 2 });
    expect(rowsOf(picked).map((r) => r.attr("aria-selected"))).toEqual(["false", "false", "true", "false"]);
    expect(rowsOf(picked).map((r) => r.attr("tabindex"))).toEqual(["-1", "-1", "0", "-1"]);
  });

  it("groups commit sections in labelled groups with commit headings and per-group positions", () => {
    const entries = entriesOf([
      sec("3f2a1bcd", [file("src/a.ts", "update"), file("src/b.ts", "add")], { id: "3f2a1bcd", subject: "Add QR", unread: false }),
      sec("9c8d7e6f", [file("src/c.ts", "delete")], { id: "9c8d7e6f", subject: "Remove old", unread: false }),
    ]);
    const html = draw({ entries, heading: (s) => `${s.commit?.id} ${s.commit?.subject}` });
    expect(html.match(/role="group"/g)).toHaveLength(2);
    expect(html).toContain('data-testid="lane-diff-files-group" data-section="3f2a1bcd"');
    expect(html).toContain('data-testid="lane-diff-files-group" data-section="9c8d7e6f"');
    expect(html).toContain("3f2a1bcd Add QR");
    expect(html).toContain("9c8d7e6f Remove old");
    expect(rowsOf(html).map((r) => [r.attr("data-section"), r.attr("aria-posinset"), r.attr("aria-setsize")])).toEqual([
      ["3f2a1bcd", "1", "2"],
      ["3f2a1bcd", "2", "2"],
      ["9c8d7e6f", "1", "1"],
    ]);
  });

  it("returns nothing when there are no entries and escapes untrusted file paths", () => {
    expect(draw({ entries: [] })).toBe("");
    const evil = entriesOf([sec("all", [file('a"><img src=x onerror=1>.ts', "add")])]);
    const html = draw({ entries: evil });
    expect(html).not.toContain("<img");
    expect(rowsOf(html)).toHaveLength(1);
    expect(text(html)).toContain("a&quot;&gt;&lt;img src=x onerror=1&gt;.ts");
  });

  it("announces the tree label and M/A/D status words in all four languages while keeping M, A and D letters fixed", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const html = draw();
      expect(html, lang).toContain(`aria-label="${DICT[lang]["diff.changedFiles"]}"`);
      expect(byPath(html, "src/checkout.tsx").html, lang).toContain(`>${DICT[lang]["diff.mark.update"]}<`);
      expect(byPath(html, "src/promptpay.ts").html, lang).toContain(`>${DICT[lang]["diff.mark.add"]}<`);
      expect(byPath(html, "src/legacy.ts").html, lang).toContain(`>${DICT[lang]["diff.mark.delete"]}<`);
      expect(byPath(html, "src/checkout.tsx").attr("data-mark"), lang).toBe("M");
      expect(byPath(html, "src/promptpay.ts").attr("data-mark"), lang).toBe("A");
      expect(byPath(html, "src/legacy.ts").attr("data-mark"), lang).toBe("D");
    }
  });

  it("wires row click and keyboard Enter/Space to onPick with the exact entry and index", async () => {
    // Walk the React elements directly with mocked hooks so we can fire onClick and onKeyDown without a DOM.
    vi.resetModules();
    vi.doMock("react", async (original) => {
      const react = await original<typeof import("react")>();
      return {
        ...react,
        useId: () => "id",
        useState: <T,>(initial: T) => [initial, vi.fn()],
        useRef: <T,>(initial: T) => ({ current: initial }),
        useEffect: () => undefined,
      };
    });
    try {
      const { DiffFiles: Stateless } = await import("./DiffFiles");
      const onPick = vi.fn();
      const tree = Stateless({ entries: ENTRIES, selected: -1, onPick, heading: () => null });
      const collect = (node: ReactNode): ReactElement<Record<string, unknown>>[] => {
        if (Array.isArray(node)) return node.flatMap(collect);
        if (!isValidElement(node)) return [];
        const el = node as ReactElement<Record<string, unknown>>;
        if (typeof el.type === "function") return collect((el.type as (p: unknown) => ReactNode)(el.props));
        return [el, ...collect(el.props.children as ReactNode)];
      };
      const rows = collect(tree).filter((el) => el.props["data-testid"] === "lane-diff-files-row");
      expect(rows).toHaveLength(4);
      (rows[1].props.onClick as () => void)();
      expect(onPick).toHaveBeenCalledWith(ENTRIES[1], 1);
      const preventDefault = vi.fn();
      (rows[2].props.onKeyDown as (e: unknown) => void)({ key: "Enter", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, preventDefault });
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(onPick).toHaveBeenCalledWith(ENTRIES[2], 2);
    } finally {
      vi.doUnmock("react");
      vi.resetModules();
    }
  });
});
