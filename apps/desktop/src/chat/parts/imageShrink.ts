// "Sent smaller" (item 324b, the flow's "A picture over 20 MB"): a picture over 20 MB is not turned away. It goes at a smaller size,
// its chip says so, and the file on the disk is never changed. The number of pixels falls until the picture fits, so what a person
// sees is the same picture with less detail. Pure apart from `encode`, which a test replaces with a stand-in.
import { extOf } from "./mediaLines";

/** A picture over this goes smaller (the flow's 20 MB). Decimal-free on purpose: it is mebibytes, as the file sizes in the box are. */
export const IMAGE_SHRINK_BYTES = 20 * 1024 * 1024;

/** How many times the picture's size is halved at most before the attempt is given up, which leaves the send to fail where its
 *  read does (a red chip), never to send the original. 2^-6 of the sides is far below any picture worth sending. */
export const SHRINK_TRIES = 6;

/** The kinds of picture that can be drawn smaller and written again with the same extension (so the name the model is told stays
 *  true). A vector picture (svg), an icon and a bitmap with several frames are sent as they are. */
const RASTER = new Set(["png", "jpg", "jpeg", "webp", "bmp"]);

/** Whether `name` of `size` bytes goes smaller: a raster picture over the limit. */
export function goesSmaller(name: string, size: number): boolean {
  return size > IMAGE_SHRINK_BYTES && RASTER.has(extOf(name));
}

/** The type the smaller picture is written in: the file's own for jpeg and webp, and png for the rest, so the extension stays true. */
export function shrinkType(name: string): "image/jpeg" | "image/webp" | "image/png" {
  const ext = extOf(name);
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  return "image/png";
}

/** Draws `file` at `scale` of its sides (1 is whole) as `type`, or null when the browser cannot. */
export type Encode = (file: Blob, scale: number, type: string) => Promise<Blob | null>;

/** The first guess of the scale: pixels follow bytes about one for one, so the sides follow their square root, with a fifth to spare
 *  because a smaller picture does not compress quite as well. */
export function firstScale(size: number): number {
  return Math.min(1, Math.sqrt((IMAGE_SHRINK_BYTES * 0.8) / size));
}

/** `file` written smaller, at most `IMAGE_SHRINK_BYTES`. Throws when it cannot be made that small, so the caller never sends a picture
 *  over the limit by mistake. */
export async function shrinkImage(file: File, encode: Encode): Promise<Blob> {
  const type = shrinkType(file.name);
  let scale = firstScale(file.size);
  for (let i = 0; i < SHRINK_TRIES; i++) {
    const out = await encode(file, scale, type);
    if (!out) break;
    if (out.size <= IMAGE_SHRINK_BYTES) return out;
    scale *= 0.7;
  }
  throw new Error("could not make the picture smaller");
}

/** The browser's own way of drawing a picture smaller: decode it, draw it on a canvas, write it out. */
export const browserEncode: Encode = async (file, scale, type) => {
  const bitmap = await createImageBitmap(file);
  try {
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, w, h);
    return await canvas.convertToBlob({ type, quality: 0.85 });
  } finally {
    bitmap.close();
  }
};
