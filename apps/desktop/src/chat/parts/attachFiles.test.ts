import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import {
  AUTO_PASTE_COLLAPSE_CHARS,
  AUTO_PASTE_COLLAPSE_LINES,
  CONNECTED_MAX_BYTES,
  CONNECTED_MAX_FILES,
  CONNECTED_MAX_IMAGE_EDGE_PX,
  CONNECTED_MAX_PDF_PAGES,
  CONNECTED_MAX_TEXT_CHARS,
  HEIC_HEADER_BYTES,
  MAX_BYTES,
  MAX_FILES,
  attachKind,
  attachmentLimits,
  badgeFor,
  chipKey,
  extractPastePlainText,
  fileSig,
  heldFiles,
  holdsPictureOrPdf,
  inspectAttachment,
  inspectConnectedBytes,
  leftAfter,
  limitReason,
  nextManualTextFileName,
  nextPastedChipName,
  pasteCollapseRefusal,
  previewKind,
  promptText,
  readFileBytes,
  shouldAutoCollapsePaste,
  stripHtmlToPlainText,
  takeFiles,
  upfrontFileIssue,
  withoutSame,
} from "./attachFiles";

afterEach(() => setLang("en"));

describe("attachFiles", () => {
  it("routes images, PDFs and everything else to the matching Hermes attach call", () => {
    expect(attachKind("a.PNG")).toBe("image");
    expect(attachKind("scan.jpeg")).toBe("image");
    expect(attachKind("report.pdf")).toBe("pdf");
    expect(attachKind("blob", "application/pdf")).toBe("pdf");
    expect(attachKind("clip.mp4")).toBe("file");
    // a HEIC is a picture the box turns into a JPEG as it reads it (item 238j4), so it goes as one, by name or by the type the system names
    expect(attachKind("photo.heic")).toBe("image");
    expect(attachKind("IMG_1.HEIF")).toBe("image");
    expect(attachKind("pasted", "image/heic")).toBe("image");
    expect(attachKind("notes")).toBe("file");
  });

  it("previews images and video, cards for the rest", () => {
    expect(previewKind("a.webp")).toBe("image");
    expect(previewKind("clip.mov")).toBe("video");
    expect(previewKind("x.bin", "video/quicktime")).toBe("video");
    expect(previewKind("r.pdf")).toBe("file");
    expect(badgeFor("r.pdf")).toBe("PDF");
    expect(badgeFor("archive.tar.gzip")).toBe("GZIP");
    expect(badgeFor("README")).toBe("FILE");
  });

  it("20 files, 100 MB each", () => {
    expect(limitReason(MAX_BYTES, 0)).toBeNull();
    expect(limitReason(MAX_BYTES + 1, 0)).toBe("Over 100 MB");
    expect(limitReason(10, 19)).toBeNull();
    expect(limitReason(10, 20)).toBe("Over 20 files");
  });

  it("puts @file refs before the typed text; with no text the attach lines stand in", () => {
    const img = { kind: "image" as const, name: "a.png", ref_text: "", text: "[User attached image: a.png]" };
    const file = { kind: "file" as const, name: "n.txt", ref_text: "@file:attachments/n.txt", text: "" };
    expect(promptText("  look  ", [img, file])).toBe("@file:attachments/n.txt\n\nlook");
    expect(promptText("", [img])).toBe("[User attached image: a.png]");
    expect(promptText("", [img, file])).toBe("@file:attachments/n.txt\n\n[User attached image: a.png]");
    expect(promptText("hi", [])).toBe("hi");
  });
});

