import { describe, expect, it } from "vitest";
import { holdsPictureOrPdf, attachKind, badgeFor, chipKey, fileSig, heldFiles, leftAfter, limitReason, MAX_BYTES, previewKind, promptText, takeFiles, withoutSame } from "./attachFiles";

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
