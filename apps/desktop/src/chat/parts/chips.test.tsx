// The chips above the box (item 324, the flow's "Attach files"): what a screen reader hears on each one's remove button, the words of the
// toast for the same file twice, in four languages. What Delete does to a chip is in attachFiles.test.ts (chipKey) and in the browser
// spec e2e/attach-keys.spec.ts, since a render to a string has no keys to press.
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLang, t } from "../../i18n";
import { Chips, chipsFor, type Chip } from "./Attach";

afterEach(() => setLang("en"));

const chip = (over: Partial<Chip> = {}): Chip => ({
  id: "chip-1",
  sig: "menu-dec.txt|4210|1",
  name: "menu-dec.txt",
  size: 4210,
  kind: "file",
  attach: "file",
  url: null,
  read: async () => "",
  reason: null,
  ...over,
});

describe("the chips", () => {
  it("read on the remove button as the file, its name, its size and the action: the flow's reading", () => {
    const html = renderToString(<Chips chips={[chip()]} onRemove={() => {}} />);
    expect(html).toContain('aria-label="File, menu-dec.txt, 4.1 KB, remove"');
    // each chip says which it is, for the focus to move to a neighbour by
    expect(html).toContain('data-chip="chip-1"');
  });

  it("read the reason in place of the size on a red chip, so the person hears why it will not go", () => {
    const html = renderToString(<Chips chips={[chip({ reason: "Over 100 MB", name: "huge.bin", size: 1 })]} onRemove={() => {}} />);
    expect(html).toContain('aria-label="File, huge.bin, Over 100 MB, remove"');
  });

  it("are in the tab order: the remove button is a button with no tabindex taking it out", () => {
    const html = renderToString(<Chips chips={[chip(), chip({ id: "chip-2", name: "b.txt" })]} onRemove={() => {}} />);
    expect(html.split("<button").length - 1).toBe(2);
    expect(html).not.toContain("tabindex");
  });

  it("read in ja, ko and zh with the same four parts", () => {
    for (const [lang, label] of [
      ["ja", "ファイル、menu-dec.txt、4.1 KB、外す"],
      ["ko", "파일, menu-dec.txt, 4.1 KB, 빼기"],
      ["zh", "文件，menu-dec.txt，4.1 KB，移除"],
    ] as const) {
      setLang(lang);
      expect(renderToString(<Chips chips={[chip()]} onRemove={() => {}} />), lang).toContain(`aria-label="${label}"`);
    }
  });

  it("draw nothing for no chips", () => {
    expect(renderToString(<Chips chips={[]} onRemove={() => {}} />)).toBe("");
  });
});

describe("a chip made from a file", () => {
  it("carries the file's signature, so a second one with it can be left out", () => {
    const f = new File(["x"], "menu.txt", { lastModified: 1234 });
    const [c] = chipsFor([f], 0);
    expect(c.sig).toBe("menu.txt|1|1234");
  });
});

describe("the toast for the same file twice", () => {
  it("is the flow's words in English, and words in ja, ko and zh", () => {
    expect(t("att.already")).toBe("Already attached");
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      expect(t("att.already"), lang).not.toBe("Already attached");
      expect(t("att.already"), lang).not.toMatch(/^[A-Za-z ]+$/);
    }
  });
});