describe("the same file twice", () => {
  const file = (name: string, body = "x", lastModified = 1000) => new File([body], name, { lastModified });

  it("is the same file when its name, size and last change agree, and not otherwise", () => {
    expect(fileSig(file("menu.txt"))).toBe(fileSig(file("menu.txt")));
    expect(fileSig(file("menu.txt"))).not.toBe(fileSig(file("menu2.txt")));
    // saved again after an edit: the newer file is the one wanted
    expect(fileSig(file("menu.txt", "x", 1000))).not.toBe(fileSig(file("menu.txt", "x", 2000)));
    expect(fileSig(file("menu.txt", "x"))).not.toBe(fileSig(file("menu.txt", "xy")));
  });

  it("leaves out a file already in the box, and says how many, keeping the order of the rest", () => {
    const have = [fileSig(file("a.txt")), fileSig(file("c.txt"))];
    const { fresh, same } = withoutSame([file("a.txt"), file("b.txt"), file("c.txt"), file("d.txt")], have);
    expect(fresh.map((f) => f.name)).toEqual(["b.txt", "d.txt"]);
    expect(same).toBe(2);
  });

  it("leaves out the second of a pair in one batch (two copies of a file from two folders)", () => {
    const { fresh, same } = withoutSame([file("a.txt"), file("a.txt"), file("b.txt")], []);
    expect(fresh.map((f) => f.name)).toEqual(["a.txt", "b.txt"]);
    expect(same).toBe(1);
  });

  it("takes everything when nothing matches, and a pasted picture made anew each time is never the one before", () => {
    expect(withoutSame([file("a.txt"), file("b.txt")], [])).toEqual({ fresh: [expect.any(File), expect.any(File)], same: 0 });
    const first = file("image.png", "png", 1000);
    const second = file("image.png", "png", 1001);
    expect(withoutSame([second], [fileSig(first)]).same).toBe(0);
  });

  it("a file turned away by a red chip (a twenty-first) is taken when chosen again, in that chip's place", () => {
    const chip = (id: string, f: File, reason: string | null = null) => ({ id, sig: fileSig(f), reason });
    const chips = [chip("c1", file("a.txt")), chip("c21", file("late.txt"), "Over 20 files")];
    const { fresh, same, stale } = takeFiles(chips, [file("late.txt")]);
    expect(fresh.map((f) => f.name)).toEqual(["late.txt"]);
    expect(same).toBe(0);
    expect(stale.map((c) => c.id)).toEqual(["c21"]);
    // a file whose chip will go is still left out, and takes no chip's place
    expect(takeFiles(chips, [file("a.txt")])).toEqual({ fresh: [], same: 1, stale: [] });
    // a chip that could not be read when a send began stays and holds the message; the file put right comes in beside it
    const broken = [{ ...chip("c2", file("menu.txt"), "Can't read this file"), broken: true as const }];
    expect(takeFiles(broken, [file("menu.txt")])).toMatchObject({ same: 0, stale: [] });
  });
});

describe("leftAfter: the chips that stay once a send or a save has taken some files", () => {
  const chip = (id: string, reason: string | null = null) => ({ id, reason });

  it("takes out only the files that were taken", () => {
    expect(leftAfter([chip("a"), chip("b"), chip("c")], new Set(["a", "c"]))).toEqual([chip("b")]);
    expect(leftAfter([chip("a")], new Set(["a"]))).toEqual([]);
  });

  it("keeps a red chip, which was never taken, even when its id is among them", () => {
    expect(leftAfter([chip("a"), chip("b", "Over 100 MB")], new Set(["a", "b"]))).toEqual([chip("b", "Over 100 MB")]);
  });

  it("keeps a file that came while the work ran, whether it was dropped, pasted or made by Attach as file: it is the next draft's", () => {
    // the save took `saved`; `late.png` and `message.txt` were added after it began
    const now = [chip("saved"), chip("late.png"), chip("message.txt")];
    expect(leftAfter(now, new Set(["saved"])).map((c) => c.id)).toEqual(["late.png", "message.txt"]);
  });

  it("changes nothing when nothing was taken", () => {
    const now = [chip("a"), chip("b", "Can't read this file")];
    expect(leftAfter(now, new Set())).toEqual(now);
  });
});

