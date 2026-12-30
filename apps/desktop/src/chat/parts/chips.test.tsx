// The chips above the box (item 324, the flow's "Attach files"): what a screen reader hears on each one's remove button, the words of the
// toast for the same file twice, the ring a file shows while it is read, the one chip that ten or more collapse into, and the red chip of a file
// that could not be read, in four languages. What Delete does to a chip is in attachFiles.test.ts (chipKey) and in the browser
// spec e2e/attach-keys.spec.ts, since a render to a string has no keys to press.
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLang, t } from "../../i18n";
import { Chips, chipsFor, type Chip } from "./Attach";
import { COLLAPSE_AT } from "./attachFiles";
import { fileSize } from "./mediaLines";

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

describe("the ring while the files are read", () => {
  it("shows on each file that goes while the message is on its way, and marks the row busy", () => {
    const html = renderToString(<Chips chips={[chip(), chip({ id: "chip-2", name: "b.txt" })]} onRemove={() => {}} reading />);
    expect(html.split('data-testid="attach-reading"').length - 1).toBe(2);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('data-reading="true"');
    // a ring is no word: the screen reader has the busy row and nothing to read twice
    expect(html).toMatch(/<span class="att-reading" aria-hidden="true" data-testid="attach-reading">/);
  });

  it("is not on a red chip, which is not being sent, and not at rest", () => {
    const red = renderToString(<Chips chips={[chip({ reason: "Over 100 MB" })]} onRemove={() => {}} reading />);
    expect(red).not.toContain("attach-reading");
    const rest = renderToString(<Chips chips={[chip()]} onRemove={() => {}} />);
    expect(rest).not.toContain("attach-reading");
    expect(rest).not.toContain("aria-busy");
  });
});

describe("ten or more files", () => {
  const many = (n: number, over: (i: number) => Partial<Chip> = () => ({})): Chip[] =>
    Array.from({ length: n }, (_, i) => chip({ id: `chip-${i + 1}`, name: `f${i + 1}.txt`, sig: `f${i + 1}|1|1`, ...over(i) }));

  it("collapse into one chip that says how many and how big, and is a button that opens the row", () => {
    const html = renderToString(<Chips chips={many(COLLAPSE_AT)} onRemove={() => {}} />);
    expect(html).toContain('data-testid="attach-many"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain(`${COLLAPSE_AT} files · ${fileSize(4210 * COLLAPSE_AT)}`);
    expect(html).toContain(`aria-label="${COLLAPSE_AT} files, ${fileSize(4210 * COLLAPSE_AT)}. Show each file"`);
    // no chip of its own while it is shut
    expect(html).not.toContain('data-testid="attach-chip"');
  });

  it("stay as they are one short of the number", () => {
    const html = renderToString(<Chips chips={many(COLLAPSE_AT - 1)} onRemove={() => {}} />);
    expect(html).not.toContain("attach-many");
    expect(html.split('data-testid="attach-chip"').length - 1).toBe(COLLAPSE_AT - 1);
  });

  it("count only the files that go, say how many do not, and keep blocking over-limit red chips expanded", () => {
    const html = renderToString(<Chips chips={many(12, (i) => (i >= 10 ? { reason: "Over 20 files" } : {}))} onRemove={() => {}} />);
    expect(html).toContain(`12 files · ${fileSize(4210 * 10)}`);
    expect(html).toContain("2 not attached");
    expect(html).toMatch(/class="att-chip att-many bad"/);
    expect(html).toContain('aria-expanded="true"');
    expect(html.split('data-testid="attach-chip"').length - 1).toBe(12);
  });

  it("never hide the chip of a file that could not be read: the row is open while one is red", () => {
    const html = renderToString(<Chips chips={many(11, (i) => (i === 4 ? { reason: "Can't read this file", broken: true } : {}))} onRemove={() => {}} />);
    expect(html).toContain('aria-expanded="true"');
    expect(html.split('data-testid="attach-chip"').length - 1).toBe(11);
    expect(html).toContain('data-broken="true"');
  });

  it("speak each language", () => {
    for (const [lang, said] of [
      ["ja", "10 個のファイル"],
      ["ko", "파일 10개"],
      ["zh", "10 个文件"],
    ] as const) {
      setLang(lang);
      expect(renderToString(<Chips chips={many(10)} onRemove={() => {}} />), lang).toContain(said);
    }
  });
});

describe("a file that could not be read", () => {
  it("has a red chip that reads as the file, why it cannot go, and the action", () => {
    const html = renderToString(<Chips chips={[chip({ reason: t("att.cantRead"), broken: true })]} onRemove={() => {}} />);
    expect(html).toContain('class="att-chip bad"');
    expect(html).toContain('aria-label="File, menu-dec.txt, Can&#x27;t read this file, remove"');
  });

  it("is told by reading one byte, so a file is never held whole to find out", async () => {
    const [ok] = chipsFor([new File(["menu"], "menu.txt", { lastModified: 1 })], 0);
    expect(await ok.probe!()).toBe(true);
    // a file taken off the disk since it was chosen: the read of its first byte fails
    const gone = { name: "gone.txt", type: "text/plain", size: 4, lastModified: 1, slice: () => ({ arrayBuffer: () => Promise.reject(new Error("NotFoundError")) }) };
    const [lost] = chipsFor([gone as unknown as File], 0);
    expect(await lost.probe!()).toBe(false);
  });

  it("speaks each language", () => {
    for (const [lang, said] of [
      ["ja", "このファイルを読み込めません"],
      ["ko", "이 파일을 읽을 수 없어요"],
      ["zh", "无法读取此文件"],
    ] as const) {
      setLang(lang);
      expect(t("att.cantRead"), lang).toBe(said);
      expect(t("att.stuck", { name: "a.txt" }), lang).toContain("a.txt");
    }
    setLang("en");
    expect(t("att.stuck", { name: "a.txt" })).toBe("a.txt can't be read, so the message waits. Remove it to send.");
  });
});
