// What a page keeps on screen besides its rows while a search is on (item 167i), given small trees of plain objects: the unit
// tests have no page, as item 150's `read.test.ts` has none. The browser spec draws the real pages.
import { describe, expect, it } from "vitest";
import { tidy, untidy } from "./tidy";

class El {
  attrs = new Map<string, string>();
  children: El[] = [];
  constructor(
    readonly label: string,
    private readonly cls: string[] = [],
    kids: El[] = [],
    row = false,
  ) {
    this.children = kids;
    if (row) this.attrs.set("data-find-row", "");
  }
  readonly classList = { contains: (c: string) => this.cls.includes(c) };
  matches(sel: string): boolean {
    return sel === "[data-find-row]" ? this.attrs.has("data-find-row") : sel === ".st-page" ? this.cls.includes("st-page") : false;
  }
  private all(): El[] {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }
  querySelector(sel: string): El | null {
    return this.all().find((e) => e.matches(sel)) ?? null;
  }
  querySelectorAll(sel: string): El[] {
    return sel === "[data-st-hide]" ? this.all().filter((e) => e.attrs.has("data-st-hide")) : this.all().filter((e) => e.matches(sel));
  }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  get hidden(): boolean {
    return this.attrs.has("data-st-hide");
  }
}

const row = (label: string) => new El(label, ["st-row"], [], true);
const raw = (label: string) => new El(label, ["st-row"]);
const heading = (label: string) => new El(label, ["st-gh"]);
const note = (label: string) => new El(label, ["st-note"]);
const group = (label: string, ...kids: El[]) => new El(label, ["st-grp"], kids);
const page = (...kids: El[]) => new El("page", ["st-page"], kids);
const asRoot = (e: El) => e as unknown as ParentNode;
const hiddenOf = (p: El): string[] => p.querySelectorAll("[data-st-hide]").map((e) => e.label);

describe("what a search leaves empty on a page", () => {
  it("keeps a group that holds a row the search kept, with its heading, and hides the notes and rows of its own the search did not keep", () => {
    const p = page(heading("A"), group("G1", row("r1"), raw("state message"), note("n1")), note("page note"));
    const root = new El("root", [], [p]);
    tidy(asRoot(root));
    expect(hiddenOf(root)).toEqual(["state message", "n1", "page note"]);
  });

  it("hides a heading with no kept row under it, and its group", () => {
    const p = page(heading("A"), group("G1", row("r1")), heading("B"), group("G2", raw("kept by nobody")), heading("C"), group("G3", row("r3")));
    const root = new El("root", [], [p]);
    tidy(asRoot(root));
    // the group is hidden whole, so what is inside it is not hidden one by one
    expect(hiddenOf(root)).toEqual(["B", "G2"]);
  });

  it("keeps a heading whose rows come after a note, since the note is not what the heading stands for", () => {
    const p = page(heading("A"), note("a note under the heading"), group("G1", row("r1")));
    const root = new El("root", [], [p]);
    tidy(asRoot(root));
    expect(hiddenOf(root)).toEqual(["a note under the heading"]);
  });

  it("looks inside a block that holds rows and hides what stands beside them there, and hides a block that holds none, such as a preview or a list", () => {
    const inner = new El("inner", [], [heading("H"), group("G", row("r1")), note("inner note")]);
    const p = page(new El("preview", ["ap-preview"], [raw("picture")]), new El("wrap", ["ap"], [inner, new El("palette", ["ap-pal"], [])]));
    const root = new El("root", [], [p]);
    tidy(asRoot(root));
    expect(hiddenOf(root)).toEqual(["preview", "inner note", "palette"]);
  });

  it("decides again from scratch each time: a row that came back brings its heading back, and the same tree gives the same answer", () => {
    const r2 = raw("r2");
    const g = group("G2", r2);
    const p = page(heading("A"), group("G1", row("r1")), heading("B"), g);
    const root = new El("root", [], [p]);
    tidy(asRoot(root));
    const first = hiddenOf(root);
    tidy(asRoot(root));
    expect(hiddenOf(root)).toEqual(first);
    expect(first).toEqual(["B", "G2"]);
    // the row comes into the page
    g.children = [row("r2")];
    tidy(asRoot(root));
    expect(hiddenOf(root)).toEqual([]);
  });

  it("is undone by untidy, which shows everything it hid, and by nothing else", () => {
    const p = page(heading("A"), group("G1", raw("x")), note("n"));
    const root = new El("root", [], [p]);
    tidy(asRoot(root));
    expect(hiddenOf(root).length).toBeGreaterThan(0);
    untidy(asRoot(root));
    expect(hiddenOf(root)).toEqual([]);
  });

  it("works on each page it is given and leaves an element outside a page alone", () => {
    const outside = note("the banner");
    const root = new El("root", [], [outside, page(heading("A"), group("G", raw("x"))), page(group("G", row("y")))]);
    tidy(asRoot(root));
    expect(hiddenOf(root)).toEqual(["A", "G"]);
    expect(outside.hidden).toBe(false);
  });
});