describe("a key on a chip", () => {
  const key = (k: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });
  const ids = ["a", "b", "c"];

  it("Delete removes the chip and hands the focus to the next, else the one before, else nobody", () => {
    expect(chipKey(key("Delete"), ids, "a")).toEqual({ next: "b" });
    expect(chipKey(key("Delete"), ids, "b")).toEqual({ next: "c" });
    expect(chipKey(key("Delete"), ids, "c")).toEqual({ next: "b" });
    expect(chipKey(key("Delete"), ["a"], "a")).toEqual({ next: null });
  });

  it("Backspace does the same, which is what a Mac's delete key sends", () => {
    expect(chipKey(key("Backspace"), ids, "b")).toEqual({ next: "c" });
  });

  it("leaves a key with a modifier, any other key and a chip that is not there to the page", () => {
    for (const mod of ["metaKey", "ctrlKey", "altKey", "shiftKey"] as const) expect(chipKey(key("Delete", { [mod]: true }), ids, "a")).toBeNull();
    expect(chipKey(key("Enter"), ids, "a")).toBeNull();
    expect(chipKey(key("x"), ids, "a")).toBeNull();
    expect(chipKey(key("Delete"), ids, "gone")).toBeNull();
  });
});

describe("heldFiles (item 238d)", () => {
  it("names the ids a runtime answered for the files it holds, and nothing for a runtime that stages them", () => {
    const staged = { kind: "file" as const, name: "a.txt", text: "", ref_text: "@file:attachments/a.txt" };
    expect(heldFiles([staged])).toEqual({});
    expect(heldFiles([])).toEqual({});
    expect(heldFiles([{ ...staged, ref_text: "", text: "a.txt", id: "file-1" }, { ...staged, id: "" }])).toEqual({ files: ["file-1"] });
  });

  it("holds the line about what is not hidden only while a picture or a PDF that will go is in the box (item 238j4)", () => {
    const chip = (attach: "image" | "pdf" | "file", reason: string | null = null) => ({ attach, reason });
    expect(holdsPictureOrPdf([])).toBe(false);
    expect(holdsPictureOrPdf([chip("file")])).toBe(false);
    expect(holdsPictureOrPdf([chip("file"), chip("image")])).toBe(true);
    expect(holdsPictureOrPdf([chip("pdf")])).toBe(true);
    // a red chip is not going, so it hides nothing and the line is not needed for it
    expect(holdsPictureOrPdf([chip("pdf", "Over 100 MB")])).toBe(false);
  });
});

function pngHeader(width: number, height: number, animated = false): Uint8Array<ArrayBuffer> {
  const actl = animated ? 20 : 0;
  const out = new Uint8Array(8 + 25 + actl + 12);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(out.buffer);
  view.setUint32(8, 13);
  out.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  out[24] = 8;
  out[25] = 2;
  let at = 33;
  if (animated) {
    view.setUint32(at, 8);
    out.set([0x61, 0x63, 0x54, 0x4c], at + 4);
    at += 20;
  }
  view.setUint32(at, 0);
  out.set([0x49, 0x45, 0x4e, 0x44], at + 4);
  return out;
}

function jpegHeader(width: number, height: number): Uint8Array<ArrayBuffer> {
  // SOI, SOF0 (length 11: 8-bit, height, width, 1 component), EOI
  return Uint8Array.from([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x0b, 0x08, (height >> 8) & 0xff, height & 0xff, (width >> 8) & 0xff, width & 0xff, 0x01, 0x01, 0x11, 0x00,
    0xff, 0xd9,
  ]);
}

function webpLossless(width: number, height: number): Uint8Array<ArrayBuffer> {
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  const chunkSize = 5;
  const padded = 6;
  const out = new Uint8Array(12 + 8 + padded);
  const view = new DataView(out.buffer);
  out.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, 4 + 8 + padded, true);
  out.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  out.set([0x56, 0x50, 0x38, 0x4c], 12); // VP8L
  view.setUint32(16, chunkSize, true);
  out[20] = 0x2f;
  view.setUint32(21, bits, true);
  return out;
}

