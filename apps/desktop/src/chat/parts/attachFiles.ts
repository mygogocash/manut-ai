// Files the person attaches in the composer: which Hermes attach call each one takes, the limits, and the
// text that goes with them. Pure, so it is tested without a DOM.
import type { AttachKind, AttachResult } from "../../lib/protocol";
import { extOf } from "./mediaLines";
import { isHeicFile } from "./heic";
import { t } from "../../i18n";

export const MAX_FILES = 20;
export const MAX_BYTES = 100 * 1024 * 1024;
/** From this many chips on, the row is one chip that says how many files and how big, and opens to them (the flow's "Many files: Ten
 *  or more collapse into one chip"). Under it each file keeps its own chip, so a person is never made to open a list to remove one. */
export const COLLAPSE_AT = 10;

/** Hermes' own image extensions (`cli._IMAGE_EXTENSIONS`); anything else that is not a PDF goes as a file. */
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "tiff", "tif", "svg", "ico"]);
const VIDEO_EXTS = new Set(["mp4", "mov", "webm", "m4v"]);

export function attachKind(name: string, mime = ""): AttachKind {
  const ext = extOf(name);
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  // a HEIC is a picture too: the box turns it into a JPEG as it is read (item 238j4)
  if (IMAGE_EXTS.has(ext) || isHeicFile(name, mime)) return "image";
  return "file";
}

/** How the chip and the sent bubble show the file. */
export function previewKind(name: string, mime = ""): "image" | "video" | "file" {
  const ext = extOf(name);
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext) || mime.startsWith("video/")) return "video";
  return "file";
}

/** Why a file cannot go, or null. `index` is its place among the chips (0-based). */
export function limitReason(size: number, index: number): string | null {
  if (index >= MAX_FILES) return t("att.tooMany", { n: MAX_FILES });
  if (size > MAX_BYTES) return t("att.tooBig");
  return null;
}

/** The badge on a chip with no picture: PDF, or the extension (up to 4 letters). */
export const badgeFor = (name: string) => (extOf(name) || "file").slice(0, 4).toUpperCase();

/** What makes two files one file to the person: the name, the size and when it was last changed. The change time is in it so a
 *  file saved again after an edit (the newer one is wanted) and a pasted picture, which is made anew each time, are never taken
 *  for the one already in the box. */
export const fileSig = (f: Pick<File, "name" | "size" | "lastModified">): string => `${f.name}|${f.size}|${f.lastModified}`;

/** `files` without the ones already in the box (`have`: their signatures) or earlier in the same batch, and how many were left out.
 *  The flow's "The same file twice: the second is ignored", which the box then says in a toast ("Already attached"). */
export function withoutSame(files: readonly File[], have: Iterable<string>): { fresh: File[]; same: number } {
  const seen = new Set(have);
  const fresh: File[] = [];
  for (const f of files) {
    const sig = fileSig(f);
    if (seen.has(sig)) continue;
    seen.add(sig);
    fresh.push(f);
  }
  return { fresh, same: files.length - fresh.length };
}

/** Whether the box holds a picture or a PDF that will go, which on Connected is read by Buddy as it is, so the line about what is not
 *  hidden (item 238j4) stands under the chips. A red chip is not going and does not count. */
export const holdsPictureOrPdf = (chips: readonly { attach: AttachKind; reason: string | null }[]): boolean =>
  chips.some((c) => !c.reason && (c.attach === "image" || c.attach === "pdf"));

/** What the box does with `files` chosen while it holds `chips` (item 324). A file already in the box as a chip that will go is left out,
 *  as `withoutSame` leaves it. A red chip is never what keeps a file out: a file turned away (a twenty-first, one too big, one that
 *  could not be read) is chosen again once there is room or once it has been put right. The new choice takes the place of a chip
 *  that was turned away for the count or the size (`stale`, the chips to take out), so the box never shows that file twice. A chip whose
 *  file could not be read when a send began (`broken`) stays where it is: it holds the message until the person takes it out, as the
 *  flow says, whatever else is added. */
export function takeFiles<C extends { id: string; sig: string; reason: string | null; broken?: true }>(
  chips: readonly C[],
  files: readonly File[],
): { fresh: File[]; same: number; stale: C[] } {
  const { fresh, same } = withoutSame(
    files,
    chips.filter((c) => !c.reason).map((c) => c.sig),
  );
  const again = new Set(fresh.map(fileSig));
  return { fresh, same, stale: chips.filter((c) => c.reason && !c.broken && again.has(c.sig)) };
}

/** The chips that stay once a send or a save (Cmd+S) has taken the files whose ids are in `took` (item 324). Only those leave. A red
 *  chip stays, as it was never taken. So does a file that was added while the work ran (a paste or a drop, or words made a file by
 *  Attach as file), since the box stays open then and that file is the next message's: taking it out with the rest would lose it. */
export function leftAfter<C extends { id: string; reason: string | null }>(chips: readonly C[], took: ReadonlySet<string>): C[] {
  return chips.filter((c) => c.reason || !took.has(c.id));
}

/** What a key does to the chip it is on (the flow's "Delete removes the focused chip"): Delete, and Backspace too, which is what a
 *  Mac's "delete" key sends; nothing with a modifier held, which belongs to the page's own shortcuts. `next` is the chip that takes
 *  the focus as this one goes, the one after it else the one before, and null when it was the only one. */
export function chipKey(
  e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean },
  ids: readonly string[],
  id: string,
): { next: string | null } | null {
  if ((e.key !== "Delete" && e.key !== "Backspace") || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return null;
  const at = ids.indexOf(id);
  if (at < 0) return null;
  return { next: ids[at + 1] ?? ids[at - 1] ?? null };
}

/** `chat.send`'s `files` for what the attach calls answered: the ids of the files a runtime holds for this message (the Connected
 *  runtime's text files, item 238d), or nothing when none answered one, so every other runtime's send is as it was. */
export function heldFiles(results: AttachResult[]): { files?: string[] } {
  const ids = results.map((r) => r.id).filter((id): id is string => typeof id === "string" && id !== "");
  return ids.length ? { files: ids } : {};
}

/** The prompt text: `@file:` refs for staged files first (Hermes reads them from there), then what the person
 * typed. With nothing typed, the attach calls' own lines (`[User attached image: …]`) stand in. */
export function promptText(typed: string, results: AttachResult[]): string {
  const refs = results.map((r) => r.ref_text).filter(Boolean);
  const text = typed.trim();
  const body = text || results.map((r) => (r.ref_text ? "" : r.text)).filter(Boolean).join("\n");
  return [...refs, body].filter(Boolean).join("\n\n");
}