function pdfDoc(pages: number, opts: { encrypted?: boolean; declaredCount?: number } = {}): Uint8Array<ArrayBuffer> {
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`).join(" ");
  const count = opts.declaredCount ?? pages;
  const objs = [
    `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj`,
    `2 0 obj\n<< /Type /Pages /Count ${count} /Kids [${kids}] >>\nendobj`,
    ...Array.from({ length: pages }, (_, i) => `${3 + i} 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj`),
  ];
  const enc = opts.encrypted ? " /Encrypt 99 0 R" : "";
  return new Uint8Array(new TextEncoder().encode(`%PDF-1.4\n${objs.join("\n")}\ntrailer\n<< /Root 1 0 R${enc} >>\n%%EOF\n`));
}

function heicHeader(brand = "heic"): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(24);
  out[3] = 24;
  out.set([0x66, 0x74, 0x79, 0x70], 4); // ftyp
  for (let i = 0; i < 4; i += 1) out[8 + i] = brand.charCodeAt(i);
  return out;
}

describe("upfront modality and capacity checks", () => {
  it("exposes tighter Connected limits and local limits cleanly", () => {
    expect(attachmentLimits("http")).toEqual({ maxFiles: CONNECTED_MAX_FILES, maxBytes: CONNECTED_MAX_BYTES });
    expect(attachmentLimits("mock")).toEqual({ maxFiles: MAX_FILES, maxBytes: MAX_BYTES });
    expect(attachmentLimits("websocket")).toEqual({ maxFiles: MAX_FILES, maxBytes: MAX_BYTES });
  });

  it("flags Connected unsupported types, 0-byte files, >3 MB files, and >1 file immediately on add", () => {
    expect(upfrontFileIssue({ name: "logo.svg", size: 120, type: "image/svg+xml" }, 0, "http")?.reason).toBe("Type not supported");
    expect(upfrontFileIssue({ name: "sheet.xlsx", size: 120, type: "" }, 0, "http")?.reason).toBe("Type not supported");
    expect(upfrontFileIssue({ name: "doc.docx", size: 120, type: "" }, 0, "http")?.reason).toBe("Type not supported");
    expect(upfrontFileIssue({ name: "clip.gif", size: 120, type: "image/gif" }, 0, "http")?.reason).toBe("Type not supported");
    expect(upfrontFileIssue({ name: "empty.txt", size: 0, type: "text/plain" }, 0, "http")?.reason).toBe("Empty file");
    expect(upfrontFileIssue({ name: "exact.png", size: CONNECTED_MAX_BYTES, type: "image/png" }, 0, "http")).toBeNull();
    expect(upfrontFileIssue({ name: "big.png", size: CONNECTED_MAX_BYTES + 1, type: "image/png" }, 0, "http")?.reason).toBe("Over 3 MB");
    // HEIC is converted to JPEG before upload, so >3 MB raw HEIC stays allowed up to MAX_BYTES
    expect(upfrontFileIssue({ name: "photo.heic", size: CONNECTED_MAX_BYTES + 100, type: "image/heic" }, 0, "http")).toBeNull();
    expect(upfrontFileIssue({ name: "huge.heic", size: MAX_BYTES + 1, type: "image/heic" }, 0, "http")?.reason).toBe("Over 100 MB");
    expect(upfrontFileIssue({ name: "second.txt", size: 50, type: "text/plain" }, 1, "http")?.reason).toBe("1 file max");
    // Local mode keeps 20 files and 100 MB
    expect(upfrontFileIssue({ name: "doc.docx", size: 120, type: "" }, 19, "mock")).toBeNull();
    expect(upfrontFileIssue({ name: "late.txt", size: 120, type: "" }, 20, "mock")?.reason).toBe("Over 20 files");
    expect(upfrontFileIssue({ name: "huge.bin", size: MAX_BYTES + 1, type: "" }, 0, "mock")?.reason).toBe("Over 100 MB");
  });

  it("inspects Connected PNG, JPEG, and WebP headers, refusing animated images and edges past 8,000 px", async () => {
    expect(await inspectConnectedBytes(pngHeader(CONNECTED_MAX_IMAGE_EDGE_PX, 100), "ok.png")).toBeNull();
    expect((await inspectConnectedBytes(pngHeader(CONNECTED_MAX_IMAGE_EDGE_PX + 1, 100), "wide.png"))?.reason).toBe("Over 8,000 px");
    expect((await inspectConnectedBytes(pngHeader(100, 100, true), "anim.png"))?.reason).toBe("Type not supported");

    expect(await inspectConnectedBytes(jpegHeader(100, CONNECTED_MAX_IMAGE_EDGE_PX), "ok.jpg")).toBeNull();
    expect((await inspectConnectedBytes(jpegHeader(100, CONNECTED_MAX_IMAGE_EDGE_PX + 1), "tall.jpg"))?.reason).toBe("Over 8,000 px");

    expect(await inspectConnectedBytes(webpLossless(640, 480), "ok.webp")).toBeNull();
    expect((await inspectConnectedBytes(webpLossless(CONNECTED_MAX_IMAGE_EDGE_PX + 1, 10), "wide.webp"))?.reason).toBe("Over 8,000 px");
  });

  it("inspects Connected PDFs at exact limit (10 pages) vs limit + 1 (11 pages), encrypted, mismatched count, and mislabelled", async () => {
    expect(await inspectConnectedBytes(pdfDoc(CONNECTED_MAX_PDF_PAGES), "ten.pdf")).toBeNull();
    expect((await inspectConnectedBytes(pdfDoc(CONNECTED_MAX_PDF_PAGES + 1), "eleven.pdf"))?.reason).toBe("Over 10 pages");
    expect((await inspectConnectedBytes(pdfDoc(2, { encrypted: true }), "locked.pdf"))?.reason).toBe("Can't read this PDF");
    expect((await inspectConnectedBytes(pdfDoc(2, { declaredCount: 5 }), "lie.pdf"))?.reason).toBe("Can't read this PDF");
    expect((await inspectConnectedBytes(new Uint8Array(new TextEncoder().encode("not a pdf")), "fake.pdf"))?.reason).toBe("Can't read this PDF");
    // Text filename claiming application/pdf MIME without %PDF- header is rejected upfront consistently with Connected runtime
    expect(
      (await inspectConnectedBytes(new Uint8Array(new TextEncoder().encode("plain notes")), "notes.txt", "application/pdf"))?.reason,
    ).toBe("Can't read this PDF");
  });

  it("inspects Connected UTF-8 text files and refuses NUL bytes, invalid UTF-8, empty text, mislabelled images, and >20,000 chars", async () => {
    const enc = new TextEncoder();
    const toBuf = (s: string): Uint8Array<ArrayBuffer> => new Uint8Array(enc.encode(s));
    expect(await inspectConnectedBytes(toBuf("a".repeat(CONNECTED_MAX_TEXT_CHARS)), "ok.txt")).toBeNull();
    expect((await inspectConnectedBytes(toBuf("a".repeat(CONNECTED_MAX_TEXT_CHARS + 1)), "long.txt"))?.reason).toBe("Over 20,000 characters");
    expect((await inspectConnectedBytes(toBuf("   \n\t "), "blank.txt"))?.reason).toBe("Empty file");
    expect((await inspectConnectedBytes(Uint8Array.from([0x61, 0x00, 0x62]), "bin.txt"))?.reason).toBe("Type not supported");
    expect((await inspectConnectedBytes(Uint8Array.from([0xff, 0xfe, 0xfd]), "badutf8.txt"))?.reason).toBe("Type not supported");
    expect((await inspectConnectedBytes(toBuf("hello"), "text-as-png.png"))?.reason).toBe("Type not supported");
  });

  it("inspects HEIC files by reading only the first 64 header bytes and rejects fake .heic payloads upfront", async () => {
    const valid = new File([heicHeader("heic")], "photo.heic", { type: "image/heic" });
    Object.defineProperty(valid, "size", { value: 25 * 1024 * 1024 });
    const sliceSpy = vi.spyOn(valid, "slice");
    const fullReadSpy = vi.spyOn(valid, "arrayBuffer");
    expect(await inspectAttachment(valid, "http")).toBeNull();
    expect(sliceSpy).toHaveBeenCalledWith(0, HEIC_HEADER_BYTES);
    expect(fullReadSpy).not.toHaveBeenCalled();

    const fake = new File(["plain text masquerading as heic"], "bad.heic", { type: "image/heic" });
    expect((await inspectAttachment(fake, "http"))?.reason).toBe("Type not supported");
    expect((await inspectConnectedBytes(new Uint8Array(new TextEncoder().encode("not heic")), "bad.heic", "image/heic"))?.reason).toBe(
      "Type not supported",
    );
  });

  it("times out stalled file reads cleanly without leaving upfront inspection hanging forever", async () => {
    vi.useFakeTimers();
    try {
      const stalled = {
        arrayBuffer: () => new Promise<ArrayBuffer>(() => undefined),
      } as unknown as Blob;
      const pending = readFileBytes(stalled, 50);
      const outcome = pending.then(
        () => "resolved",
        (e: unknown) => (e instanceof Error ? e.message : String(e)),
      );
      await vi.advanceTimersByTimeAsync(50);
      expect(await outcome).toBe(t("att.readFailed"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("clearly names the unsupported file in Japanese unsupportedDetail copy", () => {
    setLang("ja");
    expect(t("att.unsupportedDetail", { name: "logo.svg" })).toContain("logo.svg には対応していません");
  });
});

describe("long-paste auto-collapse, numbered names, and HTML stripping", () => {
  it("auto-collapses long text or many lines, ignores empty pastes, and respects maxChars overflow", () => {
    expect(shouldAutoCollapsePaste("   \n\n  ", "   \n\n  ", 100)).toBe(false);
    expect(shouldAutoCollapsePaste("hello", "hello", 8_000)).toBe(false);
    expect(shouldAutoCollapsePaste("a".repeat(AUTO_PASTE_COLLAPSE_CHARS - 1), "a".repeat(AUTO_PASTE_COLLAPSE_CHARS - 1))).toBe(false);
    expect(shouldAutoCollapsePaste("a".repeat(AUTO_PASTE_COLLAPSE_CHARS), "a".repeat(AUTO_PASTE_COLLAPSE_CHARS))).toBe(true);
    expect(shouldAutoCollapsePaste("x\n".repeat(AUTO_PASTE_COLLAPSE_LINES - 1), "x\n".repeat(AUTO_PASTE_COLLAPSE_LINES - 1))).toBe(true);
    // Overflow past maxChars collapses when paste is substantial or exceeds maxChars alone, not for tiny 2-char edits
    expect(shouldAutoCollapsePaste("ok", `${"a".repeat(7_999)}ok`, 8_000)).toBe(false);
    expect(shouldAutoCollapsePaste("b".repeat(60), `${"a".repeat(7_980)}${"b".repeat(60)}`, 8_000)).toBe(true);
    expect(shouldAutoCollapsePaste("c".repeat(101), "c".repeat(101), 100)).toBe(true);
  });

  it("numbers pasted text chips across all 5 locales and increments manual message files cleanly", () => {
    expect(nextPastedChipName([])).toBe("pasted text");
    expect(nextPastedChipName(["pasted text"])).toBe("pasted text (2)");
    expect(nextPastedChipName(["pasted text", "pasted text (2)"])).toBe("pasted text (3)");
    // Fills a gap if (2) was removed
    expect(nextPastedChipName(["pasted text", "pasted text (3)"])).toBe("pasted text (2)");

    expect(nextManualTextFileName([])).toBe("message.txt");
    expect(nextManualTextFileName(["message.txt"])).toBe("message (2).txt");
    expect(nextManualTextFileName(["message.txt", "message (2).txt"])).toBe("message (3).txt");

    for (const [lang, first, second] of [
      ["th", "ข้อความที่วาง", "ข้อความที่วาง (2)"],
      ["ja", "貼り付けたテキスト", "貼り付けたテキスト (2)"],
      ["ko", "붙여넣은 텍스트", "붙여넣은 텍스트 (2)"],
      ["zh", "粘贴的文字", "粘贴的文字 (2)"],
    ] as const) {
      setLang(lang);
      expect(nextPastedChipName([]), lang).toBe(first);
      expect(nextPastedChipName([first]), lang).toBe(second);
    }
  });

  it("reports connection limits clearly when auto-collapse cannot fit", () => {
    expect(pasteCollapseRefusal("http", { going: 0, byteSize: 5_000, chars: 5_000 })).toBeNull();
    expect(pasteCollapseRefusal("http", { going: 1, byteSize: 5_000, chars: 5_000 })).toContain("one text file");
    expect(pasteCollapseRefusal("http", { going: 0, byteSize: 25_000, chars: CONNECTED_MAX_TEXT_CHARS + 1 })).toContain("20,000");
    expect(pasteCollapseRefusal("mock", { going: MAX_FILES, byteSize: 5_000, chars: 5_000 })).toContain("20");
    expect(pasteCollapseRefusal("mock", { going: 0, byteSize: MAX_BYTES + 1, chars: 5_000 })).toBe("Over 100 MB");
  });

  it("strips rich HTML safely in linear O(N) time without DOMParser backtracking and detects empty HTML pastes", () => {
    expect(stripHtmlToPlainText("<p>Hello <b>world</b></p><script>evil()</script><style>body{}</style>")).toBe("Hello world");
    expect(stripHtmlToPlainText("<div>Line 1<br>Line 2</div>")).toBe("Line 1\nLine 2");
    expect(stripHtmlToPlainText("<div>  <br>&nbsp;</div>")).toBe("");
    // Single-pass entity decoding never double-unescapes &amp;lt;
    expect(stripHtmlToPlainText("<p>a &amp;lt; b</p>")).toBe("a &lt; b");

    // Pathological inputs on the non-DOMParser fallback must finish in linear O(N) time with zero backtracking.
    vi.stubGlobal("DOMParser", undefined);
    try {
      expect(stripHtmlToPlainText("<p>Hello <b>world</b></p><script>evil()</script><!-- hidden --><style>body{}</style>")).toBe("Hello world");
      expect(stripHtmlToPlainText("<p>a &amp;lt; b</p>")).toBe("a &lt; b");
      const start = performance.now();
      expect(stripHtmlToPlainText("<".repeat(100_000))).toBe("<".repeat(100_000));
      expect(stripHtmlToPlainText("<script>".repeat(50_000))).toBe("");
      expect(stripHtmlToPlainText("<!--".repeat(50_000))).toBe("");
      expect(performance.now() - start).toBeLessThan(200);
    } finally {
      vi.unstubAllGlobals();
    }

    expect(extractPastePlainText({ getData: (m) => (m === "text/plain" ? "plain" : "<p>rich</p>") })).toEqual({
      text: "plain",
      fromHtml: false,
      emptyHtml: false,
    });
    expect(extractPastePlainText({ getData: (m) => (m === "text/html" ? "<p>Hi <i>there</i></p>" : "") })).toEqual({
      text: "Hi there",
      fromHtml: true,
      emptyHtml: false,
    });
    expect(extractPastePlainText({ getData: (m) => (m === "text/html" ? "<div><br></div>" : "") })).toEqual({
      text: "",
      fromHtml: true,
      emptyHtml: true,
    });
  });
});
